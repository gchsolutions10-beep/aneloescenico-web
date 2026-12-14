"use client";
import { useState } from "react";
import { accionGenerarCupones } from "@/lib/acciones-taquilla";

/** Formulario de lotes de cupones con la cuenta en vivo contra las butacas de la sala. */
export function GenerarCupones({ funcionId, sala, repartidas }: { funcionId: number; sala: number; repartidas: number }) {
  const [lotes, setLotes] = useState([{ c: "", e: "" }, { c: "", e: "" }, { c: "", e: "" }]);
  const num = (v: string) => Math.max(0, Number.parseInt(v, 10) || 0);
  const cupones = lotes.reduce((s, l) => s + num(l.c), 0);
  const entradas = lotes.reduce((s, l) => s + num(l.c) * num(l.e), 0);
  const quedan = sala - repartidas - entradas;
  const cambiar = (i: number, k: "c" | "e", v: string) => setLotes(lotes.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  return (
    <form action={accionGenerarCupones} className="formulario-cajon">
      <input type="hidden" name="id" value={funcionId} />
      <p className="tenue" style={{ margin: 0, fontSize: 13.5 }}>Escribe cuántos cupones quieres y de cuántas entradas cada uno. Ejemplo: 39 cupones de 4 entradas.</p>
      {lotes.map((l, i) => (
        <div key={i} className="fila lote-cupon">
          <div className="campo"><label htmlFor={`lc-${i}`}>Cupones</label><input id={`lc-${i}`} name={`cupones_${i}`} type="number" min={0} max={300} inputMode="numeric" value={l.c} onChange={(e) => cambiar(i, "c", e.target.value)} /></div>
          <div className="campo"><label htmlFor={`le-${i}`}>Entradas por cupón</label><input id={`le-${i}`} name={`entradas_${i}`} type="number" min={0} max={20} inputMode="numeric" value={l.e} onChange={(e) => cambiar(i, "e", e.target.value)} /></div>
          <div className="campo"><span className="etq">Suman</span><b style={{ padding: "10px 0" }}>{num(l.c) * num(l.e)} entradas</b></div>
        </div>
      ))}
      <div className="campo"><label htmlFor="lc-etq">Nota para estos cupones (opcional)</label><input id="lc-etq" name="etiqueta" maxLength={60} placeholder="Ej.: Familias de los estudiantes" /><small>Luego puedes poner a cada cupón el nombre del estudiante al que se lo das.</small></div>
      <p className={`nota${quedan < 0 ? " aviso" : ""}`} role="status">
        {cupones} {cupones === 1 ? "cupón" : "cupones"} · {entradas} entradas.{" "}
        {quedan < 0 ? `Te pasas por ${-quedan}: la sala tiene ${sala} butacas${repartidas ? ` y ya hay ${repartidas} en cupones` : ""}.` : quedan === 0 ? "Con esto se reparte la sala completa." : `Quedarían ${quedan} butacas sin cupón.`}
      </p>
      <div className="cajon-pie"><button className="btn" disabled={entradas === 0 || quedan < 0}>Crear {cupones || ""} {cupones === 1 ? "cupón" : "cupones"}</button></div>
    </form>
  );
}

/** Lista de mensajes para WhatsApp, con botón para copiarla toda. */
export function CopiarLista({ texto, etiqueta = "Copiar la lista completa" }: { texto: string; etiqueta?: string }) {
  const [hecho, setHecho] = useState(false);
  return (
    <button type="button" className="btn sec" onClick={async () => { try { await navigator.clipboard.writeText(texto); setHecho(true); setTimeout(() => setHecho(false), 2500); } catch { /* sin permiso de portapapeles */ } }}>
      {hecho ? "Copiado" : etiqueta}
    </button>
  );
}
