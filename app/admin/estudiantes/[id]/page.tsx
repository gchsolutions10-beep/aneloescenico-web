import { and, asc, desc, eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import Cargando from "@/app/admin/loading";
import { Resultado } from "@/components/Ayuda";
import Cajon from "@/components/panel/Cajon";
import CamposBeca from "@/components/panel/CamposBeca";
import { BotonBorrar } from "@/components/panel/Confirmar";
import MenuFila from "@/components/panel/MenuFila";
import Acuerdo from "@/components/panel/Acuerdo";
import AvisarWhatsApp from "@/components/panel/AvisarWhatsApp";
import PrimeraMensualidad from "@/components/panel/PrimeraMensualidad";
import Reparto from "@/components/panel/Reparto";
import { db, schema } from "@/db";
import { restablecerClaveRepresentante } from "@/lib/acciones-clave";
import { accionAnularCargo, accionEliminarEstudiante, accionExtenderBeca, accionGuardarBeca, accionPerdonar, accionQuitarPerdon, accionRenovar, agregarCargo, darAccesoPortal, guardarEstudiante, quitarAccesoPortal } from "@/lib/acciones-escuela";
import { abonosDe, cargosConSaldo, completarAbonos, esBecado, estadoCargo, ESTADOS_ESTUDIANTE, familiaDelEstudiante, hoy, leerInscripciones, NOMBRE_ESTADO_CARGO, opcionesDeAdelanto, periodoActual, primeraMensualidadSugerida, resumenBorrado, SIN_CLAVE } from "@/lib/escuela";
import { exigirAdmin } from "@/lib/sesion";
import { getTasa } from "@/lib/tasa";
import { becaDe, becaVigente, enlaceWhatsApp, etiquetaBeca, fechaCorta, fechaLarga, nombreMes, resumenBeca, usd } from "@/lib/util";

export const metadata = { title: "Ficha del estudiante" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> };
type Estudiante = typeof schema.estudiantes.$inferSelect;
type Nivel = typeof schema.niveles.$inferSelect;
const dia = (f: string) => fechaCorta(new Date(`${f}T12:00:00-04:00`));
const CLASE_CARGO: Record<string, string> = { pagado: "si", por_confirmar: "oro", en_mora: "mal", pendiente: "", anulado: "" };

/** Formulario de datos: página completa al inscribir en persona, panel lateral al editar. */
function FormEstudiante({ e, niveles, primera }: { e?: Estudiante; niveles: Nivel[]; primera?: { actual: string; porDefecto: string } }) {
  return (
    <form action={guardarEstudiante} className="formulario-cajon">
      <input type="hidden" name="id" value={e?.id ?? ""} />
      <h3>Estudiante</h3>
      <div className="fila">
        <div className="campo"><label htmlFor="es-nom">Nombres</label><input id="es-nom" name="nombres" required defaultValue={e?.nombres} /></div>
        <div className="campo"><label htmlFor="es-ape">Apellidos</label><input id="es-ape" name="apellidos" required defaultValue={e?.apellidos} /></div>
      </div>
      <div className="fila">
        <div className="campo"><label htmlFor="es-nac">Fecha de nacimiento</label><input id="es-nac" name="fechaNacimiento" type="date" defaultValue={e?.fechaNacimiento ?? ""} /></div>
        <div className="campo"><label htmlFor="es-niv">Nivel</label>
          <select id="es-niv" name="nivelId" defaultValue={e?.nivelId ?? ""} required={e?.estado !== "solicitud"}><option value="" disabled={e?.estado !== "solicitud"}>Elige</option>{niveles.map((n) => <option key={n.id} value={n.id}>{n.nombre}</option>)}</select>
        </div>
      </div>
      <div className="fila">
        {e && e.estado !== "solicitud" && (
          <div className="campo"><label htmlFor="es-est">Estado</label>
            <select id="es-est" name="estado" defaultValue={e.estado}>{["activo", "retirado", "egresado"].map((x) => <option key={x} value={x}>{ESTADOS_ESTUDIANTE[x]}</option>)}</select>
            <small>Solo a los activos se les genera mensualidad.</small>
          </div>
        )}
      </div>
      {primera && (
        <div className="campo"><label htmlFor="es-pri">Primera mensualidad</label><PrimeraMensualidad id="es-pri" {...primera} /><small>Desde qué mes se le cobra la mensualidad.</small></div>
      )}
      {primera && <CamposBeca id="es-beca" actual={primera.actual} primera={primera.porDefecto} />}
      <h3>Representante</h3>
      <div className="fila">
        <div className="campo"><label htmlFor="es-rn">Nombre</label><input id="es-rn" name="repNombre" defaultValue={e?.repNombre} /></div>
        <div className="campo"><label htmlFor="es-rc">Cédula</label><input id="es-rc" name="repCedula" defaultValue={e?.repCedula} /></div>
      </div>
      <div className="fila">
        <div className="campo"><label htmlFor="es-rt">Teléfono</label><input id="es-rt" name="repTelefono" type="tel" defaultValue={e?.repTelefono} /></div>
        <div className="campo"><label htmlFor="es-re">Correo</label><input id="es-re" name="repCorreo" type="email" defaultValue={e?.repCorreo} /></div>
      </div>
      <div className="campo"><label htmlFor="es-obs">Observaciones del representante</label><textarea id="es-obs" name="observaciones" defaultValue={e?.observaciones} placeholder="Alergias, condiciones, experiencia previa" /></div>
      <div className="campo"><label htmlFor="es-not">Notas internas</label><textarea id="es-not" name="notas" defaultValue={e?.notas} /><small>El representante no las ve.</small></div>
      <div className="cajon-pie"><button className="btn">{e ? "Guardar cambios" : "Inscribir estudiante"}</button></div>
    </form>
  );
}

async function Ficha({ params, searchParams }: Props) {
  await exigirAdmin();
  const [{ id }, q] = await Promise.all([params, searchParams]);
  const { estudiantes, cargos, niveles, usuarios } = schema;
  const lista = await db().select().from(niveles).orderBy(asc(niveles.orden));

  if (id === "nuevo") {
    const primera = { actual: periodoActual(), porDefecto: primeraMensualidadSugerida(await leerInscripciones()) };
    return (
      <>
        <div className="encabezado"><div><h1>Inscribir estudiante</h1><p>Al inscribirlo queda activo y se genera su inscripción. La mensualidad empieza en el mes que elijas.</p></div><Link className="btn sec" href="/admin/estudiantes">← Volver</Link></div>
        <Resultado searchParams={searchParams} />
        <section className="panel"><FormEstudiante niveles={lista} primera={primera} /></section>
      </>
    );
  }

  const [e] = await db().select().from(estudiantes).where(eq(estudiantes.id, Number(id) || 0));
  if (!e) notFound();
  await completarAbonos();
  const [susCargos, [cuenta], tasa, ins] = await Promise.all([
    cargosConSaldo().where(eq(cargos.estudianteId, e.id)).orderBy(desc(cargos.venceEl), desc(cargos.id)),
    e.representanteId ? db().select().from(usuarios).where(eq(usuarios.id, e.representanteId)) : [],
    getTasa().catch(() => null),
    leerInscripciones(),
  ]);
  const sinClave = cuenta?.claveHash === SIN_CLAVE;
  const renovado = Boolean(ins.periodo) && (e.periodoInscripcion === ins.periodo || susCargos.some((c) => c.tipo === "inscripcion" && c.periodo === ins.periodo && c.estado !== "anulado"));
  const nivel = lista.find((n) => n.id === e.nivelId);
  const pendientes = susCargos.filter((c) => c.estado === "pendiente");
  // Con dinero abonado ya no se anula: se perdona.
  const anulables = pendientes.filter((c) => Number(c.abonado) === 0);
  const centavos = (v: string) => Math.round(Number(v) * 100);
  const vencido = pendientes.filter((c) => c.venceEl < hoy()).reduce((s, c) => s + centavos(c.saldo), 0) / 100;
  const debe = pendientes.reduce((s, c) => s + centavos(c.saldo), 0) / 100;
  const tab = ["cuenta", "portal"].includes(q.tab) ? q.tab : "resumen";
  // Para cobrar: lo pendiente del alumno y de sus hermanos, y los meses que se pueden adelantar.
  const familia = tab === "cuenta" ? await familiaDelEstudiante(e.id) : [];
  const [porCobrar, adelantos, alumnos, recibos] = tab === "cuenta" ? await Promise.all([
    cargosConSaldo().where(and(inArray(cargos.estudianteId, familia), eq(cargos.estado, "pendiente"))).orderBy(asc(cargos.venceEl), asc(cargos.id)),
    opcionesDeAdelanto(familia),
    db().select().from(estudiantes).where(inArray(estudiantes.id, familia)),
    abonosDe(susCargos.map((c) => c.id)),
  ]) : [[], [], [], []];
  const nombreDe = (i: number) => { const a = alumnos.find((x) => x.id === i); return a ? `${a.nombres} ${a.apellidos}` : ""; };
  // Los del alumno de la ficha van primero.
  const reparto = porCobrar.filter((c) => centavos(c.saldo) > 0).sort((a, b) => Number(a.estudianteId !== e.id) - Number(b.estudianteId !== e.id))
    .map((c) => ({ id: c.id, estudiante: nombreDe(c.estudianteId), concepto: c.concepto, centavos: centavos(c.saldo), detalle: `vence ${dia(c.venceEl)}${c.venceEl < hoy() ? " · En mora" : ""}`, marcado: c.estudianteId === e.id && c.venceEl < hoy() }));
  const base = `/admin/estudiantes/${e.id}`;
  const actual = periodoActual();
  const beca = becaDe(e);
  const conBeca = becaVigente(beca, actual);
  const becado = susCargos.filter((c) => c.estado !== "anulado").reduce((s, c) => s + centavos(c.becaUsd), 0);
  const iniciales = `${e.nombres[0] ?? ""}${e.apellidos[0] ?? ""}`.toUpperCase();
  const edad = e.fechaNacimiento ? Math.floor((Date.parse(hoy()) - Date.parse(e.fechaNacimiento)) / (365.25 * 86400_000)) : null;

  return (
    <>
      <section className="panel ficha-cab">
        <span className="avatar" aria-hidden="true">{iniciales}</span>
        <div style={{ display: "grid", gap: 4, flex: "1 1 260px", minWidth: 0 }}>
          <h1>{e.nombres} {e.apellidos}</h1>
          <div className="acciones">
            {nivel && <span className="pastilla" style={{ background: "#f7e7e9", color: "var(--a-vino)" }}>Nivel {nivel.nombre}</span>}
            <span className={`pastilla ${e.estado === "activo" ? "si" : e.estado === "solicitud" ? "oro" : ""}`}>{e.estado === "solicitud" ? "Solicitud sin aprobar" : ESTADOS_ESTUDIANTE[e.estado]}{e.fechaIngreso && e.estado === "activo" ? ` desde ${dia(e.fechaIngreso)}` : ""}</span>
            {vencido > 0 && <span className="pastilla mal">En mora · {usd(vencido)}</span>}
            {conBeca && <span className="pastilla oro">{etiquetaBeca(beca, actual)}</span>}
          </div>
        </div>
        <div className="acciones">
          {pendientes.length > 0 && <Link className="btn" href={`${base}?tab=cuenta`}>Cobrar</Link>}
          {e.repTelefono && <a className="btn sec" href={enlaceWhatsApp(e.repTelefono)} target="_blank" rel="noopener">WhatsApp</a>}
          <MenuFila>
            <Link href={`/admin/protagonistas/${e.id}`}>Ficha de Protagonista</Link>
            <Link href={e.estado === "solicitud" ? "/admin/inscripciones" : "/admin/estudiantes"}>Volver a la lista</Link>
          </MenuFila>
        </div>
      </section>

      <Resultado searchParams={searchParams} />
      {q.becaCambios != null && <p className="nota" role="status">Beca guardada. {Number(q.becaCambios) === 0 ? "No hubo cargos pendientes que recalcular." : `Se ${q.becaCambios === "1" ? "recalculó 1 cargo" : `recalcularon ${q.becaCambios} cargos`}.`}</p>}
      {q.recibo && <p className="nota" role="status">Pago registrado. <Link href={`/recibo/${q.recibo}`} target="_blank">Abrir el recibo para imprimir ↗</Link></p>}
      {e.estado === "solicitud" && <p className="nota aviso">Es una solicitud sin aprobar. Corrige lo que haga falta y apruébala en <Link href="/admin/inscripciones">Inscripciones</Link>.</p>}

      <nav className="subrayadas" aria-label="Secciones de la ficha">
        <Link href={base} aria-current={tab === "resumen" ? "page" : undefined}>Resumen</Link>
        <Link href={`${base}?tab=cuenta`} aria-current={tab === "cuenta" ? "page" : undefined}>Estado de cuenta{pendientes.length ? ` (${pendientes.length})` : ""}</Link>
        <Link href={`${base}?tab=portal`} aria-current={tab === "portal" ? "page" : undefined}>Acceso al portal</Link>
        <Link href={`/admin/protagonistas/${e.id}`}>Protagonista ↗</Link>
      </nav>

      {tab === "resumen" && (
        <>
          <div className="ficha-tarjetas">
            <section className="panel">
              <div className="cab">
                <h2>Datos del estudiante</h2>
                <Cajon key={q.ok ?? "editar"} titulo="Editar datos" boton="Editar" botonClase="btn sec chico">
                  <FormEstudiante e={e} niveles={lista} />
                </Cajon>
              </div>
              <dl className="datos-lectura">
                <div><dt>Nombres y apellidos</dt><dd>{e.nombres} {e.apellidos}</dd></div>
                <div><dt>Fecha de nacimiento</dt><dd>{e.fechaNacimiento ? `${fechaLarga(new Date(`${e.fechaNacimiento}T12:00:00-04:00`)).replace(/^[a-záéíóú]+, /, "")}${edad != null ? ` · ${edad} años` : ""}` : "—"}</dd></div>
                <div><dt>Nivel</dt><dd>{nivel?.nombre ?? "Sin nivel"}</dd></div>
                <div style={{ gridColumn: "1 / -1" }}><dt>Observaciones</dt><dd>{e.observaciones || "—"}</dd></div>
                {e.notas && <div style={{ gridColumn: "1 / -1" }}><dt>Notas internas</dt><dd>{e.notas}</dd></div>}
              </dl>
            </section>
              <section className="panel" style={{ gap: 8 }}>
                <div className="cab">
                  <h2>Beca</h2>
                  <Cajon key={q.ok ?? "beca"} titulo="Beca" boton={conBeca ? "Cambiar beca" : "Poner beca"} botonClase="btn sec chico" descripcion={`${e.nombres} ${e.apellidos}`}>
                    <form action={accionGuardarBeca} className="formulario-cajon">
                      <input type="hidden" name="id" value={e.id} />
                      <CamposBeca id="fi-beca" actual={actual} beca={conBeca ? { ...beca, nota: e.becaNota } : undefined} aplicar={pendientes.length > 0 || susCargos.some((c) => esBecado(c))} abierto />
                      <div className="cajon-pie">
                        {e.becaPct > 0 && <button className="btn peligro izq" name="accion" value="quitar" formNoValidate>Quitar la beca</button>}
                        <button className="btn" name="accion" value="guardar">Guardar beca</button>
                      </div>
                    </form>
                  </Cajon>
                </div>
                {conBeca ? <strong>{resumenBeca(beca)}</strong> : <span>{e.becaPct > 0 ? `Sin beca. La anterior (${e.becaPct}%) terminó en ${nombreMes(e.becaHasta)}.` : "Sin beca"}</span>}
                {e.becaPct > 0 && e.becaNota && <span className="tenue" style={{ fontSize: 13 }}>Nota interna: {e.becaNota}</span>}
                {becado > 0 && <span className="tenue" style={{ fontSize: 13 }}>Becado hasta ahora: {usd(becado / 100)}</span>}
                {e.becaPct > 0 && e.becaHasta && (
                  <form action={accionExtenderBeca} className="acciones">
                    <input type="hidden" name="id" value={e.id} />
                    <select name="meses" aria-label="Meses a extender" defaultValue="6" style={{ width: "auto" }}><option value="3">3 meses más</option><option value="6">6 meses más</option><option value="12">12 meses más</option></select>
                    <button className="btn sec chico">Extender</button>
                  </form>
                )}
              </section>
              {ins.periodo && (e.estado === "activo" || e.estado === "retirado") && (
                <section className="panel" style={{ gap: 10 }}>
                  <h2>Inscripción {ins.periodo}</h2>
                  {renovado && e.estado === "activo" ? <span style={{ color: "var(--a-ok)", fontWeight: 600 }}>● Ya está inscrito</span> : (
                    <form action={accionRenovar} className="acciones">
                      <input type="hidden" name="id" value={e.id} /><input type="hidden" name="desde" value="ficha" />
                      <select name="nivelId" required defaultValue={e.nivelId ?? ""} aria-label="Grupo" style={{ width: "auto", flex: "1 1 140px" }}><option value="" disabled>Elige el grupo</option>{lista.map((n) => <option key={n.id} value={n.id}>{n.nombre}</option>)}</select>
                      <div className="campo" style={{ flex: "1 1 100%" }}>
                        <label htmlFor="rv-pri">Primera mensualidad</label>
                        <PrimeraMensualidad id="rv-pri" actual={periodoActual()} porDefecto={primeraMensualidadSugerida(ins)} sinCambios={e.estado === "activo"} />
                      </div>
                      <CamposBeca id="rv-beca" actual={periodoActual()} primera={e.estado === "activo" ? periodoActual() : primeraMensualidadSugerida(ins)} aplicar={pendientes.length > 0} etiqueta="Poner o cambiar beca" />
                      <button className="btn">Renovar</button>
                    </form>
                  )}
                </section>
              )}
              <section className="panel" style={{ gap: 8 }}>
                <h2>Representante</h2>
                <strong>{e.repNombre || "—"}</strong>
                <span className="tenue">{[e.repCedula && `C.I. ${e.repCedula}`, e.repTelefono, e.repCorreo].filter(Boolean).join(" · ") || "Sin datos de contacto"}</span>
                <span style={{ fontSize: 13, fontWeight: 600, color: cuenta ? "var(--a-ok)" : "var(--a-tenue)" }}>{cuenta ? (sinClave ? "● Cuenta creada, falta que ponga su clave" : "● Tiene acceso al portal") : "○ Sin acceso al portal"}</span>
                {e.estado === "activo" && <AvisarWhatsApp key={e.id} id={e.id} chico />}
              </section>
              <section className="panel" style={{ gap: 8 }}>
                <h2>Cuenta</h2>
                {debe > 0 ? <span>Debe <strong style={{ color: vencido ? "var(--a-mal)" : undefined }}>{usd(debe)}</strong>{vencido ? `, de los cuales ${usd(vencido)} ya vencieron` : ""}</span> : <span>Al día</span>}
                <Link href={`${base}?tab=cuenta`} style={{ fontSize: 13, fontWeight: 600, textDecoration: "none" }}>Ver el estado de cuenta →</Link>
              </section>
          </div>
          <Suspense fallback={null}><ZonaBorrar id={e.id} nombre={`${e.nombres} ${e.apellidos}`} /></Suspense>
        </>
      )}

      {tab === "cuenta" && (
        <section className="panel">
          <div className="cab">
            <h2>Estado de cuenta</h2>
            <div className="acciones">
            {reparto.length > 0 && (
              <Cajon key={q.ok ?? "acuerdo"} titulo="Acordar un precio" boton="Acordar un precio" botonClase="btn sec chico" ancho={620} descripcion="Un total por uno o varios cargos, antes de que paguen.">
                {familia.length === 1 && <p className="nota">¿Tiene hermanos? Deben tener el mismo correo del representante.</p>}
                <div style={{ marginTop: familia.length === 1 ? 12 : 0 }}><Acuerdo estudianteId={e.id} cargos={reparto} /></div>
              </Cajon>
            )}
            <Cajon key={q.ok ?? "cargo"} titulo="Agregar cargo" boton="Agregar cargo" botonClase="btn sec chico" descripcion="Vestuario, uniforme, taller u otro cobro.">
              <form action={agregarCargo} className="formulario-cajon">
                <input type="hidden" name="estudianteId" value={e.id} />
                <div className="campo"><label htmlFor="ca-con">Concepto</label><input id="ca-con" name="concepto" required placeholder="Vestuario de la obra" /></div>
                <div className="fila">
                  <div className="campo"><label htmlFor="ca-mon">Monto (USD)</label><input id="ca-mon" name="monto" inputMode="decimal" required /></div>
                  <div className="campo"><label htmlFor="ca-ven">Vence el</label><input id="ca-ven" name="venceEl" type="date" /><small>Vacío = hoy.</small></div>
                </div>
                <div className="cajon-pie"><button className="btn">Agregar cargo</button></div>
              </form>
            </Cajon>
            </div>
          </div>
          <div className={reparto.length > 0 || adelantos.length > 0 ? "cuenta-dos" : undefined}>
          <div style={{ display: "grid", gap: 8, alignContent: "start", minWidth: 0 }}>
          {susCargos.length === 0 ? <div className="vacio"><p>Sin cargos todavía.</p></div> : (
            <div className="tabla tarjetas-e"><table>
              <thead><tr><th>Concepto</th><th>Vence</th><th>Monto</th><th>Estado</th></tr></thead>
              <tbody>
                {susCargos.map((c) => {
                  const est = estadoCargo(c);
                  const abonado = centavos(c.abonado), perdonado = centavos(c.perdonadoUsd), falta = centavos(c.saldo);
                  const suyos = recibos.filter((r) => r.cargoId === c.id);
                  const conBecaUsd = centavos(c.becaUsd), neto = centavos(c.montoUsd) - conBecaUsd;
                  const soloPerdon = c.estado === "pagado" && abonado === 0 && perdonado > 0;
                  // Perdonado entero se llama "perdón"; una rebaja parcial, "descuento".
                  const quitar = soloPerdon && perdonado >= neto ? "Quitar el perdón" : `Quitar el descuento de ${usd(c.perdonadoUsd)}`;
                  return (
                    <tr key={c.id}>
                      <td className="te-con">{c.concepto}{perdonado > 0 && c.perdonNota && <span className="sub" style={{ whiteSpace: "normal" }}>Nota interna: {c.perdonNota}</span>}</td>
                      <td className="te-ven" style={{ whiteSpace: "nowrap" }}>{dia(c.venceEl)}</td>
                      <td className="te-mon" style={{ fontVariantNumeric: "tabular-nums" }}>
                        {usd(c.montoUsd)}
                        {conBecaUsd > 0 && <span className="sub">Beca −{usd(c.becaUsd)}</span>}
                        {abonado > 0 && abonado < neto && <span className="sub">Abonado {usd(c.abonado)}</span>}
                        {perdonado > 0 && <span className="sub">{soloPerdon ? "Perdonado" : "Descuento"} {usd(c.perdonadoUsd)}</span>}
                        {falta > 0 && falta < centavos(c.montoUsd) && <span className="sub"><b>Falta {usd(c.saldo)}</b></span>}
                      </td>
                      <td className="te-est">
                        <div className="acciones" style={{ gap: 6 }}>
                          <span className={`pastilla ${soloPerdon || esBecado(c) ? "azul" : CLASE_CARGO[est]}`}>{esBecado(c) ? "Becado" : soloPerdon ? "Perdonado" : NOMBRE_ESTADO_CARGO[est]}</span>
                          {suyos.map((r) => <Link key={`${r.reporteId}`} href={`/recibo/${r.reporteId}`} target="_blank" style={{ fontSize: 13, whiteSpace: "nowrap" }}>Recibo {r.recibo}{suyos.length > 1 ? ` · ${usd(r.monto)}` : ""} ↗</Link>)}
                          {c.estado === "pendiente" && falta > 0 && (
                            <form action={accionPerdonar}>
                              <input type="hidden" name="id" value={c.id} /><input type="hidden" name="estudianteId" value={e.id} />
                              <BotonBorrar que="" titulo={`¿Perdonar ${usd(c.saldo)}?`} texto="Perdonar lo que falta" textoConfirmar={`Perdonar ${usd(c.saldo)}`} claseBoton="btn sec chico" intro="Qué pasa:" consecuencias={[`“${c.concepto}” queda sin deuda.`, "No cuenta como dinero cobrado.", "La familia verá “Descuento de la escuela”, nunca el motivo.", "Puedes deshacerlo después desde este mismo cargo."]}>
                                <div className="campo"><label htmlFor={`mp${c.id}`}>Motivo (opcional, nota interna)</label><input id={`mp${c.id}`} name="motivo" maxLength={300} /></div>
                              </BotonBorrar>
                            </form>
                          )}
                          {perdonado > 0 && (c.estado === "pagado" || c.estado === "pendiente") && (
                            <form action={accionQuitarPerdon}>
                              <input type="hidden" name="id" value={c.id} /><input type="hidden" name="estudianteId" value={e.id} />
                              <button className="btn sec chico">{quitar}</button>
                            </form>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table></div>
          )}
          {anulables.length > 0 && (
            <details>
              <summary className="tenue" style={{ cursor: "pointer", fontSize: 13 }}>Anular un cargo pendiente</summary>
              <div style={{ display: "grid", gap: 8, marginTop: 10 }}>
                {anulables.map((c) => (
                  <form key={c.id} action={accionAnularCargo} className="acciones">
                    <input type="hidden" name="id" value={c.id} /><input type="hidden" name="estudianteId" value={e.id} />
                    <span style={{ flex: 1 }}>{c.concepto} · {usd(c.saldo)}</span>
                    <BotonBorrar que={`el cargo “${c.concepto}”`} texto="Anular" textoConfirmar="Anular cargo" consecuencias={["Deja de contar como deuda y no se puede cobrar después."]} />
                  </form>
                ))}
              </div>
            </details>
          )}
          </div>
          {(reparto.length > 0 || adelantos.length > 0) && (
            <div className="cobro">
              <div><h3>Cobrar en la escuela</h3><span className="tenue" style={{ fontSize: 13 }}>Pendiente de {e.nombres}: {usd(debe)}</span></div>
              <Reparto key={q.ok ?? "cobro"} modo="cobrar" estudianteId={e.id} cargos={reparto} adelantos={adelantos} tasa={tasa?.valor ?? null} />
            </div>
          )}
          </div>
        </section>
      )}

      {tab === "portal" && (
        <section className="panel">
          <h2>Acceso al portal</h2>
          <p className="tenue">Con su cuenta, el representante ve el estado de cuenta, reporta pagos y descarga sus recibos.</p>
          {cuenta ? (
            <>
              <p>Vinculado a la cuenta de <strong>{cuenta.nombre}</strong> ({cuenta.correo}).</p>
              {sinClave && <p className="nota aviso">Todavía no ha creado su clave. Con <b>Avisar por WhatsApp</b> le envías un enlace nuevo (vale 7 días y sirve una sola vez).</p>}
              {e.estado === "activo" && <AvisarWhatsApp id={e.id} />}
              <div className="acciones">
                <Cajon key={q.ok ?? "clave"} titulo="Cambiar la clave del representante" boton="Cambiarle la clave" botonClase="btn sec">
                  <form action={restablecerClaveRepresentante} className="formulario-cajon">
                    <input type="hidden" name="estudianteId" value={e.id} /><input type="hidden" name="usuarioId" value={cuenta.id} />
                    <div className="campo"><label htmlFor="rc-clave">Clave nueva</label><input id="rc-clave" name="clave" type="password" minLength={8} required autoComplete="new-password" /><small>Mínimo 8 caracteres. Díctasela al representante; podrá cambiarla en Mi cuenta.</small></div>
                    <div className="cajon-pie"><button className="btn">Guardar clave</button></div>
                  </form>
                </Cajon>
                <form action={quitarAccesoPortal}><input type="hidden" name="id" value={e.id} /><BotonBorrar que="el vínculo con el portal" texto="Desvincular" textoConfirmar="Desvincular" claseBoton="btn peligro" consecuencias={["El representante deja de ver a este estudiante en su portal. Su cuenta no se borra."]} /></form>
              </div>
            </>
          ) : (
            <form action={darAccesoPortal} style={{ display: "grid", gap: 14, maxWidth: 640 }}>
              <p className="tenue">Si el correo ya tiene cuenta de representante, se vincula; si no, se crea con la clave inicial que escribas.</p>
              <input type="hidden" name="id" value={e.id} />
              <div className="fila">
                <div className="campo"><label htmlFor="ac-correo">Correo del representante</label><input id="ac-correo" name="correo" type="email" required defaultValue={e.repCorreo} /></div>
                <div className="campo"><label htmlFor="ac-clave">Clave inicial (si la cuenta es nueva)</label><input id="ac-clave" name="clave" type="password" minLength={8} autoComplete="new-password" /></div>
              </div>
              <div><button className="btn">Dar acceso</button></div>
            </form>
          )}
        </section>
      )}
    </>
  );
}

export default function Pagina(props: Props) {
  return <Suspense fallback={<Cargando />}><Ficha {...props} /></Suspense>;
}

const pl = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

async function ZonaBorrar({ id, nombre }: { id: number; nombre: string }) {
  const r = await resumenBorrado(id);
  if (!r) return null;
  const puntos = [
    `Se borran sus datos y su historial en la escuela.`,
    r.cargosPendientes + r.cargosPagados > 0 && `Se ${r.cargosPendientes + r.cargosPagados === 1 ? "borra su cargo" : `borran sus ${r.cargosPendientes + r.cargosPagados} cargos`} (${pl(r.cargosPagados, "pagado", "pagados")}, ${r.cargosPendientes} sin pagar).`,
    r.pagosPropios > 0 && `Se ${r.pagosPropios === 1 ? "borra 1 pago" : `borran ${r.pagosPropios} pagos`} por ${usd(r.montoPropio)}${r.recibos.length ? ` y ${r.recibos.length === 1 ? "el recibo" : "los recibos"} N.º ${r.recibos.join(", ")}` : ""}. Ese dinero desaparece de Cobranza, Reportes y Cierre de caja${r.recibos.length ? ", y quedará un salto en la numeración de recibos" : ""}.`,
    r.pagosCompartidos > 0 && `${r.pagosCompartidos} ${r.pagosCompartidos === 1 ? "pago cubre" : "pagos cubren"} también a otro estudiante: se ${r.pagosCompartidos === 1 ? "conserva" : "conservan"} con su recibo.`,
    r.tieneFicha && `Se borra su ficha de Protagonista y sus fotos.`,
    r.obras > 0 && `En el elenco de ${r.obras} ${r.obras === 1 ? "obra" : "obras"} se mantiene su nombre, pero deja de enlazar a su ficha.`,
  ].filter(Boolean) as string[];
  const puedeBorrarCuenta = r.cuenta && r.cuenta.otrosEstudiantes === 0;
  return (
    <form action={accionEliminarEstudiante} className="panel peligro-zona">
      <h2>Borrar estudiante</h2>
      <p className="tenue" style={{ margin: 0 }}>Para un estudiante real que dejó la escuela, cambia su estado a Retirado: así se conservan sus pagos y recibos. Borrar es para datos de prueba o errores.</p>
      <ul style={{ margin: 0, paddingLeft: 20 }}>{puntos.map((p) => <li key={p}>{p}</li>)}</ul>
      <input type="hidden" name="id" value={id} />
      {puedeBorrarCuenta && <label className="casilla"><input type="checkbox" name="borrarCuenta" defaultChecked /> Borrar también la cuenta del portal ({r.cuenta!.correo}): no tiene otros estudiantes</label>}
      {r.cuenta && !puedeBorrarCuenta && <p className="tenue" style={{ margin: 0 }}>La cuenta del portal ({r.cuenta.correo}) se conserva: tiene otros estudiantes.</p>}
      <div><BotonBorrar que={`a ${nombre}`} consecuencias={puntos} texto="Borrar estudiante…" fuerte claseBoton="btn peligro" /></div>
    </form>
  );
}
