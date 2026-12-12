"use client";
import { useState } from "react";
import { useFormStatus } from "react-dom";
import { bsC, MapaButacas, usdC, usePlanoVivo, useSeleccion } from "@/components/PlanoButacas";
import { Icono } from "@/components/panel/Icono";
import { BarraSala } from "@/components/panel/SalaEnVivo";
import type { NombreIcono } from "@/components/panel/iconos";
import { accionApartarTaquilla, accionCobrarApartado, accionVender, saldoBonoTaquilla } from "@/lib/acciones-taquilla";
import type { Cobros } from "@/lib/datos";
import type { EstadoPlano } from "@/lib/taquilla";

type Props = {
  funcion: { id: number; titulo: string; cuando: string };
  inicial: EstadoPlano;
  tasa: number | null;
  puedeCortesia: boolean;
  /** Un administrador puede vender o regalar las butacas reservadas (invitados, prensa). */
  puedeReservadas: boolean;
  /** Datos de Pago Móvil y transferencia (con su QR) para dárselos al cliente sin salir de la caja. */
  cobros: Pick<Cobros, "pagoMovil" | "transferencia">;
  /** Un apartado de la taquilla que se va a cobrar: sus butacas ya están elegidas. */
  apartado?: { codigo: string; nombre: string; telefono: string; detalle: { numero: number; zona: string; precio: number }[]; total: number; vence: string };
  /** Opciones de tiempo para apartar: [valor, texto]. */
  duraciones: [string, string][];
};

const METODOS: [string, string, NombreIcono][] = [
  ["efectivo", "Efectivo", "monedas"],
  ["pago_movil", "Pago Móvil", "telefono"],
  ["transferencia", "Transferencia", "edificio"],
  ["punto", "Punto de venta", "tarjeta"],
  ["bono", "Solo bono", "regalo"],
  ["cortesia", "Cortesía", "estrella"],
];
const BILLETES = [5, 10, 20, 50, 100];
const redondo = (v: number) => Math.round(v * 100) / 100;

function Cobrar({ total, vacio, metodo, tasa, conBono }: { total: number; vacio: boolean; metodo: string; tasa: number | null; conBono: boolean }) {
  const { pending } = useFormStatus();
  const texto = metodo === "cortesia" ? "Entregar cortesía" : total === 0 && conBono ? "Entregar (pagado con bono)" : `Cobrar ${usdC(total)}`;
  return (
    <button className="btn caja-cobrar" disabled={vacio || pending}>
      {pending ? "Registrando venta…" : vacio ? "Elige las butacas" : <>{texto}{tasa && metodo !== "cortesia" && total > 0 ? <small>{bsC(redondo(total * tasa))}</small> : null}</>}
    </button>
  );
}

function Apartar({ cantidad }: { cantidad: number }) {
  const { pending } = useFormStatus();
  return (
    <button className="btn caja-cobrar apartar" formAction={accionApartarTaquilla} disabled={cantidad === 0 || pending}>
      {pending ? "Apartando…" : cantidad === 0 ? "Elige las butacas" : `Apartar ${cantidad} ${cantidad === 1 ? "butaca" : "butacas"}`}
    </button>
  );
}

/** Datos de Pago Móvil o transferencia (y su QR) para dárselos al cliente en la caja. */
function DatosPago({ metodo, cobros, montoBs, montoUsd }: { metodo: "pago_movil" | "transferencia"; cobros: Props["cobros"]; montoBs: number | null; montoUsd: number }) {
  const [copiado, setCopiado] = useState(false);
  const pm = metodo === "pago_movil";
  const d = pm ? cobros.pagoMovil : cobros.transferencia;
  const filas: [string, string][] = pm
    ? [["Banco", d.banco], ["Teléfono", cobros.pagoMovil.telefono], ["Cédula o RIF", d.cedula], ["Titular", d.titular]]
    : [["Banco", d.banco], ["Cuenta", cobros.transferencia.cuenta], ["Cédula o RIF", d.cedula], ["Titular", d.titular]];
  const llenos = filas.filter(([, v]) => v);
  const monto = montoBs != null ? bsC(montoBs) : usdC(montoUsd);
  if (llenos.length === 0 && !d.qrUrl) return <p className="nota aviso">Faltan los datos de {pm ? "Pago Móvil" : "transferencia"}: se cargan en Ajustes › Cobros y tasa BCV.</p>;
  return (
    <div className="caja-datos-pago">
      <div className="cab"><b>Datos para {pm ? "el Pago Móvil" : "la transferencia"}</b><span className="tenue">Monto: <b style={{ color: "var(--a-texto)" }}>{monto}</b></span></div>
      <div className="caja-datos-cuerpo">
        <dl>{llenos.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {d.qrUrl && <img src={d.qrUrl} alt={`Código QR de ${pm ? "Pago Móvil" : "transferencia"}`} />}
      </div>
      <button type="button" className="btn sec chico" onClick={async () => {
        try { await navigator.clipboard.writeText([...llenos.map(([k, v]) => `${k}: ${v}`), `Monto: ${monto}`].join("\n")); setCopiado(true); setTimeout(() => setCopiado(false), 2000); } catch { /* sin portapapeles */ }
      }}>{copiado ? "Copiado ✓" : "Copiar datos para enviar"}</button>
    </div>
  );
}

export default function Caja({ funcion, inicial, tasa, puedeCortesia, puedeReservadas, cobros, apartado, duraciones }: Props) {
  const plano = usePlanoVivo(funcion.id, inicial);
  const tocables = puedeReservadas ? ["libre", "bloqueada"] : ["libre"];
  const sel = useSeleccion(plano, { max: 30, tocables });
  const { perdidas, aviso, limpiar } = sel;
  // Al cobrar un apartado, las butacas son las del apartado y no se pueden cambiar.
  const colorZona = (nombre: string) => plano.zonas.find((z) => z.nombre === nombre)?.color ?? "#ccc";
  const lineas = apartado ? apartado.detalle.map((d) => ({ n: d.numero, zona: d.zona, color: colorZona(d.zona), precio: d.precio, reserva: undefined as string | undefined })) : sel.lineas;
  const vigentes = apartado ? apartado.detalle.map((d) => d.numero) : sel.vigentes;
  const tocar = apartado ? () => {} : sel.tocar;
  const subtotal = apartado ? apartado.total : sel.total;
  // "cobrar": se vende ahora; "apartar": se guardan las butacas para pagar después.
  const [modo, setModo] = useState<"cobrar" | "apartar">("cobrar");
  const [metodo, setMetodo] = useState("efectivo");
  // "venta": el plano para elegir butacas; "llegada": quién ya entró a la sala.
  const [vista, setVista] = useState<"venta" | "llegada">("venta");
  const [moneda, setMoneda] = useState<"usd" | "bs">("usd");
  const [recibido, setRecibido] = useState("");
  const [conBono, setConBono] = useState(false);
  const [conCliente, setConCliente] = useState(false);
  const [bono, setBono] = useState("");
  const [saldo, setSaldo] = useState<number | null>(null);
  const [errorBono, setErrorBono] = useState("");
  const [revisando, setRevisando] = useState(false);

  async function revisarBono() {
    if (!bono.trim()) return;
    setRevisando(true); setErrorBono("");
    const r = await saldoBonoTaquilla(bono);
    setRevisando(false);
    if ("error" in r) { setSaldo(null); setErrorBono(r.error); } else setSaldo(r.saldo);
  }
  // Lo que cubre el bono y lo que queda por cobrar con el método elegido.
  const cubre = metodo === "cortesia" || saldo == null ? 0 : Math.min(saldo, subtotal);
  const total = metodo === "cortesia" ? 0 : redondo(subtotal - cubre);

  const totalBs = tasa ? redondo(total * tasa) : null;
  const cobro = moneda === "usd" ? total : totalBs ?? 0;
  const pago = Number(recibido.replace(",", ".")) || 0;
  const vuelto = redondo(pago - cobro);
  const metodos = METODOS.filter(([k]) => k !== "cortesia" || puedeCortesia);
  const conReferencia = total > 0 && (metodo === "pago_movil" || metodo === "transferencia" || metodo === "punto");

  return (
    <form action={apartado ? accionCobrarApartado : accionVender} className="registradora">
      <input type="hidden" name="funcionId" value={funcion.id} />
      <input type="hidden" name="numeros" value={vigentes.join(",")} />
      <input type="hidden" name="metodo" value={metodo} />
      {apartado && <input type="hidden" name="apartado" value={apartado.codigo} />}

      <section className="panel caja-plano">
        <div className="pestanas vista-plano" role="tablist" aria-label="Qué muestra el plano">
          <button type="button" role="tab" aria-selected={vista === "venta"} onClick={() => setVista("venta")}>Para vender</button>
          <button type="button" role="tab" aria-selected={vista === "llegada"} onClick={() => setVista("llegada")}>Llegada a la sala</button>
        </div>
        <div className="plano-caja">
          {vista === "venta"
            ? <MapaButacas plano={plano} vigentes={vigentes} tocar={tocar} tocables={tocables} />
            : <MapaButacas plano={plano} vigentes={[]} tocar={() => {}} modo="llegada" barra={<BarraSala plano={plano} />} />}
        </div>
      </section>

      <aside className="caja-ticket" id="ticket" aria-label="Ticket de venta">
        <header>
          <small>{apartado ? "Cobrar apartado" : modo === "apartar" ? "Apartar butacas" : "Ticket de venta"}</small>
          <b>{apartado ? apartado.nombre : funcion.titulo}</b>
          <span>{apartado ? `${apartado.telefono} · apartado hasta ${apartado.vence}` : `${funcion.cuando}${tasa ? ` · Tasa ${bsC(tasa)}` : ""}`}</span>
        </header>
        {apartado && <a className="caja-mas" href={`/admin/taquilla?funcion=${funcion.id}`}>← Volver a la venta normal</a>}

        <div className="caja-lineas" aria-live="polite">
          {perdidas > 0 && <p className="nota mal">{perdidas === 1 ? "Una butaca se vendió en línea" : `${perdidas} butacas se vendieron en línea`} mientras elegías. Elige {perdidas === 1 ? "otra" : "otras"}.</p>}
          {aviso && <p className="nota mal">{aviso}</p>}
          {lineas.length === 0 ? (
            <p className="caja-vacia">Toca las butacas en el plano.<br />Cada una se suma aquí.</p>
          ) : (
            <ul>
              {[...lineas].sort((a, b) => a.n - b.n).map((l) => (
                <li key={l.n}>
                  <i style={{ background: l.color }} aria-hidden="true" />
                  <span>Butaca <b>{l.n}</b><small>{l.zona}{l.reserva ? <> · <em className="caja-reserva">Reservada: {l.reserva}</em></> : null}</small></span>
                  <b>{usdC(l.precio)}</b>
                  {apartado ? <span /> : <button type="button" onClick={() => tocar(l.n)} aria-label={`Quitar la butaca ${l.n}`}>×</button>}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="caja-total">
          <div><span>{lineas.length} {lineas.length === 1 ? "entrada" : "entradas"}</span>{lineas.length > 0 && !apartado && <button type="button" className="caja-limpiar" onClick={limpiar}>Vaciar</button>}</div>
          {cubre > 0 && (
            <div className="caja-desc"><span>Subtotal {usdC(subtotal)}</span><span>Bono −{usdC(cubre)}</span></div>
          )}
          <div className="caja-monto"><b>{usdC(total)}</b>{totalBs != null && metodo !== "cortesia" && <span>{bsC(totalBs)}</span>}</div>
          {cubre > 0 && <small className="tenue">{total > 0 ? `A cobrar con ${METODOS.find((m) => m[0] === metodo)?.[1]}` : "El bono cubre todo"}</small>}
        </div>

        {modo === "cobrar" ? <>
        <fieldset className="caja-metodos">
          <legend>Forma de pago</legend>
          <div>
            {metodos.map(([k, n, ic]) => (
              <button key={k} type="button" aria-pressed={metodo === k} onClick={() => setMetodo(k)}><Icono nombre={ic} tam={20} />{n}</button>
            ))}
          </div>
        </fieldset>

        {metodo === "efectivo" && total > 0 && (
          <div className="caja-vuelto">
            <div className="cab">
              <label htmlFor="c-recibido">Recibido</label>
              {tasa && (
                <div className="pestanas" role="tablist" aria-label="Moneda">
                  <button type="button" role="tab" aria-selected={moneda === "usd"} onClick={() => { setMoneda("usd"); setRecibido(""); }}>Dólares</button>
                  <button type="button" role="tab" aria-selected={moneda === "bs"} onClick={() => { setMoneda("bs"); setRecibido(""); }}>Bolívares</button>
                </div>
              )}
            </div>
            <input id="c-recibido" inputMode="decimal" autoComplete="off" value={recibido} onChange={(e) => setRecibido(e.target.value)} placeholder={moneda === "usd" ? usdC(total) : bsC(cobro)} />
            {moneda === "usd" && (
              <div className="caja-billetes">
                <button type="button" onClick={() => setRecibido(String(total))}>Exacto</button>
                {BILLETES.filter((b) => b >= total).slice(0, 4).map((b) => <button key={b} type="button" onClick={() => setRecibido(String(b))}>${b}</button>)}
              </div>
            )}
            {pago > 0 && (
              <p className={`caja-cambio${vuelto < 0 ? " falta" : ""}`}>
                {vuelto < 0 ? "Falta" : "Vuelto"} <b>{moneda === "usd" ? usdC(Math.abs(vuelto)) : bsC(Math.abs(vuelto))}</b>
                {moneda === "usd" && vuelto > 0 && tasa ? <small> ({bsC(redondo(vuelto * tasa))})</small> : null}
              </p>
            )}
          </div>
        )}

        {(metodo === "pago_movil" || metodo === "transferencia") && total > 0 && <DatosPago metodo={metodo} cobros={cobros} montoBs={totalBs} montoUsd={total} />}

        {conReferencia && (
          <div className="campo">
            <label htmlFor="c-ref">{metodo === "punto" ? "Número de aprobación (opcional)" : "Referencia del pago"}</label>
            <input id="c-ref" name="referencia" inputMode="numeric" autoComplete="off" required={metodo !== "punto"} placeholder="Últimos dígitos" />
          </div>
        )}

        {(metodo === "bono" || conBono) && metodo !== "cortesia" ? (
          <div className="campo">
            <label htmlFor="c-bono">Código del bono de regalo</label>
            <div style={{ display: "flex", gap: 8 }}>
              <input id="c-bono" name="bono" autoCapitalize="characters" autoComplete="off" required={metodo === "bono"} value={bono}
                onChange={(e) => { setBono(e.target.value); setSaldo(null); setErrorBono(""); }} onBlur={revisarBono}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); revisarBono(); } }} />
              <button type="button" className="btn sec" onClick={revisarBono} disabled={revisando || !bono.trim()}>{revisando ? "…" : "Aplicar"}</button>
            </div>
            {errorBono && <small style={{ color: "var(--a-mal)" }} role="alert">{errorBono}</small>}
            {saldo != null && <small style={{ color: "var(--a-ok)" }} role="status">Saldo del bono {usdC(saldo)}: cubre {usdC(Math.min(saldo, subtotal))}{saldo > subtotal ? ` y le quedan ${usdC(redondo(saldo - subtotal))} para otra compra` : ""}.</small>}
            {metodo === "bono" && saldo != null && saldo < subtotal && <small style={{ color: "var(--a-mal)" }}>No alcanza: elige otra forma de pago para los {usdC(total)} restantes.</small>}
          </div>
        ) : metodo !== "cortesia" && <button type="button" className="caja-mas" onClick={() => setConBono(true)}>+ El cliente trae un bono de regalo</button>}

        {apartado ? null : conCliente ? (
          <div className="fila" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <div className="campo"><label htmlFor="c-nombre">Nombre</label><input id="c-nombre" name="nombre" autoComplete="off" /></div>
            <div className="campo"><label htmlFor="c-tel">Teléfono</label><input id="c-tel" name="telefono" type="tel" autoComplete="off" placeholder="0414…" /></div>
          </div>
        ) : <button type="button" className="caja-mas" onClick={() => setConCliente(true)}>+ Datos del cliente (para enviarle las entradas por WhatsApp)</button>}

        <Cobrar total={total} vacio={lineas.length === 0 || (metodo === "bono" && saldo != null && saldo < subtotal)} metodo={metodo} tasa={tasa} conBono={cubre > 0} />
          {!apartado && lineas.length > 0 && <button type="button" className="btn sec caja-apartar" onClick={() => setModo("apartar")}>Apartar para pagar después</button>}
        </> : (
          <div className="caja-apartado">
            <p className="tenue" style={{ fontSize: 13.5 }}>Las butacas quedan apartadas a nombre de esta persona: nadie más las puede tomar, ni en la web ni en otra taquilla. Cuando pague, cóbralas desde la lista <b>Apartadas en taquilla</b>.</p>
            <div className="campo"><label htmlFor="ap-nombre">Nombre</label><input id="ap-nombre" name="nombre" required minLength={2} autoComplete="off" /></div>
            <div className="campo"><label htmlFor="ap-tel">Teléfono</label><input id="ap-tel" name="telefono" type="tel" required minLength={7} autoComplete="off" placeholder="0414…" /></div>
            <div className="campo"><label htmlFor="ap-dur">¿Por cuánto tiempo?</label>
              <select id="ap-dur" name="duracion" defaultValue="60">{duraciones.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
            </div>
            <Apartar cantidad={lineas.length} />
            <button type="button" className="caja-mas" onClick={() => setModo("cobrar")}>← Mejor cobrar ahora</button>
          </div>
        )}
      </aside>

      {lineas.length > 0 && (
        <a href="#ticket" className="caja-flotante">
          <span>{lineas.length} {lineas.length === 1 ? "butaca" : "butacas"} · <b>{usdC(total)}</b></span>
          <span>Ir a cobrar ↓</span>
        </a>
      )}
    </form>
  );
}
