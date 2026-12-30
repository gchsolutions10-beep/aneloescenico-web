// Lista a la izquierda y ficha a la derecha. La selección va en la dirección (?ver=ID) y la ficha
// se dibuja en el servidor: recargar, volver atrás y compartir el enlace funcionan.
// En tablet parada la ficha se abre encima desde la derecha y en teléfono ocupa toda la pantalla.
import Link from "next/link";
import { Suspense } from "react";
import CapaFicha from "./CapaFicha";

export type Columna = {
  titulo: string;
  ancho?: string;
  /** Palabra que acompaña al dato cuando no se ven los títulos de columna (lista angosta). */
  prefijo?: string;
};
export type FilaLista = {
  id: number | string;
  /** Al tocarla. Lleva ?ver=ID. */
  href: string;
  /** Una por columna: la primera es el nombre y la última, el estado (a la derecha en el teléfono). */
  celdas: React.ReactNode[];
};

/** Las filas de una lista: en espacio ancho se ven como tabla; si es angosta, nombre arriba y datos debajo. */
export function Filas({ columnas, filas, ver, etiqueta }: { columnas: Columna[]; filas: FilaLista[]; ver?: string; etiqueta: string }) {
  const plantilla = columnas.map((c) => c.ancho ?? "minmax(0, 1fr)").join(" ");
  return (
    <div className="filas" style={{ "--cols": plantilla } as React.CSSProperties}>
      <div className="filas-cab" aria-hidden="true">{columnas.map((c) => <span key={c.titulo}>{c.titulo}</span>)}</div>
      <ul aria-label={etiqueta}>
        {filas.map((f) => {
          const elegida = ver === String(f.id);
          return (
            <li key={f.id}>
              {/* Con una ficha ya abierta se reemplaza la dirección: "atrás" la cierra, no recorre las anteriores. */}
              <Link href={f.href} scroll={false} replace={Boolean(ver)} prefetch={false} className="fila-l" aria-current={elegida ? "true" : undefined}>
                {f.celdas.map((c, i) => (
                  <span key={i} className={i === 0 ? "c-nom" : i === f.celdas.length - 1 ? "c-fin" : "c-dato"}>
                    {c != null && c !== false && c !== "" && (
                      <>
                        {i > 0 && <span className="sr">{columnas[i].titulo}: </span>}
                        {columnas[i].prefijo && <span className="c-pre" aria-hidden="true">{columnas[i].prefijo} </span>}
                        {c}
                      </>
                    )}
                  </span>
                ))}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

type Props = {
  lista: React.ReactNode;
  /** Lo que hay dentro de la ficha: <Ficha> (puede ser asíncrona), o null si no hay nada elegido. */
  ficha: React.ReactNode;
  /** Cambia con la selección, para que la ficha anterior no arrastre lo escrito. */
  clave?: string;
  /** La dirección de la lista sin selección. */
  cerrar: string;
  vacio: string;
};

export default function ListaFicha({ lista, ficha, clave, cerrar, vacio }: Props) {
  return (
    <div className="lf">
      <section className="lf-lista">{lista}</section>
      <CapaFicha abierta={Boolean(ficha)} cerrar={cerrar} clave={clave ?? ""}>
        {ficha ? (
          <Suspense key={clave} fallback={<p className="lf-vacio" role="status">Cargando…</p>}>{ficha}</Suspense>
        ) : <p className="lf-vacio">{vacio}</p>}
      </CapaFicha>
    </div>
  );
}

/** El contenido de una ficha: encabezado con botón de cerrar, cuerpo que se desplaza y botones siempre a la vista. */
export function Ficha({ titulo, detalle, cerrar, pie, children }: { titulo: string; detalle?: React.ReactNode; cerrar: string; pie?: React.ReactNode; children: React.ReactNode }) {
  return (
    <>
      <header className="lf-cab">
        <div><h2>{titulo}</h2>{detalle && <span className="tenue">{detalle}</span>}</div>
        <Link href={cerrar} scroll={false} replace className="lf-cerrar" aria-label="Cerrar">✕</Link>
      </header>
      <div className="lf-cuerpo">{children}</div>
      {pie && <div className="lf-pie">{pie}</div>}
    </>
  );
}
