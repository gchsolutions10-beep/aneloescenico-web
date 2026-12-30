"use server";

import bcrypt from "bcryptjs";
import { and, eq } from "drizzle-orm";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { db, schema } from "@/db";
import type { Estado } from "./acciones";
import { enviarCorreo, urlBase } from "./correo";
import { getConfig } from "./datos";
import * as e from "./escuela";
import { crearSesion, exigirAdmin, exigirRepresentante } from "./sesion";
import { getTasa } from "./tasa";
import { enlaceWhatsApp } from "./util";

const { estudiantes, usuarios, cargos, reportesPago } = schema;
const txt = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const entero = (f: FormData, k: string) => Number.parseInt(txt(f, k), 10) || 0;
const fecha = (f: FormData, k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(txt(f, k)) ? txt(f, k) : null);
const dinero = (f: FormData, k: string) => {
  const v = txt(f, k).replace(",", ".");
  return v !== "" && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v).toFixed(2) : null;
};
const captura = (f: FormData) => {
  const v = txt(f, "capturaUrl");
  return v.startsWith("/uploads/") || /^https:\/\/[a-z0-9.-]+\.public\.blob\.vercel-storage\.com\//.test(v) ? v : null;
};
const mensaje = (x: unknown) => { if (x instanceof e.ErrorEscuela) return x.message; throw x; };
const conError = (ruta: string, x: unknown) => `${ruta}${ruta.includes("?") ? "&" : "?"}error=${encodeURIComponent(mensaje(x))}`;
const correoValido = (c: string) => /^\S+@\S+\.\S+$/.test(c);
/** La beca del formulario, o null si la casilla no está marcada. */
const leerBeca = (f: FormData): e.BecaEntrada | null => (f.get("becaActiva") ? {
  pct: txt(f, "becaPct"), desde: txt(f, "becaDesde"), duracion: txt(f, "becaDuracion"), hasta: txt(f, "becaHastaMes"), cubre: txt(f, "becaCubre"), nota: txt(f, "becaNota"),
} : null);
/**
 * La pantalla del panel a la que hay que regresar (lista, pestaña, filtro y ficha abierta).
 * Solo se aceptan direcciones de estas tres pantallas; si no, la de siempre.
 */
const volver = (f: FormData, porDefecto: string) => {
  const v = txt(f, "volver");
  return /^\/admin\/(inscripciones|estudiantes|cobranza)\?[\w=&%+.*-]*$/.test(v) ? v : porDefecto;
};
const diaDeCobro = async () => (await getConfig()).cobros.diaVencimiento;

// ---------- Inscripciones ----------

export type EstadoSolicitud = { error?: string; enviado?: { creadas: number; repetidas: number } } | null;

function leerSolicitud(f: FormData): e.DatosSolicitud {
  const lista = (k: string) => f.getAll(k).map(String);
  const apellidos = lista("apellidos"), fechas = lista("fechaNacimiento"), obs = lista("observaciones");
  return {
    repNombre: txt(f, "repNombre"), repCedula: txt(f, "repCedula"), repTelefono: txt(f, "repTelefono"), repCorreo: txt(f, "repCorreo"),
    ninos: lista("nombres").map((nombres, i) => ({ nombres, apellidos: apellidos[i] ?? "", fechaNacimiento: fechas[i] ?? "", observaciones: obs[i] ?? "" })),
  };
}

const SIN_AUTORIZACION = "Marca la casilla: debes confirmar que eres su representante y autorizas la inscripción.";

/** Formulario público de /inscripciones. La respuesta es la misma exista o no la cuenta o el niño. */
export async function enviarInscripcion(_: EstadoSolicitud, f: FormData): Promise<EstadoSolicitud> {
  if (txt(f, "sitio")) return { enviado: { creadas: 1, repetidas: 0 } }; // campo trampa para robots
  if (!f.get("autorizo")) return { error: SIN_AUTORIZACION };
  try {
    const r = await e.enviarSolicitud(leerSolicitud(f));
    return { enviado: { creadas: r.creadas + r.repetidas, repetidas: 0 } };
  } catch (x) { return { error: mensaje(x) }; }
}

/** El representante con sesión inscribe a otro hijo desde su portal. */
export async function inscribirDesdePortal(_: EstadoSolicitud, f: FormData): Promise<EstadoSolicitud> {
  const s = await exigirRepresentante();
  if (!f.get("autorizo")) return { error: SIN_AUTORIZACION };
  try {
    // El correo es siempre el de su cuenta.
    const r = await e.enviarSolicitud({ ...leerSolicitud(f), repCorreo: s.correo }, s.id);
    if (r.creadas === 0) return { error: "Ya está inscrito o tiene una solicitud en revisión. Míralo en tu portal." };
  } catch (x) { return { error: mensaje(x) }; }
  redirect("/portal?solicitud=1");
}

export async function accionGuardarInscripciones(f: FormData) {
  await exigirAdmin();
  const accion = txt(f, "accion");
  let destino = `/admin/inscripciones?ok=${Date.now()}`;
  try {
    const antes = await e.leerInscripciones();
    const abierto = accion === "abrir" ? true : accion === "cerrar" ? false : antes.abierto;
    // Cerrar siempre funciona, aunque los campos estén a medias.
    const dias = txt(f, "diasPago");
    await e.guardarInscripciones(accion === "cerrar" ? { ...antes, abierto } : { abierto, periodo: txt(f, "periodo"), mesInicio: txt(f, "mesInicio"), diasPago: dias === "" ? antes.diasPago : Number(dias) });
    updateTag("config");
  } catch (x) { destino = conError("/admin/inscripciones", x); }
  redirect(destino);
}

export type Aviso = { texto?: string; url?: string; error?: string } | null;

/** Prepara el mensaje de WhatsApp. Se devuelve a la pantalla: el enlace de la clave nunca pasa por la dirección del panel. */
export async function prepararAviso(_: Aviso, f: FormData): Promise<Aviso> {
  await exigirAdmin();
  try {
    const { telefono, texto } = await e.avisoInscripcion(entero(f, "id"), urlBase());
    return { texto, url: enlaceWhatsApp(telefono, texto) };
  } catch (x) { return { error: mensaje(x) }; }
}

export async function crearMiClave(_: Estado, f: FormData): Promise<Estado> {
  const nueva = String(f.get("nueva") ?? "");
  if (nueva !== String(f.get("repetir") ?? "")) return { error: "Las dos claves no coinciden." };
  try {
    const u = await e.crearClaveConEnlace(txt(f, "t"), nueva);
    await crearSesion({ id: u.id, nombre: u.nombre, correo: u.correo, rol: "representante" });
  } catch (x) { return { error: mensaje(x) }; }
  redirect("/portal");
}

export async function accionRenovar(f: FormData) {
  await exigirAdmin();
  const id = entero(f, "id");
  const ficha = txt(f, "desde") === "ficha";
  const ruta = ficha ? `/admin/estudiantes/${id}` : volver(f, "/admin/inscripciones?tab=renovar");
  let destino = `${ruta}${ruta.includes("?") ? "&" : "?"}ok=${Date.now()}`;
  try {
    const n = await e.renovarEstudiante(id, entero(f, "nivelId"), await diaDeCobro(), txt(f, "primera"), leerBeca(f), Boolean(f.get("becaAplicar")));
    if (n) destino += `&becaCambios=${n}`;
  }
  catch (x) { destino = conError(ruta, x); }
  redirect(destino);
}

export async function pagarCargos(_: Estado, f: FormData): Promise<Estado> {
  const s = await exigirRepresentante();
  const valores = { metodo: txt(f, "metodo"), referencia: txt(f, "referencia"), capturaUrl: captura(f) ?? "", montoUsd: txt(f, "montoUsd") };
  let id: number;
  try {
    const tasa = await getTasa();
    id = await e.reportarPagoEscuela({ usuarioId: s.id, cargoIds: f.getAll("cargo").map(Number), metodo: valores.metodo, referencia: valores.referencia, capturaUrl: captura(f), tasa: tasa?.valor ?? null, montoUsd: txt(f, "montoUsd"), esEquipo: false });
  } catch (x) {
    return { error: mensaje(x), valores };
  }
  redirect(`/portal?reportado=${id}`);
}

// ---------- Panel: inscripciones y estudiantes ----------

export async function accionAprobar(f: FormData) {
  await exigirAdmin();
  const id = entero(f, "id");
  let destino = `/admin/inscripciones?aprobado=${id}&ok=${Date.now()}`;
  try {
    await e.aprobarInscripcion(id, await diaDeCobro(), entero(f, "nivelId"), txt(f, "primera"), leerBeca(f));
    const [est] = await db().select().from(estudiantes).where(eq(estudiantes.id, id));
    if (est?.repCorreo) await enviarCorreo(est.repCorreo, "Inscripción aprobada", `Hola ${est.repNombre}:\n\n${est.nombres} ${est.apellidos} fue admitido en la escuela. Entra al portal para ${est.becaPct > 0 && est.becaInscripcion ? "ver su cuenta" : "ver y pagar la inscripción"}:\n${urlBase()}/portal\n\nTu usuario es este correo. Si todavía no tienes clave, la escuela te envía por WhatsApp el enlace para crearla.\n\nA-Nelo Escénico`);
  } catch (x) { destino = conError("/admin/inscripciones", x); }
  redirect(destino);
}

export async function accionRechazarSolicitud(f: FormData) {
  await exigirAdmin();
  await e.rechazarInscripcion(entero(f, "id"), txt(f, "motivo"));
  redirect(`/admin/inscripciones?ok=${Date.now()}`);
}

export async function guardarEstudiante(f: FormData) {
  await exigirAdmin();
  const id = entero(f, "id");
  const estado = txt(f, "estado");
  const datos = {
    nombres: txt(f, "nombres"), apellidos: txt(f, "apellidos"), fechaNacimiento: fecha(f, "fechaNacimiento"), nivelId: entero(f, "nivelId") || null,
    repNombre: txt(f, "repNombre"), repCedula: txt(f, "repCedula"), repTelefono: txt(f, "repTelefono"),
    repCorreo: txt(f, "repCorreo").toLowerCase(), observaciones: txt(f, "observaciones"), notas: txt(f, "notas"),
  };
  if (!datos.nombres || !datos.apellidos) redirect(`/admin/estudiantes/${id || "nuevo"}?error=${encodeURIComponent("Faltan los nombres o los apellidos.")}`);
  if (id) {
    await db().update(estudiantes).set({ ...datos, ...(estado in e.ESTADOS_ESTUDIANTE ? { estado } : {}) }).where(eq(estudiantes.id, id));
    redirect(`/admin/estudiantes/${id}?ok=${Date.now()}`);
  }
  // Creado por el equipo: entra directamente como activo, con su inscripción y mensualidad.
  const beca = leerBeca(f);
  try { if (beca) e.validarBeca(beca, e.periodoActual()); } catch (x) { redirect(conError("/admin/estudiantes/nuevo", x)); }
  const [nuevo] = await db().insert(estudiantes).values(datos).returning();
  let destino = `/admin/estudiantes/${nuevo.id}?ok=${Date.now()}`;
  try { await e.aprobarInscripcion(nuevo.id, await diaDeCobro(), undefined, txt(f, "primera"), beca); } catch (x) { destino = conError(`/admin/estudiantes/${nuevo.id}`, x); }
  redirect(destino);
}

/** Da acceso al portal: crea la cuenta del representante o vincula una que ya exista con ese correo. */
export async function darAccesoPortal(f: FormData) {
  await exigirAdmin();
  const id = entero(f, "id");
  const ruta = `/admin/estudiantes/${id}?tab=portal`;
  const correo = txt(f, "correo").toLowerCase();
  const clave = String(f.get("clave") ?? "");
  const [est] = await db().select().from(estudiantes).where(eq(estudiantes.id, id));
  if (!est || !correoValido(correo)) redirect(`${ruta}&error=${encodeURIComponent("Escribe un correo válido para el representante.")}`);
  let [u] = await db().select().from(usuarios).where(eq(usuarios.correo, correo));
  if (u && u.rol !== "representante") redirect(`${ruta}&error=${encodeURIComponent("Ese correo pertenece a un miembro del equipo.")}`);
  if (!u) {
    if (clave.length < 8) redirect(`${ruta}&error=${encodeURIComponent("Escribe una clave inicial de al menos 8 caracteres.")}`);
    [u] = await db().insert(usuarios).values({ nombre: est.repNombre || "Representante", correo, telefono: est.repTelefono, cedula: est.repCedula, claveHash: await bcrypt.hash(clave, 12), rol: "representante" }).returning();
  }
  await db().update(estudiantes).set({ representanteId: u.id, repCorreo: est.repCorreo || correo }).where(eq(estudiantes.id, id));
  redirect(`${ruta}&ok=${Date.now()}`);
}

export async function quitarAccesoPortal(f: FormData) {
  await exigirAdmin();
  await db().update(estudiantes).set({ representanteId: null }).where(eq(estudiantes.id, entero(f, "id")));
  redirect(`/admin/estudiantes/${entero(f, "id")}?tab=portal&ok=${Date.now()}`);
}

// ---------- Panel: becas y precio acordado ----------

export async function accionGuardarBeca(f: FormData) {
  await exigirAdmin();
  const id = entero(f, "id");
  const ruta = `/admin/estudiantes/${id}`;
  let destino: string;
  try {
    const quitar = txt(f, "accion") === "quitar";
    const beca = quitar ? null : leerBeca(f);
    if (!quitar && !beca) throw new e.ErrorEscuela("Marca “Tiene beca” para guardarla, o usa “Quitar la beca”.");
    const n = await e.guardarBeca(id, beca, await diaDeCobro(), Boolean(f.get("becaAplicar")));
    destino = `${ruta}?ok=${Date.now()}&becaCambios=${n}`;
  } catch (x) { destino = conError(ruta, x); }
  redirect(destino);
}

export async function accionExtenderBeca(f: FormData) {
  await exigirAdmin();
  const id = entero(f, "id");
  const ruta = txt(f, "desde") === "inicio" ? "/admin" : `/admin/estudiantes/${id}`;
  let destino: string;
  try {
    const n = await e.extenderBeca(id, entero(f, "meses"), await diaDeCobro());
    destino = `${ruta}?ok=${Date.now()}&becaCambios=${n}`;
  } catch (x) { destino = conError(ruta, x); }
  redirect(destino);
}

export async function accionAcordarPrecio(_: Estado, f: FormData): Promise<Estado> {
  const s = await exigirAdmin();
  const id = entero(f, "estudianteId");
  try {
    let lineas: unknown;
    try { lineas = JSON.parse(txt(f, "lineas")); } catch { lineas = null; }
    if (!Array.isArray(lineas) || lineas.length > 60 || lineas.some((l) => !l || typeof l !== "object")) throw new e.ErrorEscuela("No se pudo leer el acuerdo. Actualiza la página.");
    await e.acordarPrecio({ usuarioId: s.id, estudianteId: id, total: txt(f, "total"), motivo: txt(f, "motivo"), lineas: lineas as e.Acuerdo["lineas"] });
  } catch (x) { return { error: mensaje(x) }; }
  redirect(`/admin/estudiantes/${id}?tab=cuenta&ok=${Date.now()}`);
}

// ---------- Panel: cargos y cobranza ----------

export async function agregarCargo(f: FormData) {
  await exigirAdmin();
  const id = entero(f, "estudianteId");
  const monto = dinero(f, "monto");
  if (!monto || !txt(f, "concepto")) redirect(`/admin/estudiantes/${id}?tab=cuenta&error=${encodeURIComponent("Escribe el concepto y el monto del cargo.")}`);
  await db().insert(cargos).values({ estudianteId: id, tipo: "otro", concepto: txt(f, "concepto"), montoUsd: monto, venceEl: fecha(f, "venceEl") ?? e.hoy() });
  redirect(`/admin/estudiantes/${id}?tab=cuenta&ok=${Date.now()}`);
}

export async function accionAnularCargo(f: FormData) {
  await exigirAdmin();
  const id = entero(f, "estudianteId");
  let destino = `/admin/estudiantes/${id}?tab=cuenta&ok=${Date.now()}`;
  try { await e.anularCargo(entero(f, "id")); } catch (x) { destino = conError(`/admin/estudiantes/${id}?tab=cuenta`, x); }
  redirect(destino);
}

/** Lee el reparto que armó el formulario. Los saldos se recalculan en el servidor. */
function leerReparto(f: FormData): e.Reparto {
  let lineas: unknown;
  try { lineas = JSON.parse(txt(f, "reparto")); } catch { lineas = null; }
  if (!Array.isArray(lineas) || lineas.length > 60 || lineas.some((l) => !l || typeof l !== "object")) throw new e.ErrorEscuela("No se pudo leer el reparto. Actualiza la página.");
  return { recibido: txt(f, "recibido"), lineas: lineas as e.Linea[] };
}

/** Cobro hecho en la escuela (efectivo, punto, o pago móvil verificado en el momento). */
export async function cobrarEnEscuela(_: Estado, f: FormData): Promise<Estado> {
  const s = await exigirAdmin();
  const id = entero(f, "estudianteId");
  let recibo: number;
  try {
    const tasa = await getTasa();
    recibo = await e.cobrarPago({ usuarioId: s.id, estudianteId: id, metodo: txt(f, "metodo"), referencia: txt(f, "referencia"), tasa: tasa?.valor ?? null, diaVencimiento: (await getConfig()).cobros.diaVencimiento, reparto: leerReparto(f) });
  } catch (x) { return { error: mensaje(x) }; }
  redirect(`${volver(f, `/admin/estudiantes/${id}?tab=cuenta`)}&recibo=${recibo}&ok=${Date.now()}`);
}

export async function accionPerdonar(f: FormData) {
  const s = await exigirAdmin();
  const id = entero(f, "estudianteId");
  let destino = `/admin/estudiantes/${id}?tab=cuenta&ok=${Date.now()}`;
  try { await e.perdonarCargo(entero(f, "id"), s.id, txt(f, "motivo")); } catch (x) { destino = conError(`/admin/estudiantes/${id}?tab=cuenta`, x); }
  redirect(destino);
}

export async function accionQuitarPerdon(f: FormData) {
  await exigirAdmin();
  const id = entero(f, "estudianteId");
  let destino = `/admin/estudiantes/${id}?tab=cuenta&ok=${Date.now()}`;
  try { await e.quitarPerdon(entero(f, "id")); } catch (x) { destino = conError(`/admin/estudiantes/${id}?tab=cuenta`, x); }
  redirect(destino);
}

async function avisarReporte(id: number, asunto: string, texto: string) {
  const [r] = await db().select({ correo: usuarios.correo, nombre: usuarios.nombre }).from(reportesPago).innerJoin(usuarios, eq(reportesPago.usuarioId, usuarios.id)).where(and(eq(reportesPago.id, id), eq(usuarios.rol, "representante")));
  if (r) await enviarCorreo(r.correo, asunto, `Hola ${r.nombre}:\n\n${texto}\n\nA-Nelo Escénico`);
}

const avisarConfirmado = (id: number) => avisarReporte(id, "Pago confirmado: tu recibo está listo", `Confirmamos tu pago. Puedes ver e imprimir el recibo aquí:\n${urlBase()}/recibo/${id}`);

export async function accionConfirmarReporte(f: FormData) {
  const s = await exigirAdmin();
  const id = entero(f, "id");
  let destino = `/admin/cobranza?ok=${Date.now()}`;
  try {
    await e.confirmarReporte(id, s.id);
    await avisarConfirmado(id);
  } catch (x) { destino = conError("/admin/cobranza", x); }
  redirect(destino);
}

/** Confirma corrigiendo el monto o moviendo el dinero a otros cargos. */
export async function accionConfirmarConReparto(_: Estado, f: FormData): Promise<Estado> {
  const s = await exigirAdmin();
  const id = entero(f, "id");
  try {
    await e.confirmarReporte(id, s.id, { ...leerReparto(f), diaVencimiento: (await getConfig()).cobros.diaVencimiento });
    await avisarConfirmado(id);
  } catch (x) { return { error: mensaje(x) }; }
  redirect(`/admin/cobranza?ok=${Date.now()}`);
}

export async function accionRechazarReporte(f: FormData) {
  const s = await exigirAdmin();
  const id = entero(f, "id");
  let destino = `/admin/cobranza?ok=${Date.now()}`;
  try {
    await e.rechazarReporte(id, s.id, txt(f, "motivo"));
    await avisarReporte(id, "No pudimos verificar tu pago", `Motivo: ${txt(f, "motivo") || "no encontramos el pago con esa referencia"}. Los cargos siguen pendientes; puedes reportar el pago de nuevo en el portal:\n${urlBase()}/portal`);
  } catch (x) { destino = conError("/admin/cobranza", x); }
  redirect(destino);
}

export async function accionGenerarMensualidades() {
  await exigirAdmin();
  const n = await e.generarMensualidades(e.periodoActual(), (await getConfig()).cobros.diaVencimiento);
  redirect(`/admin/cobranza?generadas=${n}`);
}

export async function accionEliminarEstudiante(f: FormData) {
  await exigirAdmin();
  const { limpiarArchivos } = await import("./archivos");
  await limpiarArchivos(await e.eliminarEstudiante(entero(f, "id"), f.get("borrarCuenta") === "on"));
  updateTag("protagonistas"); updateTag("funciones");
  redirect("/admin/estudiantes?borrado=1");
}
