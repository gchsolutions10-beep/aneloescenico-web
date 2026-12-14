// Cupones de entradas: un código que vale por N entradas gratis para una función.
// No hace falta cuenta ni inscripción: quien tiene el código elige sus butacas y recibe sus entradas.
// Un cupón se puede usar en varias veces hasta completar sus N entradas.
import "server-only";
import { randomInt } from "node:crypto";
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
  // Las butacas se muestran en orden (se guardan en el orden del zigzag del sorteo).
  return filas.map((f) => ({ ...f.c, butacas: f.c.butacas ? [...f.c.butacas].sort((x, y) => x - y) : null, usadas: Number(f.usadas), nombres: [...new Set(quienes.filter((q) => q.cuponId === f.c.id).map((q) => q.nombre))] }));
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
  await db().transaction(async (tx) => {
    const [c] = await tx.update(cupones).set({ anuladoEl: anular ? new Date() : null, ...(anular ? { butacas: null } : {}) }).where(eq(cupones.id, id)).returning();
    // Sus butacas sorteadas que nadie eligió todavía vuelven a quedar libres.
    if (c && anular) await liberarSorteadas(tx, c);
  });
}

type TxC = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];
const reservaDe = (c: Pick<Cupon, "codigo">) => `Cupón ${verCupon(c.codigo)}`;

async function liberarSorteadas(tx: TxC, c: Cupon) {
  await tx.update(butacas).set({ estado: "libre", reserva: null })
    .where(and(eq(butacas.funcionId, c.funcionId), eq(butacas.estado, "bloqueada"), eq(butacas.reserva, reservaDe(c))));
}

/** Mezcla al azar (Fisher-Yates con números criptográficos). */
function barajar<T>(xs: T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

type Libre = { numero: number; bloque: string; fila: number; pos: number };

/**
 * Reparte grupos (ya en orden al azar) en butacas que queden juntas en el plano:
 * 1. Cada grupo va entero a un solo lado de la sala (nunca cruza el pasillo); los grupos más
 *    grandes, al lado del medio, y los de la cantidad más chica, a los laterales y donde sobre.
 * 2. Dentro de cada lado se recorre en zigzag (una fila de izquierda a derecha, la siguiente
 *    de derecha a izquierda): si un grupo no cabe en el resto de una fila, sigue justo debajo.
 */
export function repartirJuntos(libres: Libre[], grupos: { id: number; n: number }[]): Map<number, number[]> {
  const lados = [...new Set(libres.map((b) => b.bloque))];
  const recorrido = new Map(lados.map((lado) => {
    const filas = [...new Set(libres.filter((b) => b.bloque === lado).map((b) => b.fila))].sort((a, b) => a - b);
    return [lado, filas.flatMap((f, k) => {
      const fila = libres.filter((b) => b.bloque === lado && b.fila === f).sort((a, b) => a.pos - b.pos);
      return (k % 2 ? fila.reverse() : fila).map((b) => b.numero);
    })];
  }));
  // Qué grupos van a cada lado. Los grupos grandes (más que el más chico) van primero al lado
  // del medio; los chicos se reparten al azar en los demás espacios. Se prueban mezclas hasta que
  // todos quepan enteros; si no se logra, se relaja la preferencia del medio.
  const medio = (l: string) => Math.abs(lados.indexOf(l) - (lados.length - 1) / 2);
  const menor = Math.min(...grupos.map((g) => g.n));
  let lado: Map<number, string> | null = null;
  for (let intento = 0; intento < 4000 && !lado; intento++) {
    const alMedio = intento < 2000;
    const cupo = new Map(lados.map((l) => [l, recorrido.get(l)!.length]));
    const prueba = new Map<number, string>();
    const grandes = barajar(grupos.filter((g) => g.n > menor)).sort((a, b) => b.n - a.n);
    const chicos = barajar(grupos.filter((g) => g.n <= menor));
    for (const g of [...grandes, ...chicos]) {
      const caben = lados.filter((l) => cupo.get(l)! >= g.n);
      if (caben.length === 0) break;
      const l = alMedio && g.n > menor ? caben.sort((a, b) => medio(a) - medio(b))[0] : barajar(caben)[0];
      prueba.set(g.id, l); cupo.set(l, cupo.get(l)! - g.n);
    }
    if (prueba.size === grupos.length) lado = prueba;
  }
  const r = new Map<number, number[]>();
  if (!lado) {
    // No hay forma de que todos queden en un solo lado: se sigue el zigzag de toda la sala.
    const todo = lados.flatMap((l) => recorrido.get(l)!);
    let i = 0;
    for (const g of grupos) { r.set(g.id, todo.slice(i, i + g.n)); i += g.n; }
    return r;
  }
  // En cada lado, los grupos en el orden sorteado, uno tras otro por el zigzag.
  const usado = new Map(lados.map((l) => [l, 0]));
  for (const g of grupos) {
    const l = lado.get(g.id)!, i = usado.get(l)!;
    r.set(g.id, recorrido.get(l)!.slice(i, i + g.n));
    usado.set(l, i + g.n);
  }
  return r;
}

/**
 * Sorteo de butacas: a cada cupón sin usar y sin butacas se le asigna, al azar, un grupo de
 * butacas seguidas (la familia queda junta). Así no importa quién entra primero a la página.
 * Las butacas quedan reservadas a nombre del cupón hasta que la familia pone su nombre.
 */
export async function sortearButacas(funcionId: number): Promise<{ cupones: number; butacas: number }> {
  return db().transaction(async (tx) => {
    await limpiarVencidas(tx);
    const [f] = await tx.select().from(funciones).where(eq(funciones.id, funcionId)).for("update");
    if (!f) throw new ErrorTaquilla("Esa función no existe.");
    const pendientes = (await tx.select({ c: cupones, usadas: usadasSql }).from(cupones)
      .where(and(eq(cupones.funcionId, funcionId), isNull(cupones.anuladoEl), isNull(cupones.butacas))))
      .filter((x) => Number(x.usadas) === 0).map((x) => x.c);
    if (pendientes.length === 0) throw new ErrorTaquilla("No hay cupones sin butacas para sortear.");
    const libres = await tx.select({ numero: butacas.numero, bloque: butacas.bloque, fila: butacas.fila, pos: butacas.pos }).from(butacas)
      .where(and(eq(butacas.funcionId, funcionId), eq(butacas.estado, "libre"))).orderBy(asc(butacas.numero)).for("update");
    const hacen = pendientes.reduce((x, c) => x + c.cantidad, 0);
    if (hacen > libres.length) throw new ErrorTaquilla(`Los cupones piden ${hacen} butacas y solo hay ${libres.length} libres.`);
    const reparto = repartirJuntos(libres, barajar(pendientes).map((c) => ({ id: c.id, n: c.cantidad })));
    for (const c of pendientes) {
      const nums = reparto.get(c.id)!;
      const r = await tx.update(butacas).set({ estado: "bloqueada", reserva: reservaDe(c) })
        .where(and(eq(butacas.funcionId, funcionId), inArray(butacas.numero, nums), eq(butacas.estado, "libre"))).returning({ n: butacas.numero });
      if (r.length !== nums.length) throw new ErrorTaquilla("Alguien tomó una butaca durante el sorteo. Vuelve a intentarlo.");
      await tx.update(cupones).set({ butacas: nums }).where(eq(cupones.id, c.id));
    }
    return { cupones: pendientes.length, butacas: hacen };
  });
}

/** Deshace el sorteo de los cupones que nadie ha usado: sus butacas vuelven a quedar libres. */
export async function deshacerSorteo(funcionId: number): Promise<number> {
  return db().transaction(async (tx) => {
    const sorteados = (await tx.select({ c: cupones, usadas: usadasSql }).from(cupones)
      .where(and(eq(cupones.funcionId, funcionId), sql`${cupones.butacas} IS NOT NULL`)).for("update"))
      .filter((x) => Number(x.usadas) === 0).map((x) => x.c);
    for (const c of sorteados) {
      await liberarSorteadas(tx, c);
      await tx.update(cupones).set({ butacas: null }).where(eq(cupones.id, c.id));
    }
    return sorteados.length;
  });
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
  const restantes = Math.max(0, fila.c.cantidad - Number(fila.usadas));
  // Butacas sorteadas que todavía no tienen entrada.
  let asignadas: number[] | null = null;
  if (fila.c.butacas?.length) {
    const emitidas = new Set((await db().select({ n: schema.entradas.numero }).from(schema.entradas).innerJoin(ordenes, eq(schema.entradas.ordenId, ordenes.id))
      .where(and(eq(ordenes.cuponId, fila.c.id), eq(ordenes.estado, "pagada"), isNull(schema.entradas.anuladaEl)))).map((x) => x.n));
    asignadas = fila.c.butacas.filter((n) => !emitidas.has(n)).slice(0, restantes).sort((x, y) => x - y);
  }
  return { cupon: fila.c, funcion: fila.f, restantes, asignadas };
}

/**
 * Canjea un cupón por entradas en las butacas elegidas. Todo en una transacción: el cupón queda
 * bloqueado mientras tanto, así que dos personas con el mismo código no pueden pasarse del total.
 * Devuelve el código de la orden (la página con las entradas).
 */
export async function canjearCupon(v: { codigo: string; numeros: number[]; nombre: string; telefono: string }): Promise<string> {
  const nombre = v.nombre.trim().replace(/\s+/g, " ");
  if (nombre.length < 3) throw new ErrorTaquilla("Escribe tu nombre y apellido: es obligatorio para recibir las entradas.");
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
    // Con butacas sorteadas, la familia recibe las suyas (las que aún no tienen entrada).
    let numeros: number[];
    if (c.butacas?.length) {
      const emitidas = new Set((await tx.select({ n: schema.entradas.numero }).from(schema.entradas).innerJoin(ordenes, eq(schema.entradas.ordenId, ordenes.id))
        .where(and(eq(ordenes.cuponId, c.id), eq(ordenes.estado, "pagada"), isNull(schema.entradas.anuladaEl)))).map((x) => x.n));
      numeros = c.butacas.filter((n) => !emitidas.has(n)).slice(0, restantes);
      if (numeros.length === 0) throw new ErrorTaquilla("Este cupón ya se usó completo.");
    } else numeros = validarNumeros(v.numeros);
    if (numeros.length > restantes) throw new ErrorTaquilla(`Tu cupón te deja elegir ${restantes} ${restantes === 1 ? "butaca" : "butacas"} más.`);
    const { detalle } = await detalleYTotal(tx, f, numeros);
    const [o] = await tx.insert(ordenes).values({
      codigo: codigoAleatorio(16), funcionId: f.id, canal: "cupon", compradorNombre: nombre, telefono: v.telefono.trim().slice(0, 30),
      detalle: detalle.map((d) => ({ ...d, precio: 0 })), totalUsd: "0", estado: "pagada", cuponId: c.id,
    }).returning();
    await tomarButacas(tx, f.id, numeros, o.id, "vendida", null, c.butacas?.length ? ["bloqueada", "libre"] : ["libre"]);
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

/** Un cupón con butacas sorteadas que nadie ha usado todavía: solo esos se pueden cambiar a mano. */
async function cuponCambiable(tx: TxC, funcionId: number, codigoCrudo: string) {
  const codigo = limpiarCupon(codigoCrudo);
  const [x] = await tx.select({ c: cupones, usadas: usadasSql }).from(cupones).where(and(eq(cupones.codigo, codigo), eq(cupones.funcionId, funcionId))).for("update");
  if (!x || x.c.anuladoEl) throw new ErrorTaquilla(`El cupón ${verCupon(codigo)} no existe en esta función o está anulado.`);
  if (Number(x.usadas) > 0) throw new ErrorTaquilla(`El cupón ${verCupon(codigo)} ya se usó: sus butacas no se pueden cambiar.`);
  return x.c;
}

/** Intercambia las butacas sorteadas de dos cupones de la misma cantidad (por ejemplo, para pasar una familia adelante). */
export async function intercambiarCupones(funcionId: number, codigoA: string, codigoB: string) {
  await db().transaction(async (tx) => {
    const a = await cuponCambiable(tx, funcionId, codigoA), b = await cuponCambiable(tx, funcionId, codigoB);
    if (a.id === b.id) throw new ErrorTaquilla("Elige dos cupones distintos.");
    if (!a.butacas?.length || !b.butacas?.length) throw new ErrorTaquilla("Los dos cupones deben tener butacas sorteadas.");
    if (a.cantidad !== b.cantidad) throw new ErrorTaquilla(`Solo se intercambian cupones de la misma cantidad (${verCupon(a.codigo)} es de ${a.cantidad} y ${verCupon(b.codigo)} de ${b.cantidad}). Usa "Asignar butacas" para moverlos a mano.`);
    await tx.update(butacas).set({ reserva: sql`CASE ${butacas.reserva} WHEN ${reservaDe(a)} THEN ${reservaDe(b)} ELSE ${reservaDe(a)} END` })
      .where(and(eq(butacas.funcionId, funcionId), eq(butacas.estado, "bloqueada"), inArray(butacas.reserva, [reservaDe(a), reservaDe(b)])));
    await tx.update(cupones).set({ butacas: b.butacas }).where(eq(cupones.id, a.id));
    await tx.update(cupones).set({ butacas: a.butacas }).where(eq(cupones.id, b.id));
  });
}

/**
 * Asigna a mano las butacas de un cupón sin usar. Las nuevas deben estar libres (o ser ya suyas);
 * las que deja vuelven a quedar libres. Devuelve las butacas finales.
 */
export async function asignarButacasCupon(funcionId: number, codigo: string, numerosCrudos: number[]): Promise<number[]> {
  const numeros = validarNumeros(numerosCrudos);
  return db().transaction(async (tx) => {
    const c = await cuponCambiable(tx, funcionId, codigo);
    if (numeros.length !== c.cantidad) throw new ErrorTaquilla(`El cupón ${verCupon(c.codigo)} es de ${c.cantidad} entradas: escribe ${c.cantidad} butacas (escribiste ${numeros.length}).`);
    await liberarSorteadas(tx, c);
    const r = await tx.update(butacas).set({ estado: "bloqueada", reserva: reservaDe(c) })
      .where(and(eq(butacas.funcionId, funcionId), inArray(butacas.numero, numeros), eq(butacas.estado, "libre"))).returning({ n: butacas.numero });
    if (r.length !== numeros.length) {
      const ok = new Set(r.map((x) => x.n));
      throw new ErrorTaquilla(`${numeros.filter((n) => !ok.has(n)).join(", ")}: no están libres. Si son de otro cupón, usa "Intercambiar".`);
    }
    await tx.update(cupones).set({ butacas: numeros }).where(eq(cupones.id, c.id));
    return numeros;
  });
}

// ---------- Nombres desde una lista (Excel) ----------

export type FilaLista = { nombre: string; cantidad: number };

/**
 * Lee lo pegado desde Excel (o un CSV): una persona por línea, con su nombre y su cantidad de
 * entradas en columnas separadas por tabulador, punto y coma o coma. El orden de las columnas da
 * igual: la que es un número es la cantidad. Se ignoran los encabezados y las líneas vacías.
 */
export function leerLista(texto: string): { filas: FilaLista[]; errores: string[] } {
  const filas: FilaLista[] = [], errores: string[] = [];
  texto.split(/\r?\n/).forEach((linea, i) => {
    if (!linea.trim()) return;
    let celdas = linea.split(/\t|;|\||,(?=\s*\d+\s*$)|,(?=[^,]*$)/).map((c) => c.trim()).filter(Boolean);
    // Sin separador: «Ana Pérez 4», «Ana Pérez - 4» o «4 Ana Pérez».
    if (celdas.length === 1) {
      const m = /^(.*?\S)\s*[-–:]?\s+(\d{1,2}(?:\s*entradas?)?)$/i.exec(celdas[0]) ?? /^(\d{1,2})\s*[-–:]?\s+(.*\S)$/.exec(celdas[0]);
      if (m) celdas = [m[1], m[2]];
    }
    // La cantidad: «4», «4 entradas» o «Cupón de 4».
    const cant = /^(?:cup[oó]n\s+de\s+)?(\d{1,2})(?:\s*entradas?)?$/i;
    const num = celdas.findIndex((c) => cant.test(c));
    const nombre = celdas.filter((c, k) => k !== num && !/^\d+$/.test(c)).join(" ").replace(/\s+/g, " ").trim();
    if (num < 0) {
      // Una línea sin número es un encabezado (Nombre, Cantidad…) si es la primera; si no, un error.
      if (filas.length || errores.length || i > 0) errores.push(`Línea ${i + 1} («${linea.trim().slice(0, 40)}»): falta la cantidad de entradas.`);
      return;
    }
    if (!nombre) { errores.push(`Línea ${i + 1}: falta el nombre.`); return; }
    filas.push({ nombre: nombre.slice(0, 60), cantidad: Number(cant.exec(celdas[num])![1]) });
  });
  return { filas, errores };
}

/**
 * Pone los nombres de la lista en los cupones, al azar entre los cupones de la misma cantidad
 * (así nadie elige a dedo qué butacas le tocan a quién). Solo usa cupones sin usar; con
 * `soloSinNombre`, además, los que todavía no tienen nombre. Todo o nada.
 */
export async function nombrarCupones(funcionId: number, filas: FilaLista[], soloSinNombre = false): Promise<number> {
  if (filas.length === 0) throw new ErrorTaquilla("Pega la lista: una persona por línea, con su nombre y su cantidad de entradas.");
  return db().transaction(async (tx) => {
    const libres = (await tx.select({ c: cupones, usadas: usadasSql }).from(cupones)
      .where(and(eq(cupones.funcionId, funcionId), isNull(cupones.anuladoEl))).for("update"))
      .filter((x) => Number(x.usadas) === 0 && (!soloSinNombre || !x.c.etiqueta.trim())).map((x) => x.c);
    const cantidades = [...new Set(filas.map((f) => f.cantidad))].sort((a, b) => a - b);
    const faltan = cantidades.flatMap((n) => {
      const piden = filas.filter((f) => f.cantidad === n).length, hay = libres.filter((c) => c.cantidad === n).length;
      return piden > hay ? [`${piden} personas con ${n} entradas y solo ${hay} ${hay === 1 ? "cupón" : "cupones"} de ${n} disponibles`] : [];
    });
    if (faltan.length) throw new ErrorTaquilla(`La lista no cuadra con los cupones: ${faltan.join("; ")}. Crea los cupones que faltan o corrige la lista.`);
    for (const n of cantidades) {
      const deN = barajar(libres.filter((c) => c.cantidad === n));
      const personas = filas.filter((f) => f.cantidad === n);
      for (const [k, p] of personas.entries()) await tx.update(cupones).set({ etiqueta: p.nombre }).where(eq(cupones.id, deN[k].id));
    }
    return filas.length;
  });
}

// ---------- Entradas emitidas directamente (la tarjeta del cupón es la entrada) ----------

/**
 * Emite de una vez las entradas de todos los cupones con butacas sorteadas, a nombre de quien
 * diga el cupón. Así nadie tiene que entrar a la página: la tarjeta del cupón se escanea en la
 * puerta y deja pasar al grupo. Devuelve cuántos cupones se emitieron y cuáles no se pudieron.
 */
export async function emitirCupones(funcionId: number): Promise<{ emitidos: number; sinButacas: number; errores: string[] }> {
  const lista = await cuponesDe(funcionId);
  let emitidos = 0, sinButacas = 0;
  const errores: string[] = [];
  for (const c of lista.filter((x) => !x.anuladoEl && x.usadas < x.cantidad)) {
    if (!c.butacas?.length) { sinButacas++; continue; }
    const nombre = c.etiqueta.trim().length >= 3 ? c.etiqueta.trim() : `Cupón ${verCupon(c.codigo)}`;
    try { await canjearCupon({ codigo: c.codigo, numeros: [], nombre, telefono: "" }); emitidos++; } catch (e) {
      if (e instanceof ErrorTaquilla) errores.push(`${verCupon(c.codigo)}: ${e.message}`); else throw e;
    }
  }
  return { emitidos, sinButacas, errores };
}

/**
 * Deshace la emisión directa: borra las entradas de cupones sorteados que nadie ha usado en la
 * puerta y devuelve sus butacas a la reserva del cupón (para repetir el sorteo o corregir nombres).
 */
export async function deshacerEmision(funcionId: number): Promise<number> {
  return db().transaction(async (tx) => {
    const os = await tx.select({ o: ordenes, c: cupones }).from(ordenes).innerJoin(cupones, eq(ordenes.cuponId, cupones.id))
      .where(and(eq(ordenes.funcionId, funcionId), eq(ordenes.canal, "cupon"), eq(ordenes.estado, "pagada"), sql`${cupones.butacas} IS NOT NULL`,
        sql`NOT EXISTS (SELECT 1 FROM entradas e WHERE e.orden_id = ${ordenes.id} AND e.usada_el IS NOT NULL)`)).for("update");
    for (const { o, c } of os) {
      await tx.update(butacas).set({ estado: "bloqueada", reserva: reservaDe(c), ordenId: null })
        .where(and(eq(butacas.funcionId, funcionId), eq(butacas.ordenId, o.id), eq(butacas.estado, "vendida")));
      await tx.delete(ordenes).where(eq(ordenes.id, o.id));
    }
    return os.length;
  });
}
