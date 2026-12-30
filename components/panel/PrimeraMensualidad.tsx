import { mesesPrimeraMensualidad, nombreMes } from "@/lib/util";

/** Desde qué mes se le cobra la mensualidad a este alumno. Con `sinCambios`, esa es la opción por defecto. */
export default function PrimeraMensualidad({ id, actual, porDefecto, sinCambios }: { id: string; actual: string; porDefecto: string; sinCambios?: boolean }) {
  return (
    <select id={id} name="primera" defaultValue={sinCambios ? "" : porDefecto} aria-label="Primera mensualidad" style={{ width: "auto", maxWidth: "100%" }}>
      {sinCambios && <option value="">Sin cambios</option>}
      {mesesPrimeraMensualidad(actual).map((m) => <option key={m} value={m}>{nombreMes(m)}{m === actual ? " (este mes)" : ""}</option>)}
    </select>
  );
}
