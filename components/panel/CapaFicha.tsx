"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

// A este ancho (tablet parada y teléfono) la ficha se abre encima de la lista.
const ENCIMA = "(max-width: 850px)";

/** La columna de la ficha: Escape la cierra y, cuando va encima, el foco entra, se queda y vuelve. */
export default function CapaFicha({ abierta, cerrar, clave, children }: { abierta: boolean; cerrar: string; clave: string; children: React.ReactNode }) {
  const router = useRouter();
  const caja = useRef<HTMLElement>(null);
  const origen = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!abierta) return;
    origen.current ??= document.activeElement as HTMLElement | null;
    const tecla = (e: KeyboardEvent) => {
      // Si hay una ventana o el menú encima, Escape es de ellos.
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector(".cajon-velo, .modal-velo, .pm[data-menu]")) return;
      router.replace(cerrar, { scroll: false });
    };
    document.addEventListener("keydown", tecla);

    const media = window.matchMedia(ENCIMA);
    let apagados: HTMLElement[] = [];
    const soltar = () => {
      for (const el of apagados) el.inert = false;
      apagados = [];
      document.documentElement.classList.remove("lf-abierta");
    };
    const poner = () => {
      soltar();
      const panel = caja.current;
      if (!media.matches || !panel) return;
      // Lo que queda detrás no se puede tocar ni recorrer con el teclado.
      for (let nodo: HTMLElement = panel; nodo.parentElement && nodo !== document.body; nodo = nodo.parentElement) {
        for (const otro of nodo.parentElement.children) {
          if (otro !== nodo && otro instanceof HTMLElement && !otro.inert && !otro.matches(".lf-velo, .aviso-flotante, script")) { otro.inert = true; apagados.push(otro); }
        }
      }
      document.documentElement.classList.add("lf-abierta");
      if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    };
    poner();
    media.addEventListener("change", poner);
    return () => {
      document.removeEventListener("keydown", tecla);
      media.removeEventListener("change", poner);
      soltar();
    };
  }, [abierta, cerrar, router]);

  // Al cerrar, el foco vuelve a la fila desde la que se abrió.
  useEffect(() => {
    if (abierta) return;
    const antes = origen.current;
    origen.current = null;
    if (antes?.isConnected) antes.focus({ preventScroll: true });
  }, [abierta]);

  // Otra ficha: empieza desde arriba.
  useEffect(() => { caja.current?.querySelector(".lf-cuerpo")?.scrollTo(0, 0); }, [clave]);

  return (
    <>
      {abierta && <button type="button" className="lf-velo" tabIndex={-1} aria-label="Cerrar" onClick={() => router.replace(cerrar, { scroll: false })} />}
      <aside ref={caja} className="lf-ficha" data-abierta={abierta || undefined} tabIndex={-1} aria-label="Ficha">{children}</aside>
    </>
  );
}
