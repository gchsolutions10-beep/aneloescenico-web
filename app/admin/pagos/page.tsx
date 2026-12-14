import { and, asc, count, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { headers } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";
import Cargando from "@/app/admin/loading";
import { Ayuda, Resultado } from "@/components/Ayuda";
import Cajon from "@/components/panel/Cajon";
import { EnviarSinTelefono } from "@/components/panel/EnviarEntradas";
import { db, schema } from "@/db";
import { accionAnularEntradas, accionConfirmar, accionRechazar, accionReembolsar } from "@/lib/acciones-taquilla";
import { exigirEquipo } from "@/lib/sesion";
import { ESTADOS_ORDEN, limpiarVencidas, METODOS } from "@/lib/taquilla";
import { bs, enlaceWhatsApp, fechaCorta, hora, mensajeEntradas, usd } from "@/lib/util";

export const metadata = { title: "Pagos" };
type Props = { searchParams: Promise<Record<string, string>> };

const ABIERTAS = ["por_confirmar", "en_conflicto", "reembolso_pendiente"];
const CERRADAS = ["pagada", "rechazada", "reembolsada"];
const POR_PAGINA = 30;

async function Pagos({ searchParams }: Props) {
  const s = await exigirEquipo();
  await limpiarVencidas();
  const { ordenes, funciones, pagos } = schema;
  const q = await searchParams;
  const columnas = { o: ordenes, titulo: funciones.titulo, fechaHora: funciones.fechaHora };
  const unir = () => db().select(columnas).from(ordenes).innerJoin(funciones, eq(ordenes.funcionId, funciones.id));

  // Todas las compras, sin tope: se buscan y se recorren por páginas.
  const filtros: SQL[] = [inArray(ordenes.estado, CERRADAS)];
  const funcionSel = Number(q.funcion) || 0;
  if (funcionSel) filtros.push(eq(ordenes.funcionId, funcionSel));
  if (q.canal === "web" || q.canal === "taquilla" || q.canal === "cupon") filtros.push(eq(ordenes.canal, q.canal));
  const buscar = (q.q ?? "").trim();
  if (buscar) {
    // Solo números: 1 a 4 cifras es una butaca; 4 o más, parte de un teléfono. Con letras: nombre o código.
    const cifras = /^[\d\s()+-]+$/.test(buscar) ? buscar.replace(/\D/g, "") : "";
    filtros.push(or(
      ilike(ordenes.compradorNombre, `%${buscar}%`),
      ilike(ordenes.codigo, `${buscar.toUpperCase()}%`),
      cifras.length >= 4 ? ilike(ordenes.telefono, `%${cifras}%`) : undefined,
      cifras && cifras.length <= 4 ? sql`${ordenes.detalle} @> ${JSON.stringify([{ numero: Number(cifras) }])}::jsonb` : undefined,
    )!);
  }
  const pagina = Math.max(1, Number(q.p) || 1);
  const [abiertas, cerradas, [{ total }], listaFunciones, [recienFila]] = await Promise.all([
    unir().where(inArray(ordenes.estado, ABIERTAS)).orderBy(asc(ordenes.id)),
    unir().where(and(...filtros)).orderBy(desc(ordenes.creadoEl), desc(ordenes.id)).limit(POR_PAGINA).offset((pagina - 1) * POR_PAGINA),
    db().select({ total: count() }).from(ordenes).where(and(...filtros)),
    db().select({ id: funciones.id, titulo: funciones.titulo, fechaHora: funciones.fechaHora }).from(funciones).orderBy(desc(funciones.fechaHora)),
    q.enviar ? unir().where(and(eq(ordenes.codigo, q.enviar), eq(ordenes.estado, "pagada"))) : Promise.resolve([]),
  ]);
  const ids = [...abiertas, ...cerradas].map((x) => x.o.id);
  const delas = ids.length ? await db().select().from(pagos).where(inArray(pagos.ordenId, ids)) : [];
  // Entradas anuladas por compra (se muestran en la lista) y la compra que se está anulando.
  const anuladasDe = new Map((ids.length ? await db().select({ orden: schema.entradas.ordenId, n: count() }).from(schema.entradas)
    .where(and(inArray(schema.entradas.ordenId, ids), sql`${schema.entradas.anuladaEl} IS NOT NULL`)).groupBy(schema.entradas.ordenId) : []).map((x) => [x.orden, x.n]));
  const esAdmin = s.rol !== "vendedor";
  const [aAnular] = esAdmin && q.anular ? await unir().where(and(eq(ordenes.codigo, q.anular), eq(ordenes.estado, "pagada"))) : [];
  const entradasAnular = aAnular ? await db().select().from(schema.entradas).where(eq(schema.entradas.ordenId, aAnular.o.id)).orderBy(asc(schema.entradas.numero)) : [];
  const pagosDe = (id: number) => delas.filter((p) => p.ordenId === id);
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const url = (cambios: Record<string, string | number | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ funcion: q.funcion, canal: q.canal, q: q.q, p: q.p, ...cambios })) if (v) u.set(k, String(v));
    const t = u.toString();
    return `/admin/pagos${t ? `?${t}` : ""}#compras`;
  };
  const h = await headers();
  const base = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
  type Fila = (typeof cerradas)[number];
  /** El mensaje de las entradas, listo para WhatsApp. */
  const mensaje = ({ o, titulo, fechaHora }: Fila) => mensajeEntradas({
    nombre: o.compradorNombre ?? "", titulo, cuando: fechaHora ? `${fechaCorta(fechaHora)}, ${hora(fechaHora)}` : "fecha por anunciar",
    butacas: o.detalle.map((d) => d.numero), enlace: `${base}/orden/${o.codigo}`,
  });
  const whatsapp = (f: Fila) => enlaceWhatsApp(f.o.telefono ?? "", mensaje(f));
  const recien = recienFila as Fila | undefined;

  return (
    <>
      <h1>Pagos</h1>
      <Ayuda>
        <ol>
          <li>Abre tu banco y busca el pago por su <b>referencia</b> y su <b>monto en bolívares</b>. La captura es solo una ayuda: lo que cuenta es que el dinero esté en la cuenta.</li>
          <li>Si llegó, pulsa <b>Confirmar pago</b>: las butacas quedan vendidas y las entradas aparecen en la página del comprador. Luego pulsa <b>Enviar por WhatsApp</b>: se abre WhatsApp con el mensaje y el enlace ya escritos.</li>
          <li>Si no aparece, escribe el motivo y pulsa <b>Rechazar</b>: las butacas vuelven a quedar libres.</li>
          <li><b>Butacas ya no disponibles:</b> el comprador pagó tarde y sus butacas se vendieron. Él elige otras butacas o pide reembolso; cuando pida reembolso, devuélvele el dinero y márcalo aquí.</li>
        </ol>
      </Ayuda>
      <Resultado searchParams={searchParams} ok="Pago confirmado. Las entradas ya están en la página del comprador." />
      {q.anuladas && <p className="nota" role="status"><b>{q.anuladas.includes(",") ? `Butacas ${q.anuladas.split(",").join(", ")} anuladas` : `Butaca ${q.anuladas} anulada`}</b>: {q.anuladas.includes(",") ? "ya están libres" : "ya está libre"} para vender. {Number(q.devuelto) > 0 ? `Se registró una devolución de ${usd(q.devuelto)}, que se resta del dinero recibido.` : "Sin devolución: el dinero sigue registrado como cobrado."}</p>}

      {recien && (
        <section className="venta-lista" role="status">
          <span className="aviso-check" aria-hidden="true">✓</span>
          <div>
            <h2>Ahora envíale sus entradas</h2>
            <p>{recien.o.compradorNombre} · {recien.titulo} · {recien.o.detalle.length === 1 ? "butaca" : "butacas"} {recien.o.detalle.map((d) => d.numero).join(", ")}
              {recien.o.telefono ? ` · ${recien.o.telefono}` : " · No dejó teléfono: copia el enlace y envíaselo como puedas."}</p>
          </div>
          <div className="acciones">
            {recien.o.telefono && <a className="btn verde" target="_blank" rel="noopener" href={whatsapp(recien)}>Enviar por WhatsApp</a>}
            <Link className="btn sec" href={`/orden/${recien.o.codigo}`} target="_blank">Ver sus entradas ↗</Link>
          </div>
        </section>
      )}

      <h2>Por atender ({abiertas.length})</h2>
      {abiertas.length === 0 && <p className="tenue">No hay pagos pendientes.</p>}
      {abiertas.map(({ o, titulo }) => (
        <article key={o.id} className="panel por-atender">
          <div className="cab">
            <h3>{o.compradorNombre || "Sin nombre"} · {titulo}</h3>
            <span className={`pastilla${o.estado === "por_confirmar" ? " oro" : ""}`}>{ESTADOS_ORDEN[o.estado]}</span>
          </div>
          <p style={{ margin: 0 }}>
            {o.detalle.length === 1 ? "Butaca" : "Butacas"} <b>{o.detalle.map((d) => `${d.numero} (${d.zona})`).join(", ")}</b> · Total <b>{usd(o.totalUsd)}</b>
            <span className="tenue"> · {fechaCorta(o.creadoEl)} {hora(o.creadoEl)}</span>
          </p>
          <div className="tabla tarjetas-p"><table>
            <thead><tr><th>Método</th><th>Referencia</th><th>Monto</th><th>Captura</th></tr></thead>
            <tbody>
              {pagosDe(o.id).map((p) => (
                <tr key={p.id}>
                  <td data-etq="Método">{METODOS[p.metodo]}</td>
                  <td data-etq="Referencia"><b style={{ userSelect: "all" }}>{p.referencia || "—"}</b></td>
                  <td data-etq="Monto">{p.montoBs ? <b>{bs(p.montoBs)}</b> : null} <span className="tenue">{usd(p.montoUsd)}</span></td>
                  <td data-etq="Captura">{p.capturaUrl ? <a href={p.capturaUrl} target="_blank" rel="noopener">Ver captura ↗</a> : <span className="tenue">Sin captura</span>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <div className="acciones">
            {o.telefono && <a className="btn sec chico" target="_blank" rel="noopener" href={enlaceWhatsApp(o.telefono)}>WhatsApp: {o.telefono}</a>}
            {o.correo && <span className="tenue">{o.correo}</span>}
            <Link className="btn sec chico" href={`/orden/${o.codigo}`} target="_blank">Ver lo que ve el comprador ↗</Link>
          </div>
          {o.estado === "por_confirmar" && (
            <div className="acciones">
              <form action={accionConfirmar}><input type="hidden" name="id" value={o.id} /><button className="btn">Confirmar pago</button></form>
              <form action={accionRechazar} className="acciones"><input type="hidden" name="id" value={o.id} /><input name="motivo" placeholder="Motivo del rechazo" aria-label="Motivo del rechazo" required style={{ width: 240 }} /><button className="btn peligro">Rechazar</button></form>
            </div>
          )}
          {o.estado !== "por_confirmar" && (
            s.rol === "vendedor" ? <p className="tenue" style={{ margin: 0 }}>Un administrador debe procesar este caso.</p> : (
              <div className="acciones">
                <form action={accionReembolsar} className="acciones"><input type="hidden" name="id" value={o.id} /><input name="referencia" placeholder="Referencia del reembolso" aria-label="Referencia del reembolso" style={{ width: 240 }} /><button className="btn">Marcar como reembolsada</button></form>
                <form action={accionRechazar} className="acciones"><input type="hidden" name="id" value={o.id} /><input name="motivo" placeholder="El pago nunca llegó…" aria-label="Motivo del rechazo" required style={{ width: 200 }} /><button className="btn peligro">Rechazar (no hubo pago)</button></form>
              </div>
            )
          )}
          {o.estado === "en_conflicto" && <p className="tenue" style={{ margin: 0 }}>El comprador aún no ha elegido entre otras butacas o reembolso. Puedes escribirle por WhatsApp.</p>}
        </article>
      ))}

      <section className="panel" id="compras">
        <div className="cab">
          <div>
            <h2>Todas las compras</h2>
            <p className="tenue" style={{ fontSize: 13, marginTop: 3 }}>Pagadas, rechazadas y reembolsadas, en línea y en taquilla. Busca por nombre, teléfono, código o número de butaca, y reenvía las entradas cuando haga falta.</p>
          </div>
        </div>
        <form className="filtros-compras" action="/admin/pagos#compras">
          <input name="q" defaultValue={q.q} placeholder="Nombre, teléfono, código o butaca" aria-label="Buscar compra" />
          <select name="funcion" defaultValue={q.funcion ?? ""} aria-label="Función">
            <option value="">Todas las funciones</option>
            {listaFunciones.map((f) => <option key={f.id} value={f.id}>{f.titulo}{f.fechaHora ? ` · ${fechaCorta(f.fechaHora)}` : ""}</option>)}
          </select>
          <select name="canal" defaultValue={q.canal ?? ""} aria-label="Canal">
            <option value="">Todos los canales</option><option value="web">Solo en línea</option><option value="taquilla">Solo taquilla</option><option value="cupon">Solo cupones</option>
          </select>
          <button className="btn sec">Buscar</button>
          {(q.q || q.funcion || q.canal) && <Link className="btn sec" href="/admin/pagos#compras">Limpiar</Link>}
        </form>
        {cerradas.length === 0 ? <p className="tenue">{q.q || q.funcion || q.canal ? "No hay compras con esa búsqueda." : "Aún no hay ventas."}</p> : (
          <div className="tabla tarjetas-c"><table>
            <thead><tr><th>Fecha</th><th>Comprador</th><th>Función</th><th>Butacas</th><th>Pago</th><th>Total</th><th>Estado</th><th><span className="sr">Enviar</span></th></tr></thead>
            <tbody>
              {cerradas.map((fila) => { const { o, titulo } = fila; return (
                <tr key={o.id}>
                  <td className="tc-fec" data-etq="Fecha" style={{ whiteSpace: "nowrap" }}>{fechaCorta(o.creadoEl)}</td>
                  <td className="tc-nom"><Link href={`/orden/${o.codigo}`} target="_blank">{o.compradorNombre || "—"}</Link>{o.canal === "taquilla" && <> <span className="pastilla">Taquilla</span></>}{o.canal === "cupon" && <> <span className="pastilla oro">Cupón</span></>}{o.telefono && <><br /><span className="tenue" style={{ fontSize: 12.5 }}>{o.telefono}</span></>}</td>
                  <td className="tc-fun">{titulo}</td>
                  <td className="tc-but" data-etq="Butacas">{o.detalle.map((d) => d.numero).join(", ")}{anuladasDe.get(o.id) ? <><br /><span className="pastilla mal">{anuladasDe.get(o.id)} anulada{anuladasDe.get(o.id) === 1 ? "" : "s"}</span></> : null}</td>
                  <td className="tc-pag" data-etq="Pago">{pagosDe(o.id).map((p) => METODOS[p.metodo]).join(" + ")}</td>
                  <td className="tc-tot" data-etq="Total">{usd(o.totalUsd)}</td>
                  <td className="tc-est"><span className={`pastilla${o.estado === "pagada" ? " si" : ""}`}>{ESTADOS_ORDEN[o.estado]}</span></td>
                  <td className="tc-acc" style={{ textAlign: "right" }}>
                    {o.estado === "pagada" && (o.telefono
                      ? <a className="btn sec chico" target="_blank" rel="noopener" href={whatsapp(fila)} title="Enviar las entradas por WhatsApp">WhatsApp</a>
                      : <EnviarSinTelefono mensaje={mensaje(fila)} enlace={`${base}/orden/${o.codigo}`} />)}
                    {o.estado === "pagada" && esAdmin && <Link className="btn peligro chico" href={url({ anular: o.codigo })} style={{ marginLeft: 6 }}>Anular…</Link>}
                  </td>
                </tr>
              ); })}
            </tbody>
          </table></div>
        )}
        {paginas > 1 && (
          <nav className="acciones" aria-label="Páginas" style={{ justifyContent: "space-between" }}>
            <span className="tenue" style={{ fontSize: 13 }}>{total} compras · página {pagina} de {paginas}</span>
            <span className="acciones">
              {pagina > 1 && <Link className="btn sec chico" href={url({ p: pagina - 1 })}>← Más recientes</Link>}
              {pagina < paginas && <Link className="btn sec chico" href={url({ p: pagina + 1 })}>Más antiguas →</Link>}
            </span>
          </nav>
        )}
      </section>
      {aAnular && (
        <Cajon key={`anular-${aAnular.o.codigo}`} titulo="Anular entradas" abierto alCerrar={url({ anular: undefined })}
          descripcion={`${aAnular.o.compradorNombre || "Sin nombre"} · ${aAnular.titulo}${aAnular.fechaHora ? ` · ${fechaCorta(aAnular.fechaHora)}` : ""}`}>
          <form action={accionAnularEntradas} className="formulario-cajon">
            <input type="hidden" name="orden" value={aAnular.o.codigo} />
            <p className="tenue" style={{ fontSize: 14 }}>La butaca de cada entrada anulada <b>vuelve a la venta</b> y su QR <b>deja de servir</b> en la puerta. Queda registrado quién la anuló y por qué.</p>
            <fieldset className="anular-lista">
              <legend>¿Qué entradas se anulan?</legend>
              {entradasAnular.map((e) => (
                <label key={e.codigo} className="casilla">
                  <input type="checkbox" name="entradas" value={e.codigo} disabled={Boolean(e.anuladaEl)} />
                  <span>Butaca {e.numero} · {e.zona} · {usd(e.precioUsd)}
                    <small style={{ display: "block", fontWeight: 400, color: "var(--a-tenue)" }}>{e.anuladaEl ? `Anulada: ${e.motivoAnulacion}` : e.usadaEl ? `Entró ${fechaCorta(e.usadaEl)} · ${hora(e.usadaEl)}` : "Sin usar"}</small>
                  </span>
                </label>
              ))}
            </fieldset>
            <fieldset className="anular-lista">
              <legend>¿Qué pasa con el dinero?</legend>
              <label className="casilla"><input type="radio" name="devolver" value="no" defaultChecked /><span>Sin devolución<small style={{ display: "block", fontWeight: 400, color: "var(--a-tenue)" }}>El dinero queda cobrado (por ejemplo, se le dio otro puesto u otra función).</small></span></label>
              <label className="casilla"><input type="radio" name="devolver" value="si" /><span>Con devolución<small style={{ display: "block", fontWeight: 400, color: "var(--a-tenue)" }}>Se registra que se le devolvió el valor de esas entradas y se resta del dinero recibido.</small></span></label>
            </fieldset>
            <div className="campo"><label htmlFor="an-motivo">Motivo</label><input id="an-motivo" name="motivo" required minLength={3} maxLength={200} placeholder="Ej.: entró el 11 dic con su puesto" /></div>
            <div className="cajon-pie"><button className="btn rojo">Anular las entradas elegidas</button></div>
          </form>
        </Cajon>
      )}
    </>
  );
}

export default function Pagina(props: Props) {
  return <Suspense fallback={<Cargando />}><Pagos {...props} /></Suspense>;
}
