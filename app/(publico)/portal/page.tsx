import { and, desc, eq, inArray, or } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PagarCargos } from "@/components/Portal";
import { db, schema } from "@/db";
import { salir } from "@/lib/acciones";
import { autorizarFicha } from "@/lib/acciones-protagonistas";
import { getConfig } from "@/lib/datos";
import { abonosDe, cargosConSaldo, completarAbonos, esBecado, estadoCargo, ESTADOS_ESTUDIANTE, generarMensualidades, METODOS_ESCUELA, NOMBRE_ESTADO_CARGO, periodoActual } from "@/lib/escuela";
import { exigirRepresentante } from "@/lib/sesion";
import { getTasa } from "@/lib/tasa";
import { becaDe, etiquetaBeca, fechaCorta, usd } from "@/lib/util";

export const metadata: Metadata = { title: "Portal de representantes", robots: { index: false } };
type Props = { searchParams: Promise<Record<string, string>> };

const dia = (f: string) => fechaCorta(new Date(`${f}T12:00:00-04:00`));
const CLASE: Record<string, string> = { pagado: "ok", en_mora: "alerta", por_confirmar: "espera", activo: "ok", solicitud: "espera", confirmado: "ok", rechazado: "alerta", reportado: "espera" };

async function Portal({ searchParams }: Props) {
  const s = await exigirRepresentante();
  const [{ cobros, inscripciones }, q] = await Promise.all([getConfig(), searchParams]);
  // Al entrar se asegura que la mensualidad del mes ya exista.
  await generarMensualidades(periodoActual(), cobros.diaVencimiento);
  await completarAbonos();
  const { estudiantes, cargos, niveles, reportesPago } = schema;
  const mios = await db().select({ e: estudiantes, nivel: niveles.nombre }).from(estudiantes).leftJoin(niveles, eq(estudiantes.nivelId, niveles.id)).where(eq(estudiantes.representanteId, s.id)).orderBy(estudiantes.id);
  const ids = mios.map((m) => m.e.id);
  const [fichas, susCargos, tasa] = await Promise.all([
    ids.length ? db().select().from(schema.fichasArtista).where(inArray(schema.fichasArtista.estudianteId, ids)) : [],
    ids.length ? cargosConSaldo().where(and(inArray(cargos.estudianteId, ids), inArray(cargos.estado, ["pendiente", "por_confirmar", "pagado"]))).orderBy(cargos.venceEl) : [],
    getTasa(),
  ]);
  const recibos = await abonosDe(susCargos.map((c) => c.id));
  // Sus reportes, y los cobros hechos en la escuela que se abonaron a sus estudiantes.
  const pagos = await db().select().from(reportesPago)
    .where(or(eq(reportesPago.usuarioId, s.id), recibos.length ? inArray(reportesPago.id, recibos.map((r) => r.reporteId)) : undefined))
    .orderBy(desc(reportesPago.id)).limit(24);
  const nombre = (id: number) => { const m = mios.find((x) => x.e.id === id)!.e; return `${m.nombres} ${m.apellidos}`; };
  const pendientes = susCargos.filter((c) => c.estado === "pendiente");

  return (
    <div className="formulario">
      <div className="cabecera-seccion" style={{ marginBottom: 0 }}>
        <div><span className="ceja">Portal de representantes</span><h1>Hola, {s.nombre.split(" ")[0]}</h1></div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}><Link href="/cuenta">Cambiar mi clave</Link><form action={salir}><button className="boton sec">Salir</button></form></div>
      </div>
      {q.solicitud && <p className="aviso" role="status">Recibimos la solicitud de inscripción. La escuela la revisará y aquí verás la respuesta.</p>}
      {q.reportado && <p className="aviso" role="status">Recibimos tu reporte de pago. Lo verificaremos y aquí aparecerá tu recibo.</p>}

      <div className="caja">
        <div className="cabecera-seccion" style={{ marginBottom: 0 }}><h2>Mis estudiantes</h2>{inscripciones.abierto && <Link href="/portal/inscribir">Inscribir a otro estudiante →</Link>}</div>
        {mios.length === 0 ? <p className="tenue" style={{ margin: 0 }}>Aún no tienes estudiantes. {inscripciones.abierto ? <Link href="/portal/inscribir">Inscribe a tu primer estudiante</Link> : "Las inscripciones están cerradas en este momento"}.</p> : (
          <div className="desliza"><table className="tabla-simple"><tbody>
            {mios.map(({ e, nivel }) => (
              <tr key={e.id}>
                <td><b>{e.nombres} {e.apellidos}</b><br /><span className="tenue">{nivel ? `Nivel ${nivel}` : "Grupo por confirmar"}{etiquetaBeca(becaDe(e), periodoActual()) ? ` · ${etiquetaBeca(becaDe(e), periodoActual())}` : ""}</span></td>
                <td><span className={`etiqueta ${CLASE[e.estado] ?? ""}`}>{e.estado === "solicitud" ? "Solicitud en revisión" : ESTADOS_ESTUDIANTE[e.estado]}</span></td>
              </tr>
            ))}
          </tbody></table></div>
        )}
      </div>

      {pendientes.length > 0 && (
        <div className="caja">
          <h2>Por pagar</h2>
          <PagarCargos tasa={tasa?.valor ?? null} cobros={cobros} cargos={pendientes.map((c) => ({ id: c.id, estudiante: nombre(c.estudianteId), concepto: c.concepto, monto: Number(c.saldo), total: Number(c.montoUsd), beca: Number(c.becaUsd), abonado: Number(c.abonado), descuento: Number(c.perdonadoUsd), vence: dia(c.venceEl), enMora: estadoCargo(c) === "en_mora" }))} />
        </div>
      )}
      {mios.some((m) => m.e.estado === "activo") && pendientes.length === 0 && <p className="aviso">Estás al día: no tienes pagos pendientes.</p>}

      {susCargos.length > 0 && (
        <div className="caja">
          <h2>Estado de cuenta</h2>
          <div className="desliza"><table className="tabla-simple">
            <thead><tr><th>Concepto</th><th>Monto</th><th>Estado</th></tr></thead>
            <tbody>
              {[...susCargos].reverse().map((c) => {
                const est = estadoCargo(c);
                const suyos = recibos.filter((r) => r.cargoId === c.id);
                const abonado = Number(c.abonado), descuento = Number(c.perdonadoUsd), falta = Number(c.saldo);
                const soloDescuento = c.estado === "pagado" && abonado === 0 && descuento > 0;
                const beca = Number(c.becaUsd), neto = Math.round((Number(c.montoUsd) - beca) * 100) / 100;
                return (
                  <tr key={c.id}>
                    <td>{c.concepto}<br /><span className="tenue">{nombre(c.estudianteId)} · vence {dia(c.venceEl)}</span></td>
                    <td>
                      {usd(c.montoUsd)}
                      {beca > 0 && <><br /><span className="tenue">Beca −{usd(beca)}</span></>}
                      {abonado > 0 && abonado < neto && <><br /><span className="tenue">Abonado {usd(abonado)}</span></>}
                      {descuento > 0 && <><br /><span className="tenue">Descuento de la escuela {usd(descuento)}</span></>}
                      {falta > 0 && falta < Number(c.montoUsd) && <><br /><b>Falta {usd(falta)}</b></>}
                    </td>
                    <td>
                      <span className={`etiqueta ${soloDescuento || esBecado(c) ? "ok" : CLASE[est] ?? ""}`}>{esBecado(c) ? "Becado" : soloDescuento ? "Sin deuda" : NOMBRE_ESTADO_CARGO[est]}</span>
                      {suyos.map((r) => <span key={r.reporteId}><br /><Link href={`/recibo/${r.reporteId}`}>Recibo N.º {r.recibo}{suyos.length > 1 ? ` · ${usd(r.monto)}` : ""}</Link></span>)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        </div>
      )}

      {mios.some((m) => m.e.estado === "activo") && (
        <div className="caja" id="protagonistas">
          <h2>Ficha de Protagonista</h2>
          <p className="tenue" style={{ margin: 0 }}>La escuela puede publicar en el sitio una ficha artística de cada estudiante: su nombre de pila, una foto y las obras en las que ha participado. Nunca se publican apellidos, fecha de nacimiento ni datos de contacto. Solo se muestra si tú la autorizas, y puedes retirar la autorización cuando quieras.</p>
          <div className="desliza"><table className="tabla-simple"><tbody>
            {mios.filter((m) => m.e.estado === "activo").map(({ e }) => { const f = fichas.find((x) => x.estudianteId === e.id); const ok = Boolean(f?.autorizadaEl); return (
              <tr key={e.id}>
                <td><b>{e.nombres}</b><br /><span className={`etiqueta ${ok ? "ok" : ""}`}>{ok ? (f!.publicada ? "Autorizada y publicada" : "Autorizada") : "Sin autorizar"}</span></td>
                <td style={{ textAlign: "right" }}>
                  <form action={autorizarFicha}><input type="hidden" name="estudianteId" value={e.id} /><button className="boton sec" name="accion" value={ok ? "retirar" : "autorizar"}>{ok ? "Retirar autorización" : "Autorizo publicarla"}</button></form>
                </td>
              </tr>
            ); })}
          </tbody></table></div>
        </div>
      )}

      {pagos.length > 0 && (
        <div className="caja">
          <h2>Mis pagos y recibos</h2>
          <div className="desliza"><table className="tabla-simple">
            <thead><tr><th>Fecha</th><th>Pago</th><th>Monto</th><th>Estado</th></tr></thead>
            <tbody>
              {pagos.map((p) => (
                <tr key={p.id}>
                  <td>{fechaCorta(p.creadoEl)}</td>
                  <td>{METODOS_ESCUELA[p.metodo]}{p.referencia ? ` · ref. ${p.referencia}` : ""}<br /><span className="tenue">{p.detalle.map((d) => `${d.abono ? "Abono a " : ""}${d.concepto}`).join(", ")}</span></td>
                  <td>{usd(p.montoUsd)}</td>
                  <td>{p.estado === "confirmado" ? <Link href={`/recibo/${p.id}`}>Ver recibo N.º {p.numeroRecibo}</Link> : <span className={`etiqueta ${CLASE[p.estado]}`}>{p.estado === "reportado" ? "Verificando" : `Rechazado: ${p.nota}`}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
      )}
    </div>
  );
}

export default function Pagina(props: Props) {
  return (
    <section className="seccion"><div className="contenedor" style={{ maxWidth: 900 }}>
      <Suspense fallback={<p className="tenue">Cargando tu portal…</p>}><Portal {...props} /></Suspense>
    </div></section>
  );
}
