// Descarga del código QR de pago (Pago Móvil o transferencia), para que el comprador lo
// guarde en su teléfono y lo cargue en la app de su banco.
import { NextResponse } from "next/server";
import { getConfig } from "@/lib/datos";

export async function GET(req: Request) {
  const metodo = new URL(req.url).searchParams.get("m") === "transferencia" ? "transferencia" : "pagoMovil";
  const { cobros } = await getConfig();
  const url = cobros[metodo].qrUrl;
  if (!url) return NextResponse.json({ error: "No hay código QR para este método." }, { status: 404 });
  const r = await fetch(new URL(url, req.url), { cache: "no-store" });
  if (!r.ok) return NextResponse.json({ error: "No se pudo leer el código QR." }, { status: 502 });
  const tipo = r.headers.get("content-type") ?? "image/png";
  const nombre = metodo === "pagoMovil" ? "qr-pago-movil" : "qr-transferencia";
  return new NextResponse(await r.arrayBuffer(), {
    headers: {
      "content-type": tipo,
      "content-disposition": `attachment; filename="${nombre}.${tipo.includes("jpeg") ? "jpg" : "png"}"`,
      "cache-control": "public, max-age=300",
    },
  });
}
