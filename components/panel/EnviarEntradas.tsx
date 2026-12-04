"use client";
import { useState } from "react";
import { enlaceWhatsApp } from "@/lib/util";

/**
 * Para una compra sin teléfono (típico en la taquilla): se escribe el número en el momento
 * y se abre WhatsApp con el mensaje de las entradas. No se guarda nada.
 */
export function EnviarSinTelefono({ mensaje, enlace }: { mensaje: string; enlace: string }) {
  const [abierto, setAbierto] = useState(false);
  const [tel, setTel] = useState("");
  const [copiado, setCopiado] = useState(false);
  const valido = tel.replace(/\D/g, "").length >= 10;
  if (!abierto) {
    return (
      <span className="acciones" style={{ flexWrap: "nowrap", justifyContent: "flex-end" }}>
        <button type="button" className="btn sec chico" onClick={() => setAbierto(true)}>WhatsApp…</button>
        <button type="button" className="btn sec chico" onClick={async () => {
          try { await navigator.clipboard.writeText(enlace); setCopiado(true); setTimeout(() => setCopiado(false), 2000); } catch { /* sin portapapeles */ }
        }}>{copiado ? "Copiado ✓" : "Copiar enlace"}</button>
      </span>
    );
  }
  return (
    <span className="acciones" style={{ flexWrap: "nowrap", justifyContent: "flex-end" }}>
      <input type="tel" value={tel} onChange={(e) => setTel(e.target.value)} placeholder="0414…" aria-label="Teléfono del cliente" style={{ width: 130, padding: "6px 10px" }} autoFocus />
      <a className={`btn chico verde${valido ? "" : " desactivado"}`} aria-disabled={!valido} target="_blank" rel="noopener"
        href={valido ? enlaceWhatsApp(tel, mensaje) : undefined} onClick={(e) => { if (!valido) e.preventDefault(); }}>Enviar</a>
    </span>
  );
}
