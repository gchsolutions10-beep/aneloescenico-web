import { desc, inArray } from "drizzle-orm";
import Link from "next/link";
import { Suspense } from "react";
import Cargando from "@/app/admin/loading";
import { Ayuda, Encabezado } from "@/components/Ayuda";
import { RefrescoAuto } from "@/components/MisCompras";
import { Icono } from "@/components/panel/Icono";
import Imprimir from "@/components/panel/Imprimir";
import SalaEnVivo from "@/components/panel/SalaEnVivo";
import { db, schema } from "@/db";
import { bonosDistintos, type CierreFuncion, cierrePorFuncion, cierrePorMetodo, llegadas } from "@/lib/cierre";
import { hoy } from "@/lib/escuela";
import { exigirAdmin } from "@/lib/sesion";
import { estadoPlano, METODOS } from "@/lib/taquilla";
import { bs, ESTADOS_FUNCION, fechaCorta, hora, usd } from "@/lib/util";

export const metadata = { title: "Cierre por funciones" };
type Props = { searchParams: Promise<Record<string, string | string[]>> };

const diaDe = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas" }).format(d);
const mesDe = (d: Date | null) => (d ? new Intl.DateTimeFormat("es-VE", { month: "long", year: "numeric", timeZone: "America/Caracas" }).format(d) : "Sin fecha");
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const n = (v: number) => v.toLocaleString("es-VE");

/** Qué le conviene saber a quien recibe al público, según cuántos ya llegaron. */
function consejoInicio(f: CierreFuncion) {
  const p = pct(f.usadas, f.entradas), faltan = f.entradas - f.usadas;
  if (f.entradas === 0) return null;
  if (p >= 90) return { clase: "", texto: `Llegó el ${p}% del público. Ya puedes dar inicio.` };
  if (p >= 75) return { clase: "info", texto: `Llegó el ${p}%. Buen momento para dar la primera llamada; faltan ${n(faltan)}.` };
  return { clase: "aviso", texto: `Faltan ${n(faltan)} de ${n(f.entradas)} personas por llegar (${p}% adentro o ya entró).` };
}

async function Cierre({ searchParams }: Props) {
  await exigirAdmin();
  const q = await searchParams;
  const todas = await db().select({ id: schema.funciones.id, titulo: schema.funciones.titulo, fechaHora: schema.funciones.fechaHora, estado: schema.funciones.estado })
    .from(schema.funciones).orderBy(desc(schema.funciones.fechaHora));
  const dia = hoy();

  // Funciones elegidas. Sin elección: las del mes de la próxima función (o de la última que hubo).
  const pedidas = ([] as string[]).concat(q.f ?? []).map(Number).filter(Boolean);
  let ids = todas.filter((f) => pedidas.includes(f.id)).map((f) => f.id);
  if (ids.length === 0 && todas.length > 0) {
    const proxima = [...todas].reverse().find((f) => f.fechaHora && diaDe(f.fechaHora) >= dia) ?? todas.find((f) => f.fechaHora) ?? todas[0];
    const mes = mesDe(proxima.fechaHora);
    ids = todas.filter((f) => mesDe(f.fechaHora) === mes && f.estado !== "cancelada").map((f) => f.id);
  }
  const [funciones, metodos, nBonos] = await Promise.all([cierrePorFuncion(ids), cierrePorMetodo(ids), bonosDistintos(ids)]);
  const deHoy = funciones.filter((f) => f.fecha && diaDe(f.fecha) === dia);
  const ritmos = await Promise.all(deHoy.map((f) => llegadas(f.id)));
  const filasHoy = deHoy.length ? await db().select().from(schema.funciones).where(inArray(schema.funciones.id, deHoy.map((f) => f.id))) : [];
  const planosHoy = await Promise.all(deHoy.map(async (f) => { const fila = filasHoy.find((x) => x.id === f.id); return fila ? estadoPlano(fila) : null; }));

  const suma = (k: keyof CierreFuncion) => funciones.reduce((a, f) => a + Number(f[k]), 0);
  const t = {
    entradas: suma("entradas"), capacidad: suma("capacidad"), dinero: suma("dineroUsd"), dineroBs: suma("dineroBs"), bonos: suma("bonosUsd"),
    cortesias: suma("cortesias"), usadas: suma("usadas"), dentro: suma("dentro"), porConfirmar: suma("porConfirmar"), porConfirmarUsd: suma("porConfirmarUsd"),
    conflictos: suma("conflictos"), reservadas: suma("reservadas"),
  };
  const grupos = new Map<string, typeof todas>();
  for (const f of todas) grupos.set(mesDe(f.fechaHora), [...(grupos.get(mesDe(f.fechaHora)) ?? []), f]);
  const enlaceGrupo = (lista: typeof todas) => `/admin/cierre?${lista.map((f) => `f=${f.id}`).join("&")}`;

  return (
    <>
      {deHoy.length > 0 && <RefrescoAuto segundos={20} />}
      <Encabezado titulo="Cierre por funciones" descripcion="Ventas, dinero real, bonos y llegada del público de las funciones que elijas, juntas y por separado.">
        <Imprimir texto="Imprimir cierre" />
      </Encabezado>

      <details className="panel selector-funciones no-imprimir" open={pedidas.length === 0 && funciones.length === 0}>
        <summary><b>Funciones del cierre:</b> {funciones.length ? funciones.map((f) => f.titulo).join(" · ") : "ninguna"} <span className="tenue">(cambiar)</span></summary>
        <form className="selector-cuerpo">
          {[...grupos.entries()].map(([mes, lista]) => (
            <fieldset key={mes}>
              <legend><span style={{ textTransform: "capitalize" }}>{mes}</span> <Link href={enlaceGrupo(lista)} className="btn sec chico">Elegir todo el mes</Link></legend>
              {lista.map((f) => (
                <label key={f.id} className="casilla">
                  <input type="checkbox" name="f" value={f.id} defaultChecked={ids.includes(f.id)} />
                  <span>{f.titulo}<small className="tenue" style={{ display: "block", fontWeight: 400 }}>{f.fechaHora ? `${fechaCorta(f.fechaHora)} · ${hora(f.fechaHora)}` : "Sin fecha"} · {ESTADOS_FUNCION[f.estado]}</small></span>
                </label>
              ))}
            </fieldset>
          ))}
          <div><button className="btn">Ver cierre</button></div>
        </form>
      </details>

      {funciones.length === 0 ? <div className="panel vacio"><p>Elige al menos una función.</p></div> : <>
        <section className="alertas" aria-label="Avisos">
          {t.porConfirmar > 0 && <Link className="alerta aviso" href="/admin/pagos"><Icono nombre="alerta" /><span><b>{t.porConfirmar} {t.porConfirmar === 1 ? "pago espera" : "pagos esperan"} confirmación</b> · {usd(t.porConfirmarUsd)} por revisar en el banco</span></Link>}
          {t.conflictos > 0 && <Link className="alerta mal" href="/admin/pagos"><Icono nombre="alerta" /><span><b>{t.conflictos} {t.conflictos === 1 ? "compra necesita" : "compras necesitan"} atención</b> · butacas ya vendidas o reembolso pedido</span></Link>}
          {t.reservadas > 0 && <span className="alerta info"><Icono nombre="butacas" /><span><b>{t.reservadas} butacas reservadas</b> para invitados o prensa sin asignar</span></span>}
          {funciones.filter((f) => f.estado === "borrador").map((f) => <Link key={f.id} className="alerta info" href={`/admin/funciones/${f.id}`}><Icono nombre="mascaras" /><span><b>{f.titulo}</b> sigue en borrador: no se puede vender</span></Link>)}
          {deHoy.map((f) => <span key={f.id} className="alerta ok"><Icono nombre="check" /><span><b>Hoy: {f.titulo}</b> · {n(f.dentro)} en la sala ahora</span></span>)}
          {t.porConfirmar === 0 && t.conflictos === 0 && <span className="alerta ok"><Icono nombre="check" /><span><b>Pagos al día:</b> no hay nada por confirmar</span></span>}
        </section>

        {deHoy.map((f, i) => {
          const consejo = consejoInicio(f);
          const ritmo = ritmos[i];
          const max = Math.max(1, ...ritmo.map((r) => r.n));
          return (
            <section key={f.id} className="panel hoy-funcion">
              <div className="cab">
                <div><span className="pastilla si">Hoy · en vivo</span><h2 style={{ marginTop: 6 }}>{f.titulo}</h2><span className="tenue">{f.fecha ? hora(f.fecha) : ""}{f.lugar ? ` · ${f.lugar}` : ""} · se actualiza cada 20 segundos</span></div>
                <Link className="btn sec" href="/admin/validar">Ir a la puerta</Link>
              </div>
              <div className="hoy-grande">
                <div className="hoy-pct"><b>{pct(f.usadas, f.entradas)}%</b><span>del público llegó</span></div>
                <dl className="hoy-datos">
                  <div><dt>En la sala ahora</dt><dd>{n(f.dentro)}</dd></div>
                  <div><dt>Salieron y vuelven</dt><dd>{n(f.fuera)}</dd></div>
                  <div><dt>Por llegar</dt><dd>{n(f.entradas - f.usadas)}</dd></div>
                  <div><dt>Entradas vendidas</dt><dd>{n(f.entradas)}</dd></div>
                </dl>
              </div>
              <BarraLlegada f={f} grande />
              {consejo && <p className={`nota ${consejo.clase}`}>{consejo.texto}</p>}
              <div>
                <h3>Ritmo de llegada</h3>
                <p className="tenue" style={{ fontSize: 13, margin: "2px 0 10px" }}>Personas que entraron cada 10 minutos.</p>
                {ritmo.length === 0 ? <p className="tenue">Todavía no ha entrado nadie.</p> : (
                  <div className="ritmo" role="img" aria-label={`Llegadas por tramo: ${ritmo.map((r) => `${r.tramo}, ${r.n}`).join("; ")}`}>
                    {ritmo.map((r) => (
                      <div key={r.tramo} className="ritmo-col" title={`${r.tramo}: ${r.n} ${r.n === 1 ? "persona" : "personas"}`}>
                        <span className="ritmo-valor">{r.n === max ? r.n : "\u00a0"}</span>
                        <span className="ritmo-barra"><i style={{ height: `${Math.max(4, (r.n / max) * 100)}%` }} /></span>
                        <small>{r.tramo}</small>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {planosHoy[i] && planosHoy[i]!.butacas.length > 0 && <SalaEnVivo funcionId={f.id} inicial={planosHoy[i]!} titulo="La sala en vivo" />}
            </section>
          );
        })}

        <section className="cifras cifras-cierre">
          <div className="cifra"><span className="cab-cifra">Entradas vendidas<i className="burbuja b-vino"><Icono nombre="entrada" /></i></span><b>{n(t.entradas)}</b><span>de {n(t.capacidad)} butacas · {pct(t.entradas, t.capacidad)}%{t.cortesias ? ` · ${n(t.cortesias)} cortesías` : ""}</span></div>
          <div className="cifra"><span className="cab-cifra">Dinero recibido<i className="burbuja b-verde"><Icono nombre="monedas" /></i></span><b>{usd(t.dinero)}</b><span>{t.dineroBs ? `${bs(t.dineroBs)} · ` : ""}sin contar bonos</span></div>
          <div className="cifra"><span className="cab-cifra">Bonos de regalo<i className="burbuja b-oro"><Icono nombre="regalo" /></i></span><b>{usd(t.bonos)}</b><span>{nBonos} {nBonos === 1 ? "bono usado" : "bonos usados"} · no es dinero nuevo</span></div>
          <div className="cifra"><span className="cab-cifra">Público que llegó<i className="burbuja b-rojo"><Icono nombre="qr" /></i></span><b>{n(t.usadas)}</b><span>{pct(t.usadas, t.entradas)}% de las vendidas · {n(t.dentro)} en la sala</span></div>
        </section>

        <section className="panel">
          <div className="cab">
            <h2>Llegada del público por función</h2>
            <div className="leyenda-g"><span><i style={{ background: "#b3293f" }} />En la sala</span><span><i style={{ background: "#a87a1f" }} />Salió y vuelve</span><span><i style={{ background: "#ece8e4" }} />Por llegar</span></div>
          </div>
          <div className="llegadas">
            {funciones.map((f) => (
              <div key={f.id} className="llegada-fila">
                <div className="llegada-nombre"><b>{f.titulo}</b><span className="tenue">{f.fecha ? `${fechaCorta(f.fecha)} · ${hora(f.fecha)}` : "Sin fecha"}</span></div>
                <BarraLlegada f={f} />
              </div>
            ))}
          </div>
        </section>

        <section className="funciones-cierre">
          {funciones.map((f) => {
            const vendidas = pct(f.entradas, f.capacidad);
            return (
              <article key={f.id} className="panel">
                <div className="cab">
                  <div><h3>{f.titulo}</h3><span className="tenue" style={{ fontSize: 13 }}>{f.fecha ? `${fechaCorta(f.fecha)} · ${hora(f.fecha)}` : "Sin fecha"}</span></div>
                  <span className={`pastilla ${f.estado === "a_la_venta" ? "si" : f.estado === "finalizada" ? "azul" : f.estado === "cancelada" ? "mal" : ""}`}>{ESTADOS_FUNCION[f.estado]}</span>
                </div>
                <div>
                  <div className="barra-titulo"><span>Vendidas</span><b>{n(f.entradas)} de {n(f.capacidad)} · {vendidas}%</b></div>
                  <span className="barra-simple" title={`${n(f.entradas)} vendidas de ${n(f.capacidad)}`}><i style={{ width: `${vendidas}%` }} /></span>
                </div>
                <dl className="datos-cierre">
                  <div><dt>Dinero recibido</dt><dd>{usd(f.dineroUsd)}{f.dineroBs ? <small>{bs(f.dineroBs)}</small> : null}</dd></div>
                  <div><dt>Bonos usados</dt><dd>{usd(f.bonosUsd)}<small>{f.bonosUsados} {f.bonosUsados === 1 ? "pago" : "pagos"}</small></dd></div>
                  <div><dt>En línea / taquilla</dt><dd>{n(f.enLinea)} / {n(f.taquilla)}</dd></div>
                  <div><dt>Cortesías</dt><dd>{n(f.cortesias)}</dd></div>
                  <div><dt>Libres</dt><dd>{n(f.libres)}{f.enProceso ? <small>{n(f.enProceso)} en proceso de pago</small> : null}</dd></div>
                  <div><dt>Reservadas</dt><dd>{n(f.reservadas)}</dd></div>
                  <div><dt>Por confirmar</dt><dd>{f.porConfirmar ? <>{usd(f.porConfirmarUsd)}<small>{f.porConfirmar} {f.porConfirmar === 1 ? "pago" : "pagos"}</small></> : "—"}</dd></div>
                  <div><dt>Llegaron</dt><dd>{n(f.usadas)}<small>{pct(f.usadas, f.entradas)}% · {n(f.dentro)} en la sala</small></dd></div>
                </dl>
              </article>
            );
          })}
        </section>

        <section className="panel">
          <h2>Cierre contable</h2>
          <p className="tenue" style={{ fontSize: 13, margin: 0 }}>Pagos confirmados de estas funciones. Los bonos y las cortesías no son dinero recibido: se muestran aparte.</p>
          <div className="tabla"><table>
            <thead><tr><th>Forma de pago</th><th>Pagos</th><th>Dólares</th><th>Bolívares</th></tr></thead>
            <tbody>
              {metodos.filter((m) => m.metodo !== "bono" && m.metodo !== "cortesia").map((m) => <tr key={m.metodo}><td>{METODOS[m.metodo] ?? m.metodo}</td><td>{m.pagos}</td><td>{usd(m.usd)}</td><td>{m.bs ? bs(m.bs) : "—"}</td></tr>)}
              <tr className="total-fila"><td><b>Dinero recibido</b></td><td>{metodos.filter((m) => m.metodo !== "bono" && m.metodo !== "cortesia").reduce((a, m) => a + m.pagos, 0)}</td><td><b>{usd(t.dinero)}</b></td><td><b>{t.dineroBs ? bs(t.dineroBs) : "—"}</b></td></tr>
              {metodos.filter((m) => m.metodo === "bono" || m.metodo === "cortesia").map((m) => <tr key={m.metodo} className="tenue"><td>{METODOS[m.metodo]} (no es dinero)</td><td>{m.pagos}</td><td>{m.metodo === "bono" ? usd(m.usd) : "—"}</td><td>—</td></tr>)}
            </tbody>
          </table></div>
        </section>
      </>}

      <Ayuda>
        <ul>
          <li>Elige las funciones del cierre en <b>Funciones del cierre</b>. <b>Elegir todo el mes</b> junta, por ejemplo, las tres funciones de diciembre.</li>
          <li><b>Dinero recibido</b> es solo lo confirmado en el banco o en la caja. Los bonos de regalo se pagaron antes, cuando se vendió el bono: aquí aparecen aparte.</li>
          <li>El día de una función aparece arriba el panel <b>Hoy · en vivo</b>: cuántos llegaron, cuántos están en la sala y el ritmo de llegada. La página se actualiza sola cada 20 segundos.</li>
          <li>La llegada se cuenta con las entradas escaneadas en <b>Validar entradas</b>.</li>
        </ul>
      </Ayuda>
    </>
  );
}

/** Barra de llegada: en la sala, salió y vuelve, y por llegar, sobre el total vendido. */
function BarraLlegada({ f, grande = false }: { f: CierreFuncion; grande?: boolean }) {
  const total = Math.max(1, f.entradas);
  const dentro = (f.dentro / total) * 100, fuera = (f.fuera / total) * 100;
  const p = pct(f.usadas, f.entradas);
  return (
    <div className={`barra-llegada${grande ? " grande" : ""}`}>
      <span className="pista" role="img" aria-label={`${f.dentro} en la sala, ${f.fuera} salieron y vuelven, ${f.entradas - f.usadas} por llegar, de ${f.entradas} vendidas`}>
        {f.dentro > 0 && <i className="dentro" style={{ width: `${dentro}%` }} title={`En la sala: ${f.dentro}`} />}
        {f.fuera > 0 && <i className="fuera" style={{ width: `${fuera}%` }} title={`Salieron y vuelven: ${f.fuera}`} />}
      </span>
      <b>{f.entradas ? `${p}%` : "—"}</b>
    </div>
  );
}

export default function Pagina(props: Props) {
  return <Suspense fallback={<Cargando />}><Cierre {...props} /></Suspense>;
}
