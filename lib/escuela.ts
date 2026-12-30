// Reglas de la escuela: inscripciones, mensualidades, pagos y recibos.
// Igual que en la taquilla, cada cambio de estado ocurre dentro de una transacción.
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { and, desc, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { edadEn, INSCRIPCIONES_INICIAL, MAX_HERMANOS, mensajeInscrito, monto, type Inscripciones } from "./util";

const { estudiantes, cargos, reportesPago, niveles } = schema;
type Tx = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

/** Error con un mensaje pensado para mostrárselo a la persona. */
export class ErrorEscuela extends Error {}

export const ESTADOS_ESTUDIANTE: Record<string, string> = { solicitud: "Solicitud", activo: "Activo", retirado: "Retirado", egresado: "Egresado", rechazado: "No admitido" };
export const METODOS_ESCUELA: Record<string, string> = { pago_movil: "Pago Móvil", transferencia: "Transferencia", efectivo: "Efectivo", punto: "Punto de venta" };

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const n2 = (v: number) => (Math.round(v * 100) / 100).toFixed(2);

/** Fecha de hoy en Venezuela (UTC-4), como AAAA-MM-DD. */
export const hoy = () => new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);
export const periodoActual = () => hoy().slice(0, 7);
export const nombrePeriodo = (p: string) => `${MESES[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;

/** Estado que ve la gente: un cargo pendiente y vencido está "en mora". */
export function estadoCargo(c: { estado: string; venceEl: string }): "pagado" | "por_confirmar" | "en_mora" | "pendiente" | "anulado" {
  if (c.estado === "pendiente" && c.venceEl < hoy()) return "en_mora";
  return c.estado as "pagado";
}
export const NOMBRE_ESTADO_CARGO: Record<string, string> = { pagado: "Pagado", por_confirmar: "Pago por confirmar", en_mora: "En mora", pendiente: "Pendiente", anulado: "Anulado" };

function vencimiento(periodo: string, dia: number) {
  const d = Math.min(28, Math.max(1, dia));
  return `${periodo}-${String(d).padStart(2, "0")}`;
}

/** Si la mensualidad se genera cuando su fecha ya pasó (alguien que entra a mitad de mes), se dan 7 días para pagarla. */
export function venceMensualidad(periodo: string, dia: number): string {
  const normal = vencimiento(periodo, dia);
  return hoy() > normal ? new Date(Date.parse(`${hoy()}T12:00:00Z`) + 7 * 86400_000).toISOString().slice(0, 10) : normal;
}

/**
 * Crea la mensualidad del período para cada estudiante activo que aún no la tenga.
 * Se puede llamar las veces que sea: nunca duplica (restricción única por estudiante y período).
 */
export async function generarMensualidades(periodo: string, diaVencimiento: number, tx: Tx | ReturnType<typeof db> = db(), soloEstudiante?: number): Promise<number> {
  const r = await tx.execute(sql`
    INSERT INTO cargos (estudiante_id, tipo, concepto, periodo, monto_usd, vence_el)
    SELECT e.id, 'mensualidad', ${`Mensualidad ${nombrePeriodo(periodo)} · `} || n.nombre, ${periodo},
           round(n.monto_mensualidad * (100 - e.beca_pct) / 100.0, 2), ${venceMensualidad(periodo, diaVencimiento)}::date
    FROM estudiantes e JOIN niveles n ON n.id = e.nivel_id
    WHERE e.estado = 'activo' AND n.monto_mensualidad > 0 AND e.beca_pct < 100
      AND (e.fecha_ingreso IS NULL OR to_char(e.fecha_ingreso, 'YYYY-MM') <= ${periodo})
      ${soloEstudiante ? sql`AND e.id = ${soloEstudiante}` : sql``}
    ON CONFLICT (estudiante_id, tipo, periodo) DO NOTHING`);
  return r.rowCount ?? 0;
}

// ---------- Inscripciones ----------

/** Lee el interruptor directo de la base (sin caché): es lo que decide si se acepta un envío. */
export async function leerInscripciones(tx: Tx | ReturnType<typeof db> = db()): Promise<Inscripciones> {
  const [fila] = await tx.select().from(schema.configuracion).where(eq(schema.configuracion.clave, "inscripciones"));
  return { ...INSCRIPCIONES_INICIAL, ...((fila?.valor as Partial<Inscripciones>) ?? {}) };
}

export async function guardarInscripciones(d: Inscripciones): Promise<void> {
  const valor = { abierto: d.abierto, periodo: d.periodo.trim(), mesInicio: d.mesInicio.trim() };
  if (valor.periodo && !/^[\p{L}\p{N} ./-]{2,20}$/u.test(valor.periodo)) throw new ErrorEscuela('El nombre del período debe ser corto, por ejemplo "2027".');
  if (valor.mesInicio && !/^20\d\d-(0[1-9]|1[0-2])$/.test(valor.mesInicio)) throw new ErrorEscuela("Elige el mes de inicio de clases (año y mes, por ejemplo 2027-01).");
  if (valor.abierto && (!valor.periodo || !valor.mesInicio)) throw new ErrorEscuela("Para abrir las inscripciones escribe el nombre del período y el mes en que empiezan las clases.");
  await db().insert(schema.configuracion).values({ clave: "inscripciones", valor }).onConflictDoUpdate({ target: schema.configuracion.clave, set: { valor } });
}

/** Desde cuándo cuenta quien se inscribe hoy: el primer día del mes de inicio si aún no llega; si no, hoy. */
export const inicioDeClases = (i: Pick<Inscripciones, "mesInicio">) => (i.mesInicio > periodoActual() ? `${i.mesInicio}-01` : hoy());

/** Fecha con la que se calcula la edad de un solicitante. */
export const fechaDeEdad = (i: Pick<Inscripciones, "mesInicio">) => (i.mesInicio ? `${i.mesInicio}-01` : hoy());

export type DatosNino = { nombres: string; apellidos: string; fechaNacimiento: string; observaciones: string };
export type DatosSolicitud = { repNombre: string; repCedula: string; repTelefono: string; repCorreo: string; ninos: DatosNino[] };

const limpio = (t: string, max = 80) => t.replace(/\s+/g, " ").trim().slice(0, max);
const sinAcentos = (t: string) => limpio(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Teléfono venezolano (0412…) o internacional con +. Devuelve null si no sirve para WhatsApp. */
export function telefonoValido(t: string): string | null {
  if (!/^\s*\+?[\d\s().-]+$/.test(t)) return null;
  const n = t.replace(/\D/g, "");
  if (t.trim().startsWith("+")) return n.length >= 10 && n.length <= 15 ? `+${n}` : null;
  if (/^0[24]\d{9}$/.test(n)) return n;
  if (/^[24]\d{9}$/.test(n)) return `0${n}`;
  if (/^58[24]\d{9}$/.test(n)) return `+${n}`;
  return null;
}

/** Revisa y normaliza lo que se escribió en el formulario público. */
export function validarSolicitud(d: DatosSolicitud): DatosSolicitud {
  const mal = (m: string): never => { throw new ErrorEscuela(m); };
  const repNombre = limpio(d.repNombre);
  const repCedula = limpio(d.repCedula, 20);
  const repCorreo = d.repCorreo.trim().toLowerCase().slice(0, 120);
  if (repNombre.length < 3) mal("Escribe tu nombre y apellido.");
  if (repCedula.replace(/\D/g, "").length < 5) mal("Escribe tu número de cédula.");
  const repTelefono = telefonoValido(d.repTelefono) ?? mal("Revisa tu WhatsApp: escribe el número completo, por ejemplo 0412 1234567 (o con + y el código de otro país).");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(repCorreo)) mal("Revisa tu correo: será tu usuario para entrar al portal.");
  if (d.ninos.length === 0) mal("Agrega al menos un niño o joven.");
  if (d.ninos.length > MAX_HERMANOS) mal(`Puedes enviar hasta ${MAX_HERMANOS} a la vez.`);
  const ninos = d.ninos.map((n, i) => {
    const quien = d.ninos.length > 1 ? ` (niño ${i + 1})` : "";
    const nombres = limpio(n.nombres), apellidos = limpio(n.apellidos);
    if (nombres.length < 2 || apellidos.length < 2) mal(`Escribe los nombres y apellidos${quien}.`);
    const f = n.fechaNacimiento;
    const t = /^\d{4}-\d{2}-\d{2}$/.test(f) ? Date.parse(`${f}T12:00:00Z`) : Number.NaN;
    if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== f) mal(`Indica la fecha de nacimiento${quien}.`);
    if (f > hoy()) mal(`La fecha de nacimiento no puede ser futura${quien}.`);
    const edad = edadEn(f, hoy());
    if (edad < 2 || edad > 25) mal(`Revisa la fecha de nacimiento${quien}: saldría con ${edad} ${edad === 1 ? "año" : "años"}.`);
    return { nombres, apellidos, fechaNacimiento: f, observaciones: n.observaciones.trim().slice(0, 1000) };
  });
  return { repNombre, repCedula, repTelefono, repCorreo, ninos };
}

/**
 * Guarda la solicitud de uno o varios hermanos, todo o nada. No repite a quien ya tiene una solicitud
 * pendiente o está activo con el mismo correo, nombre y fecha de nacimiento, ni aunque lleguen dos envíos a la vez.
 * `representanteId` solo se pasa cuando el representante envía desde su portal.
 */
export async function enviarSolicitud(datos: DatosSolicitud, representanteId: number | null = null): Promise<{ creadas: number; repetidas: number }> {
  if (!(await leerInscripciones()).abierto) throw new ErrorEscuela("Las inscripciones están cerradas en este momento. Escríbenos y te avisamos cuando abran.");
  const d = validarSolicitud(datos);
  return db().transaction(async (tx) => {
    // Los envíos del mismo correo hacen fila: así la revisión de repetidos es confiable.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(4202, hashtext(${d.repCorreo}))`);
    const ya = (await tx.execute<{ nombres: string; apellidos: string; fecha: string | null }>(sql`
      SELECT nombres, apellidos, fecha_nacimiento::text AS fecha FROM estudiantes
      WHERE estado IN ('solicitud', 'activo')
        AND (lower(rep_correo) = ${d.repCorreo} OR representante_id IN (SELECT id FROM usuarios WHERE correo = ${d.repCorreo}))`)).rows;
    const clave = (n: { nombres: string; apellidos: string }, f: string | null) => `${sinAcentos(`${n.nombres} ${n.apellidos}`)}|${f}`;
    const vistos = new Set(ya.map((x) => clave(x, x.fecha)));
    const nuevos = d.ninos.filter((n) => {
      const k = clave(n, n.fechaNacimiento);
      if (vistos.has(k)) return false;
      vistos.add(k);
      return true;
    });
    if (nuevos.length) {
      await tx.insert(estudiantes).values(nuevos.map((n) => ({ ...n, representanteId, repNombre: d.repNombre, repCedula: d.repCedula, repTelefono: d.repTelefono, repCorreo: d.repCorreo })));
    }
    return { creadas: nuevos.length, repetidas: d.ninos.length - nuevos.length };
  });
}

// ---------- Cuenta del representante y enlace para crear la clave ----------

/** Cuenta creada al aprobar, todavía sin clave: con este valor ninguna clave sirve para entrar. */
export const SIN_CLAVE = "sin-clave";
export const DIAS_ENLACE = 7;
// El prefijo separa estos enlaces de los de "Olvidé mi clave", que duran una hora.
const hashInvitacion = (t: string) => `inv:${createHash("sha256").update(t).digest("hex")}`;

/** Crea la cuenta del representante por su correo, o vincula la que ya tenga. */
async function vincularRepresentante(tx: Tx, e: typeof estudiantes.$inferSelect): Promise<void> {
  const correo = e.repCorreo.trim().toLowerCase();
  if (e.representanteId || !/^\S+@\S+\.\S+$/.test(correo)) return;
  const { usuarios } = schema;
  await tx.insert(usuarios).values({ nombre: e.repNombre || "Representante", correo, telefono: e.repTelefono, cedula: e.repCedula, claveHash: SIN_CLAVE, rol: "representante" }).onConflictDoNothing();
  const [u] = await tx.select().from(usuarios).where(eq(usuarios.correo, correo));
  if (u.rol !== "representante") throw new ErrorEscuela(`El correo ${correo} es de alguien del equipo. Cámbialo en la ficha del estudiante y vuelve a intentar.`);
  await tx.update(estudiantes).set({ representanteId: u.id }).where(eq(estudiantes.id, e.id));
}

/** Mensaje de WhatsApp para el representante. Genera un enlace nuevo si todavía no tiene clave. */
export async function avisoInscripcion(estudianteId: number, base: string): Promise<{ telefono: string; texto: string }> {
  const [e] = await db().select().from(estudiantes).where(eq(estudiantes.id, estudianteId));
  if (!e || e.estado !== "activo") throw new ErrorEscuela("Solo se avisa de estudiantes activos.");
  const { usuarios, tokensClave } = schema;
  const [[n], [u], [cargo], cfg] = await Promise.all([
    e.nivelId ? db().select().from(niveles).where(eq(niveles.id, e.nivelId)) : [],
    e.representanteId ? db().select().from(usuarios).where(eq(usuarios.id, e.representanteId)) : [],
    db().select().from(cargos).where(and(eq(cargos.estudianteId, e.id), eq(cargos.tipo, "inscripcion"), ne(cargos.estado, "anulado"))).orderBy(desc(cargos.id)).limit(1),
    leerInscripciones(),
  ]);
  let enlaceClave: string | null = null;
  if (u && u.rol === "representante" && u.claveHash === SIN_CLAVE) {
    const token = randomBytes(32).toString("hex");
    await db().insert(tokensClave).values({ usuarioId: u.id, tokenHash: hashInvitacion(token), venceEl: new Date(Date.now() + DIAS_ENLACE * 86400_000) });
    // Va después de # para que no quede en los registros del servidor.
    enlaceClave = `${base}/ingresar/crear-clave#${token}`;
  }
  const vigente = cargo && (!e.periodoInscripcion || cargo.periodo === e.periodoInscripcion) ? cargo : null;
  const texto = mensajeInscrito({
    representante: e.repNombre, alumno: `${e.nombres} ${e.apellidos}`, periodo: e.periodoInscripcion,
    grupo: n?.nombre ?? "", horario: n?.horario ?? "",
    monto: monto(vigente?.montoUsd ?? null), pagada: vigente?.estado === "pagado",
    mesInicio: cfg.mesInicio > periodoActual() ? cfg.mesInicio : "",
    correo: u?.correo ?? "", enlaceClave, dias: DIAS_ENLACE, ingresar: u && !enlaceClave ? `${base}/ingresar` : null,
  });
  return { telefono: e.repTelefono, texto };
}

/** El representante crea su clave con el enlace. Sirve una sola vez y solo si todavía no tiene clave. */
export async function crearClaveConEnlace(token: string, clave: string) {
  if (clave.length < 8) throw new ErrorEscuela("La clave debe tener al menos 8 caracteres.");
  const claveHash = await bcrypt.hash(clave, 12);
  const { usuarios, tokensClave } = schema;
  const vencido = "Este enlace ya se usó o venció. Si ya creaste tu clave, entra por Ingresar; si no, pide otro a la escuela por WhatsApp.";
  return db().transaction(async (tx) => {
    const [t] = await tx.update(tokensClave).set({ usadoEl: new Date() })
      .where(and(eq(tokensClave.tokenHash, hashInvitacion(token)), isNull(tokensClave.usadoEl), gt(tokensClave.venceEl, new Date()))).returning();
    if (!t) throw new ErrorEscuela(vencido);
    const [u] = await tx.update(usuarios).set({ claveHash, intentosFallidos: 0, bloqueadoHasta: null })
      .where(and(eq(usuarios.id, t.usuarioId), eq(usuarios.rol, "representante"), eq(usuarios.activo, true), eq(usuarios.claveHash, SIN_CLAVE))).returning();
    if (!u) throw new ErrorEscuela(vencido);
    return u;
  });
}

// ---------- Aprobar y renovar ----------

async function cargoInscripcion(tx: Tx, estudianteId: number, n: typeof niveles.$inferSelect | undefined, periodo: string, venceEl: string) {
  if (!n?.montoInscripcion || Number(n.montoInscripcion) <= 0) return;
  await tx.insert(cargos).values({
    estudianteId, tipo: "inscripcion", concepto: `Inscripción${periodo ? ` ${periodo}` : ""} · ${n.nombre}`,
    periodo: periodo || hoy().slice(0, 4), montoUsd: n.montoInscripcion, venceEl,
  }).onConflictDoNothing();
}

/**
 * Admite una solicitud en el grupo elegido: el estudiante queda activo, con su cargo de inscripción y la cuenta
 * del representante. La primera mensualidad es la del mes en que empiezan las clases (la genera el cron si es futuro).
 */
export async function aprobarInscripcion(estudianteId: number, diaVencimiento: number, nivelElegido?: number) {
  await db().transaction(async (tx) => {
    const [e] = await tx.select().from(estudiantes).where(eq(estudiantes.id, estudianteId)).for("update");
    if (!e || e.estado !== "solicitud") throw new ErrorEscuela("Esta solicitud ya fue atendida.");
    const nivelId = nivelElegido || e.nivelId;
    const [n] = nivelId ? await tx.select().from(niveles).where(eq(niveles.id, nivelId)) : [];
    if (!n) throw new ErrorEscuela("Elige el grupo antes de aprobar.");
    const cfg = await leerInscripciones(tx);
    const inicio = inicioDeClases(cfg);
    await tx.update(estudiantes).set({ estado: "activo", nivelId: n.id, fechaIngreso: inicio, periodoInscripcion: cfg.periodo }).where(eq(estudiantes.id, e.id));
    await vincularRepresentante(tx, e);
    await cargoInscripcion(tx, e.id, n, cfg.periodo, hoy());
    if (inicio <= hoy()) await generarMensualidades(periodoActual(), diaVencimiento, tx, e.id);
  });
}

/** Renueva a un alumno (o a uno retirado que regresa) para el período configurado. No toca sus pagos anteriores. */
export async function renovarEstudiante(estudianteId: number, nivelId: number, diaVencimiento: number) {
  await db().transaction(async (tx) => {
    const cfg = await leerInscripciones(tx);
    if (!cfg.periodo) throw new ErrorEscuela("Primero escribe el nombre del período en Inscripciones.");
    const [e] = await tx.select().from(estudiantes).where(eq(estudiantes.id, estudianteId)).for("update");
    if (!e || (e.estado !== "activo" && e.estado !== "retirado")) throw new ErrorEscuela("Solo se renueva a alumnos activos o retirados.");
    const [previo] = await tx.select({ id: cargos.id }).from(cargos)
      .where(and(eq(cargos.estudianteId, e.id), eq(cargos.tipo, "inscripcion"), eq(cargos.periodo, cfg.periodo), ne(cargos.estado, "anulado"))).limit(1);
    if (e.periodoInscripcion === cfg.periodo || (previo && e.estado === "activo")) throw new ErrorEscuela(`${e.nombres} ya está inscrito en el período ${cfg.periodo}.`);
    const [n] = await tx.select().from(niveles).where(eq(niveles.id, nivelId || e.nivelId || 0));
    if (!n) throw new ErrorEscuela("Elige el grupo antes de renovar.");
    const inicio = inicioDeClases(cfg);
    // Al que regresa no se le cobran los meses antes de que empiecen las clases.
    const regresa = e.estado === "retirado";
    await tx.update(estudiantes).set({
      estado: "activo", nivelId: n.id, periodoInscripcion: cfg.periodo,
      ...(regresa && (inicio > hoy() || !e.fechaIngreso) ? { fechaIngreso: inicio } : {}),
    }).where(eq(estudiantes.id, e.id));
    await vincularRepresentante(tx, e);
    // Siete días para pagar: renovar a todos a la vez no debe dejarlos en mora al día siguiente.
    await cargoInscripcion(tx, e.id, n, cfg.periodo, new Date(Date.parse(`${hoy()}T12:00:00Z`) + 7 * 86400_000).toISOString().slice(0, 10));
    if (regresa && inicio <= hoy()) await generarMensualidades(periodoActual(), diaVencimiento, tx, e.id);
  });
}

export async function rechazarInscripcion(estudianteId: number, motivo: string) {
  await db().update(estudiantes).set({ estado: "rechazado", notas: motivo }).where(and(eq(estudiantes.id, estudianteId), eq(estudiantes.estado, "solicitud")));
}

export type PagoEscuela = {
  usuarioId: number; cargoIds: number[]; metodo: string; referencia: string; capturaUrl: string | null; tasa: number | null;
  /** true cuando lo registra el equipo: puede cobrar cualquier cargo y usar efectivo o punto. */
  esEquipo: boolean;
};

/** Registra un pago que cubre uno o más cargos. Devuelve el id del reporte. */
export async function reportarPagoEscuela(p: PagoEscuela): Promise<number> {
  const ids = [...new Set(p.cargoIds.filter((n) => Number.isInteger(n) && n > 0))];
  if (ids.length === 0) throw new ErrorEscuela("Marca al menos un cargo para pagar.");
  const permitidos = p.esEquipo ? ["pago_movil", "transferencia", "efectivo", "punto"] : ["pago_movil", "transferencia"];
  if (!permitidos.includes(p.metodo)) throw new ErrorEscuela("Elige un método de pago.");
  const conReferencia = p.metodo === "pago_movil" || p.metodo === "transferencia";
  const ref = p.referencia.replace(/\s/g, "");
  if (conReferencia && !/^\d{4,20}$/.test(ref)) throw new ErrorEscuela("Escribe el número de referencia del pago (solo dígitos, al menos los últimos 4).");

  return db().transaction(async (tx) => {
    const filas = await tx.select({ c: cargos, e: estudiantes }).from(cargos).innerJoin(estudiantes, eq(cargos.estudianteId, estudiantes.id))
      .where(and(inArray(cargos.id, ids), eq(cargos.estado, "pendiente"))).for("update", { of: cargos });
    if (filas.length !== ids.length) throw new ErrorEscuela("Alguno de los cargos ya fue pagado o reportado. Actualiza la página.");
    if (!p.esEquipo && filas.some((f) => f.e.representanteId !== p.usuarioId)) throw new ErrorEscuela("Solo puedes pagar los cargos de tus estudiantes.");
    if (conReferencia) {
      const [repetida] = await tx.select({ id: reportesPago.id }).from(reportesPago).where(and(eq(reportesPago.referencia, ref), eq(reportesPago.metodo, p.metodo), inArray(reportesPago.estado, ["reportado", "confirmado"]))).limit(1);
      if (repetida) throw new ErrorEscuela("Esa referencia ya fue reportada en otro pago. Revisa el número.");
    }
    const total = filas.reduce((s, f) => s + Number(f.c.montoUsd), 0);
    const [r] = await tx.insert(reportesPago).values({
      usuarioId: p.usuarioId, metodo: p.metodo, referencia: conReferencia ? ref : "", montoUsd: n2(total),
      tasa: p.tasa ? p.tasa.toFixed(4) : null, montoBs: p.tasa ? n2(total * p.tasa) : null, capturaUrl: p.capturaUrl,
      detalle: filas.map((f) => ({ estudiante: `${f.e.nombres} ${f.e.apellidos}`, concepto: f.c.concepto, monto: Number(f.c.montoUsd) })),
    }).returning();
    await tx.update(cargos).set({ estado: "por_confirmar", reporteId: r.id }).where(inArray(cargos.id, ids));
    // Lo que cobra el equipo en persona no necesita una segunda revisión.
    if (p.esEquipo) await confirmar(tx, r.id, p.usuarioId);
    return r.id;
  });
}

async function confirmar(tx: Tx, reporteId: number, usuarioId: number) {
  const [r] = await tx.select().from(reportesPago).where(eq(reportesPago.id, reporteId)).for("update");
  if (!r || r.estado !== "reportado") throw new ErrorEscuela("Este pago ya fue atendido.");
  // El número de recibo sale de una secuencia: correlativo y sin repetidos aunque se confirmen dos a la vez.
  await tx.execute(sql`UPDATE reportes_pago SET estado = 'confirmado', revisado_por = ${usuarioId}, confirmado_el = now(), numero_recibo = nextval('recibos_seq') WHERE id = ${reporteId}`);
  await tx.update(cargos).set({ estado: "pagado" }).where(eq(cargos.reporteId, reporteId));
}

/** El equipo verificó el pago: los cargos quedan pagados y se emite el recibo. */
export async function confirmarReporte(reporteId: number, usuarioId: number) {
  await db().transaction((tx) => confirmar(tx, reporteId, usuarioId));
}

/** El pago no llegó: los cargos vuelven a estar pendientes. */
export async function rechazarReporte(reporteId: number, usuarioId: number, nota: string) {
  await db().transaction(async (tx) => {
    const [r] = await tx.select().from(reportesPago).where(eq(reportesPago.id, reporteId)).for("update");
    if (!r || r.estado !== "reportado") throw new ErrorEscuela("Este pago ya fue atendido.");
    await tx.update(reportesPago).set({ estado: "rechazado", revisadoPor: usuarioId, nota: nota || "No pudimos verificar el pago" }).where(eq(reportesPago.id, reporteId));
    await tx.update(cargos).set({ estado: "pendiente", reporteId: null }).where(eq(cargos.reporteId, reporteId));
  });
}

export async function anularCargo(cargoId: number) {
  const r = await db().update(cargos).set({ estado: "anulado" }).where(and(eq(cargos.id, cargoId), eq(cargos.estado, "pendiente"))).returning({ id: cargos.id });
  if (r.length === 0) throw new ErrorEscuela("Solo se puede anular un cargo pendiente.");
}

/** Cargos que necesitan aviso por correo. Marca cada uno para no avisar dos veces. */
export async function cargosPorAvisar(diasAntes = 3) {
  const base = () => db().select({ c: cargos, e: estudiantes, correoCuenta: schema.usuarios.correo }).from(cargos)
    .innerJoin(estudiantes, eq(cargos.estudianteId, estudiantes.id)).leftJoin(schema.usuarios, eq(estudiantes.representanteId, schema.usuarios.id));
  const porVencer = await base().where(sql`${cargos.estado} = 'pendiente' AND ${cargos.recordadoEl} IS NULL AND ${cargos.venceEl} >= ${hoy()}::date AND ${cargos.venceEl} <= ${hoy()}::date + ${diasAntes}::int`);
  const enMora = await base().where(sql`${cargos.estado} = 'pendiente' AND ${cargos.moraAvisadaEl} IS NULL AND ${cargos.venceEl} < ${hoy()}::date`);
  return { porVencer, enMora };
}

// ---------- Borrar un estudiante ----------

export type ResumenBorrado = {
  cargosPendientes: number; cargosPagados: number;
  /** Pagos que solo cubren cargos de este estudiante: se borran con él. */
  pagosPropios: number; montoPropio: number; recibos: number[];
  /** Pagos que también cubren a otro estudiante (hermanos): se conservan. */
  pagosCompartidos: number;
  tieneFicha: boolean; obras: number;
  cuenta: { id: number; correo: string; otrosEstudiantes: number } | null;
};

async function pagosDe(tx: Tx | ReturnType<typeof db>, estudianteId: number) {
  return (await tx.execute<{ id: number; estado: string; monto: string; recibo: number | null; captura: string | null; compartido: boolean }>(sql`
    SELECT r.id, r.estado, r.monto_usd AS monto, r.numero_recibo AS recibo, r.captura_url AS captura,
           EXISTS (SELECT 1 FROM cargos c2 WHERE c2.reporte_id = r.id AND c2.estudiante_id <> ${estudianteId}) AS compartido
    FROM reportes_pago r WHERE r.id IN (SELECT reporte_id FROM cargos WHERE estudiante_id = ${estudianteId} AND reporte_id IS NOT NULL)`)).rows;
}

export async function resumenBorrado(estudianteId: number): Promise<ResumenBorrado | null> {
  const [e] = await db().select().from(estudiantes).where(eq(estudiantes.id, estudianteId));
  if (!e) return null;
  const [cs, ps, ficha, obras, cuenta] = await Promise.all([
    db().select({ estado: cargos.estado }).from(cargos).where(eq(cargos.estudianteId, estudianteId)),
    pagosDe(db(), estudianteId),
    db().select({ id: schema.fichasArtista.id }).from(schema.fichasArtista).where(eq(schema.fichasArtista.estudianteId, estudianteId)),
    db().select({ id: schema.elenco.id }).from(schema.elenco).where(eq(schema.elenco.estudianteId, estudianteId)),
    e.representanteId ? db().execute<{ id: number; correo: string; otros: number }>(sql`
      SELECT u.id, u.correo, (SELECT count(*)::int FROM estudiantes x WHERE x.representante_id = u.id AND x.id <> ${estudianteId}) AS otros
      FROM usuarios u WHERE u.id = ${e.representanteId} AND u.rol = 'representante'`).then((r) => r.rows[0]) : undefined,
  ]);
  const propios = ps.filter((p) => !p.compartido);
  return {
    cargosPendientes: cs.filter((c) => c.estado === "pendiente" || c.estado === "por_confirmar").length,
    cargosPagados: cs.filter((c) => c.estado === "pagado").length,
    pagosPropios: propios.length,
    montoPropio: propios.filter((p) => p.estado === "confirmado").reduce((s, p) => s + Number(p.monto), 0),
    recibos: propios.map((p) => p.recibo).filter((n): n is number => n != null).sort((a, b) => a - b),
    pagosCompartidos: ps.length - propios.length,
    tieneFicha: ficha.length > 0, obras: obras.length,
    cuenta: cuenta ? { id: cuenta.id, correo: cuenta.correo, otrosEstudiantes: cuenta.otros } : null,
  };
}

/**
 * Borra un estudiante con sus cargos, sus pagos propios (y sus recibos) y su ficha de Protagonista.
 * Los pagos que también cubren a un hermano se conservan. En los elencos se mantiene el nombre del
 * actor, pero deja de enlazar a la ficha. Con `borrarCuenta`, también se borra la cuenta del
 * representante si no tiene otros estudiantes. Devuelve las imágenes que quedaron sueltas.
 */
export async function eliminarEstudiante(estudianteId: number, borrarCuenta: boolean): Promise<string[]> {
  return db().transaction(async (tx) => {
    const [e] = await tx.select().from(estudiantes).where(eq(estudiantes.id, estudianteId)).for("update");
    if (!e) return [];
    const propios = (await pagosDe(tx, estudianteId)).filter((p) => !p.compartido);
    const [ficha] = await tx.select().from(schema.fichasArtista).where(eq(schema.fichasArtista.estudianteId, estudianteId));
    const archivos = [...propios.map((p) => p.captura), ficha?.fotoUrl, ...(ficha?.galeria ?? [])];

    await tx.update(schema.elenco).set({ estudianteId: null }).where(eq(schema.elenco.estudianteId, estudianteId));
    if (propios.length) await tx.delete(reportesPago).where(inArray(reportesPago.id, propios.map((p) => p.id)));
    await tx.delete(estudiantes).where(eq(estudiantes.id, estudianteId)); // arrastra cargos y ficha

    if (borrarCuenta && e.representanteId) {
      const [{ otros }] = (await tx.execute<{ otros: number }>(sql`SELECT count(*)::int AS otros FROM estudiantes WHERE representante_id = ${e.representanteId}`)).rows;
      const [u] = await tx.select().from(schema.usuarios).where(eq(schema.usuarios.id, e.representanteId));
      if (otros === 0 && u?.rol === "representante") {
        // Sus pagos rechazados ya no apuntan a ningún cargo; se van con la cuenta.
        const rechazados = await tx.delete(reportesPago).where(and(eq(reportesPago.usuarioId, u.id), eq(reportesPago.estado, "rechazado"))).returning({ captura: reportesPago.capturaUrl });
        archivos.push(...rechazados.map((r) => r.captura));
        await tx.delete(schema.usuarios).where(eq(schema.usuarios.id, u.id));
      }
    }
    return archivos.filter((u): u is string => Boolean(u));
  });
}
