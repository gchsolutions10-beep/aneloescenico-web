import { asc, eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { Suspense } from "react";
import Cargando from "@/app/admin/loading";
import { Ayuda, Resultado } from "@/components/Ayuda";
import AvisarWhatsApp from "@/components/panel/AvisarWhatsApp";
import CamposBeca from "@/components/panel/CamposBeca";
import { CopiarLista } from "@/components/panel/Cupones";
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
      <section className="panel">
        <div className="cab"><h2>Inscripciones en el sitio</h2><span className={`pastilla${ins.abierto ? " si" : ""}`}>{ins.abierto ? "Abiertas" : "Cerradas"}</span></div>
        <form action={accionGuardarInscripciones} key={`${ins.periodo}|${ins.mesInicio}|${ins.diasPago}|${ins.abierto}`} style={{ display: "grid", gap: 14 }}>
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
      </section>
      {campana && (
        <details className="panel" open={ins.abierto}>
          <summary style={{ cursor: "pointer", fontWeight: 700 }}>Mensaje de campaña para compartir</summary>
          {!ins.abierto && <p className="nota aviso">Las inscripciones están cerradas: ábrelas antes de compartir el mensaje.</p>}
          <textarea readOnly value={campana} rows={10} aria-label="Mensaje de campaña" />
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

function Solicitud({ e, niveles, ins }: { e: Estudiante; niveles: Nivel[]; ins: Inscripciones }) {
  const edad = e.fechaNacimiento ? edadEn(e.fechaNacimiento, fechaDeEdad(ins)) : null;
  const sugerido = sugerirNivel(niveles, edad);
  const pidio = niveles.find((n) => n.id === e.nivelId);
  return (
    <article className="panel">
      <div className="cab"><h2>{e.nombres} {e.apellidos}</h2><span className="tenue">Solicitud del {fechaCorta(e.creadoEl)}</span></div>
      <p style={{ margin: 0 }}>
        {edad != null ? <><b>{anos(edad)}</b>{ins.mesInicio ? ` al empezar (${nombreMes(ins.mesInicio)})` : ""} · Nació el {e.fechaNacimiento!.split("-").reverse().join("/")}</> : "Sin fecha de nacimiento"}
        {sugerido ? <> · <span className="pastilla azul">Sugerido: {sugerido.nombre}</span></> : <span className="tenue"> · Sin grupo sugerido</span>}
        {pidio && <span className="tenue"> · Pidió: {pidio.nombre}</span>}
      </p>
      <p style={{ margin: 0 }}>Representante: <b>{e.repNombre}</b>{e.repCedula ? ` · C.I. ${e.repCedula}` : ""}{e.repCorreo ? ` · ${e.repCorreo}` : ""}</p>
      {e.observaciones && <p className="tenue" style={{ margin: 0 }}>“{e.observaciones}”</p>}
      <form action={accionAprobar} className="acciones">
        <input type="hidden" name="id" value={e.id} />
        <label htmlFor={`g${e.id}`} style={{ fontWeight: 600 }}>Grupo</label>
        <select id={`g${e.id}`} name="nivelId" required defaultValue={sugerido?.id ?? ""} style={{ width: "auto", flex: "1 1 200px", minWidth: 0, maxWidth: 420 }}>
          <option value="" disabled>Elige el grupo</option>
          {niveles.map((n) => <option key={n.id} value={n.id}>{n.nombre}{monto(n.montoInscripcion) ? ` · inscripción ${monto(n.montoInscripcion)}` : ""}{monto(n.montoMensualidad) ? ` · mensualidad ${monto(n.montoMensualidad)}` : ""}</option>)}
        </select>
        <label htmlFor={`m${e.id}`} style={{ fontWeight: 600 }}>Primera mensualidad</label>
        <PrimeraMensualidad id={`m${e.id}`} actual={periodoActual()} porDefecto={primeraMensualidadSugerida(ins)} />
        <CamposBeca id={`b${e.id}`} actual={periodoActual()} primera={primeraMensualidadSugerida(ins)} />
        <button className="btn">Aprobar</button>
      </form>
      <div className="acciones">
        {e.repTelefono && <a className="btn sec" target="_blank" rel="noopener" href={enlaceWhatsApp(e.repTelefono)}>WhatsApp: {e.repTelefono}</a>}
        <Link className="btn sec" href={`/admin/estudiantes/${e.id}`}>Ver o corregir la ficha</Link>
        <form action={accionRechazarSolicitud} className="acciones"><input type="hidden" name="id" value={e.id} /><input name="motivo" placeholder="Motivo (nota interna)" aria-label="Motivo" style={{ width: 200 }} /><button className="btn peligro">No admitir</button></form>
      </div>
    </article>
  );
}

async function Renovaciones({ niveles, ins }: { niveles: Nivel[]; ins: Inscripciones }) {
  if (!ins.periodo) return <p className="nota aviso">Escribe arriba el nombre del período (por ejemplo 2027) y guárdalo para empezar a renovar.</p>;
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

  const fila = (e: Estudiante) => {
    const edad = e.fechaNacimiento ? edadEn(e.fechaNacimiento, fechaDeEdad(ins)) : null;
    const sugerido = sugerirNivel(niveles, edad);
    return (
      <div key={e.id} id={`e${e.id}`} style={{ display: "grid", gap: 8, borderTop: "1px solid var(--a-linea2)", paddingTop: 12 }}>
        <div>
          <Link href={`/admin/estudiantes/${e.id}`}><b>{e.nombres} {e.apellidos}</b></Link>
          <span className="tenue"> · {niveles.find((n) => n.id === e.nivelId)?.nombre ?? "sin grupo"}{edad != null ? ` · ${anos(edad)}` : ""}{sugerido && sugerido.id !== e.nivelId ? ` · por edad: ${sugerido.nombre}` : ""}</span>
        </div>
        <div className="acciones">
          <form action={accionRenovar} className="acciones">
            <input type="hidden" name="id" value={e.id} />
            <select name="nivelId" required defaultValue={e.nivelId ?? sugerido?.id ?? ""} aria-label={`Grupo de ${e.nombres}`} style={{ width: "auto" }}>
              <option value="" disabled>Elige el grupo</option>
              {niveles.map((n) => <option key={n.id} value={n.id}>{n.nombre}</option>)}
            </select>
            <label htmlFor={`m${e.id}`} style={{ fontWeight: 600 }}>Primera mensualidad</label>
            <PrimeraMensualidad id={`m${e.id}`} actual={periodoActual()} porDefecto={primeraMensualidadSugerida(ins)} sinCambios={e.estado === "activo"} />
            <CamposBeca id={`b${e.id}`} actual={periodoActual()} primera={e.estado === "activo" ? periodoActual() : primeraMensualidadSugerida(ins)} aplicar etiqueta="Poner o cambiar beca" />
            <button className="btn chico">Renovar</button>
          </form>
          {e.repTelefono
            ? <a className="btn sec chico" target="_blank" rel="noopener" href={enlaceWhatsApp(e.repTelefono, mensajeRenovar({ representante: e.repNombre, alumno: `${e.nombres} ${e.apellidos}`, periodo: ins.periodo }))}>Preguntar por WhatsApp</a>
            : <span className="tenue">Sin teléfono</span>}
        </div>
      </div>
    );
  };

  return (
    <>
      <section className="panel">
        <h2>Faltan por renovar ({faltan.length})</h2>
        {faltan.length === 0 ? <p className="tenue">No falta nadie por renovar.</p> : faltan.map(fila)}
      </section>
      <section className="panel">
        <h2>Ya inscritos en {ins.periodo} ({hechos.length})</h2>
        {hechos.length === 0 && <p className="tenue">Todavía nadie.</p>}
        {hechos.map((e) => (
          <div key={e.id} style={{ display: "grid", gap: 8, borderTop: "1px solid var(--a-linea2)", paddingTop: 12 }}>
            <div><span className="pastilla si">✓</span> <Link href={`/admin/estudiantes/${e.id}`}><b>{e.nombres} {e.apellidos}</b></Link><span className="tenue"> · {niveles.find((n) => n.id === e.nivelId)?.nombre ?? "sin grupo"}</span></div>
            <div className="acciones"><AvisarWhatsApp id={e.id} chico /></div>
          </div>
        ))}
      </section>
      {retirados.length > 0 && (
        <details className="panel">
          <summary style={{ cursor: "pointer", fontWeight: 700 }}>Retirados que pueden regresar ({retirados.length})</summary>
          {retirados.map(fila)}
        </details>
      )}
    </>
  );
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
  return (
    <>
      <div className="cab"><h1>Inscripciones</h1><Link className="btn" href="/admin/estudiantes/nuevo">Inscribir en persona</Link></div>
      <Ayuda>
        <ol>
          <li>Escribe el <b>nombre del período</b> y el <b>mes en que empiezan las clases</b>, y pulsa <b>Abrir inscripciones</b>. La portada muestra el aviso y el enlace <b>/inscripciones</b> empieza a recibir solicitudes.</li>
          <li>En cada solicitud revisa la edad y el grupo sugerido, elige el grupo y la <b>Primera mensualidad</b> (desde qué mes se le cobra) y pulsa <b>Aprobar</b>. Se crea el cargo de inscripción y la cuenta del representante.</li>
          <li>Si el niño tiene beca, abre <b>Beca</b> antes de aprobar y marca <b>Tiene beca</b>.</li>
          <li><b>Días para pagar la inscripción</b> fija cuándo vence ese cargo para los que apruebes o renueves desde ahora (0 = el mismo día).</li>
          <li>Después pulsa <b>Avisar por WhatsApp</b>: el mensaje lleva el enlace para que cree su clave (vale 7 días). Si venció, genera otro desde la ficha del estudiante.</li>
          <li><b>Renovaciones</b> es para los alumnos que ya estaban. Con <b>Sin cambios</b> siguen pagando como venían.</li>
          <li><b>No admitir</b> cierra la solicitud. El motivo queda como nota interna.</li>
          <li><b>Inscribir en persona</b> funciona siempre, aunque estén cerradas.</li>
        </ol>
      </Ayuda>
      <Resultado searchParams={searchParams} ok="Guardado." />
      {Number(q.becaCambios) > 0 && <p className="nota" role="status">Beca guardada. Se {q.becaCambios === "1" ? "recalculó 1 cargo pendiente" : `recalcularon ${q.becaCambios} cargos pendientes`}.</p>}
      <Interruptor ins={ins} ciudad={escuela.ciudad} />

      <nav className="subrayadas" aria-label="Secciones">
        <Link href="/admin/inscripciones" aria-current={renovar ? undefined : "page"}>Solicitudes{pendientes.length ? ` (${pendientes.length})` : ""}</Link>
        <Link href="/admin/inscripciones?tab=renovar" aria-current={renovar ? "page" : undefined}>Renovaciones</Link>
      </nav>

      {renovar ? <Renovaciones niveles={grupos} ins={ins} /> : (
        <>
          {aprobado?.estado === "activo" && (
            <section className="panel" role="status">
              <h2>✓ {aprobado.nombres} {aprobado.apellidos} quedó inscrito</h2>
              <p className="tenue">Grupo {grupos.find((n) => n.id === aprobado.nivelId)?.nombre}. Avísale al representante para que cree su clave y pague.</p>
              <div className="acciones"><AvisarWhatsApp key={aprobado.id} id={aprobado.id} /><Link className="btn sec" href={`/admin/estudiantes/${aprobado.id}`}>Ver la ficha</Link></div>
            </section>
          )}
          {pendientes.length === 0 && <p className="tenue">No hay solicitudes pendientes.</p>}
          {pendientes.map((e) => <Solicitud key={e.id} e={e} niveles={grupos} ins={ins} />)}
        </>
      )}
    </>
  );
}

export default function Pagina(props: Props) {
  return <Suspense fallback={<Cargando />}><Inscripciones {...props} /></Suspense>;
}
