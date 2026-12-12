// Cierre por funciones: ventas, dinero real, bonos, cortesías y llegada del público,
// para una o varias funciones juntas (por ejemplo, las tres de un fin de semana).
import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";

const filas = async <T extends Record<string, unknown>>(q: ReturnType<typeof sql>) => (await db().execute<T>(q)).rows;
const lista = (ids: number[]) => sql`(SELECT value::int FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`;

export type CierreFuncion = {
  id: number; titulo: string; estado: string; fecha: Date | null; lugar: string;
  /** Butacas del plano (sin las reservadas) y reservadas para invitados o prensa. */
  capacidad: number; reservadas: number; libres: number; enProceso: number;
  entradas: number; enLinea: number; taquilla: number; cortesias: number;
  usadas: number; dentro: number; fuera: number;
  dineroUsd: number; dineroBs: number; bonosUsd: number; bonosUsados: number;
  porConfirmarUsd: number; porConfirmar: number; conflictos: number;
};
export type PorMetodo = { metodo: string; pagos: number; usd: number; bs: number };

/** Números de cada función elegida. */
export async function cierrePorFuncion(ids: number[]): Promise<CierreFuncion[]> {
  if (ids.length === 0) return [];
  const r = await filas<Record<string, string | number | Date | null>>(sql`
    SELECT f.id, f.titulo, f.estado, f.fecha_hora AS fecha, f.lugar,
      (SELECT count(*) FROM butacas b WHERE b.funcion_id = f.id AND b.estado <> 'bloqueada')::int AS capacidad,
      (SELECT count(*) FROM butacas b WHERE b.funcion_id = f.id AND b.estado = 'bloqueada')::int AS reservadas,
      (SELECT count(*) FROM butacas b WHERE b.funcion_id = f.id AND (b.estado = 'libre' OR (b.estado = 'apartada' AND b.apartada_hasta < now())))::int AS libres,
      (SELECT count(*) FROM butacas b WHERE b.funcion_id = f.id AND (b.estado = 'por_confirmar' OR (b.estado = 'apartada' AND b.apartada_hasta >= now())))::int AS en_proceso,
      (SELECT count(*) FROM entradas e JOIN ordenes o ON o.id = e.orden_id WHERE e.funcion_id = f.id AND o.estado = 'pagada' AND e.anulada_el IS NULL)::int AS entradas,
      (SELECT count(*) FROM entradas e JOIN ordenes o ON o.id = e.orden_id WHERE e.funcion_id = f.id AND o.estado = 'pagada' AND e.anulada_el IS NULL AND o.canal = 'web')::int AS en_linea,
      (SELECT count(*) FROM entradas e JOIN ordenes o ON o.id = e.orden_id WHERE e.funcion_id = f.id AND o.estado = 'pagada' AND e.anulada_el IS NULL AND o.canal = 'taquilla')::int AS taquilla,
      (SELECT count(*) FROM entradas e JOIN ordenes o ON o.id = e.orden_id WHERE e.funcion_id = f.id AND o.estado = 'pagada' AND e.anulada_el IS NULL AND e.precio_usd = 0)::int AS cortesias,
      (SELECT count(*) FROM entradas e JOIN ordenes o ON o.id = e.orden_id WHERE e.funcion_id = f.id AND o.estado = 'pagada' AND e.anulada_el IS NULL AND e.usada_el IS NOT NULL)::int AS usadas,
      (SELECT count(*) FROM entradas e JOIN ordenes o ON o.id = e.orden_id WHERE e.funcion_id = f.id AND o.estado = 'pagada' AND e.anulada_el IS NULL AND e.usada_el IS NOT NULL AND e.fuera_desde IS NULL)::int AS dentro,
      (SELECT count(*) FROM entradas e JOIN ordenes o ON o.id = e.orden_id WHERE e.funcion_id = f.id AND o.estado = 'pagada' AND e.anulada_el IS NULL AND e.fuera_desde IS NOT NULL)::int AS fuera,
      coalesce((SELECT sum(p.monto_usd) FROM pagos p JOIN ordenes o ON o.id = p.orden_id WHERE o.funcion_id = f.id AND p.estado = 'confirmado' AND p.metodo NOT IN ('bono', 'cortesia')), 0)::float AS dinero_usd,
      coalesce((SELECT sum(p.monto_bs) FROM pagos p JOIN ordenes o ON o.id = p.orden_id WHERE o.funcion_id = f.id AND p.estado = 'confirmado' AND p.metodo NOT IN ('bono', 'cortesia')), 0)::float AS dinero_bs,
      coalesce((SELECT sum(p.monto_usd) FROM pagos p JOIN ordenes o ON o.id = p.orden_id WHERE o.funcion_id = f.id AND p.estado = 'confirmado' AND p.metodo = 'bono'), 0)::float AS bonos_usd,
      (SELECT count(*) FROM pagos p JOIN ordenes o ON o.id = p.orden_id WHERE o.funcion_id = f.id AND p.estado = 'confirmado' AND p.metodo = 'bono')::int AS bonos_usados,
      coalesce((SELECT sum(p.monto_usd) FROM pagos p JOIN ordenes o ON o.id = p.orden_id WHERE o.funcion_id = f.id AND o.estado = 'por_confirmar' AND p.estado = 'reportado' AND p.metodo <> 'bono'), 0)::float AS por_confirmar_usd,
      (SELECT count(*) FROM ordenes o WHERE o.funcion_id = f.id AND o.estado = 'por_confirmar')::int AS por_confirmar,
      (SELECT count(*) FROM ordenes o WHERE o.funcion_id = f.id AND o.estado IN ('en_conflicto', 'reembolso_pendiente'))::int AS conflictos
    FROM funciones f WHERE f.id IN ${lista(ids)}
    ORDER BY f.fecha_hora NULLS LAST, f.id`);
  return r.map((x) => ({
    id: Number(x.id), titulo: String(x.titulo), estado: String(x.estado), fecha: x.fecha ? new Date(x.fecha as Date) : null, lugar: String(x.lugar ?? ""),
    capacidad: Number(x.capacidad), reservadas: Number(x.reservadas), libres: Number(x.libres), enProceso: Number(x.en_proceso),
    entradas: Number(x.entradas), enLinea: Number(x.en_linea), taquilla: Number(x.taquilla), cortesias: Number(x.cortesias),
    usadas: Number(x.usadas), dentro: Number(x.dentro), fuera: Number(x.fuera),
    dineroUsd: Number(x.dinero_usd), dineroBs: Number(x.dinero_bs), bonosUsd: Number(x.bonos_usd), bonosUsados: Number(x.bonos_usados),
    porConfirmarUsd: Number(x.por_confirmar_usd), porConfirmar: Number(x.por_confirmar), conflictos: Number(x.conflictos),
  }));
}

/** Dinero confirmado de las funciones elegidas, por forma de pago (incluye bonos y cortesías aparte). */
export async function cierrePorMetodo(ids: number[]): Promise<PorMetodo[]> {
  if (ids.length === 0) return [];
  const r = await filas<{ metodo: string; pagos: number; usd: number; bs: number }>(sql`
    SELECT p.metodo, count(*)::int AS pagos, coalesce(sum(p.monto_usd), 0)::float AS usd, coalesce(sum(p.monto_bs), 0)::float AS bs
    FROM pagos p JOIN ordenes o ON o.id = p.orden_id
    WHERE o.funcion_id IN ${lista(ids)} AND p.estado = 'confirmado'
    GROUP BY p.metodo ORDER BY usd DESC`);
  return r.map((x) => ({ metodo: x.metodo, pagos: Number(x.pagos), usd: Number(x.usd), bs: Number(x.bs) }));
}

/** Bonos distintos usados en las funciones elegidas. */
export async function bonosDistintos(ids: number[]): Promise<number> {
  if (ids.length === 0) return 0;
  const [r] = await filas<{ n: number }>(sql`
    SELECT count(DISTINCT p.bono_id)::int AS n FROM pagos p JOIN ordenes o ON o.id = p.orden_id
    WHERE o.funcion_id IN ${lista(ids)} AND p.estado = 'confirmado' AND p.metodo = 'bono'`);
  return Number(r?.n ?? 0);
}

/** Llegadas de una función por tramos de 10 minutos (primer ingreso de cada entrada), en hora de Venezuela. */
export async function llegadas(funcionId: number): Promise<{ tramo: string; n: number }[]> {
  const r = await filas<{ tramo: string; n: number }>(sql`
    SELECT to_char(date_trunc('hour', t) + floor(extract(minute FROM t) / 10) * interval '10 minutes', 'HH24:MI') AS tramo, count(*)::int AS n
    FROM (SELECT e.usada_el AT TIME ZONE 'America/Caracas' AS t FROM entradas e JOIN ordenes o ON o.id = e.orden_id
          WHERE e.funcion_id = ${funcionId} AND o.estado = 'pagada' AND e.anulada_el IS NULL AND e.usada_el IS NOT NULL) x
    GROUP BY 1 ORDER BY 1`);
  return r.map((x) => ({ tramo: x.tramo, n: Number(x.n) }));
}
