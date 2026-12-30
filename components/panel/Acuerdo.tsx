"use client";
import { useActionState, useState } from "react";
import { accionAcordarPrecio } from "@/lib/acciones-escuela";
import { repartirAcuerdo, usd } from "@/lib/util";

export type CargoAcuerdo = { id: number; estudiante: string; concepto: string; centavos: number; detalle: string };

const dolares = (c: number) => usd(c / 100);
const escrito = (c: number) => (c % 100 === 0 ? String(c / 100) : (c / 100).toFixed(2));
const centavosDe = (t: string) => (/^\d{1,7}([.,]\d{0,2})?$/.test(t.trim()) ? Math.round(Number(t.trim().replace(",", ".")) * 100) : Number.NaN);

/** Marca varios cargos y escribe el total acordado: el descuento se reparte solo y se puede ajustar. */
export default function Acuerdo({ estudianteId, cargos }: { estudianteId: number; cargos: CargoAcuerdo[] }) {
  const [estado, accion, enviando] = useActionState(accionAcordarPrecio, null);
  const [marcados, setMarcados] = useState<number[]>([]);
  const [total, setTotal] = useState("");
  const [ajustes, setAjustes] = useState<Record<number, string>>({});
  const [motivo, setMotivo] = useState("");

  const elegidos = cargos.filter((c) => marcados.includes(c.id));
  const suma = elegidos.reduce((s, c) => s + c.centavos, 0);
  const acordado = centavosDe(total);
  const valido = elegidos.length > 0 && acordado >= 0 && acordado < suma;
  const propuesta = valido ? repartirAcuerdo(elegidos.map((c) => c.centavos), acordado) : [];
  const lineas = elegidos.map((c, i) => ({ ...c, queda: valido ? (ajustes[c.id] != null ? centavosDe(ajustes[c.id]) : propuesta[i]) : Number.NaN }));
  const repartido = lineas.reduce((s, l) => s + (l.queda || 0), 0);
  const pasada = lineas.find((l) => l.queda > l.centavos);
  const problema = elegidos.length === 0 ? "Marca los cargos que entran en el acuerdo."
    : total.trim() === "" ? "Escribe el total acordado."
    : Number.isNaN(acordado) ? "Revisa el total: escribe un número como 20 o 20,50."
    : acordado >= suma ? `El total acordado debe ser menor que lo que falta (${dolares(suma)}).`
    : lineas.some((l) => Number.isNaN(l.queda)) ? "Revisa los montos: escribe números como 10 o 10,50."
    : pasada ? `A “${pasada.concepto}” le faltan ${dolares(pasada.centavos)}: no puede quedar en más.`
    : repartido !== acordado ? `Lo repartido suma ${dolares(repartido)} y el total acordado es ${dolares(acordado)}.` : "";

  return (
    <form action={accion} className="reparto">
      <input type="hidden" name="estudianteId" value={estudianteId} />
      <input type="hidden" name="lineas" value={problema ? "[]" : JSON.stringify(lineas.map((l) => ({ cargoId: l.id, antes: escrito(l.centavos), queda: escrito(l.queda) })))} />
      {estado?.error && <p className="nota mal" role="alert">{estado.error}</p>}
      <fieldset>
        <legend>Cargos pendientes</legend>
        {cargos.map((c) => {
          const l = lineas.find((x) => x.id === c.id);
          return (
            <div key={c.id} className={`linea${l ? " marcada" : ""}`}>
              <label className="que">
                <input type="checkbox" checked={Boolean(l)} onChange={(e) => { setAjustes({}); setMarcados(e.target.checked ? [...marcados, c.id] : marcados.filter((x) => x !== c.id)); }} />
                <span><b>{c.concepto}</b><small>{c.estudiante} · {c.detalle} · falta {dolares(c.centavos)}</small></span>
              </label>
              {l && valido && <input className="va" inputMode="decimal" autoComplete="off" aria-label={`En cuánto queda ${c.concepto} de ${c.estudiante}`} value={ajustes[c.id] ?? escrito(l.queda)} onChange={(e) => setAjustes({ ...ajustes, [c.id]: e.target.value })} />}
              {l && valido && l.queda <= l.centavos && <div className="resto">Queda en {dolares(l.queda)} · descuento {dolares(l.centavos - l.queda)}</div>}
            </div>
          );
        })}
      </fieldset>
      <div className="campo recibido">
        <label htmlFor="ac-total">Total acordado (USD)</label>
        <input id="ac-total" name="total" inputMode="decimal" autoComplete="off" value={total} onChange={(e) => { setTotal(e.target.value); setAjustes({}); }} />
        {suma > 0 && <small>Ahora faltan {dolares(suma)}{valido ? ` · descuento ${dolares(suma - acordado)}` : ""}</small>}
      </div>
      <div className="campo"><label htmlFor="ac-motivo">Motivo (opcional)</label><input id="ac-motivo" name="motivo" maxLength={300} value={motivo} onChange={(e) => setMotivo(e.target.value)} /><small>Solo lo ve el equipo. La familia ve “Descuento de la escuela”.</small></div>
      {problema && <p className="nota aviso" role="status">{problema}</p>}
      <div className="acciones"><button className="btn" disabled={enviando || Boolean(problema)}>{enviando ? "Guardando…" : "Guardar el precio acordado"}</button></div>
    </form>
  );
}
