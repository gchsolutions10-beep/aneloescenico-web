import { asc, eq, sql } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import Cargando from "@/app/admin/loading";
import { BotonBorrar } from "@/components/panel/Confirmar";
import Cajon from "@/components/panel/Cajon";
import { Resultado } from "@/components/Ayuda";
import DisenoEntradaForm from "@/components/panel/DisenoEntrada";
import PlanoButacas from "@/components/PlanoButacas";
import SubirImagen from "@/components/SubirImagen";
import { db, schema } from "@/db";
import { CopiarLista, GenerarCupones } from "@/components/panel/Cupones";
import MapaSorteo from "@/components/panel/MapaSorteo";
import Actualizar from "@/components/panel/Actualizar";
import { accionCupon, accionEmitirCupones, accionRuleta, accionNombrarCupones, accionSorteo, accionReservar, accionBorrarActor, accionCrearPlano, accionGuardarActor, accionGuardarVenta, accionSoloCupon } from "@/lib/acciones-taquilla";
import { urlBase } from "@/lib/correo";
import { cuponesDe, revisarRuleta, verCupon } from "@/lib/cupones";
import { getConfig } from "@/lib/datos";
import { normalizar } from "@/lib/diseno-entrada";
import { exigirAdmin } from "@/lib/sesion";
import { enPreventa, estadoPlano } from "@/lib/taquilla";
import { aInputLocal, enlaceWhatsApp, ESTADOS_FUNCION, fechaLarga, hora, mensajeCupon, mensajeRuleta, usd } from "@/lib/util";

export const metadata = { title: "Venta y butacas" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> };

type Alumno = { id: number; nombres: string; apellidos: string };

function FormActor({ funcionId, orden, alumnos }: { funcionId: number; orden: number; alumnos: Alumno[] }) {
  return (
        <form action={accionGuardarActor} className="formulario-cajon">
          <input type="hidden" name="funcionId" value={funcionId} />
          <input type="hidden" name="orden" value={orden} />
          <div className="fila">
            <div className="campo"><label htmlFor="a-est">¿Es estudiante de la escuela?</label>
              <select id="a-est" name="estudianteId" defaultValue=""><option value="">No (invitado)</option>{alumnos.map((a) => <option key={a.id} value={a.id}>{a.nombres} {a.apellidos}</option>)}</select>
              <small>Si lo eliges, esta obra aparece en la trayectoria de su ficha de Protagonista.</small>
            </div>
            <div className="campo"><label htmlFor="a-nombre">Nombre a mostrar</label><input id="a-nombre" name="nombre" /><small>Vacío = el nombre de su ficha.</small></div>
            <div className="campo"><label htmlFor="a-pers">Personaje</label><input id="a-pers" name="personaje" /></div>
          </div>
          <div className="campo"><label htmlFor="a-desc">Descripción del papel (opcional)</label><input id="a-desc" name="descripcion" /></div>
          <SubirImagen nombre="fotoUrl" aspecto={1} ancho={400} etiqueta="Foto (opcional; si es estudiante se usa la de su ficha)" />
          <div className="cajon-pie"><button className="btn">Agregar al elenco</button></div>
        </form>
  );
}

async function Detalle({ params, searchParams }: Props) {
  await exigirAdmin();
  const id = Number((await params).id) || 0;
  const [f] = await db().select().from(schema.funciones).where(eq(schema.funciones.id, id));
  if (!f) notFound();
  const [alumnos, salas, zonas, elenco, plano, [dinero], config] = await Promise.all([
    db().select({ id: schema.estudiantes.id, nombres: schema.estudiantes.nombres, apellidos: schema.estudiantes.apellidos }).from(schema.estudiantes).where(sql`${schema.estudiantes.estado} IN ('activo', 'egresado')`).orderBy(asc(schema.estudiantes.nombres)),
    db().select().from(schema.salas).orderBy(asc(schema.salas.id)),
    db().select().from(schema.zonas).where(eq(schema.zonas.funcionId, id)).orderBy(asc(schema.zonas.orden)),
    db().select().from(schema.elenco).where(eq(schema.elenco.funcionId, id)).orderBy(asc(schema.elenco.orden), asc(schema.elenco.id)),
    estadoPlano(f),
    db().execute<{ cobrado: string; bonos: string }>(sql`
      SELECT coalesce(sum(p.monto_usd) FILTER (WHERE p.metodo <> 'bono'), 0) AS cobrado, coalesce(sum(p.monto_usd) FILTER (WHERE p.metodo = 'bono'), 0) AS bonos
      FROM pagos p JOIN ordenes o ON o.id = p.orden_id WHERE o.funcion_id = ${id} AND p.estado = 'confirmado'`).then((r) => r.rows),
    getConfig(),
  ]);
  const cuenta = (e: string) => plano.butacas.filter((b) => b.e === e).length;
  const grupos = new Map<string, number[]>();
  for (const b of plano.butacas) if (b.e === "bloqueada") grupos.set(b.r ?? "Sin grupo", [...(grupos.get(b.r ?? "Sin grupo") ?? []), b.n]);
  const reservas = [...grupos.entries()];
  const q = await searchParams;
  const tab = ["butacas", "elenco", "entrada", "cupones"].includes(q.tab) ? q.tab : "venta";
  const base = `/admin/funciones/${f.id}`;

  return (
    <>
      <section className="panel ficha-cab">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {f.aficheUrl ? <img className="mini afiche" src={f.aficheUrl} alt="" style={{ width: 56 }} /> : <span className="inicial" aria-hidden="true">{f.titulo.slice(0, 1)}</span>}
        <div style={{ display: "grid", gap: 8, flex: "1 1 260px", minWidth: 0 }}>
          <h1 style={{ fontSize: "1.45rem" }}>{f.titulo}</h1>
          <div className="acciones">
            <span className="tenue" style={{ fontSize: 14 }}>{f.fechaHora ? `${fechaLarga(f.fechaHora)} · ${hora(f.fechaHora)}` : "Fecha por definir"}{f.plano ? ` · ${f.plano}` : ""}</span>
            <span className={`pastilla${f.estado === "a_la_venta" ? " si" : f.estado === "finalizada" ? " azul" : ""}`}>{ESTADOS_FUNCION[f.estado]}</span>
            {enPreventa(f) && <span className="pastilla oro">En preventa</span>}
          </div>
        </div>
        <div className="acciones">
          {f.estado === "a_la_venta" && zonas.length > 0 && <Link className="btn" href={`/admin/taquilla?funcion=${f.id}`}>Vender en taquilla</Link>}
          <Link className="btn sec" href={`/admin/funciones?editar=${f.id}`}>Editar datos</Link>
          {f.estado !== "borrador" && <Link className="btn sec" href={`/funciones/${f.slug}`} target="_blank">Ver en el sitio ↗</Link>}
        </div>
      </section>
      <Resultado searchParams={searchParams} errores={{ qr: "Los colores del QR no se leerían bien en la puerta. Oscurece el QR o aclara su fondo." }} />
      {f.estado === "borrador" && <p className="nota aviso">Es un borrador: no se ve en la cartelera. Para vender, cámbiala a A la venta en Editar datos.</p>}

      <nav className="subrayadas" aria-label="Secciones">
        <Link href={base} aria-current={tab === "venta" ? "page" : undefined}>Venta y precios</Link>
        <Link href={`${base}?tab=butacas`} aria-current={tab === "butacas" ? "page" : undefined}>Butacas{cuenta("bloqueada") ? ` (${cuenta("bloqueada")} reservadas)` : ""}</Link>
        <Link href={`${base}?tab=cupones`} aria-current={tab === "cupones" ? "page" : undefined}>Cupones{f.soloCupon ? " · función gratis" : ""}</Link>
        <Link href={`${base}?tab=elenco`} aria-current={tab === "elenco" ? "page" : undefined}>Elenco ({elenco.length})</Link>
        <Link href={`${base}?tab=entrada`} aria-current={tab === "entrada" ? "page" : undefined}>Diseño de la entrada</Link>
      </nav>

      {(tab === "venta" || tab === "butacas") && (zonas.length === 0 ? (
        <form action={accionCrearPlano} className="panel">
          <h2>Sala</h2>
          <p className="tenue" style={{ margin: 0 }}>Esta función aún no tiene butacas. Elige la sala para poder vender entradas.</p>
          <input type="hidden" name="id" value={f.id} />
          <div className="campo"><label htmlFor="v-plano">Sala</label>
            <select id="v-plano" name="sala">{salas.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select>
            <small>¿La función es en otro lugar? Crea su sala en <Link href="/admin/salas">Salas</Link>.</small>
          </div>
          <div><button className="btn">Crear butacas</button></div>
        </form>
      ) : (
        <>
          <section className="cifras">
            <div className="cifra"><b>{cuenta("vendida")}</b><span>Vendidas</span></div>
            <div className="cifra"><b>{cuenta("por_confirmar")}</b><span>Pago por confirmar</span></div>
            <div className="cifra"><b>{cuenta("apartada")}</b><span>Apartadas ahora</span></div>
            <div className="cifra"><b>{plano.libres}</b><span>Libres</span></div>
            {cuenta("bloqueada") > 0 && <a className="cifra" href={`${base}?tab=butacas`}><b>{cuenta("bloqueada")}</b><span>Reservadas (invitados y prensa)</span></a>}
            <div className="cifra"><b>{usd(dinero.cobrado)}</b><span>Cobrado{Number(dinero.bonos) > 0 ? ` + ${usd(dinero.bonos)} en bonos` : ""}</span></div>
          </section>

          {tab === "venta" && f.soloCupon && <section className="panel">
            <h2>Función gratis con cupones</h2>
            <p className="tenue" style={{ margin: 0 }}>Todas las butacas son iguales y sin precio. Las entradas se obtienen con los cupones de la pestaña <Link href={`${base}?tab=cupones`}>Cupones</Link>.</p>
          </section>}
          {tab === "venta" && !f.soloCupon && <form action={accionGuardarVenta} className="panel">
            <h2>Precios y preventa</h2>
            <input type="hidden" name="id" value={f.id} />
            <div className="tabla"><table>
              <thead><tr><th>Zona</th><th>Precio de preventa (USD)</th><th>Precio regular (USD)</th></tr></thead>
              <tbody>
                {zonas.map((z) => (
                  <tr key={z.id}>
                    <td><span className="pastilla" style={{ background: z.color, color: "#111" }}>{z.nombre}</span></td>
                    <td><input name={`pre_${z.id}`} inputMode="decimal" defaultValue={z.precioPreventa ?? ""} aria-label={`Precio de preventa ${z.nombre}`} /></td>
                    <td><input name={`reg_${z.id}`} inputMode="decimal" required defaultValue={z.precioRegular} aria-label={`Precio regular ${z.nombre}`} /></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            <div className="fila">
              <div className="campo"><label htmlFor="v-hasta">Preventa hasta (fecha y hora de Venezuela)</label><input id="v-hasta" name="preventaHasta" type="datetime-local" defaultValue={aInputLocal(f.preventaHasta)} /><small>Déjalo vacío si no hay preventa.</small></div>
              <div className="campo"><label htmlFor="v-max">Máximo de butacas por compra en línea</label><input id="v-max" name="maxPorCompra" type="number" min={1} max={20} defaultValue={f.maxPorCompra} /></div>
            </div>
            <div><button className="btn">Guardar precios</button></div>
          </form>}

          {tab === "butacas" && <>
            {q.numeracion && <p className="nota" role="status">{q.numeracion}</p>}
            {q.hechas && <p className="nota" role="status">Listo: {q.hechas} {q.hechas === "1" ? "butaca" : "butacas"}.{q.omitidas ? ` No se tocaron ${q.omitidas} porque ya están vendidas o en proceso de pago.` : ""}</p>}
            <form action={accionReservar} className="panel" id="butacas">
              <div className="cab">
                <div>
                  <h2>Butacas reservadas</h2>
                  <p className="tenue" style={{ fontSize: 13, marginTop: 3, maxWidth: "70ch" }}>Para invitados especiales, prensa o producción, aunque todavía no sepas quiénes serán. En la web se ven <b>vendidas</b>; aquí y en la taquilla se ven a rayas doradas. Cuando sepas para quién son, véndelas o entrégalas como cortesía desde la Taquilla.</p>
                </div>
              </div>
              {reservas.length > 0 && (
                <div className="tabla"><table>
                  <thead><tr><th>Para</th><th>Butacas</th><th>Total</th></tr></thead>
                  <tbody>{reservas.map(([g, ns]) => <tr key={g}><td><b>{g}</b></td><td>{ns.join(", ")}</td><td>{ns.length}</td></tr>)}</tbody>
                </table></div>
              )}
              <input type="hidden" name="id" value={f.id} />
              <PlanoButacas funcionId={f.id} inicial={plano} max={2000} tocables={["libre", "bloqueada"]} />
              <div className="fila" style={{ alignItems: "end" }}>
                <div className="campo">
                  <label htmlFor="r-grupo">¿Para quién son?</label>
                  <input id="r-grupo" name="grupo" list="r-grupos" placeholder="Prensa, Invitados especiales…" autoComplete="off" maxLength={40} />
                  <datalist id="r-grupos">{[...new Set(["Prensa", "Invitados especiales", "Producción", "Patrocinantes", ...reservas.map(([g]) => g)])].map((g) => <option key={g} value={g} />)}</datalist>
                </div>
                <div className="acciones">
                  <button className="btn" name="accion" value="reservar">Reservar las elegidas</button>
                  <button className="btn sec" name="accion" value="liberar" formNoValidate>Liberar las elegidas</button>
                </div>
              </div>
              <small className="tenue">Toca en el plano las butacas (libres o ya reservadas), escribe el grupo y pulsa Reservar. Para devolverlas a la venta, elígelas y pulsa Liberar.</small>
              <details className="cambios-mano">
                <summary>Numeración especial (sillas agregadas)</summary>
                <p className="tenue" style={{ fontSize: 13, margin: 0, maxWidth: "72ch" }}>Si a la sala se le agregaron sillas y las de siempre ya tienen su número pegado, toca en el plano <b>solo las sillas agregadas</b> y pulsa el botón: esas se numeran al final (por ejemplo del 185 al 204) y las demás conservan su número de siempre. Hazlo antes de vender o sortear.</p>
                <div className="acciones">
                  <button className="btn sec" name="accion" value="alfinal" formNoValidate>Numerar las elegidas al final</button>
                  <button className="btn sec" name="accion" value="corrida" formNoValidate title="Vuelve a numerar todas las butacas seguidas, como en la sala.">Volver a la numeración seguida</button>
                </div>
              </details>
            </form>
          </>}
        </>
      ))}

      {tab === "cupones" && <TabCupones f={f} plano={plano} q={q} />}

      {tab === "entrada" && (
        <DisenoEntradaForm key={q.ok ?? "diseno"} funcionId={f.id} inicial={normalizar(f.disenoEntrada)} titulo={f.titulo} lugar={f.lugar}
          fecha={f.fechaHora ? `${fechaLarga(f.fechaHora)} · ${hora(f.fechaHora)}` : "Fecha por anunciar"}
          escuela={config.escuela.nombre} aficheUrl={f.aficheUrl} logoUrl={config.escuela.icono512 || config.escuela.logoUrl} />
      )}

      {tab === "elenco" && <section className="panel" id="elenco">
        <div className="cab">
          <div><h2>Elenco</h2><p className="tenue" style={{ fontSize: 13, marginTop: 3 }}>Aparece en carrusel en la página de la función. Los estudiantes enlazan a su ficha de Protagonista.</p></div>
          <Cajon key={q.ok ?? "actor"} titulo="Agregar al elenco" boton="Agregar actor">
            <FormActor funcionId={f.id} orden={elenco.length + 1} alumnos={alumnos} />
          </Cajon>
        </div>
        {elenco.length === 0 && <div className="vacio"><p>Todavía no hay actores en el elenco.</p></div>}
        {elenco.length > 0 && (
          <div className="tabla"><table>
            <tbody>
              {elenco.map((a) => (
                <tr key={a.id}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <td style={{ width: 60 }}>{a.fotoUrl ? <img src={a.fotoUrl} alt="" style={{ width: 48, height: 48, borderRadius: "50%", objectFit: "cover", display: "block" }} /> : <span className="tenue">—</span>}</td>
                  <td><b>{a.nombre}</b><br /><span className="tenue">{a.personaje}</span></td>
                  <td><form action={accionBorrarActor}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="funcionId" value={f.id} /><BotonBorrar que={`a ${a.nombre} del elenco`} consecuencias={["Deja de aparecer en la página de la función y en su trayectoria."]} /></form></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>}
    </>
  );
}

type FuncionFila = typeof schema.funciones.$inferSelect;

async function TabCupones({ f, plano, q }: { f: FuncionFila; plano: Awaited<ReturnType<typeof estadoPlano>>; q: Record<string, string> }) {
  const sala = plano.total;
  const lista = await cuponesDe(f.id);
  const activos = lista.filter((c) => !c.anuladoEl);
  const repartidas = activos.reduce((s, c) => s + c.cantidad, 0);
  const usadas = activos.reduce((s, c) => s + c.usadas, 0);
  const sinUsar = activos.filter((c) => c.usadas === 0).length;
  const base = `/admin/funciones/${f.id}`;
  const cuando = f.fechaHora ? `${fechaLarga(f.fechaHora)}, ${hora(f.fechaHora)}` : "fecha por anunciar";
  const enlace = (c: string) => `${urlBase()}/cupon/${c}`;
  const mensaje = (c: (typeof lista)[number]) => mensajeCupon({ para: c.etiqueta, titulo: f.titulo, cuando, cantidad: c.cantidad, codigo: verCupon(c.codigo), enlace: enlace(c.codigo), butacas: c.butacas ?? undefined, listas: c.usadas >= c.cantidad, ruleta: f.ruletaCupon });
  const sorteados = activos.filter((c) => c.butacas?.length).length;
  const porSortear = activos.filter((c) => !c.butacas?.length && c.usadas === 0).length;
  const cambiarAMano = (
            <details className="cambios-mano">
              <summary>Cambiar a mano (casos especiales)</summary>
              <form action={accionSorteo} className="fila" style={{ alignItems: "end" }}>
                <input type="hidden" name="id" value={f.id} />
                <div className="campo"><label htmlFor="ia">Intercambiar las butacas del cupón</label><input id="ia" name="a" list="cupones-sorteados" required placeholder="ABC-123" autoComplete="off" /></div>
                <div className="campo"><label htmlFor="ib">con las del cupón</label><input id="ib" name="b" list="cupones-sorteados" required placeholder="XYZ-789" autoComplete="off" /></div>
                <div><button className="btn sec" name="accion" value="intercambiar">Intercambiar</button></div>
              </form>
              <small className="tenue">Para pasar una familia a otro lugar: intercambia con un cupón de la misma cantidad que tenga las butacas que quieres.</small>
              <form action={accionSorteo} className="fila" style={{ alignItems: "end", marginTop: 12 }}>
                <input type="hidden" name="id" value={f.id} />
                <div className="campo"><label htmlFor="ac">Asignar al cupón</label><input id="ac" name="cupon" list="cupones-sorteados" required placeholder="ABC-123" autoComplete="off" /></div>
                <div className="campo"><label htmlFor="ab">las butacas</label><input id="ab" name="butacas" required placeholder="12, 13, 16, 17" autoComplete="off" /></div>
                <div><button className="btn sec" name="accion" value="asignar">Asignar</button></div>
              </form>
              <small className="tenue">Las butacas nuevas deben estar libres o reservadas por el equipo (o ser del mismo cupón). Las que deja quedan libres. {f.ruletaCupon ? "Sirve también para un cupón que ya giró la ruleta: sus entradas pasan a las butacas nuevas y el QR sigue siendo el mismo. A un cupón que todavía no gira se le pueden dejar butacas puestas: al girar le tocan esas." : ""}</small>
              <datalist id="cupones-sorteados">{activos.filter((c) => f.ruletaCupon || c.usadas === 0).map((c) => <option key={c.id} value={verCupon(c.codigo)}>{`${c.cantidad} entradas${c.butacas?.length ? ` · butacas ${c.butacas.join(", ")}` : ""}${c.etiqueta ? ` · ${c.etiqueta}` : ""}`}</option>)}</datalist>
            </details>
  );
  const revision = f.ruletaCupon ? await revisarRuleta(f.id) : null;
  const giros = f.ruletaCupon ? await db().select({ nombre: schema.ordenes.compradorNombre, detalle: schema.ordenes.detalle, el: schema.ordenes.creadoEl, cupon: schema.cupones.codigo, para: schema.cupones.etiqueta })
    .from(schema.ordenes).innerJoin(schema.cupones, eq(schema.ordenes.cuponId, schema.cupones.id))
    .where(sql`${schema.ordenes.funcionId} = ${f.id} AND ${schema.ordenes.estado} = 'pagada'`).orderBy(sql`${schema.ordenes.creadoEl} DESC`) : [];
  const ejemplo = activos.find((c) => c.etiqueta.trim().split(/\s+/).length >= 2 && !/\s(y|e)\s|[,;/&+]/i.test(c.etiqueta))?.etiqueta.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]/g, "") ?? "MauricioChavez";
  const todo = activos.map((c, i) => `— Cupón ${i + 1} de ${activos.length}${c.etiqueta ? ` (${c.etiqueta})` : ""} —\n${mensaje(c)}`).join("\n\n");
  return (
    <>
      {q.creados && <p className="nota" role="status">Listo: se crearon {q.creados} {q.creados === "1" ? "cupón" : "cupones"}.</p>}
      {q.sorteados && <p className="nota" role="status">Sorteo hecho: {q.sorteados} {q.sorteados === "1" ? "cupón recibió" : "cupones recibieron"} sus butacas al azar.</p>}
      {q.cambio && <p className="nota" role="status">{q.cambio}</p>}
      {q.deshecho && <p className="nota" role="status">Sorteo deshecho: {q.deshecho} {q.deshecho === "1" ? "cupón quedó" : "cupones quedaron"} sin butacas.</p>}
      <section className="panel">
        <div className="cab">
          <div>
            <h2>Cupones de entradas</h2>
            <p className="tenue" style={{ fontSize: 13, marginTop: 3, maxWidth: "72ch" }}>Cada cupón es un código que vale por cierta cantidad de entradas gratis. Quien lo tiene entra al enlace, elige sus butacas y escribe su nombre (obligatorio); recibe sus entradas con QR al instante. No hace falta estar inscrito. Un cupón se puede usar en varias veces hasta completar sus entradas.</p>
          </div>
          <Cajon key={q.ok ?? "cupones"} titulo="Crear cupones" boton="Crear cupones">
            <GenerarCupones funcionId={f.id} sala={sala} repartidas={repartidas} />
          </Cajon>
        </div>
        <form action={accionSoloCupon} className="casilla-linea">
          <input type="hidden" name="id" value={f.id} />
          {f.soloCupon ? (
            <><span className="pastilla si">Función gratis: solo con cupón</span><span className="tenue" style={{ fontSize: 13 }}>Nadie puede comprar en la web; todas las butacas son iguales y sin precio.</span>
              <button className="btn sec" name="activar" value="no">Volver a venta normal</button></>
          ) : (
            <><span className="tenue" style={{ fontSize: 13 }}>Esta función se vende normalmente. Si es gratis y solo para quienes tengan cupón:</span>
              <button className="btn sec" name="activar" value="si">Convertir en función gratis con cupones</button></>
          )}
        </form>
        {lista.length > 0 && (
          <section className="cifras">
            <div className="cifra"><b>{activos.length}</b><span>Cupones</span></div>
            <div className="cifra"><b>{repartidas}</b><span>Entradas en cupones (sala: {sala})</span></div>
            <div className="cifra"><b>{usadas}</b><span>Entradas ya elegidas</span></div>
            <div className="cifra"><b>{sinUsar}</b><span>Cupones sin usar</span></div>
          </section>
        )}
      </section>

      {f.soloCupon && activos.length > 0 && (
        <section className="panel">
          <div className="cab">
            <div>
              <h2>Ruleta al canjear (opcional)</h2>
              <p className="tenue" style={{ fontSize: 13, marginTop: 3, maxWidth: "72ch" }}>Cada familia entra con su cupón (o con el nombre del estudiante pegado, por ejemplo <b>{ejemplo}</b>), escribe su nombre y <b>gira una ruleta</b>: en ese momento el sistema le sortea un grupo de butacas juntas entre las libres. Llegar primero no da mejores puestos, se gira una sola vez y el sorteo siempre deja lugar juntos a los cupones que faltan. Las butacas <b>reservadas</b> (prensa, invitados) nunca salen en la ruleta: márcalas antes en la pestaña Butacas.</p>
            </div>
            <form action={accionRuleta} className="acciones">
              <input type="hidden" name="id" value={f.id} />
              {f.ruletaCupon ? <button className="btn sec" name="activar" value="no">Quitar la ruleta</button>
                : <button className="btn" name="activar" value="si" title="Si había un sorteo previo, se deshace en los cupones sin usar.">Usar la ruleta</button>}
            </form>
          </div>
          {revision && <>
            <p className={`nota${revision.juntos ? "" : " aviso"}`} style={{ margin: 0 }}>
              {revision.juntos ? "✓ " : "Ojo: "}Hay <b>{revision.libres}</b> butacas libres (sin las reservadas) para <b>{revision.piden}</b> entradas de cupones que faltan por girar.{" "}
              {revision.juntos ? "Todos caben con su familia junta." : "Así no caben todos los grupos juntos: libera algunas reservadas o revisa los cupones. Los últimos quedarían lo más cerca posible."}
            </p>
            <div className="acciones">
              <CopiarLista texto={mensajeRuleta({ titulo: f.titulo, cuando, enlace: `${urlBase()}/funciones/${f.slug}#entradas`, ejemplo })} etiqueta="Copiar mensaje para el grupo de WhatsApp" />
              <Link className="btn sec" href={`${base}?tab=butacas`}>Reservar butacas (prensa, invitados)</Link>
            </div>
            <details className="cambios-mano" open={q.ver === "1" || undefined}>
              <summary>Giros de la ruleta ({giros.length}) y cómo va la sala</summary>
              <Actualizar />
              <MapaSorteo plano={plano} grupos={activos.filter((c) => c.butacas?.length).map((c) => ({ codigo: verCupon(c.codigo), cantidad: c.cantidad, butacas: c.butacas!, para: c.etiqueta, usado: c.nombres.join(", ") }))} />
              {giros.length === 0 ? <p className="tenue" style={{ margin: 0 }}>Nadie ha girado todavía.</p> : (
                <div className="tabla"><table>
                  <thead><tr><th>Hora</th><th>Cupón</th><th>Familia</th><th>Butacas</th></tr></thead>
                  <tbody>{giros.map((g, i) => <tr key={i}><td>{hora(g.el)}</td><td><b>{verCupon(g.cupon)}</b>{g.para ? <small className="tenue" style={{ display: "block" }}>{g.para}</small> : null}</td><td>{g.nombre}</td><td>{g.detalle.map((d) => d.numero).sort((a, b) => a - b).join(", ")}</td></tr>)}</tbody>
                </table></div>
              )}
            </details>
            {cambiarAMano}
          </>}
        </section>
      )}

      {activos.length > 0 && !f.ruletaCupon && (
        <section className="panel">
          <div className="cab">
            <div>
              <h2>Butacas al azar (opcional)</h2>
              <p className="tenue" style={{ fontSize: 13, marginTop: 3, maxWidth: "72ch" }}>Si prefieres que no importe quién entra primero, sortea las butacas: cada cupón recibe al azar un grupo de butacas juntas (los cupones más grandes, en el centro), para que la familia no quede separada. La familia ya no elige: escribe su nombre y recibe sus butacas. Hazlo <b>antes</b> de repartir los cupones, así la tarjeta y el WhatsApp ya dicen sus butacas. Si no sorteas, cada familia elige en el plano.</p>
            </div>
            <form action={accionSorteo} className="acciones">
              <input type="hidden" name="id" value={f.id} />
              {porSortear > 0 && <button className="btn" name="accion" value="sortear">Sortear butacas{sorteados ? ` de ${porSortear} cupones nuevos` : ""}</button>}
              {sorteados > 0 && <button className="btn sec" name="accion" value="repetir" title="Deshace el sorteo de los cupones sin usar y sortea de nuevo.">Repetir el sorteo</button>}
              {sorteados > 0 && <button className="btn sec" name="accion" value="deshacer" title="Los cupones que ya se usaron conservan sus butacas.">Deshacer el sorteo</button>}
            </form>
          </div>
          {sorteados > 0 && <>
            <p className="tenue" style={{ margin: 0, fontSize: 13 }}>{sorteados} {sorteados === 1 ? "cupón tiene" : "cupones tienen"} butacas sorteadas. En el plano (Vender entradas o Butacas) se ven reservadas con el código del cupón: toca una para ver de cuál es. Repetir o deshacer no toca los cupones que una familia ya usó.</p>
            <details className="cambios-mano" open={q.ver === "1" || undefined}>
              <summary>Ver cómo quedó el sorteo en la sala</summary>
              <MapaSorteo plano={plano} grupos={activos.filter((c) => c.butacas?.length).map((c) => ({ codigo: verCupon(c.codigo), cantidad: c.cantidad, butacas: c.butacas!, para: c.etiqueta, usado: c.nombres.join(", ") }))} />
            </details>
            {cambiarAMano}
          </>}
        </section>
      )}

      {sorteados > 0 && !f.ruletaCupon && (
        <section className="panel">
          <div className="cab">
            <div>
              <h2>Entradas listas sin que entren a la página (opcional)</h2>
              <p className="tenue" style={{ fontSize: 13, marginTop: 3, maxWidth: "72ch" }}>Con las butacas sorteadas y los nombres puestos, puedes emitir ya las entradas de todos los cupones. Así <b>la tarjeta del cupón es la entrada</b>: en la puerta se escanea su QR y aparece el grupo completo, para dar entrada a los que llegaron y luego al resto. La familia no tiene que hacer nada. Hazlo después de revisar el sorteo y los nombres.</p>
            </div>
            <form action={accionEmitirCupones} className="acciones">
              <input type="hidden" name="id" value={f.id} />
              {activos.some((c) => c.butacas?.length && c.usadas < c.cantidad) && <button className="btn" name="accion" value="emitir">Emitir las entradas de todos los cupones</button>}
              {activos.some((c) => c.butacas?.length && c.usadas > 0) && <button className="btn sec" name="accion" value="deshacer" title="Solo cupones sorteados cuyas entradas nadie ha usado en la puerta.">Deshacer la emisión</button>}
            </form>
          </div>
        </section>
      )}

      {activos.length > 0 && (
        <section className="panel">
          <div className="cab">
            <div><h2>Repartir</h2><p className="tenue" style={{ fontSize: 13, marginTop: 3 }}>Imprime las tarjetas para entregarlas en clase, o envía cada cupón por WhatsApp.</p></div>
            <div className="acciones">
              <Cajon key={`nombres-${q.ok ?? ""}`} titulo="Poner nombres desde Excel" boton="Poner nombres desde Excel" descripcion="Cada nombre va, al azar, a un cupón de su misma cantidad de entradas.">
                <form action={accionNombrarCupones} className="formulario-cajon">
                  <input type="hidden" name="id" value={f.id} />
                  <ol className="tenue" style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, display: "grid", gap: 4 }}>
                    <li><b>Desde Excel:</b> selecciona las dos columnas (<b>nombre del estudiante</b> y <b>cantidad de entradas</b>), cópialas (Ctrl+C) y pégalas aquí abajo (Ctrl+V). Con o sin la fila de títulos.</li>
                    <li><b>O escríbela a mano:</b> una persona por línea, el nombre, una coma y la cantidad. Ejemplo: <code>Mauricio Chávez, 4</code></li>
                    <li>Pulsa <b>Asignar nombres al azar</b>.</li>
                  </ol>
                  <div className="campo"><label htmlFor="lista">Lista</label><textarea id="lista" name="lista" rows={12} required placeholder={"Mauricio Chávez, 4\nGustavo Méndez, 6\nCamila Torres, 5"} style={{ fontFamily: "ui-monospace, monospace", fontSize: 13 }} /></div>
                  <label className="casilla"><input type="checkbox" name="soloSinNombre" /> <span>Solo en cupones que todavía no tienen nombre<small style={{ display: "block", fontWeight: 400, color: "var(--a-tenue)" }}>Si no lo marcas, se reemplaza la nota que tengan (por ejemplo «Familias de Estudiantes»). Los cupones ya usados nunca se tocan.</small></span></label>
                  <div className="cajon-pie"><button className="btn">Asignar nombres al azar</button></div>
                </form>
              </Cajon>
              <Link className="btn" href={`${base}/cupones`} target="_blank">Hoja para imprimir ↗</Link>
              <CopiarLista texto={todo} />
            </div>
          </div>
        </section>
      )}

      {lista.length === 0 ? <div className="vacio"><p>Todavía no hay cupones. Pulsa <b>Crear cupones</b>.</p></div> : (
        <section className="panel">
          <div className="tabla"><table className="tabla-cupones">
            <thead><tr><th>Código</th><th>Entradas</th><th>Para</th><th>Usado por</th><th></th></tr></thead>
            <tbody>
              {lista.map((c) => (
                <tr key={c.id} id={`c${c.id}`} style={c.anuladoEl ? { opacity: 0.55 } : undefined}>
                  <td><b style={{ fontFamily: "ui-monospace, monospace", letterSpacing: ".06em" }}>{verCupon(c.codigo)}</b>{c.anuladoEl && <> <span className="pastilla">Anulado</span></>}</td>
                  <td>{c.usadas} de {c.cantidad}{c.usadas >= c.cantidad && <> <span className="pastilla si">Completo</span></>}{c.butacas?.length ? <><br /><span className="tenue" style={{ fontSize: 12.5 }}>Butacas {c.butacas.join(", ")}</span></> : null}</td>
                  <td>
                    <form action={accionCupon} className="etiqueta-cupon">
                      <input type="hidden" name="id" value={f.id} /><input type="hidden" name="cupon" value={c.id} />
                      <input key={c.etiqueta} name="etiqueta" defaultValue={c.etiqueta} maxLength={60} placeholder="Nombre del estudiante" aria-label={`Para quién es el cupón ${verCupon(c.codigo)}`} />
                      <button className="btn sec mini" name="accion" value="etiqueta">Guardar</button>
                    </form>
                  </td>
                  <td>{c.nombres.length ? c.nombres.join(", ") : <span className="tenue">—</span>}</td>
                  <td>
                    <div className="acciones" style={{ justifyContent: "flex-end", flexWrap: "nowrap" }}>
                      {!c.anuladoEl && (c.usadas < c.cantidad || c.butacas?.length) && <a className="btn sec mini" href={enlaceWhatsApp("", mensaje(c))} target="_blank" rel="noreferrer">WhatsApp</a>}
                      <form action={accionCupon}>
                        <input type="hidden" name="id" value={f.id} /><input type="hidden" name="cupon" value={c.id} />
                        {c.anuladoEl ? <button className="btn sec mini" name="accion" value="reactivar">Reactivar</button>
                          : <button className="btn sec mini" name="accion" value="anular" title="Si se perdió: el código deja de servir. Las entradas ya elegidas siguen válidas.">Anular</button>}
                      </form>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <small className="tenue">Anular un cupón (por ejemplo, si se perdió) hace que su código deje de servir; las entradas que ya se eligieron con él siguen válidas. Para reponerlo, crea un cupón nuevo.</small>
        </section>
      )}
    </>
  );
}

export default function Pagina(props: Props) {
  return <Suspense fallback={<Cargando />}><Detalle {...props} /></Suspense>;
}
