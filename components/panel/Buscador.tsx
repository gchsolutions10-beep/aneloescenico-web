"use client";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { sinAcentos } from "@/lib/util";
import { Icono } from "./Icono";
import type { NombreIcono } from "./iconos";

type Pantalla = { href: string; nombre: string; icono: NombreIcono; grupo: string };
type Alumno = { id: number; nombre: string; detalle: string; href: string };
type Opcion = { href: string; nombre: string; detalle: string; icono: NombreIcono };

/** Buscador de la cabecera: pantallas del menú (según el rol) y, para administradores, alumnos. */
export default function Buscador({ pantallas, alumnos }: { pantallas: Pantalla[]; alumnos: boolean }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [abierto, setAbierto] = useState(false);
  const [activa, setActiva] = useState(0);
  const [hallados, setHallados] = useState<{ q: string; lista: Alumno[] } | null>(null);
  const campo = useRef<HTMLInputElement>(null);
  const boton = useRef<HTMLButtonElement>(null);
  const lista = useId();
  const texto = sinAcentos(q);

  // Los alumnos se buscan en el servidor cuando se deja de escribir.
  useEffect(() => {
    if (!alumnos || texto.length < 2) return;
    const control = new AbortController();
    const espera = setTimeout(async () => {
      try {
        const r = await fetch(`/api/panel/alumnos?q=${encodeURIComponent(texto)}`, { signal: control.signal });
        setHallados({ q: texto, lista: r.ok ? (await r.json()).alumnos : [] });
      } catch { if (!control.signal.aborted) setHallados({ q: texto, lista: [] }); }
    }, 300);
    return () => { clearTimeout(espera); control.abort(); };
  }, [texto, alumnos]);

  const buscando = alumnos && texto.length >= 2 && hallados?.q !== texto;
  const opciones: Opcion[] = texto ? [
    ...(alumnos && hallados?.q === texto ? hallados.lista.map((a) => ({ href: a.href, nombre: a.nombre, detalle: a.detalle, icono: "personas" as const })) : []),
    ...pantallas.filter((p) => sinAcentos(`${p.nombre} ${p.grupo}`).includes(texto)).slice(0, 6).map((p) => ({ href: p.href, nombre: p.nombre, detalle: "Pantalla", icono: p.icono })),
  ] : [];

  const cerrar = (volver = false) => {
    setAbierto(false); setQ("");
    campo.current?.blur();
    if (volver) requestAnimationFrame(() => boton.current?.focus());
  };
  const ir = (href: string) => { cerrar(); router.push(href); };
  const etiqueta = alumnos ? "Buscar alumno o pantalla" : "Buscar pantalla";

  return (
    <div className="pm-buscar" data-abierto={abierto || undefined} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setAbierto(false); }}>
      <button ref={boton} type="button" className="pm-lupa" aria-label={etiqueta} onClick={() => { setAbierto(true); requestAnimationFrame(() => campo.current?.focus()); }}><Icono nombre="buscar" tam={18} /></button>
      <div className="pm-buscar-caja">
        <Icono nombre="buscar" tam={16} />
        <input
          ref={campo} type="search" value={q} placeholder={etiqueta} aria-label={etiqueta} autoComplete="off"
          role="combobox" aria-expanded={abierto && Boolean(texto)} aria-controls={lista} aria-activedescendant={opciones[activa] ? `${lista}-${activa}` : undefined}
          onFocus={() => setAbierto(true)}
          onChange={(e) => { setQ(e.target.value); setActiva(0); setAbierto(true); }}
          onKeyDown={(e) => {
            if (e.key === "Escape") { e.preventDefault(); cerrar(true); }
            if (e.key === "ArrowDown") { e.preventDefault(); setActiva((n) => Math.min(n + 1, opciones.length - 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setActiva((n) => Math.max(n - 1, 0)); }
            if (e.key === "Enter" && opciones[activa]) { e.preventDefault(); ir(opciones[activa].href); }
          }}
        />
      </div>
      {abierto && texto && (
        <div className="pm-resultados" id={lista} role="listbox" aria-label="Resultados">
          {opciones.map((o, i) => (
            <button type="button" key={o.href} id={`${lista}-${i}`} role="option" aria-selected={i === activa} onMouseDown={(e) => e.preventDefault()} onClick={() => ir(o.href)}>
              <Icono nombre={o.icono} tam={16} /><span>{o.nombre}</span><small>{o.detalle}</small>
            </button>
          ))}
          {buscando && <p role="status">Buscando…</p>}
          {!buscando && opciones.length === 0 && <p role="status">Sin resultados</p>}
        </div>
      )}
    </div>
  );
}
