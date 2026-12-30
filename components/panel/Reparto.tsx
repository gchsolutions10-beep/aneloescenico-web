"use client";
import { useActionState, useState } from "react";
import { accionConfirmarConReparto, cobrarEnEscuela } from "@/lib/acciones-escuela";
import { bs, usd } from "@/lib/util";

export type CargoReparto = { id: number; estudiante: string; concepto: string; centavos: number; detalle: string; marcado: boolean };
export type Adelanto = { estudianteId: number; nombre: string; meses: { periodo: string; nombre: string; centavos: number }[] };

type Props = {
  cargos: CargoReparto[];
  adelantos: Adelanto[];
  tasa: number | null;
  /** Pantalla a la que se regresa después de cobrar (si no, la ficha completa). */
  volver?: string;
} & ({ modo: "cobrar"; estudianteId: number } | { modo: "confirmar"; reporteId: number; reportado: number });

const dolares = (c: number) => usd(c / 100);
const escrito = (c: number) => (c % 100 === 0 ? String(c / 100) : (c / 100).toFixed(2));
/** Lo escrito en centavos; NaN si no es un monto. */
const centavosDe = (t: string) => (/^\d{1,7}([.,]\d{0,2})?$/.test(t.trim()) ? Math.round(Number(t.trim().replace(",", ".")) * 100) : t.trim() === "" ? 0 : Number.NaN);

/**
 * Cuánto dinero se recibió, a qué cargos va y qué pasa con lo que falta. Lo usan el cobro en la escuela y la
 * confirmación de un pago reportado. Se propone solo (del más antiguo al más nuevo) y todo se puede cambiar.
 * El servidor vuelve a calcular los saldos: aquí solo se muestran.
 */
export default function Reparto(p: Props) {
  const [estado, accion, enviando] = useActionState(p.modo === "cobrar" ? cobrarEnEscuela : accionConfirmarConReparto, null);
  const [marcados, setMarcados] = useState(() => p.cargos.filter((c) => c.marcado).map((c) => `c${c.id}`));
  const [meses, setMeses] = useState<{ estudianteId: number; periodo: string }[]>([]);
  const [montos, setMontos] = useState<Record<string, string>>({});
  const [recibidoEscrito, setRecibido] = useState<string | null>(null);
  const [perdones, setPerdones] = useState<Record<string, boolean>>({});
  const [notas, setNotas] = useState<Record<string, string>>({});
  const [metodo, setMetodo] = useState("efectivo");
  const [referencia, setReferencia] = useState("");
  const uid = p.modo === "cobrar" ? `co${p.estudianteId}` : `pg${p.reporteId}`;
  const varios = new Set(p.cargos.map((c) => c.estudiante).concat(p.adelantos.map((a) => a.nombre))).size > 1;

  const nuevos = meses.flatMap((m) => {
    const a = p.adelantos.find((x) => x.estudianteId === m.estudianteId);
    const mes = a?.meses.find((x) => x.periodo === m.periodo);
    return a && mes ? [{ clave: `n${m.estudianteId}-${m.periodo}`, ref: m, estudiante: a.nombre, concepto: `Mensualidad ${mes.nombre}`, centavos: mes.centavos, detalle: "Mes adelantado" }] : [];
  }).sort((a, b) => a.ref.periodo.localeCompare(b.ref.periodo));
  const todas = [...p.cargos.map((c) => ({ ...c, clave: `c${c.id}`, ref: { cargoId: c.id } })), ...nuevos];
  const elegidas = todas.filter((l) => marcados.includes(l.clave) || l.clave.startsWith("n"));

  const recibidoAuto = p.modo === "confirmar" ? p.reportado : elegidas.reduce((s, l) => s + (montos[l.clave] != null ? centavosDe(montos[l.clave]) || 0 : l.centavos), 0);
  const recibido = recibidoEscrito != null ? centavosDe(recibidoEscrito) : recibidoAuto;
  let restante = (recibido || 0) - elegidas.reduce((s, l) => s + (montos[l.clave] != null ? centavosDe(montos[l.clave]) || 0 : 0), 0);
  const lineas = elegidas.map((l) => {
    const va = montos[l.clave] != null ? centavosDe(montos[l.clave]) : Math.max(0, Math.min(l.centavos, restante));
    if (montos[l.clave] == null) restante -= va;
    return { ...l, va, falta: Math.max(0, l.centavos - (va || 0)) };
  });
  const suma = lineas.reduce((s, l) => s + (l.va || 0), 0);
  const pasada = lineas.find((l) => l.va > l.centavos);
  const problema = Number.isNaN(recibido) || lineas.some((l) => Number.isNaN(l.va)) ? "Revisa los montos: escribe números como 10 o 10,50."
    : pasada ? `A “${pasada.concepto}” le faltan ${dolares(pasada.centavos)}: no puedes aplicarle más.`
    : elegidas.length === 0 ? "Marca a qué se aplica el pago."
    : recibido <= 0 ? "Escribe cuánto dinero recibiste."
    : suma < recibido ? `Sobran ${dolares(recibido - suma)}: aplícalos a otro cargo o adelanta un mes.`
    : suma > recibido ? `Estás aplicando ${dolares(suma - recibido)} más de lo recibido.` : "";
  const cambiado = Object.keys(montos).length > 0 || recibidoEscrito != null;

  const enviar = JSON.stringify(lineas.map((l) => ({ ...l.ref, montoUsd: escrito(l.va || 0), ...(perdones[l.clave] && l.falta > 0 ? { perdonar: true, nota: notas[l.clave] ?? "" } : {}) })));
  const libres = p.adelantos.map((a) => ({ ...a, meses: a.meses.filter((m) => !meses.some((x) => x.estudianteId === a.estudianteId && x.periodo === m.periodo)) })).filter((a) => a.meses.length);

  return (
    <form action={accion} className="reparto">
      <input type="hidden" name={p.modo === "cobrar" ? "estudianteId" : "id"} value={p.modo === "cobrar" ? p.estudianteId : p.reporteId} />
      <input type="hidden" name="reparto" value={enviar} />
      {p.volver && <input type="hidden" name="volver" value={p.volver} />}
      {estado?.error && <p className="nota mal" role="alert">{estado.error}</p>}

      <div className="campo recibido">
        <label htmlFor={`${uid}-rec`}>Monto recibido (USD)</label>
        <input id={`${uid}-rec`} name="recibido" inputMode="decimal" autoComplete="off" value={recibidoEscrito ?? (recibidoAuto ? escrito(recibidoAuto) : "")} onChange={(e) => setRecibido(e.target.value)} />
        <small>{p.tasa && recibido > 0 ? `Equivale a ${bs(Math.round(recibido * p.tasa) / 100)}` : "Escribe lo que de verdad te pagaron."}</small>
      </div>

      <fieldset>
        <legend>A qué se aplica</legend>
        {todas.length === 0 && <p className="tenue">No hay cargos pendientes. Puedes adelantar un mes.</p>}
        {todas.map((c) => {
          const l = lineas.find((x) => x.clave === c.clave);
          return (
            <div key={c.clave} className={`linea${l ? " marcada" : ""}`}>
              <label className="que">
                <input type="checkbox" checked={Boolean(l)} onChange={(e) => {
                  if (!e.target.checked) { const quitar = { ...montos }; delete quitar[c.clave]; setMontos(quitar); }
                  if (c.clave.startsWith("n")) setMeses(meses.filter((m) => `n${m.estudianteId}-${m.periodo}` !== c.clave));
                  else setMarcados(e.target.checked ? [...marcados, c.clave] : marcados.filter((x) => x !== c.clave));
                }} />
                <span><b>{c.concepto}</b><small>{varios ? `${c.estudiante} · ` : ""}{c.detalle} · falta {dolares(c.centavos)}</small></span>
              </label>
              {l && (
                <input className="va" inputMode="decimal" autoComplete="off" aria-label={`Cuánto va a ${c.concepto} de ${c.estudiante}`} value={montos[c.clave] ?? escrito(l.va || 0)} onChange={(e) => setMontos({ ...montos, [c.clave]: e.target.value })} />
              )}
              {l && l.falta > 0 && (
                <div className="resto" role="radiogroup" aria-label={`Qué pasa con lo que falta de ${c.concepto}`}>
                  <label><input type="radio" name={`r-${uid}-${c.clave}`} checked={!perdones[c.clave]} onChange={() => setPerdones({ ...perdones, [c.clave]: false })} /> Dejar pendiente {dolares(l.falta)}</label>
                  <label><input type="radio" name={`r-${uid}-${c.clave}`} checked={Boolean(perdones[c.clave])} onChange={() => setPerdones({ ...perdones, [c.clave]: true })} /> Perdonar {dolares(l.falta)}</label>
                  {perdones[c.clave] && <input value={notas[c.clave] ?? ""} onChange={(e) => setNotas({ ...notas, [c.clave]: e.target.value })} maxLength={300} placeholder="Motivo (opcional, solo lo ve el equipo)" aria-label="Motivo del perdón" />}
                </div>
              )}
            </div>
          );
        })}
        {libres.length > 0 && (
          <select className="adelantar" aria-label="Adelantar un mes" value="" onChange={(e) => {
            const [id, periodo] = e.target.value.split("|");
            if (periodo) setMeses([...meses, { estudianteId: Number(id), periodo }]);
          }}>
            <option value="">+ Adelantar un mes…</option>
            {libres.map((a) => (
              <optgroup key={a.estudianteId} label={a.nombre}>
                {a.meses.map((m) => <option key={m.periodo} value={`${a.estudianteId}|${m.periodo}`}>Mensualidad {m.nombre} · {dolares(m.centavos)}{varios ? ` · ${a.nombre}` : ""}</option>)}
              </optgroup>
            ))}
          </select>
        )}
      </fieldset>

      {p.modo === "cobrar" && (
        <div className="fila">
          <div className="campo"><label htmlFor={`${uid}-met`}>Forma de pago</label>
            <select id={`${uid}-met`} name="metodo" value={metodo} onChange={(e) => setMetodo(e.target.value)}><option value="efectivo">Efectivo</option><option value="punto">Punto de venta</option><option value="pago_movil">Pago Móvil (ya verificado)</option><option value="transferencia">Transferencia (ya verificada)</option></select>
          </div>
          <div className="campo"><label htmlFor={`${uid}-ref`}>Referencia</label><input id={`${uid}-ref`} name="referencia" inputMode="numeric" autoComplete="off" placeholder="Si pagó por banco" value={referencia} onChange={(e) => setReferencia(e.target.value)} /></div>
        </div>
      )}

      {problema && (cambiado || elegidas.length > 0) && <p className="nota aviso" role="status">{problema}</p>}
      <div className="acciones">
        <button className="btn" disabled={enviando || Boolean(problema)}>{enviando ? "Guardando…" : p.modo === "cobrar" ? "Registrar cobro y emitir recibo" : "Confirmar con este reparto"}</button>
        {cambiado && <button type="button" className="btn sec" onClick={() => { setMontos({}); setRecibido(null); }}>Volver a repartir solo</button>}
      </div>
    </form>
  );
}
