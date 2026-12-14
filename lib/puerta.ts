// Control de puerta: ingreso, salida temporal y regreso con la misma entrada.
// Cada cambio es un UPDATE condicionado: si dos puertas escanean la misma entrada
// en el mismo instante, solo una registra el movimiento.
import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { fechaCorta, hora } from "./util";

const { entradas, funciones, ordenes, movimientosPuerta, usuarios } = schema;

export type EstadoPuerta = "sin_usar" | "dentro" | "fuera" | "anulada";
export type Movida = "entrar" | "salir" | "deshacer";

export type FichaEntrada = {
  codigo: string; numero: number; zona: string; estado: EstadoPuerta;
  /** Hora del último cambio (ingreso o salida), ya escrita para mostrar. */
  desde: string | null;
};
export type Consulta =
  | { resultado: "inexistente"; codigo: string }
  | {
      resultado: "ok"; entrada: FichaEntrada; ordenCodigo: string; comprador: string; estadoOrden: string;
      funcion: { id: number; titulo: string; cuando: string; esHoy: boolean };
      hermanas: FichaEntrada[];
      historial: { tipo: string; cuando: string; quien: string }[];
      conteo: { dentro: number; fuera: number; total: number };
      /** Lo que acaba de pasar, si se pidió un movimiento. */
      hecho?: { ok: boolean; mensaje: string };
    };

const VALIDAS = ["pagada"];
export const limpiarCodigo = (c: string) => {
  // El QR trae el enlace completo (…/admin/validar?c=CODIGO o, en la tarjeta de un cupón,
  // …/cupon/CODIGO); también se acepta el código suelto.
  const m = /[?&]c=([A-Za-z0-9-]+)/.exec(c) ?? /\/cupon\/([A-Za-z0-9-]+)/.exec(c);
  return (m ? m[1] : c).toUpperCase().replace(/[^A-Z0-9]/g, "");
};
const dia = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas" }).format(d);
const cuando = (d: Date | null) => (d ? `${fechaCorta(d)} · ${hora(d)}` : null);
/** La función es hoy (en hora de Venezuela). Una función sin fecha nunca es "hoy". */
const esDeHoy = (d: Date | null) => Boolean(d && dia(d) === dia(new Date()));

function estadoDe(e: typeof entradas.$inferSelect, estadoOrden: string): EstadoPuerta {
  if (!VALIDAS.includes(estadoOrden) || e.anuladaEl) return "anulada";
  if (!e.usadaEl) return "sin_usar";
  return e.fueraDesde ? "fuera" : "dentro";
}
const ficha = (e: typeof entradas.$inferSelect, estadoOrden: string): FichaEntrada => ({
  codigo: e.codigo, numero: e.numero, zona: e.zona, estado: estadoDe(e, estadoOrden), desde: cuando(e.fueraDesde ?? e.usadaEl),
});

/** Todo lo que la persona de la puerta necesita ver de una entrada. */
/**
 * La tarjeta de un cupón sirve de entrada: su código lleva a una de las entradas emitidas con él
 * (primero las que faltan por entrar), y desde ahí la puerta muestra el grupo completo.
 */
async function deCupon(codigo: string): Promise<string> {
  if (codigo.length !== 6) return codigo;
  const [ya] = await db().select({ id: entradas.id }).from(entradas).where(eq(entradas.codigo, codigo));
  if (ya) return codigo;
  const [e] = await db().select({ codigo: entradas.codigo }).from(entradas)
    .innerJoin(ordenes, eq(entradas.ordenId, ordenes.id)).innerJoin(schema.cupones, eq(ordenes.cuponId, schema.cupones.id))
    .where(and(eq(schema.cupones.codigo, codigo), eq(ordenes.estado, "pagada"), isNull(entradas.anuladaEl)))
    .orderBy(sql`${entradas.usadaEl} IS NOT NULL`, asc(entradas.numero)).limit(1);
  return e?.codigo ?? codigo;
}

export async function consultar(codigoCrudo: string): Promise<Consulta> {
  const codigo = await deCupon(limpiarCodigo(codigoCrudo));
  if (!codigo) return { resultado: "inexistente", codigo };
  const [f] = await db().select({ e: entradas, fn: funciones, o: ordenes }).from(entradas)
    .innerJoin(funciones, eq(entradas.funcionId, funciones.id)).innerJoin(ordenes, eq(entradas.ordenId, ordenes.id))
    .where(eq(entradas.codigo, codigo));
  if (!f) return { resultado: "inexistente", codigo };
  const [hermanas, historial, conteo] = await Promise.all([
    db().select().from(entradas).where(eq(entradas.ordenId, f.o.id)).orderBy(asc(entradas.numero)),
    db().select({ tipo: movimientosPuerta.tipo, el: movimientosPuerta.creadoEl, quien: usuarios.nombre }).from(movimientosPuerta)
      .leftJoin(usuarios, eq(usuarios.id, movimientosPuerta.usuarioId)).where(eq(movimientosPuerta.entradaId, f.e.id)).orderBy(desc(movimientosPuerta.creadoEl)).limit(12),
    db().select({
      dentro: sql<number>`count(*) FILTER (WHERE ${entradas.usadaEl} IS NOT NULL AND ${entradas.fueraDesde} IS NULL)::int`,
      fuera: sql<number>`count(*) FILTER (WHERE ${entradas.fueraDesde} IS NOT NULL)::int`,
      total: sql<number>`count(*)::int`,
    }).from(entradas).innerJoin(ordenes, eq(entradas.ordenId, ordenes.id)).where(and(eq(entradas.funcionId, f.fn.id), inArray(ordenes.estado, VALIDAS), isNull(entradas.anuladaEl))),
  ]);
  return {
    resultado: "ok",
    entrada: ficha(f.e, f.o.estado),
    ordenCodigo: f.o.codigo,
    comprador: f.o.compradorNombre,
    estadoOrden: f.o.estado,
    funcion: { id: f.fn.id, titulo: f.fn.titulo, cuando: cuando(f.fn.fechaHora) ?? "Fecha por anunciar", esHoy: esDeHoy(f.fn.fechaHora) },
    hermanas: hermanas.map((h) => ficha(h, f.o.estado)),
    historial: historial.map((h) => ({ tipo: h.tipo, cuando: cuando(h.el) ?? "", quien: h.quien ?? "—" })),
    conteo: conteo[0],
  };
}

/** Aplica un movimiento a una entrada. Devuelve un mensaje para la puerta; nunca lanza por estados inválidos. */
async function moverUna(codigo: string, movida: Movida, usuarioId: number): Promise<{ ok: boolean; mensaje: string }> {
  const [f] = await db().select({ e: entradas, estadoOrden: ordenes.estado, fechaFuncion: funciones.fechaHora }).from(entradas)
    .innerJoin(ordenes, eq(entradas.ordenId, ordenes.id)).innerJoin(funciones, eq(entradas.funcionId, funciones.id)).where(eq(entradas.codigo, codigo));
  if (!f) return { ok: false, mensaje: "La entrada no existe." };
  if (!VALIDAS.includes(f.estadoOrden)) return { ok: false, mensaje: "Esta entrada fue anulada o reembolsada: no puede entrar." };
  if (f.e.anuladaEl) return { ok: false, mensaje: `La butaca ${f.e.numero} fue anulada${f.e.motivoAnulacion ? ` (${f.e.motivoAnulacion})` : ""}: esta entrada ya no sirve.` };
  // Solo se entra el día de la función: una entrada de ayer o de mañana no pasa.
  if (movida === "entrar" && !esDeHoy(f.fechaFuncion)) {
    return { ok: false, mensaje: `La butaca ${f.e.numero} es para ${cuando(f.fechaFuncion) ?? "otra fecha"}, no para hoy. No puede entrar.` };
  }
  const id = f.e.id;
  const ahora = new Date();
  let cambio: { id: number }[] = [];
  let tipo = "";
  if (movida === "entrar") {
    tipo = "entrada";
    // Primer ingreso, o regreso después de una salida temporal.
    cambio = await db().update(entradas).set({ usadaEl: ahora, validadaPor: usuarioId }).where(and(eq(entradas.id, id), isNull(entradas.usadaEl))).returning({ id: entradas.id });
    if (!cambio.length) cambio = await db().update(entradas).set({ fueraDesde: null }).where(and(eq(entradas.id, id), isNotNull(entradas.fueraDesde))).returning({ id: entradas.id });
    if (!cambio.length) return { ok: false, mensaje: `La butaca ${f.e.numero} ya está adentro desde las ${hora(f.e.usadaEl)}.` };
  } else if (movida === "salir") {
    tipo = "salida";
    cambio = await db().update(entradas).set({ fueraDesde: ahora }).where(and(eq(entradas.id, id), isNotNull(entradas.usadaEl), isNull(entradas.fueraDesde))).returning({ id: entradas.id });
    if (!cambio.length) return { ok: false, mensaje: f.e.usadaEl ? "Ya tenía registrada la salida." : "Todavía no ha entrado: no puede registrar salida." };
  } else {
    tipo = "anulado";
    cambio = await db().update(entradas).set({ usadaEl: null, fueraDesde: null, validadaPor: null }).where(and(eq(entradas.id, id), isNotNull(entradas.usadaEl))).returning({ id: entradas.id });
    if (!cambio.length) return { ok: false, mensaje: "La entrada no tenía ingreso que deshacer." };
  }
  await db().insert(movimientosPuerta).values({ entradaId: id, tipo, usuarioId });
  const msg = { entrada: f.e.usadaEl ? `Regresó: butaca ${f.e.numero}.` : `Adelante: butaca ${f.e.numero}.`, salida: `Salida registrada: butaca ${f.e.numero}. Puede volver a entrar con la misma entrada.`, anulado: `Ingreso deshecho: la butaca ${f.e.numero} queda sin usar.` };
  return { ok: true, mensaje: msg[tipo as keyof typeof msg] };
}

/**
 * Mueve una entrada, o varias de la misma compra, y devuelve la consulta actualizada.
 * Con `todas`, se mueven todas las de la compra; con `elegidas`, solo esas (si son de la misma
 * compra: un código ajeno se ignora). Solo se mueven las que están en el estado que corresponde.
 */
export async function mover(codigoCrudo: string, movida: Movida, usuarioId: number, todas = false, elegidas?: string[]): Promise<Consulta> {
  const codigo = await deCupon(limpiarCodigo(codigoCrudo));
  let hecho: { ok: boolean; mensaje: string };
  if (todas || elegidas) {
    const antes = await consultar(codigo);
    if (antes.resultado !== "ok") return antes;
    const pedidas = elegidas ? new Set(elegidas.map(limpiarCodigo)) : null;
    const aptas = antes.hermanas
      .filter((h) => !pedidas || pedidas.has(h.codigo))
      .filter((h) => (movida === "entrar" ? h.estado === "sin_usar" || h.estado === "fuera" : movida === "salir" ? h.estado === "dentro" : h.estado === "dentro" || h.estado === "fuera"));
    const r = await Promise.all(aptas.map((h) => moverUna(h.codigo, movida, usuarioId)));
    const hechas = aptas.filter((_, i) => r[i].ok).map((h) => h.numero).sort((x, y) => x - y);
    const n = hechas.length;
    const verbo = movida === "entrar" ? (n === 1 ? "entró" : "entraron") : movida === "salir" ? (n === 1 ? "salió" : "salieron") : (n === 1 ? "quedó sin usar" : "quedaron sin usar");
    if (n) {
      const tras = await consultar(codigo);
      const faltan = tras.resultado === "ok" ? tras.hermanas.filter((h) => h.estado === "sin_usar" || h.estado === "fuera").length : 0;
      const resto = movida === "entrar" && faltan ? ` Faltan ${faltan} de esta compra por entrar.` : movida === "entrar" ? " Ya entró toda la compra." : "";
      hecho = { ok: true, mensaje: `${n === 1 ? "Butaca" : "Butacas"} ${hechas.join(", ")}: ${verbo}.${resto}` };
    } else {
      hecho = { ok: false, mensaje: "Ninguna de las entradas elegidas estaba en condiciones para eso." };
    }
  } else {
    hecho = await moverUna(codigo, movida, usuarioId);
  }
  const despues = await consultar(codigo);
  return despues.resultado === "ok" ? { ...despues, hecho } : despues;
}

/** Funciones de hoy (hora de Venezuela) que no son borrador: las que se reciben en la puerta. */
export async function funcionesDeHoy() {
  return db().select().from(funciones)
    .where(and(sql`${funciones.estado} <> 'borrador'`, sql`(${funciones.fechaHora} AT TIME ZONE 'America/Caracas')::date = (now() AT TIME ZONE 'America/Caracas')::date`))
    .orderBy(asc(funciones.fechaHora));
}

export type IngresoOtroDia = { codigo: string; numero: number; cuando: string };

/** Entradas de una función que quedaron como "entraron" un día distinto al de la función (por error en la puerta). */
export async function ingresosDeOtroDia(funcionId: number): Promise<IngresoOtroDia[]> {
  const filas = await db().select({ codigo: entradas.codigo, numero: entradas.numero, usadaEl: entradas.usadaEl }).from(entradas)
    .innerJoin(ordenes, eq(entradas.ordenId, ordenes.id)).innerJoin(funciones, eq(entradas.funcionId, funciones.id))
    .where(and(eq(entradas.funcionId, funcionId), inArray(ordenes.estado, VALIDAS), isNotNull(entradas.usadaEl), isNull(entradas.anuladaEl),
      sql`(${entradas.usadaEl} AT TIME ZONE 'America/Caracas')::date <> (${funciones.fechaHora} AT TIME ZONE 'America/Caracas')::date`))
    .orderBy(asc(entradas.numero));
  return filas.map((x) => ({ codigo: x.codigo, numero: x.numero, cuando: cuando(x.usadaEl) ?? "" }));
}

/** Deja sin usar las entradas que se marcaron otro día, para que esas personas entren el día de su función. */
export async function deshacerIngresosDeOtroDia(funcionId: number, usuarioId: number): Promise<number[]> {
  const lista = await ingresosDeOtroDia(funcionId);
  const hechas: number[] = [];
  for (const x of lista) {
    const [m] = await db().update(entradas).set({ usadaEl: null, fueraDesde: null, validadaPor: null })
      .where(and(eq(entradas.codigo, x.codigo), isNotNull(entradas.usadaEl))).returning({ id: entradas.id });
    if (!m) continue;
    await db().insert(movimientosPuerta).values({ entradaId: m.id, tipo: "anulado", usuarioId });
    hechas.push(x.numero);
  }
  return hechas;
}
