"use client";
import { useActionState, useState } from "react";
import { prepararAviso } from "@/lib/acciones-escuela";

/** Prepara el mensaje (con el enlace de la clave si hace falta) y lo muestra para enviarlo o copiarlo. */
export default function AvisarWhatsApp({ id, chico }: { id: number; chico?: boolean }) {
  const [estado, accion, preparando] = useActionState(prepararAviso, null);
  const [copiado, setCopiado] = useState(false);
  return (
    <div style={{ display: "grid", gap: 8, flexBasis: estado?.texto ? "100%" : undefined }}>
      {!estado?.texto && (
        <form action={accion}><input type="hidden" name="id" value={id} /><button className={`btn${chico ? " sec chico" : ""}`} disabled={preparando}>{preparando ? "Preparando…" : "Avisar por WhatsApp"}</button></form>
      )}
      {estado?.error && <p className="nota mal" role="alert">{estado.error}</p>}
      {estado?.texto && (
        <>
          <textarea readOnly value={estado.texto} rows={9} aria-label="Mensaje para el representante" />
          <div className="acciones">
            <a className="btn" href={estado.url} target="_blank" rel="noopener noreferrer">Abrir WhatsApp</a>
            <button type="button" className="btn sec" onClick={async () => { try { await navigator.clipboard.writeText(estado.texto!); setCopiado(true); setTimeout(() => setCopiado(false), 2000); } catch { /* sin portapapeles */ } }}>{copiado ? "Copiado ✓" : "Copiar mensaje"}</button>
          </div>
        </>
      )}
    </div>
  );
}
