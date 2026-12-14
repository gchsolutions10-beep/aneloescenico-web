"use client";
import { useEffect, useMemo, useState } from "react";
import { accionInfoButaca } from "@/lib/acciones-taquilla";
import type { EstadoPlano, InfoButaca } from "@/lib/taquilla";

type Props = {
  funcionId: number;
  inicial: EstadoPlano;
  /** Máximo de butacas que se pueden elegir. */
  max: number;
  /** Tasa BCV para mostrar el total en bolívares. */
  tasa?: number | null;
  /** Estados que se pueden tocar. Por defecto solo las libres. */
  tocables?: string[];
  /** Tope de dinero disponible (cambio de butacas por conflicto). */
  tope?: number;
  /** Página pública: la leyenda solo habla de disponibles y vendidas. */
  publico?: boolean;
};

const NOMBRE_ESTADO: Record<string, string> = { libre: "disponible", apartada: "apartada por otra persona", por_confirmar: "en proceso de pago", vendida: "vendida", bloqueada: "reservada" };
export const usdC = (v: number) => (Number.isInteger(v) ? `$${v}` : `$${v.toFixed(2)}`);
export const bsC = (v: number) => `Bs ${v.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Estado del plano, refrescado cada 6 segundos mientras la pestaña está visible. */
export function usePlanoVivo(funcionId: number, inicial: EstadoPlano) {
  const [plano, setPlano] = useState(inicial);
  useEffect(() => {
    let vivo = true;
    const leer = async () => {
      if (document.hidden) return;
      try {
        const r = await fetch(`/api/butacas/${funcionId}`, { cache: "no-store" });
        if (r.ok && vivo) setPlano(await r.json());
      } catch { /* sin conexión: se reintenta en la próxima vuelta */ }
    };
    const t = setInterval(leer, 6000);
    document.addEventListener("visibilitychange", leer);
    return () => { vivo = false; clearInterval(t); document.removeEventListener("visibilitychange", leer); };
  }, [funcionId]);
  return plano;
}

export type Linea = { n: number; zona: string; color: string; precio: number; reserva?: string };

/** Butacas elegidas sobre un plano en vivo: si otra persona toma una, sale sola de la selección. */
export function useSeleccion(plano: EstadoPlano, { max, tocables = ["libre"], tope }: { max: number; tocables?: string[]; tope?: number }) {
  const [sel, setSel] = useState<number[]>([]);
  const [aviso, setAviso] = useState("");
  const porNumero = useMemo(() => new Map(plano.butacas.map((b) => [b.n, b])), [plano]);
  const zona = useMemo(() => new Map(plano.zonas.map((z) => [z.id, z])), [plano]);
  const vigentes = sel.filter((n) => tocables.includes(porNumero.get(n)?.e ?? ""));
  const perdidas = sel.length - vigentes.length;
  const lineas: Linea[] = vigentes.map((n) => {
    const b = porNumero.get(n)!, z = zona.get(b.z);
    return { n, zona: z?.nombre ?? "", color: z?.color ?? "#ccc", precio: z?.precio ?? 0, ...(b.e === "bloqueada" ? { reserva: b.r ?? "Reservada" } : {}) };
  });
  const total = lineas.reduce((s, l) => s + l.precio, 0);

  function tocar(n: number) {
    setAviso("");
    if (vigentes.includes(n)) return setSel(vigentes.filter((x) => x !== n));
    if (vigentes.length >= max) return setAviso(`Puedes elegir hasta ${max} ${max === 1 ? "butaca" : "butacas"}.`);
    const precio = zona.get(porNumero.get(n)!.z)?.precio ?? 0;
    if (tope != null && total + precio > tope + 0.001) return setAviso(`Con lo que pagaste (${usdC(tope)}) no alcanza para sumar esa butaca.`);
    setSel([...vigentes, n]);
  }
  const limpiar = () => { setAviso(""); setSel([]); };
  return { vigentes, perdidas, lineas, total, aviso, tocar, limpiar };
}

/** Silueta de persona para las butacas de quien ya está en la sala. */
const PERSONA = <svg viewBox="0 0 24 24" aria-hidden="true" className="silueta"><circle cx="12" cy="7.5" r="4.2" fill="currentColor" /><path d="M3.5 22c.6-5 4.2-8 8.5-8s7.9 3 8.5 8z" fill="currentColor" /></svg>;

const ESTADO_EQUIPO: Record<string, string> = { libre: "Libre", apartada: "Apartada", por_confirmar: "Pago por confirmar", vendida: "Vendida", bloqueada: "Reservada" };
const horaCorta = (iso: string) => new Date(iso).toLocaleTimeString("es-VE", { hour: "numeric", minute: "2-digit", timeZone: "America/Caracas" });

/** Ficha de la butaca tocada: de quién es, su compra y si ya entró. Solo el equipo. */
function FichaButaca({ funcionId, numero, cerrar }: { funcionId: number; numero: number; cerrar: () => void }) {
  const [info, setInfo] = useState<InfoButaca | null | "cargando">("cargando");
  useEffect(() => {
    let vivo = true;
    accionInfoButaca(funcionId, numero).then((r) => { if (vivo) setInfo(r); }).catch(() => { if (vivo) setInfo(null); });
    return () => { vivo = false; };
  }, [funcionId, numero]);
  const o = info && info !== "cargando" ? info.orden : null;
  const e = info && info !== "cargando" ? info.entrada : null;
  return (
    <div className="ficha-butaca" role="dialog" aria-label={`Butaca ${numero}`}>
      <button type="button" className="cerrar" onClick={cerrar} aria-label="Cerrar">×</button>
      <b className="fb-num">Butaca {numero}</b>
      {info === "cargando" ? <span className="tenue">Buscando…</span> : !info ? <span className="tenue">No se pudo leer esta butaca.</span> : (
        <>
          <span className="fb-estado">{info.zona} · {e?.entro ? (e.fuera ? "Salió y vuelve" : "En la sala") : info.estado === "vendida" ? "Vendida, por llegar" : ESTADO_EQUIPO[info.estado] ?? info.estado}{info.reserva ? `: ${info.reserva}` : ""}</span>
          {o && (
            <>
              <span className="fb-nombre">{o.nombre || "Sin nombre"}</span>
              {o.telefono && <a href={`tel:${o.telefono}`}>{o.telefono}</a>}
              <span className="tenue">{o.butacas.length > 1 ? `Su compra: butacas ${o.butacas.join(", ")}` : "Compra de 1 butaca"}{o.canal === "taquilla" ? " · taquilla" : o.canal === "cupon" ? " · cupón" : " · en línea"}{o.total > 0 ? ` · ${usdC(o.total)}` : ""}</span>
              {e?.entro && <span className="tenue">Entró a las {horaCorta(e.entro)}</span>}
              {info.estado === "apartada" && o.venceEl && <span className="tenue">Apartada hasta las {horaCorta(o.venceEl)}</span>}
              <span className="fb-acciones">
                <a href={`/orden/${o.codigo}`} target="_blank" rel="noreferrer">Ver la compra ↗</a>
                {e && o.estado === "pagada" && (!e.entro || e.fuera
                  ? <a className="fb-entrar" href={`/admin/validar?c=${e.codigo}&sinqr=1`}>{e.fuera ? "Volver a entrar sin QR" : "Dar entrada sin QR"} →</a>
                  : <a href={`/admin/validar?c=${e.codigo}`}>Abrir en la puerta</a>)}
              </span>
            </>
          )}
        </>
      )}
    </div>
  );
}

/**
 * El dibujo del plano con su barra de zoom y su leyenda. Es el mismo en todo el panel:
 * cada estado con su color, una persona en las butacas de quien ya entró, y al tocar una
 * butaca que no se puede elegir se abre su ficha (de quién es). El público (`publico`)
 * solo ve disponibles y vendidas.
 */
export function MapaButacas({ plano, vigentes, tocables = ["libre"], tocar, barra, publico = false, funcionId }: { plano: EstadoPlano; vigentes: number[]; tocables?: string[]; tocar: (n: number) => void; barra?: React.ReactNode; publico?: boolean; funcionId?: number }) {
  const equipo = !publico;
  const [zoom, setZoom] = useState(1);
  const [ficha, setFicha] = useState<number | null>(null);
  const zona = useMemo(() => new Map(plano.zonas.map((z) => [z.id, z])), [plano]);
  // Función gratis (cupones): sin precios en ninguna parte.
  const gratis = plano.zonas.every((z) => z.precio === 0);
  const precioTxt = (p: number) => (gratis ? "" : `, ${usdC(p)}`);
  // Los bloques se muestran en el orden de su numeración.
  const bloques = useMemo(() => [...new Set(plano.butacas.map((b) => b.b))], [plano]);
  const filas = (bloque: string) => {
    const m = new Map<number, EstadoPlano["butacas"]>();
    for (const b of plano.butacas) if (b.b === bloque) m.set(b.f, [...(m.get(b.f) ?? []), b]);
    return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([, bs]) => bs.sort((a, b) => a.p - b.p));
  };
  const hay = (e: string) => plano.butacas.some((b) => b.e === e);

  return (
    <>
      <div className="plano-barra">
        {barra ?? <span>{plano.libres} de {plano.total} butacas disponibles</span>}
        <span className="zoom">
          <button type="button" onClick={() => setZoom((z) => Math.max(0.7, z - 0.15))} aria-label="Reducir el plano">−</button>
          <button type="button" onClick={() => setZoom((z) => Math.min(1.6, z + 0.15))} aria-label="Ampliar el plano">+</button>
        </span>
      </div>
      <div className="plano-scroll" style={{ ["--tam" as string]: `calc(var(--base) * ${zoom})` }}>
        <div className="plano-lienzo">
          <div className="escenario">ESCENARIO</div>
          <div className="plano">
            {bloques.map((nombre) => (
              <div key={nombre} className="lado">
                {filas(nombre).map((fila, i) => (
                  <div key={i} className="hilera">
                    {fila.map((b) => {
                      const z = zona.get(b.z);
                      const sala = equipo && b.i ? (b.i === "d" ? "dentro" : "fuera") : null;
                      const elegible = !sala && tocables.includes(b.e);
                      const mia = elegible && vigentes.includes(b.n);
                      const estado = sala === "dentro" ? "en la sala" : sala === "fuera" ? "salió y vuelve" : mia ? "elegida" : equipo ? (b.e === "vendida" ? "vendida, por llegar" : (ESTADO_EQUIPO[b.e] ?? b.e).toLowerCase()) : NOMBRE_ESTADO[b.e] ?? b.e;
                      const conFicha = equipo && funcionId != null && !elegible;
                      return (
                        <button
                          key={b.n}
                          type="button"
                          className={`butaca e-${b.e}${mia ? " mia" : ""}${sala ? ` en-sala ${sala}` : ""}${ficha === b.n ? " con-ficha" : ""}`}
                          style={b.e === "libre" && !mia ? { background: z?.color } : undefined}
                          disabled={!elegible && !conFicha}
                          aria-pressed={elegible ? mia : undefined}
                          aria-label={`Butaca ${b.n}, ${z?.nombre}${precioTxt(z?.precio ?? 0)}, ${estado}${b.r ? ` para ${b.r}` : ""}`}
                          title={equipo ? `Butaca ${b.n}: ${estado}${b.r ? ` (${b.r})` : ""}` : undefined}
                          onClick={() => (elegible ? tocar(b.n) : conFicha ? setFicha(b.n) : undefined)}
                        >{sala ? PERSONA : b.n}</button>
                      );
                    })}
                  </div>
                ))}
                <span className="lado-nombre">{nombre}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      {publico ? (
        <div className="leyenda">
          {plano.zonas.map((z) => <span key={z.id}><i style={{ background: z.color }} />{gratis ? "Disponible" : `${z.nombre} · ${usdC(z.precio)}`}</span>)}
          <span><i className="l-mia" />Tu selección</span>
          <span><i className="l-vendida" />Vendida</span>
        </div>
      ) : (
        <>
          <div className="leyenda">
            {plano.zonas.map((z) => <span key={z.id}><i style={{ background: z.color }} />Libre · {gratis ? z.nombre : `${z.nombre} ${usdC(z.precio)}`}</span>)}
            {tocables.length > 0 && <span><i className="l-mia" />Elegida</span>}
            <span><i className="l-apartada" />Apartada o en pago</span>
            {hay("bloqueada") && <span><i className="l-reservada" />Reservada</span>}
            <span><i className="l-vendida" />Vendida, por llegar</span>
            <span><i className="l-dentro">{PERSONA}</i>En la sala</span>
            <span><i className="l-fuera">{PERSONA}</i>Salió y vuelve</span>
          </div>
          {funcionId != null && <p className="leyenda-pista">Toca una butaca ocupada para ver de quién es.</p>}
        </>
      )}
      {equipo && funcionId != null && ficha != null && <FichaButaca key={ficha} funcionId={funcionId} numero={ficha} cerrar={() => setFicha(null)} />}
    </>
  );
}

export default function PlanoButacas({ funcionId, inicial, max, tasa, tocables = ["libre"], tope, publico = false }: Props) {
  const plano = usePlanoVivo(funcionId, inicial);
  const { vigentes, perdidas, total, aviso, tocar } = useSeleccion(plano, { max, tocables, tope });

  return (
    <div className="plano-caja">
      <MapaButacas plano={plano} vigentes={vigentes} tocables={tocables} tocar={tocar} publico={publico} funcionId={publico ? undefined : funcionId} />
      <div className="plano-resumen" aria-live="polite">
        {perdidas > 0 && <p className="aviso error">{perdidas === 1 ? "Una de tus butacas acaba de ser tomada" : `${perdidas} de tus butacas acaban de ser tomadas`} por otra persona. Elige {perdidas === 1 ? "otra" : "otras"}.</p>}
        {aviso && <p className="aviso error">{aviso}</p>}
        {vigentes.length === 0 ? <p className="tenue">Toca las butacas que quieres.</p> : (
          <p>
            <strong>{vigentes.length === 1 ? "Butaca" : "Butacas"} {[...vigentes].sort((a, b) => a - b).join(", ")}</strong>
            {plano.zonas.some((z) => z.precio > 0) && <>
              {" · "}Total <strong>{usdC(total)}</strong>
              {tasa ? <span className="tenue"> ({bsC(Math.round(total * tasa * 100) / 100)})</span> : null}
            </>}
            {max < 2000 && <span className="tenue"> · {vigentes.length} de {max}</span>}
          </p>
        )}
      </div>
      <input type="hidden" name="numeros" value={vigentes.join(",")} />
    </div>
  );
}
