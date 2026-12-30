import { asc, eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { Suspense } from "react";
import Cargando from "@/app/admin/loading";
import { Ayuda, Resultado } from "@/components/Ayuda";
import AvisarWhatsApp from "@/components/panel/AvisarWhatsApp";
import CamposBeca from "@/components/panel/CamposBeca";
import { CopiarLista } from "@/components/panel/Cupones";
import ListaFicha, { Ficha, Filas } from "@/components/panel/ListaFicha";
import PrimeraMensualidad from "@/components/panel/PrimeraMensualidad";
import { db, schema } from "@/db";
import { accionAprobar, accionGuardarInscripciones, accionRechazarSolicitud, accionRenovar } from "@/lib/acciones-escuela";
import { urlBase } from "@/lib/correo";
import { getConfig } from "@/lib/datos";
import { fechaDeEdad, leerInscripciones, periodoActual, primeraMensualidadSugerida } from "@/lib/escuela";
import { exigirAdmin } from "@/lib/sesion";
import { edadEn, enlaceWhatsApp, fechaCorta, type Inscripciones, mensajeCampana, mensajeRenovar, monto, nombreMes, sugerirNivel } from "@/lib/util";

export const metadata = { title: "Inscripciones" };
type Props = { searchParams: Promise<Record<string, string>> };
type Nivel = typeof schema.niveles.$inferSelect;
type Estudiante = typeof schema.estudiantes.$inferSelect;

const anos = (n: number) => `${n} ${n === 1 ? "año" : "años"}`;

function Interruptor({ ins, ciudad }: { ins: Inscripciones; ciudad: string }) {
  const enlace = `${urlBase()}/inscripciones`;
  const campana = ins.periodo ? mensajeCampana({ periodo: ins.periodo, mesInicio: ins.mesInicio, ciudad, enlace }) : "";
  return (
    <>
      <details className="plegado" key={String(ins.abierto)} open={!ins.abierto}>
        <summary>Inscripciones en el sitio <span className={`pastilla${ins.abierto ? " si" : ""}`}>{ins.abierto ? "Abiertas" : "Cerradas"}</span></summary>
        <form action={accionGuardarInscripciones} key={`${ins.periodo}|${ins.mesInicio}|${ins.diasPago}|${ins.abierto}`} style={{ display: "grid", gap: 10 }}>
          <div className="fila">
            <div className="campo"><label htmlFor="ins-per">Nombre del período</label><input id="ins-per" name="periodo" defaultValue={ins.periodo} placeholder="2027" maxLength={20} /></div>
            <div className="campo"><label htmlFor="ins-mes">Mes en que empiezan las clases</label><input id="ins-mes" name="mesInicio" type="month" defaultValue={ins.mesInicio} placeholder="2027-01" /><small>Desde ese mes se cobra la mensualidad a los nuevos.</small></div>
            <div className="campo"><label htmlFor="ins-dias">Días para pagar la inscripción</label><input id="ins-dias" name="diasPago" type="number" inputMode="numeric" min={0} max={60} step={1} defaultValue={ins.diasPago} /><small>0 = vence el mismo día</small></div>
          </div>
          <div className="acciones">
            {ins.abierto ? (
              <><button className="btn" name="accion" value="guardar">Guardar cambios</button><button className="btn peligro" name="accion" value="cerrar">Cerrar inscripciones</button></>
            ) : (
              <><button className="btn" name="accion" value="abrir">Abrir inscripciones</button><button className="btn sec" name="accion" value="guardar">Guardar sin abrir</button></>
            )}
          </div>
        </form>
      </details>
      {campana && (
        <details className="plegado">
          <summary>Mensaje de campaña para compartir</summary>
          {!ins.abierto && <p className="nota aviso">Las inscripciones están cerradas: ábrelas antes de compartir el mensaje.</p>}
          <textarea readOnly value={campana} rows={10} aria-label="Mensaje de campaña" style={{ marginBottom: 8 }} />
          <div className="acciones">
            <CopiarLista texto={campana} etiqueta="Copiar mensaje" />
            <a className="btn" target="_blank" rel="noopener" href={enlaceWhatsApp("", campana)}>Abrir en WhatsApp</a>
            <a className="btn sec" target="_blank" rel="noopener" href="/inscripciones">Ver la página ↗</a>
          </div>
        </details>
      )}
    </>
  );
}

type Aprobado = { e: Estudiante; grupo?: string } | null;

/** Los datos de una solicitud y su aprobación. El botón Aprobar queda siempre abajo, a la vista. */
function Solicitud({ e, niveles, ins }: { e: Estudiante; niveles: Nivel[]; ins: Inscripciones }) {
  const edad = e.fechaNacimiento ? edadEn(e.fechaNacimiento, fechaDeEdad(ins)) : null;
  const sugerido = sugerirNivel(niveles, edad);
  const pidio = niveles.find((n) => n.id === e.nivelId);
  const form = `ap${e.id}`;
  return (
    <Ficha
      titulo={`${e.nombres} ${e.apellidos}`}
      detalle={<>Solicitud del {fechaCorta(e.creadoEl)}</>}
      cerrar="/admin/inscripciones"
      pie={<button className="btn" form={form}>Aprobar</button>}
    >
      <div className="tramo">
        <p>
          {edad != null ? <><b>{anos(edad)}</b>{ins.mesInicio ? ` al empezar (${nombreMes(ins.mesInicio)})` : ""} · Nació el {e.fechaNacimiento!.split("-").reverse().join("/")}</> : "Sin fecha de nacimiento"}
          {sugerido ? <> · <span className="pastilla azul">Sugerido: {sugerido.nombre}</span></> : <span className="tenue"> · Sin grupo sugerido</span>}
          {pidio && <span className="tenue"> · Pidió: {pidio.nombre}</span>}
        </p>
        <p>Representante: <b>{e.repNombre}</b>{e.repCedula ? ` · C.I. ${e.repCedula}` : ""}{e.repCorreo ? ` · ${e.repCorreo}` : ""}</p>
        {e.observaciones && <p className="tenue">“{e.observaciones}”</p>}
        <div className="acciones">
          {e.repTelefono && <a className="btn sec" target="_blank" rel="noopener" href={enlaceWhatsApp(e.repTelefono)}>WhatsApp: {e.repTelefono}</a>}
          <Link className="btn sec" href={`/admin/estudiantes/${e.id}`}>Ver o corregir la ficha</Link>
        </div>
      </div>
      <form id={form} action={accionAprobar} className="tramo">
        <input type="hidden" name="id" value={e.id} />
        <div className="campo">
          <label htmlFor={`g${e.id}`}>Grupo</label>
          <select id={`g${e.id}`} name="nivelId" required defaultValue={sugerido?.id ?? ""}>
            <option value="" disabled>Elige el grupo</option>
            {niveles.map((n) => <option key={n.id} value={n.id}>{n.nombre}{monto(n.montoInscripcion) ? ` · inscripción ${monto(n.montoInscripcion)}` : ""}{monto(n.montoMensualidad) ? ` · mensualidad ${monto(n.montoMensualidad)}` : ""}</option>)}
          </select>
        </div>
        <div className="campo">
          <label htmlFor={`m${e.id}`}>Primera mensualidad</label>
          <PrimeraMensualidad id={`m${e.id}`} actual={periodoActual()} porDefecto={primeraMensualidadSugerida(ins)} />
        </div>
        <CamposBeca id={`b${e.id}`} actual={periodoActual()} primera={primeraMensualidadSugerida(ins)} />
      </form>
      <form action={accionRechazarSolicitud} className="tramo">
        <input type="hidden" name="id" value={e.id} />
        <input name="motivo" placeholder="Motivo (nota interna)" aria-label="Motivo" />
        <div><button className="btn peligro">No admitir</button></div>
      </form>
    </Ficha>
  );
}

/** Lo que queda a la derecha después de aprobar, hasta pasar a otra solicitud. */
function RecienAprobado({ e, grupo }: NonNullable<Aprobado>) {
  return (
    <Ficha titulo={`${e.nombres} ${e.apellidos}`} cerrar="/admin/inscripciones">
      <div className="tramo" role="status">
        <p className="nota"><b>✓ {e.nombres} {e.apellidos} quedó inscrito</b></p>
        <p className="tenue">Grupo {grupo}. Avísale al representante para que cree su clave y pague.</p>
        <AvisarWhatsApp key={e.id} id={e.id} />
        <div><Link className="btn sec" href={`/admin/estudiantes/${e.id}`}>Ver la ficha</Link></div>
      </div>
    </Ficha>
  );
}

function Renovar({ e, niveles, ins, listo }: { e: Estudiante; niveles: Nivel[]; ins: Inscripciones; listo: boolean }) {
  const edad = e.fechaNacimiento ? edadEn(e.fechaNacimiento, fechaDeEdad(ins)) : null;
  const sugerido = sugerirNivel(niveles, edad);
  const form = `rn${e.id}`;
  const cerrar = "/admin/inscripciones?tab=renovar";
  const hecho = listo && e.estado === "activo";
  return (
    <Ficha
      titulo={`${e.nombres} ${e.apellidos}`}
      detalle={`${niveles.find((n) => n.id === e.nivelId)?.nombre ?? "sin grupo"}${edad != null ? ` · ${anos(edad)}` : ""}${sugerido && sugerido.id !== e.nivelId ? ` · por edad: ${sugerido.nombre}` : ""}`}
      cerrar={cerrar}
      pie={hecho ? undefined : <button className="btn" form={form}>Renovar</button>}
    >
      <div className="tramo">
        {hecho && <p className="nota" role="status">✓ Ya está inscrito en {ins.periodo}.</p>}
        {hecho && <AvisarWhatsApp key={e.id} id={e.id} />}
        <div className="acciones">
          {!hecho && (e.repTelefono
            ? <a className="btn sec" target="_blank" rel="noopener" href={enlaceWhatsApp(e.repTelefono, mensajeRenovar({ representante: e.repNombre, alumno: `${e.nombres} ${e.apellidos}`, periodo: ins.periodo }))}>Preguntar por WhatsApp</a>
            : <span className="tenue">Sin teléfono</span>)}
          <Link className="btn sec" href={`/admin/estudiantes/${e.id}`}>Ver la ficha</Link>
        </div>
      </div>
      {!hecho && (
        <form id={form} action={accionRenovar} className="tramo">
          <input type="hidden" name="id" value={e.id} />
          <input type="hidden" name="volver" value={`${cerrar}&ver=${e.id}`} />
          <div className="campo">
            <label htmlFor={`rg${e.id}`}>Grupo</label>
            <select id={`rg${e.id}`} name="nivelId" required defaultValue={e.nivelId ?? sugerido?.id ?? ""}>
              <option value="" disabled>Elige el grupo</option>
              {niveles.map((n) => <option key={n.id} value={n.id}>{n.nombre}</option>)}
            </select>
          </div>
          <div className="campo">
            <label htmlFor={`m${e.id}`}>Primera mensualidad</label>
            <PrimeraMensualidad id={`m${e.id}`} actual={periodoActual()} porDefecto={primeraMensualidadSugerida(ins)} sinCambios={e.estado === "activo"} />
          </div>
          <CamposBeca id={`b${e.id}`} actual={periodoActual()} primera={e.estado === "activo" ? periodoActual() : primeraMensualidadSugerida(ins)} aplicar etiqueta="Poner o cambiar beca" />
        </form>
      )}
    </Ficha>
  );
}

async function renovaciones(niveles: Nivel[], ins: Inscripciones, ver: number) {
  const { estudiantes, cargos } = schema;
  const [alumnos, conCargo] = await Promise.all([
    db().select().from(estudiantes).where(inArray(estudiantes.estado, ["activo", "retirado"])).orderBy(asc(estudiantes.nombres), asc(estudiantes.apellidos)),
    db().select({ id: cargos.estudianteId, tipo: cargos.tipo, periodo: cargos.periodo, estado: cargos.estado }).from(cargos).where(eq(cargos.periodo, ins.periodo)),
  ]);
  const cobrados = new Set(conCargo.filter((c) => c.tipo === "inscripcion" && c.estado !== "anulado").map((c) => c.id));
  const listo = (e: Estudiante) => e.periodoInscripcion === ins.periodo || cobrados.has(e.id);
  const faltan = alumnos.filter((e) => e.estado === "activo" && !listo(e));
  const hechos = alumnos.filter((e) => e.estado === "activo" && listo(e));
  const retirados = alumnos.filter((e) => e.estado === "retirado" && e.periodoInscripcion !== ins.periodo);

  const filas = (quienes: Estudiante[], etiqueta: string, estado: React.ReactNode) => (
    <Filas
      etiqueta={etiqueta}
      ver={ver ? String(ver) : undefined}
      columnas={[{ titulo: "Alumno", ancho: "minmax(0, 1.5fr)" }, { titulo: "Grupo" }, { titulo: "Edad", ancho: "60px" }, { titulo: "Representante", ancho: "minmax(0, 1.2fr)" }, { titulo: "Estado", ancho: "100px" }]}
      filas={quienes.map((e) => ({
        id: e.id,
        href: `/admin/inscripciones?tab=renovar&ver=${e.id}`,
        celdas: [`${e.nombres} ${e.apellidos}`, niveles.find((n) => n.id === e.nivelId)?.nombre ?? "sin grupo", e.fechaNacimiento ? anos(edadEn(e.fechaNacimiento, fechaDeEdad(ins))) : "", e.repNombre || "—", estado],
      }))}
    />
  );
  const elegido = alumnos.find((e) => e.id === ver);
  return {
    ficha: elegido ? <Renovar e={elegido} niveles={niveles} ins={ins} listo={listo(elegido)} /> : null,
    lista: (
      <>
        <h2 className="grupo">Faltan por renovar ({faltan.length})</h2>
        {faltan.length === 0 ? <p className="tenue" style={{ padding: "0 12px 10px" }}>No falta nadie por renovar.</p> : filas(faltan, "Faltan por renovar", <span className="pastilla oro">Falta</span>)}
        <h2 className="grupo">Ya inscritos en {ins.periodo} ({hechos.length})</h2>
        {hechos.length === 0 ? <p className="tenue" style={{ padding: "0 12px 10px" }}>Todavía nadie.</p> : filas(hechos, "Ya inscritos", <span className="pastilla si">✓ Inscrito</span>)}
        {retirados.length > 0 && (
          <details className="grupo" open={retirados.some((e) => e.id === ver)}>
            <summary>Retirados que pueden regresar ({retirados.length})</summary>
            {filas(retirados, "Retirados que pueden regresar", <span className="pastilla">Retirado</span>)}
          </details>
        )}
      </>
    ),
  };
}

async function Inscripciones({ searchParams }: Props) {
  await exigirAdmin();
  const q = await searchParams;
  const { estudiantes, niveles } = schema;
  const [ins, { escuela }, grupos, pendientes, [aprobado]] = await Promise.all([
    leerInscripciones(),
    getConfig(),
    db().select().from(niveles).orderBy(asc(niveles.orden), asc(niveles.id)),
    db().select().from(estudiantes).where(eq(estudiantes.estado, "solicitud")).orderBy(asc(estudiantes.id)),
    q.aprobado ? db().select().from(estudiantes).where(eq(estudiantes.id, Number(q.aprobado) || 0)) : Promise.resolve([] as Estudiante[]),
  ]);
  const renovar = q.tab === "renovar";
  const ver = Number(q.ver) || 0;
  const sinPeriodo = <p className="lf-vacio">Escribe el nombre del período (por ejemplo 2027) en “Inscripciones en el sitio” y guárdalo para empezar a renovar.</p>;
  const ren = renovar ? (ins.periodo ? await renovaciones(grupos, ins, ver) : { lista: sinPeriodo, ficha: null }) : null;
  const elegida = renovar ? undefined : pendientes.find((e) => e.id === ver);
  const recien = !renovar && !ver && aprobado?.estado === "activo" ? aprobado : undefined;
  return (
    <div className="pg-lf">
      <h1>Inscripciones</h1>
      <section className="cifras" aria-label="Resumen de inscripciones">
        <div className="cifra"><span>Período</span><b>{ins.periodo || "—"}</b></div>
        <div className="cifra"><span>Estado</span><b>{ins.abierto ? "Abiertas" : "Cerradas"}</b></div>
        <div className="cifra"><span>Solicitudes</span><b>{pendientes.length}</b></div>
        <div className="cifra"><span>Clases desde</span><b>{ins.mesInicio ? nombreMes(ins.mesInicio) : "—"}</b></div>
        <div className="cifra"><span>Plazo para pagar</span><b>{ins.diasPago === 0 ? "Mismo día" : `${ins.diasPago} ${ins.diasPago === 1 ? "día" : "días"}`}</b></div>
      </section>
      <Resultado searchParams={searchParams} ok="Guardado." />
      {Number(q.becaCambios) > 0 && <p className="nota" role="status">Beca guardada. Se {q.becaCambios === "1" ? "recalculó 1 cargo pendiente" : `recalcularon ${q.becaCambios} cargos pendientes`}.</p>}
      <div className="plegados"><Interruptor ins={ins} ciudad={escuela.ciudad} /></div>
      <div className="barra-pg">
        <nav className="subrayadas" aria-label="Secciones">
          <Link href="/admin/inscripciones" aria-current={renovar ? undefined : "page"}>Solicitudes{pendientes.length ? ` (${pendientes.length})` : ""}</Link>
          <Link href="/admin/inscripciones?tab=renovar" aria-current={renovar ? "page" : undefined}>Renovaciones</Link>
        </nav>
        <Ayuda>
          <ol>
            <li>En <b>Inscripciones en el sitio</b> escribe el <b>nombre del período</b> y el <b>mes en que empiezan las clases</b>, y pulsa <b>Abrir inscripciones</b>. La portada muestra el aviso y el enlace <b>/inscripciones</b> empieza a recibir solicitudes.</li>
            <li>Toca una solicitud: a la derecha (en el teléfono, a pantalla completa) revisa la edad y el grupo sugerido, elige el grupo y la <b>Primera mensualidad</b> (desde qué mes se le cobra) y pulsa <b>Aprobar</b>. Se crea el cargo de inscripción y la cuenta del representante.</li>
            <li>Si el niño tiene beca, abre <b>Beca</b> antes de aprobar y marca <b>Tiene beca</b>.</li>
            <li><b>Días para pagar la inscripción</b> fija cuándo vence ese cargo para los que apruebes o renueves desde ahora (0 = el mismo día).</li>
            <li>Después pulsa <b>Avisar por WhatsApp</b>: el mensaje lleva el enlace para que cree su clave (vale 7 días). Si venció, genera otro desde la ficha del estudiante.</li>
            <li><b>Renovaciones</b> es para los alumnos que ya estaban. Con <b>Sin cambios</b> siguen pagando como venían.</li>
            <li><b>No admitir</b> cierra la solicitud. El motivo queda como nota interna.</li>
            <li><b>Inscribir en persona</b> funciona siempre, aunque estén cerradas.</li>
          </ol>
        </Ayuda>
        <Link className="btn al-final" href="/admin/estudiantes/nuevo">Inscribir en persona</Link>
      </div>
      <ListaFicha
        clave={recien ? `ok${recien.id}` : String(ver)}
        cerrar={renovar ? "/admin/inscripciones?tab=renovar" : "/admin/inscripciones"}
        vacio={renovar ? "Toca un alumno para renovarlo." : "Toca una solicitud para revisarla aquí mismo."}
        ficha={ren ? ren.ficha
          : elegida ? <Solicitud e={elegida} niveles={grupos} ins={ins} />
          : recien ? <RecienAprobado e={recien} grupo={grupos.find((n) => n.id === recien.nivelId)?.nombre} />
          : null}
        lista={ren ? ren.lista : pendientes.length === 0 ? <p className="lf-vacio">No hay solicitudes pendientes.</p> : (
          <Filas
            etiqueta="Solicitudes"
            ver={ver ? String(ver) : undefined}
            columnas={[{ titulo: "Niño o joven", ancho: "minmax(0, 1.4fr)" }, { titulo: "Edad", ancho: "64px" }, { titulo: "Sugerido" }, { titulo: "Representante", ancho: "minmax(0, 1.2fr)" }, { titulo: "Recibida", ancho: "92px" }]}
            filas={pendientes.map((e) => {
              const edad = e.fechaNacimiento ? edadEn(e.fechaNacimiento, fechaDeEdad(ins)) : null;
              const sugerido = sugerirNivel(grupos, edad);
              return {
                id: e.id,
                href: `/admin/inscripciones?ver=${e.id}`,
                celdas: [`${e.nombres} ${e.apellidos}`, edad != null ? anos(edad) : "", sugerido ? <span key="s" className="pastilla azul">{sugerido.nombre}</span> : "", e.repNombre, fechaCorta(e.creadoEl)],
              };
            })}
          />
        )}
      />
    </div>
  );
}

export default function Pagina(props: Props) {
  return <Suspense fallback={<Cargando />}><Inscripciones {...props} /></Suspense>;
}
