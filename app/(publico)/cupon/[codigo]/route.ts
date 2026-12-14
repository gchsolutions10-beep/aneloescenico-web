// Enlace corto de un cupón (el del QR de la tarjeta y el del WhatsApp).
// - Alguien del equipo (en la puerta, con la cámara normal del teléfono): va a Validar con el cupón.
// - Si el cupón ya tiene todas sus entradas: la familia ve sus entradas.
// - Si no: lleva a la función con el código ya escrito para elegir o recibir las butacas.
import { and, desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, schema } from "@/db";
import { leerCupon, limpiarCupon } from "@/lib/cupones";
import { leerSesion } from "@/lib/sesion";
import { ErrorTaquilla } from "@/lib/taquilla";

export async function GET(req: Request, { params }: { params: Promise<{ codigo: string }> }) {
  const crudo = decodeURIComponent((await params).codigo).slice(0, 80);
  const codigo = limpiarCupon(crudo);
  const s = await leerSesion();
  if (s && s.rol !== "representante") return NextResponse.redirect(new URL(`/admin/validar?c=${codigo}`, req.url));
  try {
    // El código o el nombre del estudiante (MauricioChavez).
    const { funcion, restantes, cupon } = await leerCupon(crudo);
    if (restantes === 0) {
      const [o] = await db().select({ codigo: schema.ordenes.codigo }).from(schema.ordenes)
        .where(and(eq(schema.ordenes.cuponId, cupon.id), eq(schema.ordenes.estado, "pagada"))).orderBy(desc(schema.ordenes.id)).limit(1);
      if (o) return NextResponse.redirect(new URL(`/orden/${o.codigo}`, req.url));
    }
    return NextResponse.redirect(new URL(`/funciones/${funcion.slug}?cupon=${cupon.codigo}#entradas`, req.url));
  } catch (e) {
    if (!(e instanceof ErrorTaquilla)) throw e;
    return NextResponse.redirect(new URL(`/cupon?c=${encodeURIComponent(crudo)}&error=${encodeURIComponent(e.message)}`, req.url));
  }
}
