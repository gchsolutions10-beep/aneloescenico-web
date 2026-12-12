import { and, asc, desc, eq, gte, inArray } from "drizzle-orm";
import { connection } from "next/server";
import { headers } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";
import Cargando from "@/app/admin/loading";
import { Ayuda, Encabezado, Resultado } from "@/components/Ayuda";
import Caja from "@/components/panel/Caja";
import PestanasCaja from "@/components/panel/PestanasCaja";
import { db, schema } from "@/db";
import { cambiarEstadoFuncion } from "@/lib/acciones";
import { accionDeshacerOtroDia, accionLiberarApartado } from "@/lib/acciones-taquilla";
import { type CierreFuncion, cierrePorFuncion } from "@/lib/cierre";
import { ingresosDeOtroDia, type IngresoOtroDia } from "@/lib/puerta";
import { getConfig, getCupos } from "@/lib/datos";
import { hoy } from "@/lib/escuela";
import { esDinero, movimientos, resumir } from "@/lib/reportes";
import { exigirEquipo } from "@/lib/sesion";
import { apartadosTaquilla, DURACIONES_APARTADO, estadoPlano, finalizarPasadas, METODOS, yaPaso } from "@/lib/taquilla";
import { getTasa } from "@/lib/tasa";
import { bs, enlaceWhatsApp, fechaCorta, hora, usd } from "@/lib/util";

export const metadata = { title: "Taquilla" };
type Props = { searchParams: Promise<Record<string, string>> };

async function Taquilla({ searchParams }: Props) {
  const s = await exigirEquipo();
  const q = await searchParams;
  await connection();
  await finalizarPasadas();
  const [lista, cupos, tasa] = await Promise.all([
    db().select().from(schema.funciones).where(inArray(schema.funciones.estado, ["a_la_venta", "borrador"])).orderBy(asc(schema.funciones.fechaHora)),
    getCupos(),
    getTasa(),
  ]);
  // Las que ya pasaron (tres horas después de empezar) no se venden ni se muestran aquí.
  const vigentes = lista.filter((x) => !yaPaso(x));
  const enVenta = vigentes.filter((x) => x.estado === "a_la_venta");
  const borradores = vigentes.filter((x) => x.estado === "borrador");
  const f = enVenta.find((x) => x.id === Number(q.funcion)) ?? enVenta[0];
  const [plano, [estado], otroDia] = f ? await Promise.all([estadoPlano(f), cierrePorFuncion([f.id]), ingresosDeOtroDia(f.id)]) : [null, [], []];
  // Apartados de la taquilla para esta función, y el que se está cobrando (si hay).
  const [apartados, { cobros }] = await Promise.all([f ? apartadosTaquilla(f.id) : Promise.resolve([]), getConfig()]);
  const cobrar = q.cobrar ? apartados.find((a) => a.codigo === q.cobrar) : undefined;
  const recienApartado = q.apartada ? apartados.find((a) => a.codigo === q.apartada) : undefined;

  // Tu caja de hoy: lo que cobraste tú, en taquilla y confirmando pagos.
  const dia = hoy();
  const [mios, ultimas] = await Promise.all([
    movimientos(dia, dia, s.id),
    db().select({ codigo: schema.ordenes.codigo, total: schema.ordenes.totalUsd, detalle: schema.ordenes.detalle, cliente: schema.ordenes.compradorNombre, creado: schema.ordenes.creadoEl, funcion: schema.funciones.titulo })
      .from(schema.ordenes).innerJoin(schema.funciones, eq(schema.funciones.id, schema.ordenes.funcionId))
      .where(and(eq(schema.ordenes.canal, "taquilla"), eq(schema.ordenes.estado, "pagada"), eq(schema.ordenes.vendedorId, s.id), gte(schema.ordenes.creadoEl, new Date(`${dia}T00:00:00-04:00`))))
      .orderBy(desc(schema.ordenes.creadoEl)).limit(5),
  ]);
  const dinero = mios.filter(esDinero);
  const totalHoy = dinero.reduce((a, m) => a + Number(m.usd), 0);

  const h = await headers();
  const base = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
  const [vendida] = q.vendida ? await db().select().from(schema.ordenes).where(eq(schema.ordenes.codigo, q.vendida)) : [];
  const [pagoVendida] = vendida ? await db().select().from(schema.pagos).where(eq(schema.pagos.ordenId, vendida.id)).orderBy(desc(schema.pagos.id)).limit(1) : [];

  return (
    <>
      <Encabezado titulo="Taquilla" descripcion={`Caja de ${s.nombre} · ${fechaCorta(new Date())}`}>
        <Link className="btn sec" href="/admin/validar">Validar entradas</Link>
      </Encabezado>
      <PestanasCaja actual="vender" />
      <Resultado searchParams={searchParams} />

      {vendida && (
        <section className="venta-lista" role="status">
          <span className="aviso-check" aria-hidden="true">✓</span>
          <div>
            <h2>Venta registrada</h2>
            <p>{vendida.detalle.length === 1 ? "Butaca" : "Butacas"} <b>{vendida.detalle.map((d) => d.numero).join(", ")}</b> · {usd(vendida.totalUsd)}{pagoVendida ? ` · ${METODOS[pagoVendida.metodo] ?? pagoVendida.metodo}` : ""}{vendida.compradorNombre !== "Venta en taquilla" ? ` · ${vendida.compradorNombre}` : ""}</p>
          </div>
          <div className="acciones">
            <Link className="btn" href={`/orden/${vendida.codigo}`} target="_blank">Imprimir entradas ↗</Link>
            <a className="btn sec" href={`/api/entradas/${vendida.codigo}`}>PDF</a>
            {vendida.telefono && <a className="btn sec" target="_blank" rel="noopener" href={enlaceWhatsApp(vendida.telefono, `Tus entradas de A-Nelo Escénico: ${base}/orden/${vendida.codigo}`)}>WhatsApp</a>}
          </div>
        </section>
      )}

      <section className="boletera" aria-label="Funciones">
        {enVenta.map((x) => {
          const c = cupos[x.id];
          return (
            <Link key={x.id} href={`/admin/taquilla?funcion=${x.id}`} className="boleto" aria-current={f?.id === x.id ? "true" : undefined}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {x.aficheUrl ? <img src={x.aficheUrl} alt="" /> : <span className="inicial" aria-hidden="true">{x.titulo.slice(0, 1)}</span>}
              <span>
                <b>{x.titulo}</b>
                <small>{x.fechaHora ? `${fechaCorta(x.fechaHora)} · ${hora(x.fechaHora)}` : "Fecha por anunciar"}</small>
                <small className={c && c.libres === 0 ? "agotado" : ""}>{c ? (c.libres === 0 ? "Agotada" : `${c.libres} libres de ${c.total}`) : "Sin plano"}</small>
              </span>
            </Link>
          );
        })}
        {borradores.map((x) => (
          <div key={x.id} className="boleto borrador">
            <span className="inicial" aria-hidden="true">{x.titulo.slice(0, 1)}</span>
            <span>
              <b>{x.titulo}</b>
              <small>{x.fechaHora ? `${fechaCorta(x.fechaHora)} · ${hora(x.fechaHora)}` : "Fecha por anunciar"}</small>
              {s.rol === "vendedor" ? <small>En borrador: un administrador debe ponerla a la venta.</small> : (
                <form action={cambiarEstadoFuncion}>
                  <input type="hidden" name="id" value={x.id} /><input type="hidden" name="estado" value="a_la_venta" />
                  <input type="hidden" name="volver" value={`/admin/taquilla?funcion=${x.id}`} />
                  <button className="btn chico sec">En borrador · Poner a la venta</button>
                </form>
              )}
            </span>
          </div>
        ))}
      </section>

      {enVenta.length === 0 && (
        <div className="panel vacio">
          <p>No hay funciones a la venta.{borradores.length > 0 ? " Las de arriba están en borrador: ponlas a la venta para poder vender." : ""}</p>
          {s.rol !== "vendedor" && <Link className="btn" href="/admin/funciones">Ir a Funciones</Link>}
        </div>
      )}

      {recienApartado && <p className="nota" role="status"><b>Butacas {recienApartado.detalle.map((d) => d.numero).join(", ")} apartadas</b> para {recienApartado.compradorNombre} (vencen a las {recienApartado.venceEl ? hora(recienApartado.venceEl) : ""}). Cuando pague, búscalo en <a href="#apartados">Apartadas en taquilla</a> y pulsa Cobrar.</p>}
      {q.cobrar && !cobrar && <p className="nota mal" role="alert">Ese apartado ya no existe: se cobró, se liberó o se venció.</p>}
      {q.corregidas && <p className="nota" role="status">{q.corregidas === "0" ? "No había entradas que corregir." : `Listo: las butacas ${q.corregidas.split(",").join(", ")} quedaron sin usar y pueden entrar hoy.`}</p>}
      {f && otroDia.length > 0 && <AvisoOtroDia funcionId={f.id} lista={otroDia} esAdmin={s.rol !== "vendedor"} />}
      {f && estado && <EstadoFuncion e={estado} enlace={s.rol !== "vendedor" ? `/admin/cierre?f=${f.id}` : null} actualizar={`/admin/taquilla?funcion=${f.id}`} />}

      {f && plano && (plano.butacas.length === 0
        ? <div className="panel vacio"><p>“{f.titulo}” todavía no tiene plano de butacas.</p>{s.rol !== "vendedor" && <Link className="btn" href={`/admin/funciones/${f.id}?tab=butacas`}>Configurar la sala</Link>}</div>
        : <Caja key={`${f.id}-${q.vendida ?? ""}-${q.apartada ?? ""}-${cobrar?.codigo ?? ""}`} funcion={{ id: f.id, titulo: f.titulo, cuando: f.fechaHora ? `${fechaCorta(f.fechaHora)} · ${hora(f.fechaHora)}` : "Fecha por anunciar" }}
            inicial={plano} tasa={tasa?.valor ?? null} puedeCortesia={s.rol !== "vendedor"} puedeReservadas={s.rol !== "vendedor"}
            cobros={{ pagoMovil: cobros.pagoMovil, transferencia: cobros.transferencia }} duraciones={DURACIONES_APARTADO}
            apartado={cobrar ? { codigo: cobrar.codigo, nombre: cobrar.compradorNombre, telefono: cobrar.telefono, detalle: cobrar.detalle, total: Number(cobrar.totalUsd), vence: cobrar.venceEl ? `${fechaCorta(cobrar.venceEl)} · ${hora(cobrar.venceEl)}` : "" } : undefined} />
      )}

      {f && apartados.length > 0 && (
        <section className="panel apartados" id="apartados">
          <div className="cab">
            <div><h2>Apartadas en taquilla ({apartados.length})</h2><p className="tenue" style={{ fontSize: 13 }}>Butacas guardadas para quien paga después. Si vence el tiempo, se liberan solas.</p></div>
          </div>
          <div className="apartados-lista">
            {apartados.map((a) => (
              <article key={a.codigo} className={a.codigo === cobrar?.codigo ? "activo" : undefined}>
                <div>
                  <b>{a.compradorNombre}</b>
                  <span className="tenue">{a.telefono} · {a.detalle.length === 1 ? "Butaca" : "Butacas"} {a.detalle.map((d) => d.numero).join(", ")} · {usd(a.totalUsd)}</span>
                  <small>Apartadas hasta {a.venceEl ? `${fechaCorta(a.venceEl)} · ${hora(a.venceEl)}` : "—"}</small>
                </div>
                <div className="acciones">
                  <Link className="btn verde" href={`/admin/taquilla?funcion=${f.id}&cobrar=${a.codigo}#ticket`}>Cobrar</Link>
                  {a.telefono && <a className="btn sec" target="_blank" rel="noopener" href={enlaceWhatsApp(a.telefono)}>WhatsApp</a>}
                  <form action={accionLiberarApartado}><input type="hidden" name="apartado" value={a.codigo} /><input type="hidden" name="funcionId" value={f.id} /><button className="btn peligro">Liberar</button></form>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="panel mi-caja">
        <div className="cab">
          <div><h2>Tu caja de hoy</h2><p className="tenue" style={{ fontSize: 13 }}>Lo que cobraste tú hoy: ventas de taquilla y pagos que confirmaste.</p></div>
          <Link className="btn sec" href="/admin/caja">Ver cierre de caja</Link>
        </div>
        <div className="mi-caja-cifras">
          <div className="principal"><b>{usd(totalHoy)}</b><span>Total recibido</span></div>
          {resumir(dinero, (m) => m.metodo).map((r) => <div key={r.clave}><b>{usd(r.usd)}</b><span>{METODOS[r.clave] ?? r.clave} · {r.n}{r.bs > 0 ? ` · ${bs(r.bs)}` : ""}</span></div>)}
        </div>
        {ultimas.length > 0 && (
          <div className="tabla"><table>
            <thead><tr><th>Hora</th><th>Venta</th><th>Total</th><th><span className="sr">Entradas</span></th></tr></thead>
            <tbody>{ultimas.map((o) => (
              <tr key={o.codigo}>
                <td>{hora(o.creado)}</td>
                <td>{o.funcion}<br /><span className="tenue">Butacas {o.detalle.map((d) => d.numero).join(", ")}{o.cliente !== "Venta en taquilla" ? ` · ${o.cliente}` : ""}</span></td>
                <td>{usd(o.total)}</td>
                <td style={{ textAlign: "right" }}><Link className="btn sec chico" href={`/orden/${o.codigo}`} target="_blank">Entradas ↗</Link></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      <Ayuda>
        <ol>
          <li>Elige la función arriba. Las que están en borrador aparecen apagadas: un administrador puede ponerlas a la venta desde aquí.</li>
          <li>Toca las butacas en el plano: se suman al ticket de la derecha (en el teléfono, debajo). La × de cada línea la quita.</li>
          <li>Elige la forma de pago. En efectivo, escribe lo que te dieron y la caja calcula el vuelto en dólares o bolívares.</li>
          <li>Pulsa <b>Cobrar</b>. Las butacas quedan vendidas y aparecen los botones para imprimir o enviar las entradas.</li>
          <li><b>Tu caja de hoy</b> suma todo lo que cobraste. Al terminar el turno, abre <b>Cierre de caja</b> y compáralo con el efectivo y el banco.</li>
        </ol>
      </Ayuda>
    </>
  );
}

/** Entradas de esta función marcadas como "entraron" otro día: no cuentan y hoy no dejarían entrar a esas personas. */
function AvisoOtroDia({ funcionId, lista, esAdmin }: { funcionId: number; lista: IngresoOtroDia[]; esAdmin: boolean }) {
  return (
    <section className="nota mal" role="alert" style={{ display: "grid", gap: 10 }}>
      <p><b>{lista.length === 1 ? "1 entrada de esta función se marcó" : `${lista.length} entradas de esta función se marcaron`} como “entraron” otro día</b> (butacas {lista.map((x) => x.numero).join(", ")}; {lista[0].cuando}). Fue un error en la puerta: hoy esas personas aparecerían como ya adentro.</p>
      {esAdmin
        ? <form action={accionDeshacerOtroDia}><input type="hidden" name="funcionId" value={funcionId} /><button className="btn">Dejarlas sin usar para que entren hoy</button></form>
        : <p>Pide a un administrador que lo corrija desde esta misma pantalla.</p>}
    </section>
  );
}

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

/** Estado de la función elegida: ventas y llegada del público, para tenerlo a mano en la taquilla. */
function EstadoFuncion({ e, enlace, actualizar }: { e: CierreFuncion; enlace: string | null; actualizar: string }) {
  const faltan = e.entradas - e.usadas;
  const total = Math.max(1, e.entradas);
  return (
    <section className="panel estado-funcion" aria-label="Estado de la función">
      <div className="cab">
        <h2>Estado de la función</h2>
        <div className="acciones">
          <Link className="btn sec chico" href={actualizar}>Actualizar</Link>
          {enlace && <Link className="btn sec chico" href={enlace}>Tablero en vivo</Link>}
        </div>
      </div>
      <div className="estado-cifras">
        <div><b>{e.entradas}</b><span>Vendidas de {e.capacidad}</span></div>
        <div><b>{e.libres}</b><span>Por vender{e.enProceso ? ` · ${e.enProceso} en pago` : ""}{e.reservadas ? ` · ${e.reservadas} reservadas` : ""}</span></div>
        <div className="destacada"><b>{e.usadas}</b><span>Entraron · {pct(e.usadas, e.entradas)}%</span></div>
        <div><b>{faltan}</b><span>Faltan por llegar</span></div>
      </div>
      <div className="estado-barras">
        <div>
          <div className="barra-titulo"><span>Llegada del público</span><b>{e.dentro} en la sala{e.fuera ? ` · ${e.fuera} salieron` : ""}</b></div>
          <div className="barra-llegada">
            <span className="pista" role="img" aria-label={`${e.dentro} en la sala, ${e.fuera} salieron y vuelven, ${faltan} por llegar, de ${e.entradas} vendidas`}>
              {e.dentro > 0 && <i className="dentro" style={{ width: `${(e.dentro / total) * 100}%` }} title={`En la sala: ${e.dentro}`} />}
              {e.fuera > 0 && <i className="fuera" style={{ width: `${(e.fuera / total) * 100}%` }} title={`Salieron y vuelven: ${e.fuera}`} />}
            </span>
            <b>{e.entradas ? `${pct(e.usadas, e.entradas)}%` : "—"}</b>
          </div>
        </div>
        <div>
          <div className="barra-titulo"><span>Ventas</span><b>{pct(e.entradas, e.capacidad)}% vendido</b></div>
          <div className="barra-llegada">
            <span className="pista" role="img" aria-label={`${e.entradas} vendidas de ${e.capacidad}`}>
              {e.entradas > 0 && <i className="vendida" style={{ width: `${pct(e.entradas, e.capacidad)}%` }} title={`Vendidas: ${e.entradas}`} />}
            </span>
            <b>{e.entradas}/{e.capacidad}</b>
          </div>
        </div>
      </div>
    </section>
  );
}

export default function Pagina(props: Props) {
  return <Suspense fallback={<Cargando />}><Taquilla {...props} /></Suspense>;
}
