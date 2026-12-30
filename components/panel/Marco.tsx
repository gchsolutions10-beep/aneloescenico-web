"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Buscador from "./Buscador";
import { Icono } from "./Icono";
import { GRUPOS, itemDeRuta, puedeVer } from "./menu";

type Props = {
  nombre: string; rol: string; rolNombre: string;
  contadores: Record<string, number>;
  tasa: string | null;
  salir: () => Promise<void>;
  children: React.ReactNode;
};

const GUARDADO = "anelo-menu-cerrados";

// Grupos plegados: preferencia de esta persona en este navegador (sin almacenamiento, todos abiertos).
const leer = () => { try { return localStorage.getItem(GUARDADO) ?? "[]"; } catch { return "[]"; } };
const suscribir = (aviso: () => void) => { window.addEventListener("storage", aviso); window.addEventListener("anelo-menu", aviso); return () => { window.removeEventListener("storage", aviso); window.removeEventListener("anelo-menu", aviso); }; };

// Barra inferior del teléfono: nombres cortos. El vendedor solo ve lo que puede usar.
const ABAJO_ADMIN = [["/admin", "Inicio"], ["/admin/taquilla", "Vender"], ["/admin/estudiantes", "Alumnos"], ["/admin/cobranza", "Cobros"]];
const ABAJO_VENDEDOR = [["/admin/taquilla", "Vender"], ["/admin/pagos", "Pagos"], ["/admin/validar", "Validar"], ["/admin/caja", "Caja"]];
const SUELTAS: Record<string, string> = { "/admin/manual": "Manual", "/admin/reiniciar": "Reiniciar datos" };

export default function Marco({ nombre, rol, rolNombre, contadores, tasa, salir, children }: Props) {
  const ruta = usePathname();
  const crudo = useSyncExternalStore(suscribir, leer, () => "[]");
  let cerrados: string[] = [];
  try { const v = JSON.parse(crudo); if (Array.isArray(v)) cerrados = v; } catch { /* valor dañado: todos abiertos */ }
  // El menú encima (tablet y teléfono) se cierra solo al cambiar de pantalla.
  const [abiertoEn, setAbiertoEn] = useState<string | null>(null);
  const abierto = abiertoEn === ruta;
  const lado = useRef<HTMLElement>(null);
  const alternar = (id: string) => {
    const nuevo = cerrados.includes(id) ? cerrados.filter((x) => x !== id) : [...cerrados, id];
    try { localStorage.setItem(GUARDADO, JSON.stringify(nuevo)); } catch { /* sin almacenamiento */ }
    window.dispatchEvent(new Event("anelo-menu"));
  };

  // Menú abierto encima: Escape lo cierra, el foco entra y al cerrar vuelve al botón.
  useEffect(() => {
    if (!abierto) return;
    const anterior = document.activeElement as HTMLElement | null;
    lado.current?.querySelector<HTMLElement>(".pm-cerrar-menu")?.focus();
    const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") setAbiertoEn(null); };
    const ancho = window.matchMedia("(min-width: 1151px)");
    const alAgrandar = () => { if (ancho.matches) setAbiertoEn(null); };
    document.addEventListener("keydown", tecla);
    ancho.addEventListener("change", alAgrandar);
    return () => {
      document.removeEventListener("keydown", tecla);
      ancho.removeEventListener("change", alAgrandar);
      if (anterior?.isConnected) anterior.focus();
    };
  }, [abierto]);

  const actual = itemDeRuta(ruta);
  const profundo = Boolean(actual) && ruta !== actual!.item.href && ruta !== "/admin/manual";
  const grupos = GRUPOS.map((g) => ({ ...g, items: g.items.filter((i) => puedeVer(i.quien, rol)) })).filter((g) => g.items.length);
  const visibles = grupos.flatMap((g) => g.items.map((i) => ({ ...i, grupo: g.titulo })));
  const titulo = SUELTAS[ruta] ?? actual?.item.nombre ?? "Panel";
  const apellido = SUELTAS[ruta] ? "" : actual?.grupo.titulo && actual.grupo.titulo !== titulo ? actual.grupo.titulo : "";
  const abajo = (rol === "vendedor" ? ABAJO_VENDEDOR : ABAJO_ADMIN).map(([href, corto]) => ({ href, corto, item: visibles.find((i) => i.href === href)! })).filter((x) => x.item);
  const cuenta = (c?: string) => (c ? contadores[c] ?? 0 : 0);
  const pie = (href: string, icono: "libro" | "llave", texto: string) => (
    <Link href={href} className="pm-item" title={texto} aria-current={ruta === href ? "page" : undefined} onClick={() => setAbiertoEn(null)}><Icono nombre={icono} /><span className="pm-nombre">{texto}</span></Link>
  );

  return (
    <div className="pm" data-menu={abierto ? "abierto" : undefined}>
      <aside ref={lado} className="pm-lado" aria-label="Menú del panel" role={abierto ? "dialog" : undefined} aria-modal={abierto || undefined}>
        <div className="pm-marca">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="" width={32} height={32} />
          <b className="pm-nombre">A-Nelo Escénico</b>
          <button type="button" className="pm-cerrar-menu" onClick={() => setAbiertoEn(null)} aria-label="Cerrar menú"><Icono nombre="cerrar" /></button>
        </div>
        <button type="button" className="pm-desplegar" onClick={() => setAbiertoEn(ruta)} aria-label="Abrir menú" aria-expanded={abierto}><Icono nombre="menu" tam={20} /></button>
        <nav className="pm-grupos">
          {grupos.map((g) => {
            const plegado = Boolean(g.titulo) && cerrados.includes(g.id) && !g.items.some((i) => i.href === actual?.item.href);
            return (
              <div key={g.id} className="pm-grupo" data-plegado={plegado || undefined}>
                {g.titulo && (
                  <button type="button" className="pm-titulo" aria-expanded={!plegado} onClick={() => alternar(g.id)}>
                    <span>{g.titulo}</span><span className="pm-flecha"><Icono nombre="abajo" tam={14} grosor={2} /></span>
                  </button>
                )}
                {g.items.map((i) => {
                  const n = cuenta(i.contador);
                  return (
                    <Link key={i.href} href={i.href} className="pm-item" title={i.nombre} aria-label={n ? `${i.nombre}, ${n} pendientes` : undefined} aria-current={i.href === actual?.item.href ? "page" : undefined} onClick={() => setAbiertoEn(null)}>
                      <Icono nombre={i.icono} />
                      <span className="pm-nombre">{i.nombre}</span>
                      {n > 0 && <span className="pm-contador" aria-hidden="true">{n}</span>}
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </nav>
        <div className="pm-pie">
          {pie("/admin/manual", "libro", "Manual")}
          {pie("/cuenta", "llave", "Mi cuenta")}
          <a href="/" target="_blank" className="pm-item" title="Ver el sitio"><Icono nombre="externo" /><span className="pm-nombre">Ver el sitio</span></a>
          <form action={salir}><button className="pm-item" title="Salir"><Icono nombre="salir" /><span className="pm-nombre">Salir</span></button></form>
          <div className="pm-quien" title={`${nombre} · ${rolNombre}`}><span aria-hidden="true">{nombre.slice(0, 1).toUpperCase()}</span><div className="pm-nombre"><b>{nombre}</b><small>{rolNombre}</small></div></div>
        </div>
      </aside>
      {abierto && <button type="button" className="pm-velo" aria-label="Cerrar menú" tabIndex={-1} onClick={() => setAbiertoEn(null)} />}

      <div className="pm-principal" inert={abierto}>
        <header className="pm-cab">
          {profundo && actual && <Link href={actual.item.href} className="pm-volver" aria-label={`Volver a ${actual.item.nombre}`}><span aria-hidden="true">‹</span></Link>}
          <p className="pm-titular">{titulo}{apellido && <small>{apellido}</small>}</p>
          <Buscador pantallas={visibles.map((i) => ({ href: i.href, nombre: i.nombre, icono: i.icono, grupo: i.grupo }))} alumnos={rol !== "vendedor"} />
          {tasa && <span className="pm-tasa">BCV {tasa}</span>}
          <Link href="/admin/taquilla" className="btn pm-vender"><Icono nombre="entrada" tam={16} />Vender entradas</Link>
        </header>
        <div className="pm-contenido" data-raiz={!profundo && ruta !== "/admin/manual" && ruta !== "/admin/reiniciar" ? "" : undefined}>{children}</div>
      </div>

      <nav className="pm-abajo" aria-label="Accesos rápidos" inert={abierto}>
        {abajo.map(({ href, corto, item }) => {
          const n = cuenta(item.contador);
          return (
            <Link key={href} href={href} aria-current={actual?.item.href === href ? "page" : undefined} aria-label={n ? `${corto}, ${n} pendientes` : undefined}>
              <Icono nombre={item.icono} tam={21} />{corto}{n > 0 && <b aria-hidden="true">{n}</b>}
            </Link>
          );
        })}
        <button type="button" onClick={() => setAbiertoEn(ruta)} aria-expanded={abierto}><Icono nombre="menu" tam={21} />Más</button>
      </nav>
    </div>
  );
}
