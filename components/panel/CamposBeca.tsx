"use client";
import { useEffect, useRef, useState } from "react";
import { type Beca, mesesPrimeraMensualidad, nombreMes, resumenBeca, sumarMeses } from "@/lib/util";

type Props = {
  /** Prefijo de los id (hay varios formularios en una misma página). */
  id: string;
  actual: string;
  /** La beca que tiene, al editarla desde la ficha. */
  beca?: Beca & { nota: string };
  /** Al inscribir: "desde" viene puesto en la primera mensualidad elegida en el mismo formulario. */
  primera?: string;
  /** Muestra la casilla para aplicar el cambio a los cargos pendientes. */
  aplicar?: boolean;
  /** En la ficha el formulario ya es de la beca: se muestra sin plegar. */
  abierto?: boolean;
  /** Texto de la casilla que activa la beca. */
  etiqueta?: string;
};

/** Los campos de una beca. Van dentro del formulario de quien los usa; el servidor vuelve a validarlos. */
export default function CamposBeca({ id, actual, beca, primera, aplicar, abierto, etiqueta = "Tiene beca" }: Props) {
  const tiene = Boolean(beca && beca.pct > 0);
  const [activa, setActiva] = useState(tiene);
  const [pct, setPct] = useState(String(tiene ? beca!.pct : 100));
  const [desde, setDesde] = useState(tiene ? beca!.desde || actual : primera ? "" : actual);
  const [duracion, setDuracion] = useState(tiene ? (beca!.hasta ? "otra" : "sin") : "6");
  const [hasta, setHasta] = useState(beca?.hasta || sumarMeses(actual, 5));
  const [cubre, setCubre] = useState(!tiene || !beca!.inscripcion ? "mensualidad" : beca!.mensualidad ? "ambas" : "inscripcion");
  const [elegida, setElegida] = useState(primera ?? actual);
  const caja = useRef<HTMLDivElement>(null);

  // La primera mensualidad está en el mismo formulario: el resumen la sigue.
  useEffect(() => {
    const form = caja.current?.closest("form");
    if (!form || primera === undefined) return;
    const leer = () => setElegida((form.elements.namedItem("primera") as HTMLSelectElement | null)?.value || actual);
    form.addEventListener("change", leer);
    return () => form.removeEventListener("change", leer);
  }, [actual, primera]);

  const inicio = desde || elegida;
  const fin = duracion === "sin" ? "" : duracion === "otra" ? hasta : sumarMeses(inicio, Number(duracion) - 1);
  const meses = Array.from({ length: 36 }, (_, i) => sumarMeses(actual, i - 12));
  if (tiene && beca!.desde && !meses.includes(beca!.desde)) meses.unshift(beca!.desde);
  const finales = Array.from({ length: 60 }, (_, i) => sumarMeses(inicio, i));
  const resumen = Number(pct) >= 1 && Number(pct) <= 100 ? resumenBeca({ pct: Number(pct), desde: inicio, hasta: fin && fin >= inicio ? fin : "", mensualidad: cubre !== "inscripcion", inscripcion: cubre !== "mensualidad" }) : "";

  const campos = (
    <div ref={caja} style={{ display: "grid", gap: 12 }}>
      <label className="casilla"><input type="checkbox" name="becaActiva" checked={activa} onChange={(e) => setActiva(e.target.checked)} /> {etiqueta}</label>
      {activa && (
        <>
          <div className="fila">
            <div className="campo"><label htmlFor={`${id}-pct`}>Porcentaje de la beca</label><input id={`${id}-pct`} name="becaPct" type="number" inputMode="numeric" min={1} max={100} required value={pct} onChange={(e) => setPct(e.target.value)} /></div>
            <div className="campo"><label htmlFor={`${id}-cub`}>Qué cubre</label>
              <select id={`${id}-cub`} name="becaCubre" value={cubre} onChange={(e) => setCubre(e.target.value)}><option value="mensualidad">Mensualidad</option><option value="inscripcion">Inscripción</option><option value="ambas">Inscripción y mensualidad</option></select>
            </div>
          </div>
          <div className="fila">
            <div className="campo"><label htmlFor={`${id}-des`}>Desde qué mes</label>
              <select id={`${id}-des`} name="becaDesde" value={desde} onChange={(e) => setDesde(e.target.value)}>
                {primera !== undefined && <option value="">Desde la primera mensualidad</option>}
                {(primera !== undefined ? mesesPrimeraMensualidad(actual) : meses).map((m) => <option key={m} value={m}>{nombreMes(m)}</option>)}
              </select>
            </div>
            <div className="campo"><label htmlFor={`${id}-dur`}>Duración</label>
              <select id={`${id}-dur`} name="becaDuracion" value={duracion} onChange={(e) => setDuracion(e.target.value)}><option value="3">3 meses</option><option value="6">6 meses</option><option value="12">1 año</option><option value="sin">Sin fecha de fin</option><option value="otra">Otra fecha</option></select>
            </div>
          </div>
          {duracion === "otra" && (
            <div className="campo"><label htmlFor={`${id}-has`}>Último mes con beca</label>
              <select id={`${id}-has`} name="becaHastaMes" value={finales.includes(hasta) ? hasta : finales[0]} onChange={(e) => setHasta(e.target.value)}>{finales.map((m) => <option key={m} value={m}>{nombreMes(m)}</option>)}</select>
            </div>
          )}
          <div className="campo"><label htmlFor={`${id}-not`}>Nota de la beca (opcional)</label><input id={`${id}-not`} name="becaNota" maxLength={300} defaultValue={beca?.nota} /><small>Solo la ve el equipo.</small></div>
          {resumen && <p className="nota" role="status">{resumen}</p>}
        </>
      )}
      {aplicar && (activa || tiene) && <label className="casilla"><input type="checkbox" name="becaAplicar" defaultChecked /> Aplicar también a lo que está pendiente</label>}
    </div>
  );
  if (abierto) return campos;
  return (
    <details style={{ flexBasis: "100%", minWidth: 0 }}>
      <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 14 }}>Beca</summary>
      <div style={{ marginTop: 10 }}>{campos}</div>
    </details>
  );
}
