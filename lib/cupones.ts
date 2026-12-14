// Cupones de entradas: un código que vale por N entradas gratis para una función.
// No hace falta cuenta ni inscripción: quien tiene el código elige sus butacas y recibe sus entradas.
// Un cupón se puede usar en varias veces hasta completar sus N entradas.
import "server-only";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { codigoAleatorio, detalleYTotal, emitirEntradas, ErrorTaquilla, exigirEnVenta, limpiarVencidas, tomarButacas, validarNumeros } from "./taquilla";

const { cupones, funciones, ordenes, pagos, butacas, zonas } = schema;

export type Cupon = typeof cupones.$inferSelect;

/** El código como se escribe: sin espacios, guiones ni minúsculas. */
export const limpiarCupon = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, "");
/** El código como se muestra: ABC-123. */
export const verCupon = (c: string) => (c.length === 6 ? `${c.slice(0, 3)}-${c.slice(3)}` : c);

/** Entradas ya emitidas con cada cupón (sin contar las anuladas). */
const usadasSql = sql<number>`(SELECT count(*) FROM entradas e JOIN ordenes o ON o.id = e.orden_id
  WHERE o.cupon_id = "cupones"."id" AND o.estado = 'pagada' AND e.anulada_el IS NULL)::int`;

export type UsoCupon = Cupon & { usadas: number; nombres: string[] };

/** Cupones de una función con cuántas entradas lleva cada uno y quién los usó. */
export async function cuponesDe(funcionId: number): Promise<UsoCupon[]> {
  const filas = await db().select({ c: cupones, usadas: usadasSql }).from(cupones).where(eq(cupones.funcionId, funcionId)).orderBy(asc(cupones.cantidad), asc(cupones.id));
  const ids = filas.map((f) => f.c.id);
  const quienes = ids.length ? await db().select({ cuponId: ordenes.cuponId, nombre: ordenes.compradorNombre }).from(ordenes)
    .where(and(inArray(ordenes.cuponId, ids), eq(ordenes.estado, "pagada"))).orderBy(asc(ordenes.id)) : [];
  return filas.map((f) => ({ ...f.c, usadas: Number(f.usadas), nombres: [...new Set(quienes.filter((q) => q.cuponId === f.c.id).map((q) => q.nombre))] }));
}

/**
 * Crea cupones por lotes, por ejemplo [{ cupones: 39, entradas: 4 }, { cupones: 3, entradas: 6 }].
 * No deja repartir más entradas que butacas tiene la sala (sin contar las reservadas).
 */
export async function generarCupones(funcionId: number, lotes: { cupones: number; entradas: number }[], etiqueta = ""): Promise<number> {
  const validos = lotes.filter((l) => Number.isInteger(l.cupones) && Number.isInteger(l.entradas) && l.cupones > 0 && l.entradas > 0);
  if (validos.length === 0) throw new ErrorTaquilla("Indica cuántos cupones y de cuántas entradas cada uno.");
  if (validos.some((l) => l.cupones > 300 || l.entradas > 20)) throw new ErrorTaquilla("Máximo 300 cupones por lote y 20 entradas por cupón.");
  const nuevas = validos.reduce((s, l) => s + l.cupones * l.entradas, 0);
  return db().transaction(async (tx) => {
    const [f] = await tx.select().from(funciones).where(eq(funciones.id, funcionId)).for("update");
    if (!f) throw new ErrorTaquilla("Esa función no existe.");
    const [{ sala }] = await tx.select({ sala: sql<number>`count(*)::int` }).from(butacas).where(and(eq(butacas.funcionId, funcionId), sql`${butacas.estado} <> 'bloqueada'`));
    if (Number(sala) === 0) throw new ErrorTaquilla("Primero crea las butacas de la función (pestaña Venta y precios).");
    const [{ yaRepartidas }] = await tx.select({ yaRepartidas: sql<number>`coalesce(sum(${cupones.cantidad}), 0)::int` }).from(cupones)
      .where(and(eq(cupones.funcionId, funcionId), isNull(cupones.anuladoEl)));
    if (Number(yaRepartidas) + nuevas > Number(sala)) {
      throw new ErrorTaquilla(`Esos cupones suman ${nuevas} entradas y ya hay ${yaRepartidas} repartidas: pasarían de las ${sala} butacas de la sala.`);
    }
    const filas = validos.flatMap((l) => Array.from({ length: l.cupones }, () => ({ codigo: codigoAleatorio(6), funcionId, cantidad: l.entradas, etiqueta: etiqueta.trim().slice(0, 60) })));
    // Con 31^6 combinaciones un choque es casi imposible; si ocurre, se ignora ese código y se cuenta lo creado.
    const creadas = await tx.insert(cupones).values(filas).onConflictDoNothing({ target: cupones.codigo }).returning({ id: cupones.id });
    return creadas.length;
  });
}

export async function anularCupon(id: number, anular: boolean) {
  await db().update(cupones).set({ anuladoEl: anular ? new Date() : null }).where(eq(cupones.id, id));
}

export async function etiquetarCupon(id: number, etiqueta: string) {
  await db().update(cupones).set({ etiqueta: etiqueta.trim().slice(0, 60) }).where(eq(cupones.id, id));
}

/** Lo que ve la familia al escribir su código: para qué función es y cuántas entradas le quedan. */
export async function leerCupon(codigoCrudo: string, funcionId?: number) {
  const codigo = limpiarCupon(codigoCrudo);
  if (!codigo) throw new ErrorTaquilla("Escribe el código de tu cupón.");
  const [fila] = await db().select({ c: cupones, usadas: usadasSql, f: funciones }).from(cupones).innerJoin(funciones, eq(cupones.funcionId, funciones.id)).where(eq(cupones.codigo, codigo));
  if (!fila || fila.c.anuladoEl) throw new ErrorTaquilla("Ese cupón no existe o fue anulado. Revisa el código.");
  if (funcionId != null && fila.f.id !== funcionId) throw new ErrorTaquilla(`Ese cupón es para otra función: ${fila.f.titulo}.`);
  return { cupon: fila.c, funcion: fila.f, restantes: Math.max(0, fila.c.cantidad - Number(fila.usadas)) };
}

/**
 * Canjea un cupón por entradas en las butacas elegidas. Todo en una transacción: el cupón queda
 * bloqueado mientras tanto, así que dos personas con el mismo código no pueden pasarse del total.
 * Devuelve el código de la orden (la página con las entradas).
 */
export async function canjearCupon(v: { codigo: string; numeros: number[]; nombre: string; telefono: string }): Promise<string> {
  const nombre = v.nombre.trim().replace(/\s+/g, " ");
  if (nombre.length < 3) throw new ErrorTaquilla("Escribe tu nombre y apellido: es obligatorio para recibir las entradas.");
  const numeros = validarNumeros(v.numeros);
  const codigo = limpiarCupon(v.codigo);
  return db().transaction(async (tx) => {
    await limpiarVencidas(tx);
    const [c] = await tx.select().from(cupones).where(eq(cupones.codigo, codigo)).for("update");
    if (!c || c.anuladoEl) throw new ErrorTaquilla("Ese cupón no existe o fue anulado. Revisa el código.");
    const [f] = await tx.select().from(funciones).where(eq(funciones.id, c.funcionId));
    exigirEnVenta(f);
    const [{ usadas }] = await tx.select({ usadas: usadasSql }).from(cupones).where(eq(cupones.id, c.id));
    const restantes = c.cantidad - Number(usadas);
    if (restantes <= 0) throw new ErrorTaquilla("Este cupón ya se usó completo.");
    if (numeros.length > restantes) throw new ErrorTaquilla(`Tu cupón te deja elegir ${restantes} ${restantes === 1 ? "butaca" : "butacas"} más.`);
    const { detalle } = await detalleYTotal(tx, f, numeros);
    const [o] = await tx.insert(ordenes).values({
      codigo: codigoAleatorio(16), funcionId: f.id, canal: "cupon", compradorNombre: nombre, telefono: v.telefono.trim().slice(0, 30),
      detalle: detalle.map((d) => ({ ...d, precio: 0 })), totalUsd: "0", estado: "pagada", cuponId: c.id,
    }).returning();
    await tomarButacas(tx, f.id, numeros, o.id, "vendida", null);
    await tx.insert(pagos).values({ ordenId: o.id, metodo: "cortesia", referencia: `Cupón ${verCupon(c.codigo)}`, montoUsd: "0", estado: "confirmado", confirmadoEl: new Date() });
    await emitirEntradas(tx, o);
    return o.codigo;
  });
}

/**
 * Convierte una función en "solo con cupón": todas las butacas pasan a una sola zona gratis,
 * así el plano se ve igual en todas partes. Con `activar = false` vuelve a la venta normal
 * (la zona única queda; los precios se ponen en Venta y precios).
 */
export async function soloConCupon(funcionId: number, activar: boolean) {
  await db().transaction(async (tx) => {
    await tx.update(funciones).set({ soloCupon: activar }).where(eq(funciones.id, funcionId));
    if (!activar) return;
    const zs = await tx.select().from(zonas).where(eq(zonas.funcionId, funcionId)).orderBy(asc(zonas.orden), asc(zonas.id));
    if (zs.length === 0) return;
    const [una] = zs;
    await tx.update(zonas).set({ nombre: "Invitación", clave: "invitacion", precioRegular: "0", precioPreventa: null }).where(eq(zonas.id, una.id));
    await tx.update(butacas).set({ zonaId: una.id }).where(eq(butacas.funcionId, funcionId));
    if (zs.length > 1) await tx.delete(zonas).where(and(eq(zonas.funcionId, funcionId), inArray(zonas.id, zs.slice(1).map((z) => z.id))));
    await tx.update(funciones).set({ preventaHasta: null }).where(eq(funciones.id, funcionId));
  });
}
