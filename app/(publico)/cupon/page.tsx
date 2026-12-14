import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { limpiarCupon } from "@/lib/cupones";

export const metadata: Metadata = { title: "Usar un cupón", description: "Escribe el código de tu cupón o el nombre del estudiante para recibir tus entradas gratis." };

type Props = { searchParams: Promise<Record<string, string | undefined>> };

export default function Pagina({ searchParams }: Props) {
  return (
    <section className="seccion">
      <div className="contenedor" style={{ maxWidth: 560 }}>
        <span className="ceja">Entradas gratis</span>
        <h1>Usa tu cupón</h1>
        <p className="tenue">Escribe el código que está en tu tarjeta o en el mensaje que te dio la escuela, o el <b>nombre del estudiante pegado</b> (así: MauricioChavez). Luego recibes tus butacas y tus entradas con código QR.</p>
        <Suspense><Formulario searchParams={searchParams} /></Suspense>
      </div>
    </section>
  );
}

async function Formulario({ searchParams }: Props) {
  const q = await searchParams;
  // Si llega con ?c= y sin error, se busca el cupón (el enlace corto hace el resto).
  // Puede ser el código o el nombre del estudiante: el enlace corto resuelve los dos.
  if (q.c && !q.error && limpiarCupon(q.c)) redirect(`/cupon/${encodeURIComponent(q.c.trim().slice(0, 80))}`);
  return (
    <form className="formulario" action="/cupon">
      <div className="campo">
        <label htmlFor="c">Código del cupón o nombre del estudiante</label>
        <div className="bono-fila">
          <input id="c" name="c" required autoCapitalize="characters" autoComplete="off" placeholder="Ej.: MauricioChavez o ABC-123" defaultValue={q.c} />
          <button className="boton">Continuar</button>
        </div>
      </div>
      {q.error && <p className="aviso error" role="alert">{q.error}</p>}
    </form>
  );
}
