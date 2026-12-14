"use client";
// Cómo quedó el sorteo: cada cupón con su color (por tamaño del grupo), como si la sala ya
// estuviera vendida. Al tocar una butaca se resalta todo su grupo y se ve de qué cupón es.
import { useMemo, useState } from "react";
import type { EstadoPlano } from "@/lib/taquilla";

export type GrupoSorteo = { codigo: string; cantidad: number; butacas: number[]; para: string; usado: string };

// Tonos por tamaño del grupo; tres de cada uno para que dos grupos vecinos nunca se confundan.
const TONOS: Record<string, string[]> = {
  chico: ["#e8c766", "#c9993a", "#f3dfa2"],
  medio: ["#8fb8e8", "#5f8fd0", "#bcd4f3"],
  grande: ["#7fcf9a", "#43a76b", "#b3e5c4"],
};

export default function MapaSorteo({ plano, grupos }: { plano: EstadoPlano; grupos: GrupoSorteo[] }) {
  const [elegido, setElegido] = useState<number | null>(null);
  const { grupoDe, color, tamanos, familia } = useMemo(() => {
    const tamanos = [...new Set(grupos.map((g) => g.cantidad))].sort((a, b) => a - b);
    const familia = (n: number) => (tamanos.length === 1 || n === tamanos[0] ? "chico" : n === tamanos[tamanos.length - 1] ? "grande" : "medio");
    const grupoDe = new Map<number, number>();
    grupos.forEach((g, i) => g.butacas.forEach((n) => grupoDe.set(n, i)));
    // Grupos vecinos: alguna butaca al lado o justo encima/debajo.
    const vecinos = grupos.map(() => new Set<number>());
    for (const a of plano.butacas) for (const b of plano.butacas) {
      const ga = grupoDe.get(a.n), gb = grupoDe.get(b.n);
      if (ga == null || gb == null || ga === gb || a.b !== b.b) continue;
      if (Math.abs(a.f - b.f) <= 1 && Math.abs(a.p - b.p) <= 1) { vecinos[ga].add(gb); vecinos[gb].add(ga); }
    }
    const tono: number[] = [];
    grupos.forEach((g, i) => {
      const usados = new Set([...vecinos[i]].filter((j) => j < i && grupos[j].cantidad === g.cantidad).map((j) => tono[j]));
      tono[i] = [0, 1, 2].find((t) => !usados.has(t)) ?? i % 3;
    });
    return { grupoDe, tamanos, familia, color: (i: number) => TONOS[familia(grupos[i].cantidad)][tono[i]] };
  }, [plano, grupos]);

  const bloques = [...new Set(plano.butacas.map((b) => b.b))];
  const filas = (bloque: string) => {
    const m = new Map<number, EstadoPlano["butacas"]>();
    for (const b of plano.butacas) if (b.b === bloque) m.set(b.f, [...(m.get(b.f) ?? []), b]);
    return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([, bs]) => [...bs].sort((a, b) => a.p - b.p));
  };
  const sinGrupo = plano.butacas.filter((b) => !grupoDe.has(b.n)).length;
  const g = elegido != null ? grupos[elegido] : null;

  return (
    <div className="plano-caja mapa-sorteo">
      <div className="plano-barra"><span>{grupos.length} cupones sorteados{sinGrupo ? ` · ${sinGrupo} butacas sin cupón` : " · sala completa"}</span></div>
      <div className="plano-scroll" style={{ ["--tam" as string]: "var(--base)" }}>
        <div className="plano-lienzo">
          <div className="escenario">ESCENARIO</div>
          <div className="plano">
            {bloques.map((nombre) => (
              <div key={nombre} className="lado">
                {filas(nombre).map((fila, i) => (
                  <div key={i} className="hilera">
                    {fila.map((b) => {
                      const gi = grupoDe.get(b.n);
                      const activo = gi != null && gi === elegido;
                      const apagado = elegido != null && !activo;
                      return (
                        <button key={b.n} type="button" className={`butaca sorteo${activo ? " activo" : ""}${apagado ? " apagado" : ""}${gi == null ? " sin-grupo" : ""}`}
                          style={gi != null ? { background: color(gi) } : undefined}
                          aria-label={gi != null ? `Butaca ${b.n}: cupón ${grupos[gi].codigo}, grupo de ${grupos[gi].cantidad}` : `Butaca ${b.n}: sin cupón`}
                          onClick={() => setElegido(gi == null || gi === elegido ? null : gi)}>{b.n}</button>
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
      <div className="leyenda">
        {tamanos.map((n) => <span key={n}><i style={{ background: TONOS[familia(n)][0] }} />Cupón de {n}</span>)}
        {sinGrupo > 0 && <span><i className="l-vendida" />Sin cupón</span>}
      </div>
      <p className="leyenda-pista" aria-live="polite">
        {g ? <><b>Cupón {g.codigo}</b> · {g.cantidad} entradas · butacas {[...g.butacas].sort((a, b) => a - b).join(", ")}{g.para ? ` · ${g.para}` : ""}{g.usado ? ` · usado por ${g.usado}` : ""}</>
          : "Cada color es un grupo. Toca una butaca para ver su cupón y resaltar su grupo."}
      </p>
    </div>
  );
}
