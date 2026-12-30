// Reglas de la escuela: inscripciones, mensualidades, pagos y recibos.
// Igual que en la taquilla, cada cambio de estado ocurre dentro de una transacción.
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { and, desc, eq, getTableColumns, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { type Beca, becaCentavos, becaCubreInscripcion, becaCubreMes, becaDe, becaVigente, edadEn, INSCRIPCIONES_INICIAL, MAX_HERMANOS, mensajeInscrito, mesesPrimeraMensualidad, sumarMeses, type Inscripciones, resumenBeca, usd } from "./util";

const { estudiantes, cargos, reportesPago, niveles, abonos } = schema;
type Tx = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

/** Error con un mensaje pensado para mostrárselo a la persona. */
export class ErrorEscuela extends Error {}

export const ESTADOS_ESTUDIANTE: Record<string, string> = { solicitud: "Solicitud", activo: "Activo", retirado: "Retirado", egresado: "Egresado", rechazado: "No admitido" };
export const METODOS_ESCUELA: Record<string, string> = { pago_movil: "Pago Móvil", transferencia: "Transferencia", efectivo: "Efectivo", punto: "Punto de venta" };

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const n2 = (v: number) => (Math.round(v * 100) / 100).toFixed(2);
// El dinero se calcula en centavos enteros para no arrastrar errores de redondeo.
const aCentavos = (v: string | number) => Math.round(Number(v) * 100);
const deCentavos = (c: number) => (c / 100).toFixed(2);
const enDolares = (c: number) => usd(c / 100);
const masDias = (fecha: string, dias: number) => new Date(Date.parse(`${fecha}T12:00:00Z`) + dias * 86400_000).toISOString().slice(0, 10);

// ---------- Saldo de un cargo ----------
// Saldo = monto − beca − perdonado − abonos confirmados. Toda pantalla y reporte usa estos dos fragmentos.
// `alias` es el nombre de la tabla cargos dentro de la consulta (nunca un dato del usuario).

/** Dinero ya abonado a un cargo. */
export const abonadoSql = (alias = "cargos") => sql.raw(`coalesce((SELECT sum(ab.monto_usd) FROM abonos ab WHERE ab.cargo_id = ${alias}.id), 0)`);
/** Lo que falta por pagar. Un cargo pagado o anulado no debe nada. */
export const saldoSql = (alias = "cargos") => sql.raw(`(CASE WHEN ${alias}.estado IN ('pagado', 'anulado') THEN 0 ELSE greatest(0, ${alias}.monto_usd - ${alias}.beca_usd - ${alias}.perdonado_usd - coalesce((SELECT sum(ab.monto_usd) FROM abonos ab WHERE ab.cargo_id = ${alias}.id), 0)) END)::numeric(10,2)`);

/** Cargos con lo abonado y lo que falta de cada uno. */
export function cargosConSaldo(tx: Tx | ReturnType<typeof db> = db()) {
  return tx.select({ ...getTableColumns(cargos), abonado: sql<string>`${abonadoSql()}`, saldo: sql<string>`${saldoSql()}` }).from(cargos);
}

/** Recibos de cada cargo (para la ficha y el portal). */
export async function abonosDe(cargoIds: number[]) {
  if (cargoIds.length === 0) return [];
  return db().select({ cargoId: abonos.cargoId, reporteId: abonos.reporteId, monto: abonos.montoUsd, recibo: reportesPago.numeroRecibo })
    .from(abonos).innerJoin(reportesPago, eq(abonos.reporteId, reportesPago.id)).where(inArray(abonos.cargoId, cargoIds)).orderBy(abonos.id);
}

/**
 * Crea el abono de los cargos pagados que no lo tengan: un pago confirmado por la versión anterior
 * mientras se publicaba esta. Se puede repetir sin efecto.
 */
export async function completarAbonos(): Promise<void> {
  await db().execute(sql`INSERT INTO abonos (reporte_id, cargo_id, monto_usd, creado_el)
    SELECT c.reporte_id, c.id, c.monto_usd - c.beca_usd, coalesce(r.confirmado_el, now()) FROM cargos c JOIN reportes_pago r ON r.id = c.reporte_id
    WHERE c.estado = 'pagado' AND r.estado = 'confirmado' AND c.perdonado_usd = 0 AND c.monto_usd - c.beca_usd > 0
      AND NOT EXISTS (SELECT 1 FROM abonos a WHERE a.cargo_id = c.id)`);
}

/** Fecha de hoy en Venezuela (UTC-4), como AAAA-MM-DD. */
export const hoy = () => new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);
export const periodoActual = () => hoy().slice(0, 7);
export const nombrePeriodo = (p: string) => `${MESES[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;

/** Estado que ve la gente: un cargo pendiente y vencido está "en mora". */
export function estadoCargo(c: { estado: string; venceEl: string }): "pagado" | "por_confirmar" | "en_mora" | "pendiente" | "anulado" {
  if (c.estado === "pendiente" && c.venceEl < hoy()) return "en_mora";
  return c.estado as "pagado";
}
/** Un cargo que la beca cubrió entero: no hay nada que pagar ni se emite recibo. */
export const esBecado = (c: { estado: string; montoUsd: string; becaUsd: string }) => c.estado === "pagado" && aCentavos(c.becaUsd) > 0 && aCentavos(c.becaUsd) >= aCentavos(c.montoUsd);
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
 * Crea la mensualidad del período para cada estudiante activo que aún no la tenga, con el precio completo del
 * grupo y aparte lo que cubre la beca (solo si cubre ese mes). Con beca del 100% el cargo nace sin deuda.
 * Se puede llamar las veces que sea: nunca duplica (restricción única por estudiante y período).
 */
export async function generarMensualidades(periodo: string, diaVencimiento: number, tx: Tx | ReturnType<typeof db> = db(), soloEstudiante?: number, adelanto = false): Promise<number> {
  const r = await tx.execute(sql`
    INSERT INTO cargos (estudiante_id, tipo, concepto, periodo, monto_usd, beca_usd, estado, vence_el)
    SELECT x.id, 'mensualidad', x.concepto, ${periodo}, x.monto, x.beca, CASE WHEN x.beca >= x.monto THEN 'pagado' ELSE 'pendiente' END, ${venceMensualidad(periodo, diaVencimiento)}::date
    FROM (
      SELECT e.id, ${`Mensualidad ${nombrePeriodo(periodo)} · `} || n.nombre AS concepto, n.monto_mensualidad AS monto,
        CASE WHEN e.beca_pct > 0 AND e.beca_mensualidad AND (e.beca_desde = '' OR e.beca_desde <= ${periodo}) AND (e.beca_hasta = '' OR e.beca_hasta >= ${periodo})
          THEN n.monto_mensualidad - round(n.monto_mensualidad * (100 - e.beca_pct) / 100.0, 2) ELSE 0 END AS beca
      FROM estudiantes e JOIN niveles n ON n.id = e.nivel_id
      WHERE e.estado = 'activo' AND n.monto_mensualidad > 0
        ${adelanto ? sql`` : sql`AND (e.fecha_ingreso IS NULL OR to_char(e.fecha_ingreso, 'YYYY-MM') <= ${periodo})`}
        ${soloEstudiante ? sql`AND e.id = ${soloEstudiante}` : sql``}
    ) x
    ON CONFLICT (estudiante_id, tipo, periodo) DO NOTHING`);
  return r.rowCount ?? 0;
}

// ---------- Becas ----------

export type BecaEntrada = {
  pct: string | number; desde: string;
  /** "3", "6", "12" (meses), "sin" (sin fecha de fin) u "otra" (usa `hasta`). */
  duracion: string; hasta?: string;
  cubre: string; nota?: string;
};
type BecaGuardada = { becaPct: number; becaDesde: string; becaHasta: string; becaMensualidad: boolean; becaInscripcion: boolean; becaNota: string };
export const SIN_BECA: BecaGuardada = { becaPct: 0, becaDesde: "", becaHasta: "", becaMensualidad: true, becaInscripcion: false, becaNota: "" };
const esMes = (m: string) => /^20\d\d-(0[1-9]|1[0-2])$/.test(m);

/** Revisa lo escrito en el formulario de beca. `desdePorDefecto` es el mes que se usa si no eligen otro. */
export function validarBeca(b: BecaEntrada, desdePorDefecto: string): BecaGuardada {
  const mal = (m: string): never => { throw new ErrorEscuela(m); };
  const pct = Number(String(b.pct).trim());
  if (!Number.isInteger(pct) || pct < 1 || pct > 100) mal("La beca va de 1 a 100 por ciento.");
  const actual = periodoActual();
  const desde = b.desde || desdePorDefecto;
  if (!esMes(desde) || desde < sumarMeses(actual, -24) || desde > sumarMeses(actual, 24)) mal("Elige desde qué mes es la beca.");
  let hasta = "";
  if (["3", "6", "12"].includes(b.duracion)) hasta = sumarMeses(desde, Number(b.duracion) - 1);
  else if (b.duracion === "otra") {
    hasta = b.hasta ?? "";
    if (!esMes(hasta) || hasta < desde || hasta > sumarMeses(desde, 59)) mal("Elige el último mes de la beca (no puede ser antes del primero).");
  } else if (b.duracion !== "sin") mal("Elige cuánto dura la beca.");
  if (!["mensualidad", "inscripcion", "ambas"].includes(b.cubre)) mal("Elige qué cubre la beca.");
  return { becaPct: pct, becaDesde: desde, becaHasta: hasta, becaMensualidad: b.cubre !== "inscripcion", becaInscripcion: b.cubre !== "mensualidad", becaNota: (b.nota ?? "").trim().slice(0, 300) };
}

/**
 * Recalcula la beca en lo que está pendiente. Nunca toca lo pagado, por confirmar, abonado o perdonado, ni los
 * cargos que ya venían rebajados. Lo que la beca deja de cubrir en meses pasados se conserva. Devuelve cuántos cambió.
 * `desdeMes` limita el cambio a las mensualidades desde ese mes (al extender).
 */
async function aplicarBeca(tx: Tx, alumno: typeof estudiantes.$inferSelect, anterior: Beca, diaVencimiento: number, desdeMes = ""): Promise<number> {
  const actual = periodoActual();
  const beca = becaDe(alumno);
  const suyos = await tx.select({ id: cargos.id }).from(cargos)
    .where(and(eq(cargos.estudianteId, alumno.id), inArray(cargos.tipo, ["mensualidad", "inscripcion"]), inArray(cargos.estado, ["pendiente", "pagado"]), eq(cargos.becaEnMonto, false)));
  const filas = await bloquearCargos(tx, suyos.map((c) => c.id));
  let cambiados = 0;
  for (const c of filas) {
    if (aCentavos(c.abonado) > 0 || aCentavos(c.perdonadoUsd) > 0) continue;
    const mensual = c.tipo === "mensualidad";
    const mes = mensual ? c.periodo ?? "" : new Date(c.creadoEl.getTime() - 4 * 3600_000).toISOString().slice(0, 7);
    // Un "Becado" de un mes pasado ya se otorgó. Lo pagado con dinero no llega aquí: no tiene beca total.
    if (c.estado === "pagado" && !(esBecado(c) && mes >= actual)) continue;
    if (desdeMes && (!mensual || mes < desdeMes)) continue;
    const cubre = mensual ? becaCubreMes(beca, mes) : becaCubreInscripcion(beca, actual, alumno.fechaIngreso?.slice(0, 7) ?? actual);
    const precio = aCentavos(c.montoUsd);
    const nueva = cubre ? becaCentavos(precio, beca.pct) : 0;
    if (nueva === aCentavos(c.becaUsd)) continue;
    if (!cubre && (mensual ? mes < actual : !becaVigente(anterior, actual))) continue;
    const revive = c.estado === "pagado" && nueva < precio;
    // Si vuelve a cobrarse y su fecha ya pasó, se le da plazo de nuevo: no nace en mora.
    const vence = revive && c.venceEl < hoy() ? (mensual ? venceMensualidad(mes, diaVencimiento) : masDias(hoy(), 7)) : c.venceEl;
    await tx.update(cargos).set({ becaUsd: deCentavos(nueva), estado: nueva >= precio ? "pagado" : "pendiente", venceEl: vence, ...(revive ? { recordadoEl: null, moraAvisadaEl: null } : {}) }).where(eq(cargos.id, c.id));
    cambiados++;
  }
  return cambiados;
}

/** Bloquea al estudiante sin estorbar a quien esté creando sus cargos. */
async function bloquearAlumno(tx: Tx, id: number) {
  const [e] = await tx.select().from(estudiantes).where(eq(estudiantes.id, id)).for("no key update");
  if (!e) throw new ErrorEscuela("No se encontró al estudiante.");
  return e;
}

/** Guarda la beca de un alumno y, si se pide, la aplica a lo pendiente. */
async function fijarBeca(tx: Tx, e: typeof estudiantes.$inferSelect, datos: BecaGuardada, diaVencimiento: number, aplicarPendientes: boolean, desdeMes = ""): Promise<number> {
  const [nuevo] = await tx.update(estudiantes).set(datos).where(eq(estudiantes.id, e.id)).returning();
  const cambiados = aplicarPendientes ? await aplicarBeca(tx, nuevo, becaDe(e), diaVencimiento, desdeMes) : 0;
  // El mes en curso queda a la vista enseguida, aunque sea "Becado".
  if (becaCubreMes(becaDe(nuevo), periodoActual())) await generarMensualidades(periodoActual(), diaVencimiento, tx, e.id);
  return cambiados;
}

/** Pone, cambia (`beca`) o quita (`null`) la beca desde la ficha. Devuelve cuántos cargos pendientes cambiaron. */
export async function guardarBeca(estudianteId: number, beca: BecaEntrada | null, diaVencimiento: number, aplicarPendientes: boolean): Promise<number> {
  return db().transaction(async (tx) => {
    const e = await bloquearAlumno(tx, estudianteId);
    return fijarBeca(tx, e, beca ? validarBeca(beca, periodoActual()) : SIN_BECA, diaVencimiento, aplicarPendientes);
  });
}

/** Alarga una beca con fecha de fin 3, 6 o 12 meses más. */
export async function extenderBeca(estudianteId: number, meses: number, diaVencimiento: number): Promise<number> {
  if (![3, 6, 12].includes(meses)) throw new ErrorEscuela("La beca se extiende 3, 6 o 12 meses.");
  return db().transaction(async (tx) => {
    const e = await bloquearAlumno(tx, estudianteId);
    if (e.becaPct <= 0 || !e.becaHasta) throw new ErrorEscuela("Esa beca no tiene fecha de fin que extender.");
    const datos = { becaPct: e.becaPct, becaDesde: e.becaDesde, becaHasta: sumarMeses(e.becaHasta, meses), becaMensualidad: e.becaMensualidad, becaInscripcion: e.becaInscripcion, becaNota: e.becaNota };
    return fijarBeca(tx, e, datos, diaVencimiento, true, sumarMeses(e.becaHasta, 1));
  });
}

/** Alumnos activos cuya beca terminó el mes pasado, o termina este mes o el siguiente. */
export async function becasPorTerminar() {
  const actual = periodoActual();
  return db().select().from(estudiantes)
    .where(sql`${estudiantes.estado} = 'activo' AND ${estudiantes.becaPct} > 0 AND ${estudiantes.becaHasta} BETWEEN ${sumarMeses(actual, -1)} AND ${sumarMeses(actual, 1)}`)
    .orderBy(estudiantes.becaHasta, estudiantes.apellidos);
}

// ---------- Inscripciones ----------

/** Lee el interruptor directo de la base (sin caché): es lo que decide si se acepta un envío. */
export async function leerInscripciones(tx: Tx | ReturnType<typeof db> = db()): Promise<Inscripciones> {
  const [fila] = await tx.select().from(schema.configuracion).where(eq(schema.configuracion.clave, "inscripciones"));
  const valor = { ...INSCRIPCIONES_INICIAL, ...((fila?.valor as Partial<Inscripciones>) ?? {}) };
  if (!diasValidos(valor.diasPago)) valor.diasPago = INSCRIPCIONES_INICIAL.diasPago;
  return valor;
}

const diasValidos = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 60;

export async function guardarInscripciones(d: Omit<Inscripciones, "diasPago"> & { diasPago?: number }): Promise<void> {
  const diasPago = d.diasPago ?? (await leerInscripciones()).diasPago;
  if (!diasValidos(diasPago)) throw new ErrorEscuela("Los días para pagar la inscripción van de 0 a 60.");
  const valor = { abierto: d.abierto, periodo: d.periodo.trim(), mesInicio: d.mesInicio.trim(), diasPago };
  if (valor.periodo && !/^[\p{L}\p{N} ./-]{2,20}$/u.test(valor.periodo)) throw new ErrorEscuela('El nombre del período debe ser corto, por ejemplo "2027".');
  if (valor.mesInicio && !/^20\d\d-(0[1-9]|1[0-2])$/.test(valor.mesInicio)) throw new ErrorEscuela("Elige el mes de inicio de clases (año y mes, por ejemplo 2027-01).");
  if (valor.abierto && (!valor.periodo || !valor.mesInicio)) throw new ErrorEscuela("Para abrir las inscripciones escribe el nombre del período y el mes en que empiezan las clases.");
  await db().insert(schema.configuracion).values({ clave: "inscripciones", valor }).onConflictDoUpdate({ target: schema.configuracion.clave, set: { valor } });
}

/** Desde cuándo cuenta quien se inscribe hoy: el primer día del mes de inicio si aún no llega; si no, hoy. */
export const inicioDeClases = (i: Pick<Inscripciones, "mesInicio">) => (i.mesInicio > periodoActual() ? `${i.mesInicio}-01` : hoy());

/** Primera mensualidad que viene puesta al aprobar: el mes de inicio si es futuro; si no, el actual. */
export const primeraMensualidadSugerida = (i: Pick<Inscripciones, "mesInicio">) => {
  const actual = periodoActual();
  return mesesPrimeraMensualidad(actual).includes(i.mesInicio) ? i.mesInicio : actual;
};

/** Revisa el mes elegido como primera mensualidad. Vacío = el sugerido. */
function primeraElegida(elegida: string | undefined, i: Inscripciones): string {
  if (!elegida) return i.mesInicio > periodoActual() ? i.mesInicio : periodoActual();
  if (!mesesPrimeraMensualidad(periodoActual()).includes(elegida)) throw new ErrorEscuela("Elige la primera mensualidad: desde este mes hasta 11 meses después.");
  return elegida;
}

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
  const [[n], [u], [cargo], cfg, [pendiente]] = await Promise.all([
    e.nivelId ? db().select().from(niveles).where(eq(niveles.id, e.nivelId)) : [],
    e.representanteId ? db().select().from(usuarios).where(eq(usuarios.id, e.representanteId)) : [],
    cargosConSaldo().where(and(eq(cargos.estudianteId, e.id), eq(cargos.tipo, "inscripcion"), ne(cargos.estado, "anulado"))).orderBy(desc(cargos.id)).limit(1),
    leerInscripciones(),
    db().select({ total: sql<string>`coalesce(sum(${saldoSql()}), 0)` }).from(cargos).where(eq(cargos.estudianteId, e.id)),
  ]);
  let enlaceClave: string | null = null;
  if (u && u.rol === "representante" && u.claveHash === SIN_CLAVE) {
    const token = randomBytes(32).toString("hex");
    await db().insert(tokensClave).values({ usuarioId: u.id, tokenHash: hashInvitacion(token), venceEl: new Date(Date.now() + DIAS_ENLACE * 86400_000) });
    // Va después de # para que no quede en los registros del servidor.
    enlaceClave = `${base}/ingresar/crear-clave#${token}`;
  }
  const vigente = cargo && (!e.periodoInscripcion || cargo.periodo === e.periodoInscripcion) ? cargo : null;
  const falta = vigente ? aCentavos(vigente.saldo) : 0;
  // Lo que la familia tiene que pagar por la inscripción, ya con la beca y el descuento.
  const precio = vigente ? aCentavos(vigente.montoUsd) - aCentavos(vigente.becaUsd) - aCentavos(vigente.perdonadoUsd) : 0;
  const sinDeuda = Boolean(vigente) && falta === 0;
  const pagada = sinDeuda && aCentavos(vigente!.abonado) > 0;
  const actual = periodoActual();
  const beca = becaDe(e);
  const conBeca = becaVigente(beca, actual);
  // El mes que se le dice es el de ese alumno, que puede no ser el de inicio de clases de la escuela.
  let primera = e.fechaIngreso?.slice(0, 7) ?? "";
  const propia = primera > actual ? primera !== cfg.mesInicio : primera === actual && cfg.mesInicio > actual;
  let decirPrimera = propia;
  // Con beca total no se le pide pagar los meses cubiertos: el primero que paga es el siguiente.
  const desdeQue = [primera, actual].sort()[1];
  if (conBeca && beca.pct === 100 && becaCubreMes(beca, desdeQue)) {
    primera = beca.hasta ? sumarMeses(beca.hasta, 1) : "";
    decirPrimera = Boolean(primera);
  }
  const texto = mensajeInscrito({
    representante: e.repNombre, alumno: `${e.nombres} ${e.apellidos}`, periodo: e.periodoInscripcion,
    grupo: n?.nombre ?? "", horario: n?.horario ?? "",
    monto: vigente ? enDolares(pagada ? precio : precio || aCentavos(vigente.montoUsd)) : null,
    pagada, cubierta: sinDeuda && !pagada,
    falta: vigente && falta > 0 && falta < precio ? enDolares(falta) : null,
    beca: conBeca ? resumenBeca(beca) : "", sinPagos: conBeca && aCentavos(pendiente.total) === 0,
    mesInicio: !propia && cfg.mesInicio > actual ? cfg.mesInicio : "", primeraMensualidad: decirPrimera ? primera : "",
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

async function cargoInscripcion(tx: Tx, estudianteId: number, n: typeof niveles.$inferSelect | undefined, periodo: string, venceEl: string, primera: string) {
  if (!n?.montoInscripcion || Number(n.montoInscripcion) <= 0) return;
  const [e] = await tx.select().from(estudiantes).where(eq(estudiantes.id, estudianteId));
  const precio = aCentavos(n.montoInscripcion);
  const beca = becaCubreInscripcion(becaDe(e), periodoActual(), primera) ? becaCentavos(precio, e.becaPct) : 0;
  await tx.insert(cargos).values({
    estudianteId, tipo: "inscripcion", concepto: `Inscripción${periodo ? ` ${periodo}` : ""} · ${n.nombre}`,
    periodo: periodo || hoy().slice(0, 4), montoUsd: n.montoInscripcion, becaUsd: deCentavos(beca), estado: beca >= precio ? "pagado" : "pendiente", venceEl,
  }).onConflictDoNothing();
}

/**
 * Admite una solicitud en el grupo elegido: el estudiante queda activo, con su cargo de inscripción y la cuenta
 * del representante. `primera` es el mes de su primera mensualidad (si es futuro, la genera el cron).
 */
export async function aprobarInscripcion(estudianteId: number, diaVencimiento: number, nivelElegido?: number, primera?: string, beca?: BecaEntrada | null) {
  await db().transaction(async (tx) => {
    const [e] = await tx.select().from(estudiantes).where(eq(estudiantes.id, estudianteId)).for("update");
    if (!e || e.estado !== "solicitud") throw new ErrorEscuela("Esta solicitud ya fue atendida.");
    const nivelId = nivelElegido || e.nivelId;
    const [n] = nivelId ? await tx.select().from(niveles).where(eq(niveles.id, nivelId)) : [];
    if (!n) throw new ErrorEscuela("Elige el grupo antes de aprobar.");
    const cfg = await leerInscripciones(tx);
    const mes = primeraElegida(primera, cfg);
    const inicio = mes > periodoActual() ? `${mes}-01` : hoy();
    await tx.update(estudiantes).set({ estado: "activo", nivelId: n.id, fechaIngreso: inicio, periodoInscripcion: cfg.periodo }).where(eq(estudiantes.id, e.id));
    await vincularRepresentante(tx, e);
    if (beca) await tx.update(estudiantes).set(validarBeca(beca, mes)).where(eq(estudiantes.id, e.id));
    await cargoInscripcion(tx, e.id, n, cfg.periodo, masDias(hoy(), cfg.diasPago), mes);
    if (inicio <= hoy()) await generarMensualidades(periodoActual(), diaVencimiento, tx, e.id);
  });
}

/**
 * Renueva a un alumno (o a uno retirado que regresa) para el período configurado. No toca sus pagos anteriores.
 * `primera` vacía en un alumno activo significa "sin cambios": sigue pagando como venía.
 */
export async function renovarEstudiante(estudianteId: number, nivelId: number, diaVencimiento: number, primera?: string, beca?: BecaEntrada | null, aplicarPendientes = true): Promise<number> {
  return db().transaction(async (tx) => {
    const cfg = await leerInscripciones(tx);
    if (!cfg.periodo) throw new ErrorEscuela("Primero escribe el nombre del período en Inscripciones.");
    const [e] = await tx.select().from(estudiantes).where(eq(estudiantes.id, estudianteId)).for("update");
    if (!e || (e.estado !== "activo" && e.estado !== "retirado")) throw new ErrorEscuela("Solo se renueva a alumnos activos o retirados.");
    const [previo] = await tx.select({ id: cargos.id }).from(cargos)
      .where(and(eq(cargos.estudianteId, e.id), eq(cargos.tipo, "inscripcion"), eq(cargos.periodo, cfg.periodo), ne(cargos.estado, "anulado"))).limit(1);
    if (e.periodoInscripcion === cfg.periodo || (previo && e.estado === "activo")) throw new ErrorEscuela(`${e.nombres} ya está inscrito en el período ${cfg.periodo}.`);
    const [n] = await tx.select().from(niveles).where(eq(niveles.id, nivelId || e.nivelId || 0));
    if (!n) throw new ErrorEscuela("Elige el grupo antes de renovar.");
    const regresa = e.estado === "retirado";
    // Al que regresa no se le cobran los meses antes de su primera mensualidad.
    const mes = regresa || primera ? primeraElegida(primera, cfg) : "";
    let fechaIngreso: string | undefined;
    if (mes > periodoActual()) fechaIngreso = `${mes}-01`;
    else if (mes && (!e.fechaIngreso || e.fechaIngreso.slice(0, 7) > mes)) fechaIngreso = hoy();
    await tx.update(estudiantes).set({ estado: "activo", nivelId: n.id, periodoInscripcion: cfg.periodo, ...(fechaIngreso ? { fechaIngreso } : {}) }).where(eq(estudiantes.id, e.id));
    await vincularRepresentante(tx, e);
    const [al] = await tx.select().from(estudiantes).where(eq(estudiantes.id, e.id));
    const cambiados = beca ? await fijarBeca(tx, al, validarBeca(beca, mes || periodoActual()), diaVencimiento, aplicarPendientes) : 0;
    await cargoInscripcion(tx, e.id, n, cfg.periodo, masDias(hoy(), cfg.diasPago), mes || periodoActual());
    if (mes === periodoActual()) await generarMensualidades(mes, diaVencimiento, tx, e.id);
    return cambiados;
  });
}

export async function rechazarInscripcion(estudianteId: number, motivo: string) {
  await db().update(estudiantes).set({ estado: "rechazado", notas: motivo }).where(and(eq(estudiantes.id, estudianteId), eq(estudiantes.estado, "solicitud")));
}

// ---------- Pagos ----------
// Un pago puede cubrir un cargo completo o una parte, y repartirse entre varios (también de hermanos).
// Los abonos se crean solo al confirmar; mientras un pago está reportado los cargos quedan "por_confirmar".

export type PagoEscuela = {
  usuarioId: number; cargoIds: number[]; metodo: string; referencia: string; capturaUrl: string | null; tasa: number | null;
  /** Lo que la familia dice que pagó, si fue menos que la suma de lo marcado. */
  montoUsd?: string | number | null;
  /** true cuando lo registra el equipo: puede cobrar cualquier cargo y usar efectivo o punto. */
  esEquipo: boolean;
};

/** A qué se aplica una parte del dinero: un cargo que ya existe, o una mensualidad que se adelanta. */
export type Linea = { cargoId?: number; estudianteId?: number; periodo?: string; montoUsd: string | number; perdonar?: boolean; nota?: string };
export type Reparto = { recibido: string | number; lineas: Linea[] };

/** Convierte lo escrito ("10", "10,50") en centavos. */
function leerMonto(v: unknown): number {
  const t = String(v ?? "").trim().replace(",", ".");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) throw new ErrorEscuela("Revisa los montos: escribe números como 10 o 10,50.");
  return aCentavos(t);
}

function revisarMetodo(metodo: string, referencia: string, esEquipo: boolean) {
  const permitidos = esEquipo ? ["pago_movil", "transferencia", "efectivo", "punto"] : ["pago_movil", "transferencia"];
  if (!permitidos.includes(metodo)) throw new ErrorEscuela("Elige un método de pago.");
  const conReferencia = metodo === "pago_movil" || metodo === "transferencia";
  const ref = referencia.replace(/\s/g, "");
  if (conReferencia && !/^\d{4,20}$/.test(ref)) throw new ErrorEscuela("Escribe el número de referencia del pago (solo dígitos, al menos los últimos 4).");
  return conReferencia ? ref : "";
}

async function sinReferenciaRepetida(tx: Tx, ref: string, metodo: string) {
  if (!ref) return;
  const [repetida] = await tx.select({ id: reportesPago.id }).from(reportesPago).where(and(eq(reportesPago.referencia, ref), eq(reportesPago.metodo, metodo), inArray(reportesPago.estado, ["reportado", "confirmado"]))).limit(1);
  if (repetida) throw new ErrorEscuela("Esa referencia ya fue reportada en otro pago. Revisa el número.");
}

/** Bloquea los cargos (FOR UPDATE, en orden para no trabarse entre sí) y luego calcula su saldo con lo ya guardado. */
async function bloquearCargos(tx: Tx, ids: number[]) {
  if (ids.length === 0) return [];
  const orden = [...ids].sort((a, b) => a - b);
  await tx.select({ id: cargos.id }).from(cargos).where(inArray(cargos.id, orden)).orderBy(cargos.id).for("update");
  // En una consulta aparte: así ve los abonos que confirmó quien tenía el bloqueo.
  return cargosConSaldo(tx).where(inArray(cargos.id, orden)).orderBy(cargos.venceEl, cargos.id);
}

/** Reparte un monto entre cargos, del más antiguo al más nuevo. */
function repartirEnOrden(filas: { id: number; saldo: string }[], total: number): Linea[] {
  let queda = total;
  return filas.map((c) => {
    const va = Math.min(queda, aCentavos(c.saldo));
    queda -= va;
    return { cargoId: c.id, montoUsd: deCentavos(va) };
  });
}

/** Registra un pago reportado (o cobrado completo por el equipo). Devuelve el id del reporte. */
export async function reportarPagoEscuela(p: PagoEscuela): Promise<number> {
  const ids = [...new Set(p.cargoIds.filter((n) => Number.isInteger(n) && n > 0))];
  if (ids.length === 0) throw new ErrorEscuela("Marca al menos un cargo para pagar.");
  const ref = revisarMetodo(p.metodo, p.referencia, p.esEquipo);

  return db().transaction(async (tx) => {
    const filas = await bloquearCargos(tx, ids);
    if (filas.length !== ids.length || filas.some((c) => c.estado !== "pendiente" || aCentavos(c.saldo) <= 0)) throw new ErrorEscuela("Alguno de los cargos ya fue pagado o reportado. Actualiza la página.");
    const alumnos = await tx.select().from(estudiantes).where(inArray(estudiantes.id, filas.map((c) => c.estudianteId)));
    const alumno = (id: number) => alumnos.find((a) => a.id === id)!;
    if (!p.esEquipo && alumnos.some((a) => a.representanteId !== p.usuarioId)) throw new ErrorEscuela("Solo puedes pagar los cargos de tus estudiantes.");
    await sinReferenciaRepetida(tx, ref, p.metodo);
    const total = filas.reduce((s, c) => s + aCentavos(c.saldo), 0);
    const pagado = p.montoUsd == null || String(p.montoUsd).trim() === "" ? total : leerMonto(p.montoUsd);
    if (pagado <= 0) throw new ErrorEscuela("Escribe cuánto pagaste.");
    if (pagado > total) throw new ErrorEscuela(`Lo marcado suma ${enDolares(total)}. Si pagaste más, marca también los otros cargos.`);
    const [r] = await tx.insert(reportesPago).values({
      usuarioId: p.usuarioId, metodo: p.metodo, referencia: ref, montoUsd: deCentavos(pagado),
      tasa: p.tasa ? p.tasa.toFixed(4) : null, montoBs: p.tasa ? n2((pagado / 100) * p.tasa) : null, capturaUrl: p.capturaUrl,
      detalle: filas.map((c) => ({ estudiante: `${alumno(c.estudianteId).nombres} ${alumno(c.estudianteId).apellidos}`, concepto: c.concepto, monto: aCentavos(c.saldo) / 100 })),
    }).returning();
    await tx.update(cargos).set({ estado: "por_confirmar", reporteId: r.id }).where(inArray(cargos.id, ids));
    // Lo que cobra el equipo en persona no necesita una segunda revisión.
    if (p.esEquipo) await aplicar(tx, r, p.usuarioId, pagado, repartirEnOrden(filas, pagado), alumnos.map((a) => a.id), 0);
    return r.id;
  });
}

/** El estudiante y sus hermanos (mismo representante). */
async function familiaDe(tx: Tx | ReturnType<typeof db>, estudianteIds: number[], representanteId: number | null = null) {
  const base = estudianteIds.length ? await tx.select().from(estudiantes).where(inArray(estudiantes.id, estudianteIds)) : [];
  const reps = [...new Set([...base.map((e) => e.representanteId), representanteId].filter((x): x is number => x != null))];
  const hermanos = reps.length ? await tx.select().from(estudiantes).where(inArray(estudiantes.representanteId, reps)) : [];
  return [...new Set([...estudianteIds, ...hermanos.map((e) => e.id)])];
}

/** Estudiantes a los que se puede aplicar un pago reportado. */
export async function familiaDelReporte(reporteId: number, usuarioId: number | null): Promise<number[]> {
  const suyos = await db().select({ id: cargos.estudianteId }).from(cargos).where(eq(cargos.reporteId, reporteId));
  const [u] = usuarioId ? await db().select({ rol: schema.usuarios.rol }).from(schema.usuarios).where(eq(schema.usuarios.id, usuarioId)) : [];
  return familiaDe(db(), suyos.map((s) => s.id), u?.rol === "representante" ? usuarioId : null);
}

export const familiaDelEstudiante = (estudianteId: number) => familiaDe(db(), [estudianteId]);

/** Mensualidades que se pueden adelantar: los 12 meses siguientes que aún no tiene. */
export async function opcionesDeAdelanto(estudianteIds: number[]) {
  if (estudianteIds.length === 0) return [];
  const [alumnos, ya] = await Promise.all([
    db().select({ e: estudiantes, n: niveles }).from(estudiantes).innerJoin(niveles, eq(estudiantes.nivelId, niveles.id)).where(and(inArray(estudiantes.id, estudianteIds), eq(estudiantes.estado, "activo"))).orderBy(estudiantes.id),
    db().select({ id: cargos.estudianteId, periodo: cargos.periodo }).from(cargos).where(and(inArray(cargos.estudianteId, estudianteIds), eq(cargos.tipo, "mensualidad"), ne(cargos.estado, "anulado"))),
  ]);
  return alumnos.flatMap(({ e, n }) => {
    const precio = aCentavos(n.montoMensualidad ?? 0);
    const beca = becaDe(e);
    // Mismo cálculo que generarMensualidades. Los meses que la beca cubre enteros no tienen nada que adelantar.
    const meses = Array.from({ length: 12 }, (_, i) => sumarMeses(periodoActual(), i + 1)).filter((m) => !ya.some((c) => c.id === e.id && c.periodo === m))
      .map((m) => ({ periodo: m, nombre: nombrePeriodo(m), centavos: precio - (becaCubreMes(beca, m) ? becaCentavos(precio, beca.pct) : 0) })).filter((m) => m.centavos > 0);
    return meses.length ? [{ estudianteId: e.id, nombre: `${e.nombres} ${e.apellidos}`, meses }] : [];
  });
}

/** Crea (o recupera, si se había anulado) la mensualidad de un mes futuro para un solo estudiante. */
async function adelantarMes(tx: Tx, estudianteId: number, periodo: string, diaVencimiento: number): Promise<number> {
  if (!Array.from({ length: 12 }, (_, i) => sumarMeses(periodoActual(), i + 1)).includes(periodo)) throw new ErrorEscuela("Solo se pueden adelantar los 12 meses siguientes.");
  const creada = await generarMensualidades(periodo, diaVencimiento, tx, estudianteId, true);
  const [c] = await tx.select().from(cargos).where(and(eq(cargos.estudianteId, estudianteId), eq(cargos.tipo, "mensualidad"), eq(cargos.periodo, periodo))).for("update");
  if (!c) throw new ErrorEscuela("A este estudiante no se le puede adelantar la mensualidad (revisa su estado y grupo).");
  if (!creada) {
    if (c.estado !== "anulado") throw new ErrorEscuela(`La mensualidad de ${nombrePeriodo(periodo)} ya existe. Actualiza la página y márcala en la lista.`);
    const [e] = await tx.select().from(estudiantes).where(eq(estudiantes.id, estudianteId));
    const beca = c.becaEnMonto ? aCentavos(c.becaUsd) : becaCubreMes(becaDe(e), periodo) ? becaCentavos(aCentavos(c.montoUsd), e.becaPct) : 0;
    await tx.update(cargos).set({ estado: "pendiente", reporteId: null, becaUsd: deCentavos(beca) }).where(eq(cargos.id, c.id));
  }
  return c.id;
}

/**
 * Confirma un pago: crea los abonos, deja cada cargo pagado o con su saldo pendiente (o perdonado) y emite
 * el recibo. La suma repartida debe ser exactamente lo recibido; el navegador no decide ningún saldo.
 */
async function aplicar(tx: Tx, r: typeof reportesPago.$inferSelect, usuarioId: number, recibido: number, lineas: Linea[], familia: number[], diaVencimiento: number) {
  if (recibido <= 0) throw new ErrorEscuela("Escribe cuánto dinero recibiste.");
  const pedidas: { id: number; va: number; perdonar: boolean; nota: string }[] = [];
  for (const l of lineas) {
    const va = leerMonto(l.montoUsd);
    let id = Number(l.cargoId) || 0;
    if (!id) {
      // Un mes adelantado solo se crea si recibe dinero.
      if (va <= 0) continue;
      if (!familia.includes(Number(l.estudianteId))) throw new ErrorEscuela("Ese estudiante no es de esta familia.");
      id = await adelantarMes(tx, Number(l.estudianteId), String(l.periodo ?? ""), diaVencimiento);
    }
    if (pedidas.some((p) => p.id === id)) throw new ErrorEscuela("Hay un cargo repetido en el reparto.");
    pedidas.push({ id, va, perdonar: Boolean(l.perdonar), nota: String(l.nota ?? "").trim().slice(0, 300) });
  }
  const suyos = await tx.select({ id: cargos.id }).from(cargos).where(eq(cargos.reporteId, r.id));
  const reportados = await tx.select({ id: cargos.id }).from(cargos).where(and(eq(cargos.reporteId, r.id), eq(cargos.estado, "por_confirmar")));
  const filas = await bloquearCargos(tx, [...new Set([...pedidas.map((p) => p.id), ...suyos.map((s) => s.id)])]);
  const alumnos = await tx.select().from(estudiantes).where(inArray(estudiantes.id, filas.map((c) => c.estudianteId).concat(0)));

  const aplicadas = pedidas.map((p) => {
    const c = filas.find((x) => x.id === p.id);
    if (!c || !familia.includes(c.estudianteId)) throw new ErrorEscuela("Uno de los cargos no es de esta familia.");
    const libre = c.estado === "pendiente" || (c.estado === "por_confirmar" && c.reporteId === r.id);
    const saldo = aCentavos(c.saldo);
    if (!libre || saldo <= 0) throw new ErrorEscuela(`“${c.concepto}” ya fue pagado o está en otro pago. Actualiza la página.`);
    if (p.va > saldo) throw new ErrorEscuela(`A “${c.concepto}” le faltan ${enDolares(saldo)}: no puedes aplicarle más.`);
    return { ...p, c, queda: saldo - p.va };
  });
  const suma = aplicadas.reduce((s, a) => s + a.va, 0);
  if (suma < recibido) throw new ErrorEscuela(`Sobran ${enDolares(recibido - suma)}: aplícalos a otro cargo o adelanta un mes.`);
  if (suma > recibido) throw new ErrorEscuela(`Estás aplicando ${enDolares(suma - recibido)} más de lo recibido.`);

  // Los cargos que este pago reportado deja de cubrir vuelven a estar pendientes.
  const sueltos = reportados.map((s) => s.id).filter((id) => !aplicadas.some((a) => a.id === id && (a.va > 0 || a.perdonar)));
  if (sueltos.length) await tx.update(cargos).set({ estado: "pendiente", reporteId: null }).where(inArray(cargos.id, sueltos));

  const detalle: typeof r.detalle = [];
  for (const a of aplicadas) {
    if (a.va === 0 && !a.perdonar) continue;
    const perdona = a.perdonar ? a.queda : 0;
    const queda = a.queda - perdona;
    const perdonado = aCentavos(a.c.perdonadoUsd) + perdona;
    if (a.va > 0) await tx.insert(abonos).values({ reporteId: r.id, cargoId: a.id, montoUsd: deCentavos(a.va) });
    await tx.update(cargos).set({
      estado: queda === 0 ? "pagado" : "pendiente", reporteId: queda === 0 && a.va > 0 ? r.id : null,
      ...(perdona > 0 ? { perdonadoUsd: deCentavos(perdonado), perdonNota: a.nota, perdonadoPor: usuarioId, perdonadoEl: new Date() } : {}),
    }).where(eq(cargos.id, a.id));
    if (a.va === 0) continue;
    const e = alumnos.find((x) => x.id === a.c.estudianteId)!;
    detalle.push({
      estudiante: `${e.nombres} ${e.apellidos}`, concepto: a.c.concepto, monto: a.va / 100,
      ...(a.va < aCentavos(a.c.montoUsd) - aCentavos(a.c.becaUsd) - perdonado ? { abono: true } : {}),
      ...(aCentavos(a.c.becaUsd) > 0 ? { beca: aCentavos(a.c.becaUsd) / 100 } : {}),
      ...(queda > 0 ? { queda: queda / 100 } : {}),
      ...(perdonado > 0 ? { descuento: perdonado / 100 } : {}),
    });
  }

  const corregido = aCentavos(r.montoUsd) !== recibido;
  // El número de recibo sale de una secuencia: correlativo y sin repetidos aunque se confirmen dos a la vez.
  await tx.execute(sql`UPDATE reportes_pago SET estado = 'confirmado', revisado_por = ${usuarioId}, confirmado_el = now(), numero_recibo = nextval('recibos_seq') WHERE id = ${r.id}`);
  await tx.update(reportesPago).set({
    detalle, montoUsd: deCentavos(recibido),
    ...(corregido ? { montoReportadoUsd: r.montoUsd, montoBs: r.tasa ? n2((recibido / 100) * Number(r.tasa)) : null } : {}),
  }).where(eq(reportesPago.id, r.id));
}

/** Cobro hecho en la escuela, repartido como diga el equipo. Devuelve el id del recibo. */
export async function cobrarPago(p: { usuarioId: number; estudianteId: number; metodo: string; referencia: string; tasa: number | null; diaVencimiento: number; reparto: Reparto }): Promise<number> {
  const ref = revisarMetodo(p.metodo, p.referencia, true);
  const recibido = leerMonto(p.reparto.recibido);
  return db().transaction(async (tx) => {
    const familia = await familiaDe(tx, [p.estudianteId]);
    await sinReferenciaRepetida(tx, ref, p.metodo);
    const [r] = await tx.insert(reportesPago).values({
      usuarioId: p.usuarioId, metodo: p.metodo, referencia: ref, montoUsd: deCentavos(recibido),
      tasa: p.tasa ? p.tasa.toFixed(4) : null, montoBs: p.tasa ? n2((recibido / 100) * p.tasa) : null, detalle: [],
    }).returning();
    await aplicar(tx, r, p.usuarioId, recibido, p.reparto.lineas, familia, p.diaVencimiento);
    return r.id;
  });
}

/**
 * El equipo verificó el pago y se emite el recibo. Sin `ajuste`, lo reportado se aplica a los cargos
 * reportados, del más antiguo al más nuevo; con `ajuste`, como diga el equipo.
 */
export async function confirmarReporte(reporteId: number, usuarioId: number, ajuste?: Reparto & { diaVencimiento: number }) {
  await db().transaction(async (tx) => {
    const [r] = await tx.select().from(reportesPago).where(eq(reportesPago.id, reporteId)).for("update");
    if (!r || r.estado !== "reportado") throw new ErrorEscuela("Este pago ya fue atendido.");
    const suyos = await tx.select({ id: cargos.id, estudianteId: cargos.estudianteId }).from(cargos).where(eq(cargos.reporteId, r.id));
    const [u] = r.usuarioId ? await tx.select({ rol: schema.usuarios.rol }).from(schema.usuarios).where(eq(schema.usuarios.id, r.usuarioId)) : [];
    const familia = await familiaDe(tx, suyos.map((s) => s.estudianteId), u?.rol === "representante" ? r.usuarioId : null);
    const recibido = ajuste ? leerMonto(ajuste.recibido) : aCentavos(r.montoUsd);
    const lineas = ajuste?.lineas ?? repartirEnOrden(await bloquearCargos(tx, suyos.map((s) => s.id)), recibido);
    await aplicar(tx, r, usuarioId, recibido, lineas, familia, ajuste?.diaVencimiento ?? 0);
  });
}

/** El pago no llegó: los cargos vuelven a estar pendientes. Lo abonado antes no se toca. */
export async function rechazarReporte(reporteId: number, usuarioId: number, nota: string) {
  await db().transaction(async (tx) => {
    const [r] = await tx.select().from(reportesPago).where(eq(reportesPago.id, reporteId)).for("update");
    if (!r || r.estado !== "reportado") throw new ErrorEscuela("Este pago ya fue atendido.");
    await tx.update(reportesPago).set({ estado: "rechazado", revisadoPor: usuarioId, nota: nota || "No pudimos verificar el pago" }).where(eq(reportesPago.id, reporteId));
    await tx.update(cargos).set({ estado: "pendiente", reporteId: null }).where(eq(cargos.reporteId, reporteId));
  });
}

/** Perdona todo lo que falta de un cargo. No cuenta como dinero cobrado. */
export async function perdonarCargo(cargoId: number, usuarioId: number, nota: string) {
  await db().transaction(async (tx) => {
    const [c] = await bloquearCargos(tx, [cargoId]);
    if (!c || c.estado !== "pendiente" || aCentavos(c.saldo) <= 0) throw new ErrorEscuela("Solo se puede perdonar un cargo pendiente. Si tiene un pago por confirmar, atiéndelo primero en Cobranza.");
    await tx.update(cargos).set({
      estado: "pagado", perdonadoUsd: deCentavos(aCentavos(c.perdonadoUsd) + aCentavos(c.saldo)),
      perdonNota: nota.trim().slice(0, 300), perdonadoPor: usuarioId, perdonadoEl: new Date(),
    }).where(eq(cargos.id, cargoId));
  });
}

/** Deshace un perdón: lo perdonado vuelve a estar pendiente. */
export async function quitarPerdon(cargoId: number) {
  await db().transaction(async (tx) => {
    const [c] = await bloquearCargos(tx, [cargoId]);
    if (!c || aCentavos(c.perdonadoUsd) <= 0 || (c.estado !== "pagado" && c.estado !== "pendiente")) throw new ErrorEscuela("Ese cargo no tiene nada perdonado que quitar.");
    const falta = aCentavos(c.montoUsd) - aCentavos(c.becaUsd) - aCentavos(c.abonado);
    await tx.update(cargos).set({ estado: falta > 0 ? "pendiente" : "pagado", reporteId: falta > 0 ? null : c.reporteId, perdonadoUsd: "0", perdonNota: "", perdonadoPor: null, perdonadoEl: null }).where(eq(cargos.id, cargoId));
  });
}

export type Acuerdo = {
  usuarioId: number; estudianteId: number; total: string | number; motivo?: string;
  /** `antes` es lo que faltaba cuando se armó el acuerdo; `queda`, lo que se pagará. */
  lineas: { cargoId: number; antes: string | number; queda: string | number }[];
};

/**
 * Acuerda un precio por varios cargos pendientes del alumno y sus hermanos: la diferencia queda como descuento
 * (se suma a lo perdonado). Todo o nada, con los cargos bloqueados y los saldos recalculados.
 */
export async function acordarPrecio(a: Acuerdo): Promise<number> {
  const total = leerMonto(a.total);
  const ids = a.lineas.map((l) => Number(l.cargoId));
  if (ids.length === 0) throw new ErrorEscuela("Marca al menos un cargo.");
  if (new Set(ids).size !== ids.length || ids.some((i) => !Number.isInteger(i) || i <= 0)) throw new ErrorEscuela("Hay un cargo repetido o que no existe. Actualiza la página.");
  return db().transaction(async (tx) => {
    const familia = await familiaDe(tx, [a.estudianteId]);
    const filas = await bloquearCargos(tx, ids);
    if (filas.length !== ids.length || filas.some((c) => !familia.includes(c.estudianteId))) throw new ErrorEscuela("Uno de los cargos no es de esta familia.");
    const lineas = a.lineas.map((l) => {
      const c = filas.find((x) => x.id === Number(l.cargoId))!;
      const saldo = aCentavos(c.saldo);
      if (c.estado === "por_confirmar") throw new ErrorEscuela(`“${c.concepto}” tiene un pago por confirmar. Atiéndelo primero en Cobranza.`);
      if (c.estado !== "pendiente" || saldo <= 0 || leerMonto(l.antes) !== saldo) throw new ErrorEscuela(`“${c.concepto}” cambió mientras armabas el acuerdo. Actualiza la página.`);
      const queda = leerMonto(l.queda);
      if (queda > saldo) throw new ErrorEscuela(`A “${c.concepto}” le faltan ${enDolares(saldo)}: no puede quedar en más.`);
      return { c, saldo, queda };
    });
    const suma = lineas.reduce((s, l) => s + l.saldo, 0);
    if (total >= suma) throw new ErrorEscuela(`El total acordado debe ser menor que lo que falta (${enDolares(suma)}).`);
    if (lineas.reduce((s, l) => s + l.queda, 0) !== total) throw new ErrorEscuela(`Lo que queda en cada cargo debe sumar ${enDolares(total)}.`);
    const motivo = (a.motivo ?? "").trim().slice(0, 300);
    let cambiados = 0;
    for (const { c, saldo, queda } of lineas) {
      if (queda === saldo) continue;
      await tx.update(cargos).set({
        estado: queda === 0 ? "pagado" : "pendiente", perdonadoUsd: deCentavos(aCentavos(c.perdonadoUsd) + saldo - queda),
        perdonNota: motivo || c.perdonNota, perdonadoPor: a.usuarioId, perdonadoEl: new Date(),
      }).where(eq(cargos.id, c.id));
      cambiados++;
    }
    return cambiados;
  });
}

export async function anularCargo(cargoId: number) {
  await db().transaction(async (tx) => {
    const [c] = await bloquearCargos(tx, [cargoId]);
    if (!c || c.estado !== "pendiente") throw new ErrorEscuela("Solo se puede anular un cargo pendiente.");
    if (aCentavos(c.abonado) > 0) throw new ErrorEscuela("Este cargo ya tiene dinero abonado: no se puede anular. Usa “Perdonar lo que falta”.");
    await tx.update(cargos).set({ estado: "anulado" }).where(eq(cargos.id, cargoId));
  });
}

/** Cargos que necesitan aviso por correo. Marca cada uno para no avisar dos veces. */
export async function cargosPorAvisar(diasAntes = 3) {
  const base = () => db().select({ c: cargos, saldo: sql<string>`${saldoSql()}`, e: estudiantes, correoCuenta: schema.usuarios.correo }).from(cargos)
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

/** Pagos que tocan a un estudiante: los de sus abonos y los que aún están reportados sobre sus cargos. */
async function pagosDe(tx: Tx | ReturnType<typeof db>, estudianteId: number) {
  return (await tx.execute<{ id: number; estado: string; monto: string; recibo: number | null; captura: string | null; compartido: boolean }>(sql`
    WITH uso AS (
      SELECT reporte_id, estudiante_id FROM cargos WHERE reporte_id IS NOT NULL
      UNION SELECT a.reporte_id, c.estudiante_id FROM abonos a JOIN cargos c ON c.id = a.cargo_id
    )
    SELECT r.id, r.estado, r.monto_usd AS monto, r.numero_recibo AS recibo, r.captura_url AS captura,
           EXISTS (SELECT 1 FROM uso o WHERE o.reporte_id = r.id AND o.estudiante_id <> ${estudianteId}) AS compartido
    FROM reportes_pago r WHERE r.id IN (SELECT reporte_id FROM uso WHERE estudiante_id = ${estudianteId})`)).rows;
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
