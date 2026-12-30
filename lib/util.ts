/** Para comparar lo que se escribe en un buscador: sin acentos, sin mayúsculas y sin espacios de más. */
export const sinAcentos = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export function slugify(texto: string): string {
  return texto
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "sin-titulo";
}

// La escuela está en Venezuela: UTC-4 todo el año, sin horario de verano.
const ZONA = "America/Caracas";

export function fechaLarga(d: Date | null): string {
  if (!d) return "Fecha por anunciar";
  return new Intl.DateTimeFormat("es-VE", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: ZONA }).format(d);
}

export function fechaCorta(d: Date | null): string {
  if (!d) return "Por anunciar";
  return new Intl.DateTimeFormat("es-VE", { weekday: "short", day: "numeric", month: "short", timeZone: ZONA }).format(d).replace(/\./g, "");
}

export function hora(d: Date | null): string {
  if (!d) return "";
  return new Intl.DateTimeFormat("es-VE", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: ZONA }).format(d);
}

/** "2026-12-13T17:00" (hora de Venezuela) → Date */
export function deInputLocal(valor: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(valor)) return null;
  const d = new Date(`${valor.slice(0, 16)}:00-04:00`);
  return isNaN(d.getTime()) ? null : d;
}

/** Date → valor para <input type="datetime-local"> en hora de Venezuela */
export function aInputLocal(d: Date | null): string {
  if (!d) return "";
  return new Date(d.getTime() - 4 * 3600 * 1000).toISOString().slice(0, 16);
}

export function monto(v: string | null): string | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}

export const ESTADOS_FUNCION: Record<string, string> = {
  borrador: "Borrador",
  a_la_venta: "A la venta",
  finalizada: "Finalizada",
  cancelada: "Cancelada",
};

export const usd = (v: number | string) => { const n = Number(v); return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`; };
export const bs = (v: number | string) => `Bs ${Number(v).toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Enlace de WhatsApp. Acepta números venezolanos locales (0412…) o con código de país. */
/** Mensaje de WhatsApp con el enlace de las entradas, listo para enviar. */
export function mensajeEntradas(d: { nombre: string; titulo: string; cuando: string; butacas: number[]; enlace: string }): string {
  const saludo = d.nombre && d.nombre !== "Venta en taquilla" ? `Hola ${d.nombre.split(" ")[0]}, ` : "Hola, ";
  return `${saludo}tu pago fue confirmado. Estas son tus entradas para *${d.titulo}* (${d.cuando}), ${d.butacas.length === 1 ? "butaca" : "butacas"} ${d.butacas.join(", ")}:\n\n${d.enlace}\n\nAhí puedes descargarlas en PDF para mostrar el código QR en la puerta, aunque no haya internet. ¡Te esperamos!\nA-Nelo Escénico`;
}

export function enlaceWhatsApp(telefono: string, texto = ""): string {
  let n = telefono.replace(/\D/g, "");
  if (n.startsWith("0")) n = `58${n.slice(1)}`;
  return `https://wa.me/${n}${texto ? `?text=${encodeURIComponent(texto)}` : ""}`;
}

/** Usuario de ingreso del equipo: un nombre (hgonzalez, h.gonzalez) o un correo. Sin espacios. */
export const usuarioValido = (v: string) => /^[a-z0-9._@+-]{3,80}$/.test(v);

/** El momento de hace `h` horas. */
export const haceHoras = (h: number) => new Date(Date.now() - h * 3600_000);

/** Mensaje de WhatsApp para entregar un cupón de entradas gratis. */
export function mensajeCupon(d: { para: string; titulo: string; cuando: string; cantidad: number; codigo: string; enlace: string; butacas?: number[]; listas?: boolean; ruleta?: boolean }): string {
  const saludo = d.para ? `Hola, familia de ${d.para}.` : "Hola.";
  if (d.listas) {
    return `${saludo} Les invitamos a *${d.titulo}* (${d.cuando}).\n\nSus *${d.cantidad} entradas* ya están listas${d.butacas?.length ? `, butacas *${d.butacas.join(", ")}*` : ""}. Las pueden ver aquí:\n${d.enlace}\n\nEn la puerta presenten la tarjeta del cupón o ese enlace (código *${d.codigo}*). Pueden entrar todos juntos o a medida que lleguen.\nA-Nelo Escénico`;
  }
  if (d.ruleta && !d.butacas?.length) {
    return `${saludo} Les invitamos a *${d.titulo}* (${d.cuando}).\n\nEste cupón vale por *${d.cantidad} ${d.cantidad === 1 ? "entrada gratis" : "entradas gratis"}*. Las butacas se sortean con una *ruleta*: entren aquí, escriban su nombre y giren. Les tocará un grupo de butacas juntas al azar y recibirán las entradas con código QR:\n${d.enlace}\n\nCódigo del cupón: *${d.codigo}*\nA-Nelo Escénico`;
  }
  const pasos = d.butacas?.length
    ? `Sus butacas son: *${d.butacas.join(", ")}*. Entren aquí y escriban su nombre para recibir las entradas con código QR:`
    : "Entren aquí, elijan sus butacas y escriban su nombre para recibir las entradas con código QR:";
  return `${saludo} Les invitamos a *${d.titulo}* (${d.cuando}).\n\nEste cupón vale por *${d.cantidad} ${d.cantidad === 1 ? "entrada gratis" : "entradas gratis"}*. ${pasos}\n${d.enlace}\n\nCódigo del cupón: *${d.codigo}*\nA-Nelo Escénico`;
}

/** Mensaje para el grupo de WhatsApp de las familias: cada una busca su cupón con el nombre del estudiante. */
export function mensajeRuleta(d: { titulo: string; cuando: string; enlace: string; ejemplo: string }): string {
  return `Hola, familias. Les invitamos a *${d.titulo}* (${d.cuando}). Las entradas son gratis y las butacas se sortean con una *ruleta*.\n\n1. Entren aquí: ${d.enlace}\n2. Escriban el nombre del estudiante *pegado*, así: *${d.ejemplo}*\n3. Escriban su nombre y giren la ruleta: les tocará un grupo de butacas juntas al azar, y recibirán sus entradas con código QR.\n\nSi no encuentran su cupón, escríbannos y les enviamos su código.\nA-Nelo Escénico`;
}

// ---------- Inscripciones ----------

/** Interruptor de inscripciones que maneja la escuela desde el panel. */
export type Inscripciones = { abierto: boolean; periodo: string; mesInicio: string; diasPago: number };
export const INSCRIPCIONES_INICIAL: Inscripciones = { abierto: false, periodo: "", mesInicio: "", diasPago: 7 };

export const MAX_HERMANOS = 6;

const MESES_ANIO = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
/** "2027-01" → "enero 2027" */
export const nombreMes = (m: string) => `${MESES_ANIO[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

/** "2026-12" + 2 → "2027-02" */
export function sumarMeses(periodo: string, n: number): string {
  const total = Number(periodo.slice(0, 4)) * 12 + Number(periodo.slice(5, 7)) - 1 + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

/** Meses que se pueden elegir como primera mensualidad: el actual y los 11 siguientes. */
export const mesesPrimeraMensualidad = (actual: string) => Array.from({ length: 12 }, (_, i) => sumarMeses(actual, i));

/** Años cumplidos en la fecha de referencia (ambas AAAA-MM-DD). */
export function edadEn(nacimiento: string, referencia: string): number {
  return Number(referencia.slice(0, 4)) - Number(nacimiento.slice(0, 4)) - (referencia.slice(5) < nacimiento.slice(5) ? 1 : 0);
}

type ConEdades = { id: number; nombre: string; activo: boolean; edadMin: number | null; edadMax: number | null };

/** El primer grupo visible cuyo rango de edades incluye esa edad. Sin rangos configurados no hay sugerencia. */
export function sugerirNivel<T extends ConEdades>(niveles: T[], edad: number | null): T | null {
  if (edad == null) return null;
  return niveles.find((n) => n.activo && (n.edadMin != null || n.edadMax != null) && (n.edadMin == null || edad >= n.edadMin) && (n.edadMax == null || edad <= n.edadMax)) ?? null;
}

/** Mensaje de campaña para compartir en WhatsApp y redes. */
export function mensajeCampana(d: { periodo: string; mesInicio: string; ciudad: string; enlace: string }): string {
  return `🎭 *¡Inscripciones abiertas ${d.periodo}!*\n\nA-Nelo | Escuela de Teatro${d.ciudad ? ` (${d.ciudad})` : ""} abre sus inscripciones para niños y jóvenes.${d.mesInicio ? ` Las clases empiezan en ${nombreMes(d.mesInicio)}.` : ""}\n\nInscribe a tus hijos en línea, en pocos minutos:\n${d.enlace}\n\nDespués te escribimos por WhatsApp para confirmar el grupo y el horario.\n¡Te esperamos en escena!`;
}

/** Invitación a renovar para quien ya es alumno. */
export function mensajeRenovar(d: { representante: string; alumno: string; periodo: string }): string {
  const saludo = d.representante ? `Hola ${d.representante.split(" ")[0]}, ` : "Hola, ";
  return `${saludo}ya estamos en las inscripciones ${d.periodo} de A-Nelo Escénico. ¿Contamos con *${d.alumno}* este período? Respóndenos por aquí para renovar su inscripción.\n\n¡Gracias!`;
}

/** Aviso al representante cuando la inscripción (o renovación) queda lista. */
export function mensajeInscrito(d: {
  representante: string; alumno: string; periodo: string; grupo: string; horario: string; monto: string | null; pagada: boolean;
  mesInicio: string; primeraMensualidad?: string; falta?: string | null; cubierta?: boolean; correo: string;
  /** La beca en palabras, y si no hay nada que pagar por ahora. */
  beca?: string; sinPagos?: boolean; enlaceClave: string | null; dias: number; ingresar: string | null;
}): string {
  const datos = [
    d.grupo && `Grupo: *${d.grupo}*`,
    d.horario && `Horario: ${d.horario}`,
    d.mesInicio && `Las clases empiezan en ${nombreMes(d.mesInicio)}`,
    d.beca,
    d.primeraMensualidad && `La primera mensualidad ${d.beca ? "que se paga " : ""}es la de *${nombreMes(d.primeraMensualidad)}*`,
    d.monto && `Inscripción: *${d.monto}*${d.pagada ? " (ya pagada)" : d.cubierta ? " (no tiene que pagar nada)" : d.falta ? ` (falta ${d.falta})` : ""}`,
  ].filter(Boolean) as string[];
  const lineas = [
    `${d.representante ? `Hola ${d.representante.split(" ")[0]}` : "Hola"}, ¡*${d.alumno}* ya tiene su cupo en A-Nelo Escénico${d.periodo ? ` para el período ${d.periodo}` : ""}!`,
    "",
    ...datos,
  ];
  const para = d.sinPagos ? "Para ver su cuenta" : "Para pagar y ver su cuenta";
  if (d.enlaceClave) lineas.push("", `${para}, crea tu clave aquí (vale ${d.dias} días y sirve una sola vez):`, d.enlaceClave, "", `Tu usuario es tu correo: ${d.correo}`);
  else if (d.ingresar) lineas.push("", `${para}, entra al portal con tu correo (${d.correo}) y tu clave:`, d.ingresar);
  else if (!d.sinPagos) lineas.push("", "Para pagar, pasa por la escuela o respóndenos por aquí.");
  return `${lineas.join("\n")}\n\nA-Nelo Escénico`;
}

// ---------- Becas ----------

/** Beca de un estudiante. Los meses van como AAAA-MM; vacío = sin límite por ese lado. */
export type Beca = { pct: number; desde: string; hasta: string; mensualidad: boolean; inscripcion: boolean };
type ConBeca = { becaPct: number; becaDesde: string; becaHasta: string; becaMensualidad: boolean; becaInscripcion: boolean };

export const becaDe = (e: ConBeca): Beca => ({ pct: e.becaPct, desde: e.becaDesde, hasta: e.becaHasta, mensualidad: e.becaMensualidad, inscripcion: e.becaInscripcion });
const enRango = (b: Beca, mes: string) => (!b.desde || mes >= b.desde) && (!b.hasta || mes <= b.hasta);
export const becaCubreMes = (b: Beca, mes: string) => b.pct > 0 && b.mensualidad && enRango(b, mes);
/** La inscripción se cubre si la beca está vigente al inscribir o empieza con la primera mensualidad. */
export const becaCubreInscripcion = (b: Beca, actual: string, primera: string) => b.pct > 0 && b.inscripcion && (enRango(b, actual) || b.desde === primera);
/** Centavos que cubre la beca de un precio en centavos. */
export const becaCentavos = (precio: number, pct: number) => precio - Math.round((precio * (100 - pct)) / 100);
/** Tiene beca ahora o la tendrá (no ha terminado). */
export const becaVigente = (b: Beca, actual: string) => b.pct > 0 && (!b.hasta || b.hasta >= actual);

/** "Beca 100% hasta junio 2027". Vacío si no tiene o ya terminó. */
export function etiquetaBeca(b: Beca, actual: string): string {
  if (!becaVigente(b, actual)) return "";
  const que = b.mensualidad ? "" : " en la inscripción";
  if (b.desde > actual) return `Beca ${b.pct}%${que} desde ${nombreMes(b.desde)}${b.hasta ? ` hasta ${nombreMes(b.hasta)}` : ""}`;
  return `Beca ${b.pct}%${que}${b.hasta ? ` hasta ${nombreMes(b.hasta)}` : ""}`;
}

/** La beca en palabras: "Beca 100% de enero a junio 2027. Vuelve a pagar en julio". */
export function resumenBeca(b: Beca): string {
  if (b.pct <= 0) return "";
  if (!b.mensualidad) return `Beca ${b.pct}% solo en la inscripción. La mensualidad se paga completa`;
  const incluye = b.inscripcion ? ". Incluye la inscripción" : "";
  if (!b.hasta) return `Beca ${b.pct}%${b.desde ? ` desde ${nombreMes(b.desde)}` : ""}, sin fecha de fin${incluye}`;
  const mismoAnio = b.desde.slice(0, 4) === b.hasta.slice(0, 4);
  const rango = !b.desde ? `hasta ${nombreMes(b.hasta)}` : b.desde === b.hasta ? `en ${nombreMes(b.desde)}` : `de ${mismoAnio ? nombreMes(b.desde).split(" ")[0] : nombreMes(b.desde)} a ${nombreMes(b.hasta)}`;
  const sigue = sumarMeses(b.hasta, 1);
  const vuelve = sigue.slice(0, 4) === b.hasta.slice(0, 4) ? nombreMes(sigue).split(" ")[0] : nombreMes(sigue);
  return `Beca ${b.pct}% ${rango}${incluye}. Vuelve a pagar ${b.pct < 100 ? "completo " : ""}en ${vuelve}`;
}

// ---------- Precio acordado ----------

/** Reparte el total acordado (centavos) en proporción a lo que falta de cada cargo, sin perder ni un centavo. */
export function repartirAcuerdo(saldos: number[], total: number): number[] {
  const suma = saldos.reduce((s, v) => s + v, 0);
  if (suma <= 0 || total < 0 || total > suma) return saldos.slice();
  const partes = saldos.map((v, i) => ({ i, queda: Math.floor((total * v) / suma), resto: (total * v) % suma }));
  let sobran = total - partes.reduce((s, p) => s + p.queda, 0);
  for (const p of [...partes].sort((a, b) => b.resto - a.resto || a.i - b.i)) {
    if (sobran <= 0) break;
    p.queda++; sobran--;
  }
  return partes.map((p) => p.queda);
}
