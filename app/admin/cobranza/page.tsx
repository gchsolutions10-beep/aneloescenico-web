import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import Link from "next/link";
import { Suspense } from "react";
import Cargando from "@/app/admin/loading";
import { Ayuda, Resultado } from "@/components/Ayuda";
import Reparto from "@/components/panel/Reparto";
import { db, schema } from "@/db";
import { accionConfirmarReporte, accionGenerarMensualidades, accionRechazarReporte } from "@/lib/acciones-escuela";
import { abonadoSql, cargosConSaldo, completarAbonos, familiaDelReporte, hoy, METODOS_ESCUELA, nombrePeriodo, opcionesDeAdelanto, periodoActual, saldoSql } from "@/lib/escuela";
import { exigirAdmin } from "@/lib/sesion";
import { getTasa } from "@/lib/tasa";
import { bs, enlaceWhatsApp, fechaCorta, usd } from "@/lib/util";

export const metadata = { title: "Cobranza" };
type Props = { searchParams: Promise<Record<string, string>> };

const centavos = (v: string | number) => Math.round(Number(v) * 100);
const dia = (f: string) => fechaCorta(new Date(`${f}T12:00:00-04:00`));
type Reporte = typeof schema.reportesPago.$inferSelect;

async function PorConfirmar({ r, quien, telefono }: { r: Reporte; quien: string | null; telefono: string | null }) {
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
  return (
    <article className="panel">
      <div className="cab"><h3>{quien ?? "Sin cuenta"}</h3><span className="tenue">{fechaCorta(r.creadoEl)}</span></div>
      <p style={{ margin: 0 }}>{METODOS_ESCUELA[r.metodo]} · Referencia <b style={{ userSelect: "all" }}>{r.referencia}</b> · {r.montoBs ? <b>{bs(r.montoBs)}</b> : null} <span className="tenue">{usd(r.montoUsd)}</span>{r.capturaUrl && <> · <a href={r.capturaUrl} target="_blank" rel="noopener">Ver captura ↗</a></>}</p>
      <ul style={{ margin: 0, paddingLeft: 20 }}>{r.detalle.map((d, i) => <li key={i}>{d.concepto} · {d.estudiante} · {usd(d.monto)}</li>)}</ul>
      {reportado < total && <p className="nota aviso">Reportó <b>{usd(reportado / 100)}</b> de {usd(total / 100)}. Al confirmar se aplica a lo más antiguo y quedan <b>{usd((total - reportado) / 100)}</b> pendientes.</p>}
      <div className="acciones">
        <form action={accionConfirmarReporte}><input type="hidden" name="id" value={r.id} /><button className="btn">Confirmar pago</button></form>
        <form action={accionRechazarReporte} className="acciones"><input type="hidden" name="id" value={r.id} /><input name="motivo" required placeholder="Motivo del rechazo" aria-label="Motivo del rechazo" style={{ width: 220 }} /><button className="btn peligro">Rechazar</button></form>
        {telefono && <a className="btn sec chico" target="_blank" rel="noopener" href={enlaceWhatsApp(telefono)}>WhatsApp</a>}
      </div>
      <details>
        <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 14 }}>Cambiar el monto o a qué se aplica</summary>
        <div style={{ marginTop: 12 }}><Reparto modo="confirmar" reporteId={r.id} reportado={reportado} cargos={reparto} adelantos={adelantos} tasa={r.tasa ? Number(r.tasa) : (await getTasa().catch(() => null))?.valor ?? null} /></div>
      </details>
    </article>
  );
}

async function Cobranza({ searchParams }: Props) {
  await exigirAdmin();
  const q = await searchParams;
  const { reportesPago, usuarios, estudiantes, cargos } = schema;
  await completarAbonos();
  const [reportes, morosos, [mes]] = await Promise.all([
    db().select({ r: reportesPago, quien: usuarios.nombre, telefono: usuarios.telefono }).from(reportesPago).leftJoin(usuarios, eq(reportesPago.usuarioId, usuarios.id)).orderBy(desc(reportesPago.id)).limit(80),
    db().select({ e: estudiantes, debe: sql<string>`sum(${saldoSql()})`, cuantos: sql<number>`count(*)::int`, desde: sql<string>`min(${cargos.venceEl})::text` })
      .from(cargos).innerJoin(estudiantes, eq(cargos.estudianteId, estudiantes.id)).where(sql`${cargos.estado} = 'pendiente' AND ${cargos.venceEl} < ${hoy()}::date`).groupBy(estudiantes.id).orderBy(sql`min(${cargos.venceEl})`),
    db().select({ total: sql<number>`count(*)::int`, pagadas: sql<number>`count(*) FILTER (WHERE ${cargos.estado} = 'pagado')::int`, becados: sql<number>`count(*) FILTER (WHERE ${cargos.estado} = 'pagado' AND ${cargos.becaUsd} > 0)::int`, cobrado: sql<string>`coalesce(sum(${abonadoSql()}), 0)`, porCobrar: sql<string>`coalesce(sum(${saldoSql()}) FILTER (WHERE ${cargos.estado} IN ('pendiente', 'por_confirmar')), 0)` })
      .from(cargos).where(sql`${cargos.tipo} = 'mensualidad' AND ${cargos.periodo} = ${periodoActual()} AND ${cargos.estado} <> 'anulado'`),
  ]);
  const pendientes = reportes.filter((x) => x.r.estado === "reportado").reverse();
  const cerrados = reportes.filter((x) => x.r.estado !== "reportado").slice(0, 30);

  return (
    <>
      <h1>Cobranza</h1>
      <Ayuda>
        <ol>
          <li><b>Pagos por confirmar:</b> busca en el banco la referencia y el monto en bolívares. <b>Confirmar pago</b> aplica el dinero y emite el recibo numerado.</li>
          <li>Si llegó otro monto, o va a otro mes o a un hermano, abre <b>Cambiar el monto o a qué se aplica</b>. Si queda algo sin pagar, decides si se deja pendiente o se perdona.</li>
          <li><b>En mora:</b> estudiantes con cargos vencidos; la suma es lo que todavía falta. Escríbele al representante desde aquí.</li>
          <li>Los meses “Becado” no tienen deuda: no aparecen en mora ni suman como cobrado o por cobrar.</li>
          <li>Las mensualidades se generan solas cada mes para los estudiantes activos. El botón sirve para generarlas en el momento.</li>
        </ol>
      </Ayuda>
      <Resultado searchParams={searchParams} />
      {q.generadas != null && <p className="nota" role="status">{Number(q.generadas) > 0 ? `Se generaron ${q.generadas} mensualidades de ${nombrePeriodo(periodoActual())}.` : `Todos los estudiantes activos ya tenían su mensualidad de ${nombrePeriodo(periodoActual())}.`}</p>}

      <section className="cifras">
        <div className="cifra"><b>{mes.pagadas} de {mes.total}</b><span>Al día en {nombrePeriodo(periodoActual())}{mes.becados ? `, de ellos ${mes.becados} ${mes.becados === 1 ? "becado" : "becados"}` : ""}</span></div>
        <div className="cifra"><b>{usd(mes.cobrado)}</b><span>Cobrado del mes</span></div>
        <div className="cifra"><b>{usd(mes.porCobrar)}</b><span>Por cobrar del mes</span></div>
        <div className="cifra"><b>{morosos.length}</b><span>Estudiantes en mora</span></div>
      </section>
      <form action={accionGenerarMensualidades}><button className="btn sec">Generar las mensualidades de {nombrePeriodo(periodoActual())}</button></form>

      <h2>Pagos por confirmar ({pendientes.length})</h2>
      {pendientes.length === 0 && <p className="tenue">No hay pagos pendientes.</p>}
      {pendientes.map((x) => <PorConfirmar key={x.r.id} {...x} />)}

      <section className="panel">
        <h2>En mora</h2>
        {morosos.length === 0 ? <p className="tenue">Nadie está en mora.</p> : (
          <div className="tabla"><table>
            <thead><tr><th>Estudiante</th><th>Representante</th><th>Debe vencido</th><th>Desde</th><th></th></tr></thead>
            <tbody>
              {morosos.map(({ e, debe, cuantos, desde }) => (
                <tr key={e.id}>
                  <td><Link href={`/admin/estudiantes/${e.id}`}>{e.nombres} {e.apellidos}</Link></td>
                  <td>{e.repNombre || "—"}</td>
                  <td><b>{usd(debe)}</b> <span className="tenue">({cuantos} {cuantos === 1 ? "cargo" : "cargos"})</span></td>
                  <td>{fechaCorta(new Date(`${desde}T12:00:00-04:00`))}</td>
                  <td>{e.repTelefono && <a className="btn sec chico" target="_blank" rel="noopener" href={enlaceWhatsApp(e.repTelefono, `Hola ${e.repNombre}. Le escribimos de A-Nelo Escénico: ${e.nombres} tiene ${usd(debe)} pendiente. Puede pagarlo desde el portal del sitio. ¡Gracias!`)}>Recordar por WhatsApp</a>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>

      <section className="panel">
        <h2>Últimos pagos</h2>
        {cerrados.length === 0 ? <p className="tenue">Aún no hay pagos.</p> : (
          <div className="tabla"><table>
            <thead><tr><th>Fecha</th><th>Quién</th><th>Concepto</th><th>Pago</th><th>Monto</th><th></th></tr></thead>
            <tbody>
              {cerrados.map(({ r, quien }) => (
                <tr key={r.id}>
                  <td>{fechaCorta(r.creadoEl)}</td><td>{quien ?? "—"}</td><td>{r.detalle.map((d) => `${d.abono ? "Abono a " : ""}${d.concepto} (${d.estudiante})`).join("; ")}</td>
                  <td>{METODOS_ESCUELA[r.metodo]}</td><td>{usd(r.montoUsd)}{r.montoReportadoUsd && <span className="sub">reportó {usd(r.montoReportadoUsd)}</span>}</td>
                  <td>{r.estado === "confirmado" ? <Link href={`/recibo/${r.id}`} target="_blank">Recibo {r.numeroRecibo} ↗</Link> : <span className="pastilla">Rechazado</span>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>
    </>
  );
}

export default function Pagina(props: Props) {
  return <Suspense fallback={<Cargando />}><Cobranza {...props} /></Suspense>;
}
