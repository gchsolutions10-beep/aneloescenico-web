// Ficha resumida de un estudiante, para verla al lado de una lista (Estudiantes y Cobranza):
// datos, beca, estado de cuenta, cobrar y WhatsApp. La ficha completa sigue en /admin/estudiantes/[id].
import { and, asc, eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { db, schema } from "@/db";
import { cargosConSaldo, completarAbonos, estadoCargo, ESTADOS_ESTUDIANTE, familiaDelEstudiante, hoy, NOMBRE_ESTADO_CARGO, opcionesDeAdelanto, periodoActual } from "@/lib/escuela";
import { getTasa } from "@/lib/tasa";
import { becaDe, becaVigente, enlaceWhatsApp, fechaCorta, resumenBeca, usd } from "@/lib/util";
import { Ficha } from "./ListaFicha";
import Reparto from "./Reparto";

const dia = (f: string) => fechaCorta(new Date(`${f}T12:00:00-04:00`));
const centavos = (v: string) => Math.round(Number(v) * 100);

type Props = {
  id: number;
  /** La lista sin la ficha. */
  cerrar: string;
  /** Esta misma vista, para regresar después de cobrar. */
  volver: string;
  /** Recibo recién emitido. */
  recibo?: string;
  /** Muestra "Recordar por WhatsApp" con lo que está vencido. */
  recordar?: boolean;
};

export default async function FichaAlumno({ id, cerrar, volver, recibo, recordar }: Props) {
  const { estudiantes, niveles, cargos } = schema;
  const [fila] = await db().select({ e: estudiantes, n: niveles }).from(estudiantes).leftJoin(niveles, eq(estudiantes.nivelId, niveles.id)).where(eq(estudiantes.id, id));
  if (!fila) return <Ficha titulo="No encontrado" cerrar={cerrar}><p className="lf-vacio">Este estudiante ya no existe.</p></Ficha>;
  const { e, n } = fila;
  await completarAbonos();
  const familia = await familiaDelEstudiante(e.id);
  const [porCobrar, adelantos, alumnos, tasa] = await Promise.all([
    cargosConSaldo().where(and(inArray(cargos.estudianteId, familia), inArray(cargos.estado, ["pendiente", "por_confirmar"]))).orderBy(asc(cargos.venceEl), asc(cargos.id)),
    opcionesDeAdelanto(familia),
    db().select().from(estudiantes).where(inArray(estudiantes.id, familia)),
    getTasa().catch(() => null),
  ]);
  const nombreDe = (i: number) => { const a = alumnos.find((x) => x.id === i); return a ? `${a.nombres} ${a.apellidos}` : ""; };
  const suyos = porCobrar.filter((c) => c.estudianteId === e.id);
  const pendientes = suyos.filter((c) => c.estado === "pendiente");
  const debe = pendientes.reduce((s, c) => s + centavos(c.saldo), 0) / 100;
  const vencido = pendientes.filter((c) => c.venceEl < hoy()).reduce((s, c) => s + centavos(c.saldo), 0) / 100;
  // Para cobrar: lo pendiente del alumno y de sus hermanos, con lo suyo primero.
  const reparto = porCobrar.filter((c) => c.estado === "pendiente" && centavos(c.saldo) > 0).sort((a, b) => Number(a.estudianteId !== e.id) - Number(b.estudianteId !== e.id))
    .map((c) => ({ id: c.id, estudiante: nombreDe(c.estudianteId), concepto: c.concepto, centavos: centavos(c.saldo), detalle: `vence ${dia(c.venceEl)}${c.venceEl < hoy() ? " · En mora" : ""}`, marcado: c.estudianteId === e.id && c.venceEl < hoy() }));
  const actual = periodoActual();
  const beca = becaDe(e);
  const edad = e.fechaNacimiento ? Math.floor((Date.parse(hoy()) - Date.parse(e.fechaNacimiento)) / (365.25 * 86400_000)) : null;
  const aviso = `Hola ${e.repNombre}. Le escribimos de A-Nelo Escénico: ${e.nombres} tiene ${usd(vencido)} pendiente. Puede pagarlo desde el portal del sitio. ¡Gracias!`;

  return (
    <Ficha titulo={`${e.nombres} ${e.apellidos}`} detalle={[n?.nombre ?? "Sin nivel", edad != null ? `${edad} años` : "", e.estado === "activo" ? "" : ESTADOS_ESTUDIANTE[e.estado]].filter(Boolean).join(" · ")} cerrar={cerrar}>
      <div className="tramo">
        {recibo && <p className="nota" role="status">Pago registrado. <Link href={`/recibo/${recibo}`} target="_blank">Abrir el recibo para imprimir ↗</Link></p>}
        <div className="acciones">
          <Link className="btn sec" href={`/admin/estudiantes/${e.id}`}>Abrir la ficha completa</Link>
          {e.repTelefono && recordar && vencido > 0 && <a className="btn sec" href={enlaceWhatsApp(e.repTelefono, aviso)} target="_blank" rel="noopener">Recordar por WhatsApp</a>}
          {e.repTelefono && !(recordar && vencido > 0) && <a className="btn sec" href={enlaceWhatsApp(e.repTelefono)} target="_blank" rel="noopener">WhatsApp</a>}
        </div>
        <dl className="pares">
          <dt>Representante</dt><dd>{e.repNombre || "—"}</dd>
          <dt>Teléfono</dt><dd>{e.repTelefono || "—"}</dd>
          {e.repCorreo && <><dt>Correo</dt><dd>{e.repCorreo}</dd></>}
          <dt>Beca</dt><dd>{becaVigente(beca, actual) ? resumenBeca(beca) : "Sin beca"}</dd>
          {e.observaciones && <><dt>Observaciones</dt><dd>{e.observaciones}</dd></>}
        </dl>
      </div>
      <div className="tramo">
        <div className="renglon"><h3>Estado de cuenta</h3><span>{debe > 0 ? <>Debe <b style={{ color: vencido ? "var(--a-mal)" : undefined }}>{usd(debe)}</b></> : "Al día"}</span></div>
        {suyos.map((c) => {
          const est = estadoCargo(c);
          return (
            <div key={c.id} className="renglon">
              <span>{c.concepto}<span className="tenue"> · vence {dia(c.venceEl)}</span></span>
              <span><b>{usd(c.saldo)}</b> <span className={`pastilla ${est === "en_mora" ? "mal" : est === "por_confirmar" ? "oro" : ""}`}>{NOMBRE_ESTADO_CARGO[est]}</span></span>
            </div>
          );
        })}
      </div>
      {e.estado !== "solicitud" && (reparto.length > 0 || adelantos.length > 0) && (
        <div className="tramo">
          <h3>Cobrar en la escuela</h3>
          <Reparto key={`${e.id}-${recibo ?? ""}`} modo="cobrar" estudianteId={e.id} cargos={reparto} adelantos={adelantos} tasa={tasa?.valor ?? null} volver={volver} />
        </div>
      )}
    </Ficha>
  );
}
