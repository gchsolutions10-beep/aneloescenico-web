"use client";
// Ruleta del cupón: la familia escribe su nombre y gira. El servidor sortea las butacas en el
// momento de pulsar (de forma imparcial y respetando que la familia quede junta); la ruleta
// solo muestra ese resultado con una vuelta animada, y se gira una sola vez.
import Link from "next/link";
import { useState, useTransition } from "react";
import { accionGirarRuleta } from "@/lib/acciones-taquilla";
import { MapaButacas } from "./PlanoButacas";
import type { EstadoPlano } from "@/lib/taquilla";

const SEGMENTOS = 12;
const PASO = 360 / SEGMENTOS;

export default function Ruleta({ cupon, cantidad, plano }: { cupon: string; cantidad: number; plano: EstadoPlano }) {
  const [fase, setFase] = useState<"datos" | "girando" | "listo">("datos");
  const [error, setError] = useState("");
  const [nombre, setNombre] = useState("");
  const [telefono, setTelefono] = useState("");
  const [giro, setGiro] = useState(0);
  const [etiquetas, setEtiquetas] = useState<string[]>(() => Array.from({ length: SEGMENTOS }, () => "?"));
  const [res, setRes] = useState<{ orden: string; butacas: number[] } | null>(null);
  const [ocupado, empezar] = useTransition();

  const girar = () => {
    setError("");
    if (nombre.trim().length < 3) { setError("Escribe tu nombre y apellido: es obligatorio para recibir las entradas."); return; }
    empezar(async () => {
      const r = await accionGirarRuleta(cupon, nombre, telefono);
      if ("error" in r) { setError(r.error); return; }
      // Etiquetas de la ruleta: el resultado en la casilla 0 y números libres al azar en las demás.
      const libres = plano.butacas.filter((b) => b.e === "libre" && !r.butacas.includes(b.n)).map((b) => b.n);
      const otras = Array.from({ length: SEGMENTOS - 1 }, () => String(libres.length ? libres[Math.floor(Math.random() * libres.length)] : "★"));
      setEtiquetas([String(r.butacas[0]), ...otras]);
      setRes(r);
      setFase("girando");
      // Vueltas completas y parada con la casilla 0 bajo la flecha (con un pequeño desvío para que no se vea calculado).
      setGiro(360 * 6 - (Math.random() - 0.5) * PASO * 0.6);
      setTimeout(() => setFase("listo"), 5200);
    });
  };

  return (
    <div className="ruleta-caja">
      <div className="ruleta" aria-hidden={fase === "listo"}>
        <span className="ruleta-flecha" aria-hidden="true" />
        <svg viewBox="-110 -110 220 220" className="ruleta-rueda" style={{ transform: `rotate(${giro}deg)` }} role="img" aria-label={fase === "datos" ? "Ruleta de butacas" : "La ruleta está girando"}>
          {etiquetas.map((t, i) => {
            const a0 = ((i * PASO - PASO / 2 - 90) * Math.PI) / 180, a1 = (((i + 1) * PASO - PASO / 2 - 90) * Math.PI) / 180;
            const am = ((i * PASO - 90) * Math.PI) / 180;
            return (
              <g key={i}>
                <path d={`M0 0 L${100 * Math.cos(a0)} ${100 * Math.sin(a0)} A100 100 0 0 1 ${100 * Math.cos(a1)} ${100 * Math.sin(a1)} Z`} className={i % 2 ? "par" : "impar"} />
                <text x={70 * Math.cos(am)} y={70 * Math.sin(am)} transform={`rotate(${i * PASO} ${70 * Math.cos(am)} ${70 * Math.sin(am)})`} textAnchor="middle" dominantBaseline="central">{t}</text>
              </g>
            );
          })}
          <circle r="18" className="centro" />
        </svg>
      </div>

      {fase === "datos" && (
        <form className="formulario" onSubmit={(e) => { e.preventDefault(); girar(); }}>
          <p className="tenue" style={{ margin: 0 }}>Tu cupón vale por <b>{cantidad} {cantidad === 1 ? "entrada" : "entradas"}</b>. Al girar, la ruleta te sortea un grupo de butacas <b>juntas</b>. Se gira una sola vez.</p>
          <div className="campo"><label htmlFor="r-nombre">Tu nombre y apellido <span className="tenue" style={{ fontWeight: 400 }}>(obligatorio)</span></label><input id="r-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} required minLength={3} autoComplete="name" /><small className="tenue">Va impreso en las entradas.</small></div>
          <div className="campo"><label htmlFor="r-tel">Teléfono o WhatsApp <span className="tenue" style={{ fontWeight: 400 }}>(opcional)</span></label><input id="r-tel" type="tel" value={telefono} onChange={(e) => setTelefono(e.target.value)} autoComplete="tel" /></div>
          {error && <p className="aviso error" role="alert">{error}</p>}
          <div><button className="boton ruleta-boton" disabled={ocupado}>{ocupado ? "Preparando el sorteo…" : "Girar la ruleta"}</button></div>
        </form>
      )}
      {fase === "girando" && <p className="ruleta-estado" role="status">Girando…</p>}
      {fase === "listo" && res && (
        <div className="formulario">
          <div className="cupon-ok" role="status">
            <b>¡Listo! Te {res.butacas.length === 1 ? "tocó la butaca" : "tocaron las butacas"}</b>
            <span className="cupon-butacas">{res.butacas.map((n) => <i key={n}>{n}</i>)}</span>
            <span>Tus entradas con código QR ya están listas a nombre de {nombre.trim()}.</span>
          </div>
          <div><Link className="boton" href={`/orden/${res.orden}`}>Ver y guardar mis entradas</Link></div>
          <MapaButacas plano={plano} vigentes={res.butacas} tocables={["libre"]} tocar={() => {}} publico barra={<span>Tus butacas en la sala</span>} />
        </div>
      )}
    </div>
  );
}
