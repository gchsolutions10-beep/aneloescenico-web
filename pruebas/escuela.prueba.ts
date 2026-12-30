// Pruebas de las reglas de la escuela contra una base de datos real.
// Uso: npm run prueba   (borra los datos de estudiantes y cargos de esa base)
// Nunca contra producción.
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import * as e from "@/lib/escuela";
import { edadEn, sugerirNivel } from "@/lib/util";

const { estudiantes, cargos, reportesPago, niveles, usuarios } = schema;
const falla = (p: Promise<unknown>, patron: RegExp) => assert.rejects(p, (x: Error) => x instanceof e.ErrorEscuela && patron.test(x.message));
const paso = (n: string) => console.log("  ✓", n);
let ref = 500000;
const pm = (usuarioId: number, cargoIds: number[]) => ({ usuarioId, cargoIds, metodo: "pago_movil", referencia: String(ref++), capturaUrl: null, tasa: 900, esEquipo: false });

/** Período abierto, formulario público, grupo, cobro según el mes de inicio, clave y renovación. */
async function inscripciones(nivelId: number, periodo: string, cargosDe: (id: number) => Promise<(typeof cargos.$inferSelect)[]>) {
  await db().execute(sql`TRUNCATE cargos, reportes_pago, estudiantes RESTART IDENTITY CASCADE`);
  const anio = Number(e.hoy().slice(0, 4));
  const nino = (nombres: string, edad = 8) => ({ nombres, apellidos: "Prueba", fechaNacimiento: `${anio - edad}-01-01`, observaciones: "" });
  const envio = (correo: string, ...ninos: ReturnType<typeof nino>[]) => ({ repNombre: "Marta Prueba", repCedula: "12.345.678", repTelefono: "0412-123 45 67", repCorreo: correo, ninos });
  const todos = () => db().select().from(estudiantes).orderBy(estudiantes.id);
  const futuro = `${anio + 1}-03`;

  await falla(e.enviarSolicitud(envio("marta@escuela.prueba", nino("Ana"))), /cerradas/);
  await falla(e.guardarInscripciones({ abierto: true, periodo: "", mesInicio: futuro }), /período/);
  await falla(e.guardarInscripciones({ abierto: true, periodo: "2099", mesInicio: "" }), /mes/);
  assert.equal((await todos()).length, 0);
  paso("cerradas: el servidor rechaza el envío; no se puede abrir sin período ni mes");

  await e.guardarInscripciones({ abierto: true, periodo: "Prueba 1", mesInicio: futuro });
  await falla(e.enviarSolicitud({ ...envio("marta@escuela.prueba", nino("Ana")), repTelefono: "123" }), /WhatsApp/);
  await falla(e.enviarSolicitud(envio("sin-arroba", nino("Ana"))), /correo/);
  await falla(e.enviarSolicitud(envio("marta@escuela.prueba", { ...nino("Ana"), fechaNacimiento: `${anio + 1}-01-01` })), /futura/);
  await falla(e.enviarSolicitud(envio("marta@escuela.prueba", nino("Ana", 40))), /fecha de nacimiento/);
  await falla(e.enviarSolicitud(envio("marta@escuela.prueba", nino("Ana"), { ...nino("Luis"), fechaNacimiento: "2019-02-30" })), /niño 2/);
  assert.equal((await todos()).length, 0, "si un hermano falla, no se guarda ninguno");
  paso("valida teléfono, correo y fecha de nacimiento, y los hermanos van todos o ninguno");

  assert.deepEqual(await e.enviarSolicitud(envio("Marta@Escuela.prueba", nino("Ana María"), nino("José", 12))), { creadas: 2, repetidas: 0 });
  assert.deepEqual(await e.enviarSolicitud(envio("marta@escuela.prueba", nino("  ana   maria "), nino("Sofía", 5))), { creadas: 1, repetidas: 1 });
  const dobles = await Promise.all(Array.from({ length: 6 }, () => e.enviarSolicitud(envio("pedro@escuela.prueba", nino("Pablo")))));
  assert.equal(dobles.reduce((s, r) => s + r.creadas, 0), 1, "seis envíos a la vez crean una sola solicitud");
  const [ana, jose, sofia, pablo] = await todos();
  assert.equal((await todos()).length, 4);
  assert.deepEqual([ana.estado, ana.nivelId, ana.representanteId, ana.repTelefono, ana.repCorreo], ["solicitud", null, null, "04121234567", "marta@escuela.prueba"]);
  paso("hermanos en un solo envío; no se duplica ni con doble envío simultáneo");

  const grupos = [
    { id: 1, nombre: "Sin rango", activo: true, edadMin: null, edadMax: null },
    { id: 2, nombre: "Oculto", activo: false, edadMin: 6, edadMax: 9 },
    { id: 3, nombre: "Kids", activo: true, edadMin: 6, edadMax: 9 },
    { id: 4, nombre: "Teen", activo: true, edadMin: 10, edadMax: null },
  ];
  assert.equal(edadEn("2018-03-02", "2027-03-01"), 8);
  assert.equal(edadEn("2018-03-01", "2027-03-01"), 9);
  assert.deepEqual([5, 6, 9, 10, 17].map((x) => sugerirNivel(grupos, x)?.nombre ?? null), [null, "Kids", "Kids", "Teen", "Teen"]);
  assert.equal(sugerirNivel(grupos, null), null);
  paso("sugiere el grupo visible cuyo rango cubre la edad");

  // Inicio en el futuro
  const [otro] = await db().insert(estudiantes).values({ nombres: "Antiguo", apellidos: "Prueba", nivelId, estado: "activo" }).returning();
  await falla(e.aprobarInscripcion(ana.id, 5), /Elige el grupo/);
  await e.aprobarInscripcion(ana.id, 5, nivelId);
  let [a] = await db().select().from(estudiantes).where(eq(estudiantes.id, ana.id));
  assert.deepEqual([a.estado, a.nivelId, a.fechaIngreso, a.periodoInscripcion], ["activo", nivelId, `${futuro}-01`, "Prueba 1"]);
  assert.deepEqual((await cargosDe(ana.id)).map((c) => [c.tipo, c.periodo]), [["inscripcion", "Prueba 1"]]);
  assert.equal((await cargosDe(otro.id)).length, 0, "no adelanta la mensualidad de los demás");
  await e.generarMensualidades(periodo, 5);
  assert.equal((await cargosDe(ana.id)).length, 1);
  await e.generarMensualidades(futuro, 5);
  assert.deepEqual((await cargosDe(ana.id)).map((c) => c.periodo), ["Prueba 1", futuro]);
  paso("inicio futuro: cobra la inscripción y la primera mensualidad llega en el mes de inicio");

  // Cuenta y enlace de clave
  const cuenta = async (id: number) => (await db().select().from(usuarios).where(eq(usuarios.id, id)))[0];
  const marta = await cuenta(a.representanteId!);
  assert.deepEqual([marta.correo, marta.rol, marta.claveHash], ["marta@escuela.prueba", "representante", e.SIN_CLAVE]);
  const aviso = await e.avisoInscripcion(ana.id, "https://ejemplo.prueba");
  const token = aviso.texto.match(/\/ingresar\/crear-clave#([a-f0-9]{64})/)![1];
  assert.match(aviso.texto, /Ana María/);
  assert.match(aviso.texto, /\$20/);
  const guardados = await db().select().from(schema.tokensClave).where(eq(schema.tokensClave.usuarioId, marta.id));
  assert.ok(guardados.every((t) => !t.tokenHash.includes(token)), "solo se guarda el hash");
  assert.ok(guardados[0].venceEl.getTime() - Date.now() > 6.9 * 86400_000);
  const segundo = (await e.avisoInscripcion(ana.id, "https://ejemplo.prueba")).texto.match(/#([a-f0-9]{64})/)![1];
  await falla(e.crearClaveConEnlace(token, "corta"), /8 caracteres/);
  await e.crearClaveConEnlace(token, "una-clave-larga");
  await falla(e.crearClaveConEnlace(token, "otra-clave-larga"), /ya se usó/);
  await falla(e.crearClaveConEnlace(segundo, "otra-clave-larga"), /ya se usó/);
  assert.doesNotMatch((await e.avisoInscripcion(ana.id, "https://ejemplo.prueba")).texto, /crear-clave/);
  // El hermano usa la misma cuenta.
  await e.aprobarInscripcion(jose.id, 5, nivelId);
  assert.equal((await db().select().from(estudiantes).where(eq(estudiantes.id, jose.id)))[0].representanteId, marta.id);
  // Un enlace vencido no sirve.
  await e.aprobarInscripcion(pablo.id, 5, nivelId);
  const viejo = (await e.avisoInscripcion(pablo.id, "https://ejemplo.prueba")).texto.match(/#([a-f0-9]{64})/)![1];
  await db().execute(sql`UPDATE tokens_clave SET vence_el = now() - interval '1 minute' WHERE usado_el IS NULL`);
  await falla(e.crearClaveConEnlace(viejo, "una-clave-larga"), /venció/);
  paso("al aprobar nace una sola cuenta por correo; el enlace de clave sirve una vez, vence, y con clave ya no se genera");

  await db().update(estudiantes).set({ repCorreo: "adm@escuela.prueba" }).where(eq(estudiantes.id, sofia.id));
  await falla(e.aprobarInscripcion(sofia.id, 5, nivelId), /alguien del equipo/);
  assert.equal((await db().select().from(estudiantes).where(eq(estudiantes.id, sofia.id)))[0].estado, "solicitud");
  assert.equal((await cargosDe(sofia.id)).length, 0);
  paso("un correo del equipo no se aprueba a medias");

  // Inicio ya pasado
  await e.guardarInscripciones({ abierto: false, periodo: "Prueba 1", mesInicio: `${anio - 1}-01` });
  await db().update(estudiantes).set({ repCorreo: "marta@escuela.prueba" }).where(eq(estudiantes.id, sofia.id));
  await e.aprobarInscripcion(sofia.id, 5, nivelId);
  [a] = await db().select().from(estudiantes).where(eq(estudiantes.id, sofia.id));
  assert.equal(a.fechaIngreso, e.hoy());
  assert.deepEqual((await cargosDe(sofia.id)).map((c) => c.periodo), ["Prueba 1", periodo]);
  paso("inicio ya pasado: cobra la inscripción y la mensualidad del mes");

  // Renovación
  await e.guardarInscripciones({ abierto: false, periodo: "Prueba 2", mesInicio: futuro });
  const antes = await cargosDe(sofia.id);
  const veces = await Promise.allSettled(Array.from({ length: 4 }, () => e.renovarEstudiante(sofia.id, nivelId, 5)));
  assert.equal(veces.filter((r) => r.status === "fulfilled").length, 1);
  await falla(e.renovarEstudiante(sofia.id, nivelId, 5), /ya está inscrito/);
  const despues = await cargosDe(sofia.id);
  assert.deepEqual(despues.slice(0, antes.length), antes, "no toca lo anterior");
  assert.deepEqual(despues.slice(antes.length).map((c) => [c.tipo, c.periodo]), [["inscripcion", "Prueba 2"]]);
  await db().update(estudiantes).set({ estado: "retirado", fechaIngreso: "2020-01-15" }).where(eq(estudiantes.id, otro.id));
  await e.renovarEstudiante(otro.id, nivelId, 5);
  [a] = await db().select().from(estudiantes).where(eq(estudiantes.id, otro.id));
  assert.deepEqual([a.estado, a.fechaIngreso, a.periodoInscripcion], ["activo", `${futuro}-01`, "Prueba 2"]);
  assert.deepEqual((await cargosDe(otro.id)).filter((c) => c.periodo === periodo).length, 1);
  paso("renovar crea un solo cargo del período; el retirado regresa y paga desde el mes de inicio");
}

async function main() {
  await db().execute(sql`TRUNCATE cargos, reportes_pago, estudiantes RESTART IDENTITY CASCADE`);
  await db().execute(sql`DELETE FROM usuarios WHERE correo LIKE '%@escuela.prueba'`);
  await db().execute(sql`DELETE FROM niveles WHERE slug = 'nivel-prueba'`);
  await db().execute(sql`ALTER SEQUENCE recibos_seq RESTART WITH 1`);
  await db().execute(sql`DELETE FROM configuracion WHERE clave = 'inscripciones'`);
  const [nivel] = await db().insert(niveles).values({ slug: "nivel-prueba", nombre: "Prueba", montoInscripcion: "20", montoMensualidad: "30" }).returning();
  const crearUsuario = async (nombre: string, rol: string) => (await db().insert(usuarios).values({ nombre, correo: `${nombre}@escuela.prueba`, claveHash: "x", rol }).returning())[0].id;
  const [ana, luis, admin] = [await crearUsuario("ana", "representante"), await crearUsuario("luis", "representante"), await crearUsuario("adm", "admin")];
  const alumno = async (nombres: string, rep: number | null, extra: Partial<typeof estudiantes.$inferInsert> = {}) =>
    (await db().insert(estudiantes).values({ nombres, apellidos: "Prueba", nivelId: nivel.id, representanteId: rep, ...extra }).returning())[0];
  const cargosDe = (id: number) => db().select().from(cargos).where(eq(cargos.estudianteId, id)).orderBy(cargos.id);
  const periodo = e.periodoActual();

  // Inscripción
  const a1 = await alumno("Hija de Ana", ana);
  await e.aprobarInscripcion(a1.id, 5);
  let cs = await cargosDe(a1.id);
  assert.deepEqual(cs.map((c) => [c.tipo, Number(c.montoUsd)]), [["inscripcion", 20], ["mensualidad", 30]]);
  assert.equal(cs[1].venceEl, e.venceMensualidad(periodo, 5));
  assert.notEqual(e.estadoCargo(cs[1]), "en_mora", "quien entra a mitad de mes no nace en mora");
  await falla(e.aprobarInscripcion(a1.id, 5), /ya fue atendida/);
  paso("aprobar una solicitud genera la inscripción y la primera mensualidad, una sola vez");

  // Mensualidades: idempotentes, con beca, solo activos
  const a2 = await alumno("Hijo becado", ana, { estado: "activo", becaPct: 50 });
  const a3 = await alumno("Retirado", luis, { estado: "retirado" });
  const a4 = await alumno("Beca total", luis, { estado: "activo", becaPct: 100 });
  const a5 = await alumno("Hijo de Luis", luis, { estado: "activo" });
  assert.equal(await e.generarMensualidades(periodo, 5), 2);
  assert.equal(await e.generarMensualidades(periodo, 5), 0);
  await Promise.all(Array.from({ length: 5 }, () => e.generarMensualidades(periodo, 5)));
  assert.equal(Number((await cargosDe(a2.id))[0].montoUsd), 15);
  assert.equal((await cargosDe(a3.id)).length + (await cargosDe(a4.id)).length, 0);
  assert.equal((await db().select().from(cargos).where(eq(cargos.tipo, "mensualidad"))).length, 3);
  paso("mensualidades automáticas: no se duplican, aplican la beca y solo cubren a los activos");

  // Pago del representante
  cs = await cargosDe(a1.id);
  const deLuis = (await cargosDe(a5.id))[0];
  await falla(e.reportarPagoEscuela(pm(ana, [cs[0].id, deLuis.id])), /Solo puedes pagar los cargos de tus estudiantes/);
  await falla(e.reportarPagoEscuela({ ...pm(ana, [cs[0].id]), metodo: "efectivo" }), /Elige un método/);
  await falla(e.reportarPagoEscuela({ ...pm(ana, [cs[0].id]), referencia: "12" }), /referencia/);
  const r1 = await e.reportarPagoEscuela(pm(ana, [cs[0].id, cs[1].id]));
  let [rep] = await db().select().from(reportesPago).where(eq(reportesPago.id, r1));
  assert.deepEqual([Number(rep.montoUsd), Number(rep.montoBs), rep.estado, rep.numeroRecibo], [50, 45000, "reportado", null]);
  assert.deepEqual((await cargosDe(a1.id)).map((c) => c.estado), ["por_confirmar", "por_confirmar"]);
  await falla(e.reportarPagoEscuela(pm(ana, [cs[0].id])), /ya fue pagado o reportado/);
  await falla(e.reportarPagoEscuela({ ...pm(luis, [deLuis.id]), referencia: rep.referencia }), /ya fue reportada/);
  paso("un representante solo paga lo suyo; un cargo no se reporta dos veces ni se repite una referencia");

  // Confirmar → recibo correlativo; rechazar → vuelve a pendiente
  await e.confirmarReporte(r1, admin);
  [rep] = await db().select().from(reportesPago).where(eq(reportesPago.id, r1));
  assert.deepEqual([rep.estado, rep.numeroRecibo], ["confirmado", 1]);
  assert.deepEqual((await cargosDe(a1.id)).map((c) => c.estado), ["pagado", "pagado"]);
  await falla(e.confirmarReporte(r1, admin), /ya fue atendido/);
  const r2 = await e.reportarPagoEscuela(pm(luis, [deLuis.id]));
  await e.rechazarReporte(r2, admin, "No llegó");
  assert.deepEqual([(await cargosDe(a5.id))[0].estado, (await cargosDe(a5.id))[0].reporteId], ["pendiente", null]);
  const r3 = await e.reportarPagoEscuela({ usuarioId: admin, cargoIds: [deLuis.id], metodo: "efectivo", referencia: "", capturaUrl: null, tasa: 900, esEquipo: true });
  [rep] = await db().select().from(reportesPago).where(eq(reportesPago.id, r3));
  assert.deepEqual([rep.estado, rep.numeroRecibo, (await cargosDe(a5.id))[0].estado], ["confirmado", 2, "pagado"]);
  paso("confirmar emite recibo numerado de corrido; rechazar devuelve el cargo; el efectivo en la escuela queda pagado al instante");

  // Mora y anulación
  const [viejo] = await db().insert(cargos).values({ estudianteId: a2.id, tipo: "otro", concepto: "Vestuario", montoUsd: "12", venceEl: "2020-01-01" }).returning();
  assert.equal(e.estadoCargo(viejo), "en_mora");
  assert.equal(e.estadoCargo({ estado: "pendiente", venceEl: "2999-01-01" }), "pendiente");
  assert.ok((await e.cargosPorAvisar()).enMora.some((x) => x.c.id === viejo.id));
  await e.anularCargo(viejo.id);
  await falla(e.anularCargo(cs[0].id), /Solo se puede anular un cargo pendiente/);
  paso("un cargo vencido sin pagar está en mora; solo se anulan cargos pendientes");

  // Borrar estudiantes
  const a6 = await alumno("Hermano", ana, { estado: "activo" });
  await e.generarMensualidades(periodo, 5);
  const mensDe = async (id: number) => (await cargosDe(id)).find((c) => c.tipo === "mensualidad" && c.estado === "pendiente")!;
  const compartido = await e.reportarPagoEscuela(pm(ana, [(await mensDe(a2.id)).id, (await mensDe(a6.id)).id]));
  let r = (await e.resumenBorrado(a1.id))!;
  assert.deepEqual([r.cargosPagados, r.pagosPropios, r.montoPropio, r.recibos, r.pagosCompartidos, r.cuenta?.otrosEstudiantes], [2, 1, 50, [1], 0, 2]);
  await e.eliminarEstudiante(a1.id, true);
  assert.equal((await db().select().from(reportesPago).where(eq(reportesPago.id, r1))).length, 0, "su pago propio se borra");
  assert.equal((await db().select().from(usuarios).where(eq(usuarios.id, ana))).length, 1, "la cuenta se conserva: tiene otros estudiantes");
  r = (await e.resumenBorrado(a2.id))!;
  assert.equal(r.pagosCompartidos, 1);
  await e.eliminarEstudiante(a2.id, true);
  assert.equal((await db().select().from(reportesPago).where(eq(reportesPago.id, compartido))).length, 1, "el pago compartido con el hermano se conserva");
  assert.equal((await cargosDe(a2.id)).length, 0);
  await e.eliminarEstudiante(a6.id, true);
  assert.equal((await db().select().from(reportesPago).where(eq(reportesPago.id, compartido))).length, 0, "con el último hermano, el pago se va");
  assert.equal((await db().select().from(usuarios).where(eq(usuarios.id, ana))).length, 0, "sin estudiantes, la cuenta se borra");
  paso("borrar un estudiante quita sus cargos y pagos propios, conserva los compartidos con hermanos y la cuenta si aún tiene estudiantes");

  await inscripciones(nivel.id, periodo, cargosDe);

  await db().execute(sql`TRUNCATE cargos, reportes_pago, estudiantes RESTART IDENTITY CASCADE`);
  await db().execute(sql`DELETE FROM usuarios WHERE correo LIKE '%@escuela.prueba'`);
  await db().execute(sql`DELETE FROM niveles WHERE slug = 'nivel-prueba'`);
  await db().execute(sql`ALTER SEQUENCE recibos_seq RESTART WITH 1`);
  await db().execute(sql`DELETE FROM configuracion WHERE clave = 'inscripciones'`);
  console.log("Todas las pruebas de la escuela pasaron.");
  process.exit(0);
}
main().catch((x) => { console.error("FALLÓ:", x); process.exit(1); });
