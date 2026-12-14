import Ruleta from "@/components/Ruleta";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { CanjearCupon, ElegirButacas } from "@/components/Compra";
import { Prosa } from "@/components/Piezas";
import { leerCupon, verCupon } from "@/lib/cupones";
import { getConfig, getFuncion } from "@/lib/datos";
import { enPreventa, ErrorTaquilla, estadoPlano, precioDe, yaPaso } from "@/lib/taquilla";
import { getTasa } from "@/lib/tasa";
import { bs, fechaLarga, hora, usd } from "@/lib/util";

type Props = { params: Promise<{ slug: string }>; searchParams?: Promise<Record<string, string | undefined>> };
type Funcion = NonNullable<Awaited<ReturnType<typeof getFuncion>>>;

export async function generateMetadata({ params }: Props) {
  const f = await getFuncion((await params).slug);
  if (!f) return {};
  const descripcion = f.sinopsis || `${f.titulo}: ${fechaLarga(f.fechaHora)}`;
  return { title: f.titulo, description: descripcion, openGraph: { title: f.titulo, description: descripcion, images: f.aficheUrl ? [f.aficheUrl] : undefined } };
}

export default function Pagina({ params, searchParams }: Props) {
  return <Suspense><Detalle params={params} searchParams={searchParams} /></Suspense>;
}

async function Detalle({ params, searchParams }: Props) {
  const f = await getFuncion((await params).slug);
  if (!f) notFound();
  return (
    <>
      <section className="portada-pagina">
        <div className="contenedor funcion-cab">
          <div className="afiche">
            <div className="img">
              {f.aficheUrl ? <Image src={f.aficheUrl} alt={`Afiche de ${f.titulo}`} fill sizes="260px" priority /> : <b>{f.titulo}</b>}
            </div>
          </div>
          <div>
            <span className="ceja">Funciones de Teatro</span>
            <h1>{f.titulo}</h1>
            {f.subtitulo && <p style={{ fontStyle: "italic" }}>{f.subtitulo}</p>}
            <p style={{ color: "var(--texto)", textTransform: "capitalize" }}><strong>{fechaLarga(f.fechaHora)}{f.fechaHora ? ` · ${hora(f.fechaHora)}` : ""}</strong>{f.lugar ? ` · ${f.lugar}` : ""}</p>
            <Suspense fallback={null}><Precios f={f} /></Suspense>
            {f.sinopsis && <Prosa texto={f.sinopsis} />}
          </div>
        </div>
      </section>

      {f.elenco.length > 0 && (
        <section className="seccion">
          <div className="contenedor">
            <div className="cabecera-seccion"><div><span className="ceja">En escena</span><h2>Elenco</h2></div></div>
            <div className="elenco">
              {f.elenco.map((a) => {
                const cuerpo = (
                  <>
                    <div className="foto">{a.fotoUrl ? <Image src={a.fotoUrl} alt="" fill sizes="100px" /> : a.nombre.slice(0, 1)}</div>
                    <figcaption>{a.nombre}{a.personaje && <small>{a.personaje}</small>}</figcaption>
                  </>
                );
                return <figure key={a.id}>{a.slugFicha ? <Link href={`/protagonistas/${a.slugFicha}`} style={{ color: "inherit", textDecoration: "none" }}>{cuerpo}</Link> : cuerpo}</figure>;
              })}
            </div>
          </div>
        </section>
      )}

      <section className="seccion" id="entradas">
        <div className="contenedor">
          <div className="cabecera-seccion"><div><span className="ceja">{f.soloCupon ? "Entrada gratis con cupón" : "Taquilla"}</span><h2>{f.soloCupon ? "Usa tu cupón" : "Elige tus butacas"}</h2></div></div>
          <Suspense fallback={<p className="tenue">Cargando el plano de la sala…</p>}>{f.soloCupon ? <ConCupon f={f} searchParams={searchParams} /> : <Taquilla f={f} />}</Suspense>
        </div>
      </section>
    </>
  );
}

// Los precios dependen de la hora (preventa) y de la tasa del día: se calculan en cada visita.
async function Precios({ f }: { f: Funcion }) {
  await connection();
  if (f.soloCupon) return <p className="aviso" style={{ maxWidth: "60ch" }}>Función gratis para las familias de nuestros estudiantes. Se entra con un <b>cupón</b> que entrega la escuela.</p>;
  if (f.zonas.length === 0) return null;
  const tasa = await getTasa();
  const preventa = enPreventa(f);
  return (
    <>
      <div className="precios">
        {f.zonas.map((z) => {
          const precio = precioDe(z, f);
          return (
            <div key={z.id} className="precio">
              <span>{z.nombre}</span>
              <b>{usd(precio)} {preventa && z.precioPreventa != null && Number(z.precioRegular) > precio && <s>{usd(z.precioRegular)}</s>}</b>
              {tasa && <small className="tenue">{bs(Math.round(precio * tasa.valor * 100) / 100)}</small>}
            </div>
          );
        })}
      </div>
      <p className="tenue" style={{ fontSize: ".88rem", maxWidth: "60ch" }}>
        {preventa && <>Precio de preventa hasta el {fechaLarga(f.preventaHasta)}. </>}
        {tasa && <>Se paga en bolívares a la tasa BCV{tasa.fuente === "manual" ? "" : " del día"}: {bs(tasa.valor)} por dólar.</>}
      </p>
    </>
  );
}

async function Taquilla({ f }: { f: Funcion }) {
  await connection();
  if (f.estado === "cancelada") return <p className="vacio">Esta función fue cancelada.</p>;
  if (f.estado === "finalizada" || yaPaso(f)) return <p className="vacio">Esta función ya se presentó. Mira las próximas en la <Link href="/funciones">cartelera</Link>.</p>;
  if (f.zonas.length === 0) return <p className="vacio">La venta de entradas para esta función abrirá pronto.</p>;
  const [plano, tasa, { cobros }] = await Promise.all([estadoPlano(f, "publico"), getTasa(), getConfig()]);
  if (plano.libres === 0) return <p className="vacio">Entradas agotadas. Si se libera alguna butaca, aparecerá aquí.</p>;
  return <ElegirButacas funcionId={f.id} plano={plano} max={f.maxPorCompra} tasa={tasa?.valor ?? null} minutos={cobros.minutosApartado} />;
}

/** Función gratis: se escribe el cupón y, si es válido, se eligen las butacas. */
async function ConCupon({ f, searchParams }: { f: Funcion; searchParams?: Props["searchParams"] }) {
  await connection();
  if (f.estado === "cancelada") return <p className="vacio">Esta función fue cancelada.</p>;
  if (f.estado === "finalizada" || yaPaso(f)) return <p className="vacio">Esta función ya se presentó. Mira las próximas en la <Link href="/funciones">cartelera</Link>.</p>;
  const codigo = (await searchParams)?.cupon?.trim() ?? "";
  let error = "", datos: Awaited<ReturnType<typeof leerCupon>> | null = null;
  if (codigo) {
    try { datos = await leerCupon(codigo, f.id); } catch (e) { if (e instanceof ErrorTaquilla) error = e.message; else throw e; }
  }
  const pedir = (
    <form className="formulario cupon-pedir" action={`/funciones/${f.slug}#entradas`}>
      <div className="campo">
        <label htmlFor="cupon">{f.ruletaCupon ? "Código de tu cupón o nombre del estudiante" : "Código de tu cupón"}</label>
        <div className="bono-fila">
          <input id="cupon" name="cupon" required autoCapitalize="characters" autoComplete="off" placeholder={f.ruletaCupon ? "Ej.: MauricioChavez o ABC-123" : "Ej.: ABC-123"} defaultValue={codigo} />
          <button className="boton">Usar cupón</button>
        </div>
        <small className="tenue">{f.ruletaCupon ? "Escribe el nombre del estudiante pegado (así: MauricioChavez) o el código de la tarjeta o del mensaje." : "Está en la tarjeta o en el mensaje que te dio la escuela. Si escaneaste el código QR, ya viene escrito."}</small>
      </div>
      {error && <p className="aviso error" role="alert">{error}</p>}
    </form>
  );
  if (!datos) return pedir;
  const c = verCupon(datos.cupon.codigo);
  if (datos.restantes === 0) {
    return (
      <div className="formulario">
        <p className="aviso">El cupón <b>{c}</b> ya se usó completo ({datos.cupon.cantidad} {datos.cupon.cantidad === 1 ? "entrada" : "entradas"}). Las entradas están en el teléfono donde se eligieron, en <Link href="/mis-entradas">Mis entradas</Link>.</p>
        {pedir}
      </div>
    );
  }
  const usadas = datos.cupon.cantidad - datos.restantes;
  if (f.ruletaCupon && usadas === 0) {
    const plano = await estadoPlano(f, "publico");
    return (
      <div className="formulario">
        <div className="cupon-ok" role="status">
          <b>Cupón {c}{datos.cupon.etiqueta ? ` · ${datos.cupon.etiqueta}` : ""}</b>
          <span>Vale por {datos.cupon.cantidad} {datos.cupon.cantidad === 1 ? "entrada gratis" : "entradas gratis"}. Las butacas se sortean con la ruleta.</span>
        </div>
        <Ruleta cupon={datos.cupon.codigo} cantidad={datos.cupon.cantidad} plano={plano} />
      </div>
    );
  }
  if (datos.asignadas) {
    return (
      <div className="formulario">
        <div className="cupon-ok" role="status">
          <b>Cupón {c}</b>
          <span>Vale por {datos.cupon.cantidad} {datos.cupon.cantidad === 1 ? "entrada" : "entradas"}. La escuela sorteó las butacas: {datos.asignadas.length === 1 ? "la tuya es la" : "las tuyas son"}</span>
          <span className="cupon-butacas">{datos.asignadas.map((n) => <i key={n}>{n}</i>)}</span>
        </div>
        <CanjearCupon cupon={datos.cupon.codigo} asignadas={datos.asignadas} />
      </div>
    );
  }
  const plano = await estadoPlano(f, "publico");
  if (plano.libres === 0) return <p className="vacio">Ya no quedan butacas libres en esta función.</p>;
  return (
    <div className="formulario">
      <div className="cupon-ok" role="status">
        <b>Cupón {c}</b>
        <span>Vale por {datos.cupon.cantidad} {datos.cupon.cantidad === 1 ? "entrada" : "entradas"}{usadas > 0 ? `; ya se eligieron ${usadas}, te ${datos.restantes === 1 ? "queda 1" : `quedan ${datos.restantes}`}` : ""}. Toca en el plano hasta {datos.restantes} {datos.restantes === 1 ? "butaca" : "butacas"}.</span>
      </div>
      <CanjearCupon funcionId={f.id} plano={plano} cupon={datos.cupon.codigo} restantes={Math.min(datos.restantes, plano.libres)} />
    </div>
  );
}
