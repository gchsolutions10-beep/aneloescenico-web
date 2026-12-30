"use client";
import { useActionState, useState } from "react";
import { pagarCargos } from "@/lib/acciones-escuela";
import type { Cobros } from "@/lib/datos";
import { subirCaptura } from "./Compra";

type Cargo = { id: number; estudiante: string; concepto: string; monto: number; total: number; beca: number; abonado: number; descuento: number; vence: string; enMora: boolean };

export function PagarCargos({ cargos, cobros, tasa }: { cargos: Cargo[]; cobros: Cobros; tasa: number | null }) {
  const [estado, accion, enviando] = useActionState(pagarCargos, null);
  const v = estado?.valores;
  const [marcados, setMarcados] = useState<number[]>(cargos.map((c) => c.id));
  const hayPM = Boolean(cobros.pagoMovil.telefono), hayTR = Boolean(cobros.transferencia.cuenta);
  const [metodo, setMetodo] = useState(v?.metodo || (hayPM ? "pago_movil" : hayTR ? "transferencia" : ""));
  const [capturaUrl, setCapturaUrl] = useState(v?.capturaUrl ?? "");
  const [subida, setSubida] = useState("");
  const [menos, setMenos] = useState(Boolean(v?.montoUsd));
  const [pagado, setPagado] = useState(v?.montoUsd ?? "");
  const total = cargos.filter((c) => marcados.includes(c.id)).reduce((s, c) => s + Math.round(c.monto * 100), 0) / 100;
  const escrito = Number(pagado.replace(",", "."));
  const aPagar = menos && escrito > 0 ? escrito : total;
  const totalBs = tasa ? Math.round(aPagar * tasa * 100) / 100 : null;
  const d = metodo === "pago_movil" ? cobros.pagoMovil : cobros.transferencia;
  const usd = (n: number) => (Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`);

  return (
    <form action={accion} className="formulario">
      {estado?.error && <p className="aviso error" role="alert">{estado.error}</p>}
      <div className="cargos">
        {cargos.map((c) => (
          <label key={c.id} className="cargo">
            <input type="checkbox" name="cargo" value={c.id} checked={marcados.includes(c.id)} onChange={(e) => setMarcados(e.target.checked ? [...marcados, c.id] : marcados.filter((x) => x !== c.id))} />
            <span><b>{c.concepto}</b><small>{c.estudiante} · vence {c.vence}{c.enMora && <strong className="mora"> · En mora</strong>}</small>
              {c.monto < c.total && <small>De {usd(c.total)}{c.beca > 0 ? ` · Beca ${usd(c.beca)}` : ""}{c.abonado > 0 ? ` · Abonado ${usd(c.abonado)}` : ""}{c.descuento > 0 ? ` · Descuento de la escuela ${usd(c.descuento)}` : ""} · Falta {usd(c.monto)}</small>}
            </span>
            <b>{usd(c.monto)}</b>
          </label>
        ))}
      </div>
      <dl className="cuenta">
        <dt className="total">Total a pagar</dt><dd className="total">{usd(total)}</dd>
        {totalBs != null && <><dt>En bolívares (tasa BCV Bs {tasa!.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })})</dt><dd><strong>Bs {totalBs.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></dd></>}
      </dl>
      {(hayPM || hayTR) && (
        <>
          <label style={{ display: "flex", gap: 10, alignItems: "center", cursor: "pointer" }}><input type="checkbox" checked={menos} onChange={(e) => setMenos(e.target.checked)} style={{ width: 20, height: 20, accentColor: "var(--acento)" }} /> Pagué menos que ese total</label>
          {menos && <div className="campo"><label htmlFor="pg-monto">¿Cuánto pagaste? (USD)</label><input id="pg-monto" name="montoUsd" inputMode="decimal" autoComplete="off" required value={pagado} onChange={(e) => setPagado(e.target.value)} /><small>La escuela lo confirma y lo que falte queda pendiente.</small></div>}
        </>
      )}
      {hayPM || hayTR ? (
        <>
          <div className="metodos">
            {hayPM && <label><input type="radio" name="metodo" value="pago_movil" checked={metodo === "pago_movil"} onChange={() => setMetodo("pago_movil")} /> Pago Móvil</label>}
            {hayTR && <label><input type="radio" name="metodo" value="transferencia" checked={metodo === "transferencia"} onChange={() => setMetodo("transferencia")} /> Transferencia</label>}
          </div>
          <div className="datos-pago">
            <div><span>Banco</span><b>{d.banco}</b></div>
            {metodo === "pago_movil" ? <div><span>Teléfono</span><b>{cobros.pagoMovil.telefono}</b></div> : <div><span>Cuenta</span><b>{cobros.transferencia.cuenta}</b></div>}
            <div><span>Cédula o RIF</span><b>{d.cedula}</b></div>
            <div><span>Titular</span><b>{d.titular}</b></div>
          </div>
          <div className="campo"><label htmlFor="pg-ref">Número de referencia del pago</label><input id="pg-ref" name="referencia" inputMode="numeric" autoComplete="off" defaultValue={v?.referencia} /></div>
          <div className="campo">
            <label htmlFor="pg-cap">Captura del comprobante (opcional)</label>
            <input id="pg-cap" type="file" accept="image/*" disabled={subida === "subiendo"} onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              setSubida("subiendo");
              try { setCapturaUrl(await subirCaptura(f, "")); setSubida(""); } catch (err) { setSubida(err instanceof Error && err.message ? err.message : "No se pudo subir la captura."); }
            }} />
            {subida === "subiendo" && <small role="status">Subiendo la captura…</small>}
            {subida && subida !== "subiendo" && <small role="alert" style={{ color: "#ff8a80" }}>{subida}</small>}
            {capturaUrl && !subida && <small role="status">Captura recibida.</small>}
            <input type="hidden" name="capturaUrl" value={capturaUrl} />
          </div>
          <div><button className="boton" disabled={enviando || subida === "subiendo" || marcados.length === 0}>{enviando ? "Enviando…" : "Reportar pago"}</button></div>
        </>
      ) : <p className="aviso">Todavía no están publicados los datos de pago. Escríbenos para pagar.</p>}
    </form>
  );
}
