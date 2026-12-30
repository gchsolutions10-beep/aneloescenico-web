import { and, asc, count, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import Link from "next/link";
import { Suspense } from "react";
import Cargando from "@/app/admin/loading";
import { Ayuda, Resultado } from "@/components/Ayuda";
import FichaAlumno from "@/components/panel/FichaAlumno";
import ListaFicha, { Ficha, Filas } from "@/components/panel/ListaFicha";
import Reparto from "@/components/panel/Reparto";
import { db, schema } from "@/db";
import { accionConfirmarReporte, accionGenerarMensualidades, accionRechazarReporte } from "@/lib/acciones-escuela";
import { abonadoSql, cargosConSaldo, completarAbonos, familiaDelReporte, hoy, METODOS_ESCUELA, nombrePeriodo, opcionesDeAdelanto, periodoActual, saldoSql } from "@/lib/escuela";
import { exigirAdmin } from "@/lib/sesion";
import { getTasa } from "@/lib/tasa";
import { bs, enlaceWhatsApp, fechaCorta, sinAcentos, usd } from "@/lib/util";

export const metadata = { title: "Cobranza" };
type Props = { searchParams: Promise<Record<string, string>> };

const centavos = (v: string | number) => Math.round(Number(v) * 100);
const dia = (f: string) => fechaCorta(new Date(`${f}T12:00:00-04:00`));
type Reporte = typeof schema.reportesPago.$inferSelect;
/** Cuántos pagos cerrados se muestran de una vez; "Ver más" trae otros tantos. */
const TANDA = 50;

/** Un pago por confirmar: comprobante y reparto, con Confirmar pago y Rechazar siempre a la vista. */
async function PorConfirmar({ r, quien, telefono, cerrar }: { r: Reporte; quien: string | null; telefono: string | null; cerrar: string }) {
  const { cargos, estudiantes } = schema;
  const familia = await familiaDelReporte(r.id, r.usuarioId);
  const [lista, alumnos, adelantos] = await Promise.all([
    cargosConSaldo().where(and(inArray(cargos.estudianteId, familia), or(eq(cargos.estado, "pendiente"), and(eq(cargos.estado, "por_confirmar"), eq(cargos.reporteId, r.id))))).orderBy(asc(cargos.venceEl), asc(cargos.id)),
    db().select().from(estudiantes).where(inArray(estudiantes.id, familia)),
    opcionesDeAdelanto(familia),
  ]);
  const nombre = (id: number) => { const a = alumnos.find((x) => x.id === id); return a ? `${a.nombres} ${a.apellidos}` : ""; };
  const reportado = centavos(r.montoUsd);
  const deEste = lista.filter((c) => c.reporteId === r.id);
  const total = deEste.reduce((s, c) => s + centavos(c.saldo), 0);
  const reparto = lista.filter((c) => centavos(c.saldo) > 0).sort((a, b) => Number(a.reporteId !== r.id) - Number(b.reporteId !== r.id))
    .map((c) => ({ id: c.id, estudiante: nombre(c.estudianteId), concepto: c.concepto, centavos: centavos(c.saldo), detalle: `vence ${dia(c.venceEl)}${c.reporteId === r.id ? " · reportado en este pago" : ""}`, marcado: c.reporteId === r.id }));
  const tasa = r.tasa ? Number(r.tasa) : (await getTasa().catch(() => null))?.valor ?? null;
  return (
    <Ficha
      titulo={quien ?? "Sin cuenta"}
      detalle={`${METODOS_ESCUELA[r.metodo]} · ref. ${r.referencia} · ${fechaCorta(r.creadoEl)}`}
      cerrar={cerrar}
      pie={
        <>
          <form action={accionConfirmarReporte} className="crece"><input type="hidden" name="id" value={r.id} /><button className="btn">Confirmar pago</button></form>
          <form action={accionRechazarReporte} className="crece"><input type="hidden" name="id" value={r.id} /><input name="motivo" required placeholder="Motivo del rechazo" aria-label="Motivo del rechazo" /><button className="btn peligro">Rechazar</button></form>
        </>
      }
    >
      <div className="tramo">
        <dl className="pares">
          <dt>Reportó</dt><dd>{r.montoBs ? <><b>{bs(r.montoBs)}</b> · </> : null}{usd(r.montoUsd)}</dd>
          <dt>Referencia</dt><dd style={{ userSelect: "all" }}>{r.referencia}</dd>
          <dt>Comprobante</dt><dd>{r.capturaUrl ? <a href={r.capturaUrl} target="_blank" rel="noopener">Ver captura ↗</a> : <span className="tenue">Sin captura</span>}</dd>
        </dl>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {r.capturaUrl && <a href={r.capturaUrl} target="_blank" rel="noopener"><img className="comprobante" src={r.capturaUrl} alt="Captura del pago" /></a>}
        {telefono && <div><a className="btn sec" target="_blank" rel="noopener" href={enlaceWhatsApp(telefono)}>WhatsApp</a></div>}
      </div>
      <div className="tramo">
        <h3>Para qué es</h3>
        {r.detalle.map((d, i) => <div key={i} className="renglon"><span>{d.concepto}<span className="tenue"> · {d.estudiante}</span></span><span>{usd(d.monto)}</span></div>)}
        {reportado < total && <p className="nota aviso">Reportó <b>{usd(reportado / 100)}</b> de {usd(total / 100)}. Al confirmar se aplica a lo más antiguo y quedan <b>{usd((total - reportado) / 100)}</b> pendientes.</p>}
      </div>
      <div className="tramo">
        <details>
          <summary style={{ cursor: "pointer", fontWeight: 600, minHeight: "var(--h)", lineHeight: "var(--h)" }}>Cambiar el monto o a qué se aplica</summary>
          <div style={{ marginTop: 8 }}><Reparto modo="confirmar" reporteId={r.id} reportado={reportado} cargos={reparto} adelantos={adelantos} tasa={tasa} /></div>
        </details>
      </div>
    </Ficha>
  );
}

async function Cobranza({ searchParams }: Props) {
  await exigirAdmin();
  const q = await searchParams;
  const { reportesPago, usuarios, estudiantes, cargos } = schema;
  await completarAbonos();
  const tab = q.tab === "mora" || q.tab === "ultimos" ? q.tab : "";
  const busca = sinAcentos(q.q ?? "");
  const tanda = Math.max(TANDA, Number(q.n) || 0);
  const reportesConQuien = () => db().select({ r: reportesPago, quien: usuarios.nombre, telefono: usuarios.telefono }).from(reportesPago).leftJoin(usuarios, eq(reportesPago.usuarioId, usuarios.id));
  const cerradosQ = reportesConQuien().where(ne(reportesPago.estado, "reportado")).orderBy(desc(reportesPago.id));
  const [pendientes, morosos, [mes], cerrados, [{ totalCerrados }]] = await Promise.all([
    // Sin tope: ningún pago por confirmar puede quedar escondido.
    reportesConQuien().where(eq(reportesPago.estado, "reportado")).orderBy(asc(reportesPago.id)),
    db().select({ e: estudiantes, debe: sql<string>`sum(${saldoSql()})`, cuantos: sql<number>`count(*)::int`, desde: sql<string>`min(${cargos.venceEl})::text` })
      .from(cargos).innerJoin(estudiantes, eq(cargos.estudianteId, estudiantes.id)).where(sql`${cargos.estado} = 'pendiente' AND ${cargos.venceEl} < ${hoy()}::date`).groupBy(estudiantes.id).orderBy(sql`min(${cargos.venceEl})`),
    db().select({ total: sql<number>`count(*)::int`, pagadas: sql<number>`count(*) FILTER (WHERE ${cargos.estado} = 'pagado')::int`, becados: sql<number>`count(*) FILTER (WHERE ${cargos.estado} = 'pagado' AND ${cargos.becaUsd} > 0)::int`, cobrado: sql<string>`coalesce(sum(${abonadoSql()}), 0)`, porCobrar: sql<string>`coalesce(sum(${saldoSql()}) FILTER (WHERE ${cargos.estado} IN ('pendiente', 'por_confirmar')), 0)` })
      .from(cargos).where(sql`${cargos.tipo} = 'mensualidad' AND ${cargos.periodo} = ${periodoActual()} AND ${cargos.estado} <> 'anulado'`),
    // Al buscar se revisan todos; si no, de tanda en tanda.
    tab !== "ultimos" ? Promise.resolve([] as Awaited<typeof cerradosQ>) : busca ? cerradosQ : cerradosQ.limit(tanda),
    db().select({ totalCerrados: count() }).from(reportesPago).where(ne(reportesPago.estado, "reportado")),
  ]);
  const hay = (...t: (string | null | undefined)[]) => !busca || sinAcentos(t.filter(Boolean).join(" ")).includes(busca);
  const lasPendientes = pendientes.filter(({ r, quien }) => hay(quien, r.referencia, ...r.detalle.map((d) => d.estudiante)));
  const losMorosos = morosos.filter(({ e }) => hay(e.nombres, e.apellidos, e.repNombre, e.nombres));
  const losCerrados = cerrados.filter(({ r, quien }) => hay(quien, r.referencia, ...r.detalle.map((d) => d.estudiante), ...r.detalle.map((d) => d.concepto)));

  const url = (extra: Record<string, string | number> = {}) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ tab, q: q.q, ...extra })) if (v) u.set(k, String(v));
    const s = u.toString();
    return `/admin/cobranza${s ? `?${s}` : ""}`;
  };
  const ver = Number(q.ver) || 0;
  const elegido = tab === "" ? pendientes.find((x) => x.r.id === ver) : undefined;
  const pestana = (clave: string, texto: string) => <Link href={clave ? `/admin/cobranza?tab=${clave}` : "/admin/cobranza"} aria-current={tab === clave ? "page" : undefined}>{texto}</Link>;

  return (
    <div className={tab === "ultimos" ? "pg-larga" : "pg-lf"}>
      <h1>Cobranza</h1>
      <section className="cifras" aria-label="Resumen del mes">
        <div className="cifra"><span>Al día en {nombrePeriodo(periodoActual())}{mes.becados ? `, de ellos ${mes.becados} ${mes.becados === 1 ? "becado" : "becados"}` : ""}</span><b>{mes.pagadas} de {mes.total}</b></div>
        <div className="cifra"><span>Cobrado del mes</span><b>{usd(mes.cobrado)}</b></div>
        <div className="cifra"><span>Por cobrar del mes</span><b>{usd(mes.porCobrar)}</b></div>
        <div className="cifra"><span>Estudiantes en mora</span><b>{morosos.length}</b></div>
      </section>
      <Resultado searchParams={searchParams} />
      {q.generadas != null && <p className="nota" role="status">{Number(q.generadas) > 0 ? `Se generaron ${q.generadas} mensualidades de ${nombrePeriodo(periodoActual())}.` : `Todos los estudiantes activos ya tenían su mensualidad de ${nombrePeriodo(periodoActual())}.`}</p>}
      <div className="barra-pg">
        <nav className="subrayadas" aria-label="Secciones">
          {pestana("", `Pagos por confirmar (${pendientes.length})`)}
          {pestana("mora", `En mora (${morosos.length})`)}
          {pestana("ultimos", "Últimos pagos")}
        </nav>
        <form role="search" key={`${tab}|${q.q}`}>
          {tab && <input type="hidden" name="tab" value={tab} />}
          <input type="search" name="q" defaultValue={q.q} placeholder="Buscar" aria-label="Buscar" />
          <button className="btn sec">Buscar</button>
        </form>
        <Ayuda>
          <ol>
            <li><b>Pagos por confirmar:</b> toca un pago para ver su detalle y busca en el banco la referencia y el monto en bolívares. <b>Confirmar pago</b> aplica el dinero y emite el recibo numerado.</li>
            <li>Si llegó otro monto, o va a otro mes o a un hermano, abre <b>Cambiar el monto o a qué se aplica</b>. Si queda algo sin pagar, decides si se deja pendiente o se perdona.</li>
            <li><b>En mora:</b> estudiantes con cargos vencidos; la suma es lo que todavía falta. Escríbele al representante desde aquí.</li>
            <li>Los meses “Becado” no tienen deuda: no aparecen en mora ni suman como cobrado o por cobrar.</li>
            <li>Las mensualidades se generan solas cada mes para los estudiantes activos. El botón sirve para generarlas en el momento.</li>
          </ol>
        </Ayuda>
        <form action={accionGenerarMensualidades} className="al-final"><button className="btn sec">Generar las mensualidades de {nombrePeriodo(periodoActual())}</button></form>
      </div>

      {tab === "" && (
        <ListaFicha
          clave={String(ver)}
          cerrar={url()}
          vacio="Toca un pago para revisarlo y confirmarlo."
          ficha={elegido ? <PorConfirmar {...elegido} cerrar={url()} /> : null}
          lista={lasPendientes.length === 0 ? <p className="lf-vacio">No hay pagos pendientes.</p> : (
            <Filas
              etiqueta="Pagos por confirmar"
              ver={ver ? String(ver) : undefined}
              columnas={[{ titulo: "Quién", ancho: "minmax(0, 1.2fr)" }, { titulo: "Alumnos", ancho: "minmax(0, 1.3fr)" }, { titulo: "Pago" }, { titulo: "Referencia", prefijo: "ref." }, { titulo: "Reportó", ancho: "86px" }, { titulo: "Monto", ancho: "70px" }]}
              filas={lasPendientes.map(({ r, quien }) => ({
                id: r.id,
                href: url({ ver: r.id }),
                celdas: [quien ?? "Sin cuenta", [...new Set(r.detalle.map((d) => d.estudiante.split(" ")[0]))].join(", "), METODOS_ESCUELA[r.metodo], r.referencia, fechaCorta(r.creadoEl), <b key="m">{usd(r.montoUsd)}</b>],
              }))}
            />
          )}
        />
      )}

      {tab === "mora" && (
        <ListaFicha
          clave={String(ver)}
          cerrar={url()}
          vacio="Toca un alumno para cobrarle o recordarle."
          ficha={ver ? <FichaAlumno id={ver} cerrar={url()} volver={url({ ver })} recibo={q.recibo} recordar /> : null}
          lista={losMorosos.length === 0 ? <p className="lf-vacio">Nadie está en mora.</p> : (
            <Filas
              etiqueta="En mora"
              ver={ver ? String(ver) : undefined}
              columnas={[{ titulo: "Estudiante", ancho: "minmax(0, 1.5fr)" }, { titulo: "Representante", ancho: "minmax(0, 1.2fr)" }, { titulo: "Desde", ancho: "92px", prefijo: "desde" }, { titulo: "Cargos", ancho: "70px" }, { titulo: "Debe vencido", ancho: "90px" }]}
              filas={losMorosos.map(({ e, debe, cuantos, desde }) => ({
                id: e.id,
                href: url({ ver: e.id }),
                celdas: [`${e.nombres} ${e.apellidos}`, e.repNombre || "—", dia(desde), `${cuantos} ${cuantos === 1 ? "cargo" : "cargos"}`, <b key="d" style={{ color: "var(--a-mal)" }}>{usd(debe)}</b>],
              }))}
            />
          )}
        />
      )}

      {tab === "ultimos" && (
        <section className="panel">
          {losCerrados.length === 0 ? <p className="tenue">{busca ? "Ningún pago coincide." : "Aún no hay pagos."}</p> : (
            <div className="tabla tarjetas-u"><table>
              <thead><tr><th>Fecha</th><th>Quién</th><th>Concepto</th><th>Pago</th><th>Monto</th><th><span className="sr">Recibo</span></th></tr></thead>
              <tbody>
                {losCerrados.map(({ r, quien }) => (
                  <tr key={r.id}>
                    <td>{fechaCorta(r.creadoEl)}</td><td>{quien ?? "—"}</td><td>{r.detalle.map((d) => `${d.abono ? "Abono a " : ""}${d.concepto} (${d.estudiante})`).join("; ")}</td>
                    <td>{METODOS_ESCUELA[r.metodo]}</td><td>{usd(r.montoUsd)}{r.montoReportadoUsd && <span className="sub">reportó {usd(r.montoReportadoUsd)}</span>}</td>
                    <td>{r.estado === "confirmado" ? <Link href={`/recibo/${r.id}`} target="_blank">Recibo {r.numeroRecibo} ↗</Link> : <span className="pastilla">Rechazado</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
          {!busca && totalCerrados > cerrados.length && <div><Link className="btn sec" href={url({ n: tanda + TANDA })} scroll={false}>Ver más ({totalCerrados - cerrados.length})</Link></div>}
        </section>
      )}
    </div>
  );
}

export default function Pagina(props: Props) {
  return <Suspense fallback={<Cargando />}><Cobranza {...props} /></Suspense>;
}
