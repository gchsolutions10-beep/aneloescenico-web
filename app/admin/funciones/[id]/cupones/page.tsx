import { eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import Cargando from "@/app/admin/loading";
import Imprimir from "@/components/panel/Imprimir";
import { db, schema } from "@/db";
import { urlBase } from "@/lib/correo";
import { cuponesDe, verCupon } from "@/lib/cupones";
import { getConfig } from "@/lib/datos";
import { svgQr } from "@/lib/qr-entrada";
import { exigirAdmin } from "@/lib/sesion";
import { fechaLarga, hora } from "@/lib/util";

export const metadata = { title: "Cupones para imprimir" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> };

async function Hoja({ params, searchParams }: Props) {
  await exigirAdmin();
  const id = Number((await params).id) || 0;
  const [f] = await db().select().from(schema.funciones).where(eq(schema.funciones.id, id));
  if (!f) notFound();
  const q = await searchParams;
  const [todos, config] = await Promise.all([cuponesDe(id), getConfig()]);
  // Por defecto solo los que aún tienen entradas por elegir; con ?todos=1, también los usados.
  // Los cupones con butacas sorteadas siempre (su tarjeta puede ser la entrada); los demás, mientras tengan entradas por elegir.
  const lista = todos.filter((c) => !c.anuladoEl && (q.todos === "1" || c.usadas < c.cantidad || Boolean(c.butacas?.length)));
  const web = urlBase().replace(/^https?:\/\//, "");
  const qrs = await Promise.all(lista.map((c) => svgQr(`${urlBase()}/cupon/${c.codigo}`, { colorQr: "#1d1517", colorQrFondo: "#ffffff", logoEnQr: false })));
  const cuando = f.fechaHora ? `${fechaLarga(f.fechaHora).replace(/^./, (l) => l.toUpperCase())} · ${hora(f.fechaHora)}` : "Fecha por anunciar";
  return (
    <>
      <section className="panel no-imprimir">
        <div className="cab">
          <div>
            <h1 style={{ fontSize: "1.35rem" }}>Cupones para imprimir · {f.titulo}</h1>
            <p className="tenue" style={{ fontSize: 13, marginTop: 3 }}>{lista.length} {lista.length === 1 ? "tarjeta" : "tarjetas"}, ocho por hoja. Imprime en tamaño carta, recorta por las líneas y entrega cada una a su familia.</p>
          </div>
          <div className="acciones">
            <Imprimir texto="Imprimir" />
            <Link className="btn sec" href={`/admin/funciones/${id}?tab=cupones`}>Volver</Link>
          </div>
        </div>
        {q.todos !== "1" && todos.some((c) => !c.anuladoEl && c.usadas >= c.cantidad && !c.butacas?.length) && <p className="tenue" style={{ fontSize: 13, margin: 0 }}>No se incluyen los cupones ya usados por completo. <Link href={`?todos=1`}>Incluirlos</Link></p>}
      </section>
      {lista.length === 0 ? <div className="vacio"><p>No hay cupones para imprimir.</p></div> : (
        <div className="hoja-cupones">
          {lista.map((c, i) => (
            <article key={c.id} className="tarjeta-cupon">
              <header>
                <span>{config.escuela.nombre}</span>
                <b>{f.titulo}</b>
                <small>{cuando}{f.lugar ? ` · ${f.lugar}` : ""}</small>
              </header>
              <div className="tc-cuerpo">
                <div>
                  <p className="tc-vale">Vale por <b>{c.cantidad}</b> {c.cantidad === 1 ? "entrada gratis" : "entradas gratis"}</p>
                  {c.etiqueta && <p className="tc-para">Para: {c.etiqueta}</p>}
                  {c.butacas?.length ? <p className="tc-para">Butacas: {c.butacas.join(", ")}</p> : null}
                  <p className="tc-codigo">{verCupon(c.codigo)}</p>
                  {c.usadas >= c.cantidad
                    ? <p className="tc-pasos"><b>Esta tarjeta es su entrada.</b> Preséntenla en la puerta: pueden entrar todos juntos o a medida que lleguen. Con la cámara del teléfono también ven sus entradas.</p>
                    : f.ruletaCupon && !c.butacas?.length
                      ? <p className="tc-pasos">Escanea el QR con la cámara (o entra a <b>{web}/cupon</b>), escribe tu nombre y <b>gira la ruleta</b>: te tocará un grupo de butacas juntas y recibirás tus entradas.</p>
                      : <p className="tc-pasos">Escanea el QR con la cámara (o entra a <b>{web}/cupon</b>){c.butacas?.length ? "" : ", elige tus butacas"} y escribe tu nombre para recibir las entradas.</p>}
                </div>
                <div className="tc-qr" dangerouslySetInnerHTML={{ __html: qrs[i] }} />
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  );
}

export default function Pagina(props: Props) {
  return <Suspense fallback={<Cargando />}><Hoja {...props} /></Suspense>;
}
