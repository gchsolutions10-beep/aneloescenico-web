"use client";
// La sala vista desde la puerta: cada butaca de quien ya entró muestra una persona.
// Se actualiza sola cada pocos segundos, como el plano de ventas. Solo para el equipo.
import { MapaButacas, usePlanoVivo } from "@/components/PlanoButacas";
import type { EstadoPlano } from "@/lib/taquilla";

/** Cuántos están en la sala, cuántos salieron y cuántos faltan, a partir del plano. */
export function cuentaSala(plano: EstadoPlano) {
  const vendidas = plano.butacas.filter((b) => b.e === "vendida").length;
  const dentro = plano.butacas.filter((b) => b.i === "d").length;
  const fuera = plano.butacas.filter((b) => b.i === "f").length;
  return { vendidas, dentro, fuera, porLlegar: Math.max(0, vendidas - dentro - fuera), pct: vendidas ? Math.round(((dentro + fuera) / vendidas) * 100) : 0 };
}

export function BarraSala({ plano }: { plano: EstadoPlano }) {
  const c = cuentaSala(plano);
  return (
    <span className="barra-sala">
      <b>{c.dentro}</b> en la sala{c.fuera ? <> · <b>{c.fuera}</b> salieron</> : null} · <b>{c.porLlegar}</b> por llegar · {c.pct}%
    </span>
  );
}

export default function SalaEnVivo({ funcionId, inicial, titulo }: { funcionId: number; inicial: EstadoPlano; titulo?: string }) {
  const plano = usePlanoVivo(funcionId, inicial);
  return (
    <section className="panel sala-en-vivo">
      <div className="cab">
        <h2>{titulo ?? "La sala en vivo"}</h2>
        <span className="tenue" style={{ fontSize: 13 }}>Se actualiza sola · cada persona es alguien que ya entró · toca una butaca para ver de quién es</span>
      </div>
      <div className="plano-caja"><MapaButacas plano={plano} vigentes={[]} tocables={[]} tocar={() => {}} funcionId={funcionId} barra={<BarraSala plano={plano} />} /></div>
    </section>
  );
}
