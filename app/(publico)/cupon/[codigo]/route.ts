// Enlace corto de un cupón (el del QR impreso y el del WhatsApp): lleva a la función con el código ya escrito.
import { NextResponse } from "next/server";
import { leerCupon, limpiarCupon } from "@/lib/cupones";
import { ErrorTaquilla } from "@/lib/taquilla";

export async function GET(req: Request, { params }: { params: Promise<{ codigo: string }> }) {
  const codigo = limpiarCupon(decodeURIComponent((await params).codigo));
  try {
    const { funcion } = await leerCupon(codigo);
    return NextResponse.redirect(new URL(`/funciones/${funcion.slug}?cupon=${codigo}#entradas`, req.url));
  } catch (e) {
    if (!(e instanceof ErrorTaquilla)) throw e;
    return NextResponse.redirect(new URL(`/cupon?c=${codigo}&error=${encodeURIComponent(e.message)}`, req.url));
  }
}
