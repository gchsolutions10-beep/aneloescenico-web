"use client";
// Botón para traer los datos nuevos de la página sin recargarla (F5): por ejemplo, los giros
// de la ruleta mientras las familias van entrando. Opcionalmente se actualiza solo.
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

export default function Actualizar({ cada = 15 }: { cada?: number }) {
  const router = useRouter();
  const [cargando, empezar] = useTransition();
  const [auto, setAuto] = useState(false);
  const [hora, setHora] = useState("");
  const traer = () => empezar(() => {
    router.refresh();
    setHora(new Date().toLocaleTimeString("es-VE", { hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: "America/Caracas" }));
  });
  useEffect(() => {
    if (!auto) return;
    const t = setInterval(traer, cada * 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, cada]);
  return (
    <div className="actualizar">
      <button type="button" className="btn sec chico" onClick={traer} disabled={cargando}>{cargando ? "Actualizando…" : "↻ Actualizar"}</button>
      <label className="casilla"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> <span>Solo, cada {cada} s</span></label>
      {hora && <small className="tenue">Al día: {hora}</small>}
    </div>
  );
}
