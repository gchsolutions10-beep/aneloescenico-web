// Pruebas de las reglas de la escuela contra una base de datos real.
// Uso: npm run prueba   (borra los datos de estudiantes y cargos de esa base)
// Nunca contra producción.
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { db, schema } from "@/db";
import * as e from "@/lib/escuela";
import { listaEstudiantes, movimientos } from "@/lib/reportes";
import { edadEn, nombreMes, sugerirNivel, sumarMeses } from "@/lib/util";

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

/** Plazo de la inscripción, primera mensualidad elegida y pagos en partes. */
async function cobros(nivelId: number, admin: number, crearUsuario: (n: string, rol: string) => Promise<number>) {
  const limpiar = async () => {
    await db().execute(sql`TRUNCATE abonos, cargos, reportes_pago, estudiantes RESTART IDENTITY CASCADE`);
    await db().execute(sql`DELETE FROM configuracion WHERE clave = 'inscripciones'`);
  };
  await limpiar();
  const rosa = await crearUsuario("rosa", "representante");
  const otra = await crearUsuario("otra", "representante");
  const actual = e.periodoActual();
  const mes = (n: number) => sumarMeses(actual, n);
  const mas = (dias: number) => new Date(Date.parse(`${e.hoy()}T12:00:00Z`) + dias * 86400_000).toISOString().slice(0, 10);
  const uno = async (id: number) => (await e.cargosConSaldo().where(eq(cargos.id, id)))[0];
  const de = (id: number) => e.cargosConSaldo().where(eq(cargos.estudianteId, id)).orderBy(cargos.id);
  const alumnoDe = async (id: number) => (await db().select().from(estudiantes).where(eq(estudiantes.id, id)))[0];
  const nuevo = async (nombres: string, rep: number | null, extra: Partial<typeof estudiantes.$inferInsert> = {}) =>
    (await db().insert(estudiantes).values({ nombres, apellidos: "Cobro", nivelId, representanteId: rep, ...extra }).returning())[0];
  const reporte = async (id: number) => (await db().select().from(reportesPago).where(eq(reportesPago.id, id)))[0];
  const cargo = async (estudianteId: number, montoUsd: string, concepto = "Mensualidad", venceEl = "2020-01-05") =>
    (await db().insert(cargos).values({ estudianteId, tipo: "otro", concepto, montoUsd, venceEl }).returning())[0].id;
  const cobrar = (estudianteId: number, recibido: string, lineas: e.Linea[]) =>
    e.cobrarPago({ usuarioId: admin, estudianteId, metodo: "efectivo", referencia: "", tasa: 100, diaVencimiento: 5, reparto: { recibido, lineas } });
  const recibidoTotal = async () => (await movimientos("2000-01-01", "2999-12-31")).filter((m) => m.origen === "Escuela").reduce((s, m) => s + Number(m.usd), 0);
  const abonadoTotal = async () => Number((await db().execute<{ t: string }>(sql`SELECT coalesce(sum(monto_usd), 0) AS t FROM abonos`)).rows[0].t);

  // ---- Plazo de la inscripción
  assert.equal((await e.leerInscripciones()).diasPago, 7);
  await db().insert(schema.configuracion).values({ clave: "inscripciones", valor: { abierto: false, periodo: "P1", mesInicio: "" } });
  assert.equal((await e.leerInscripciones()).diasPago, 7, "una configuración antigua sin el campo vale 7");
  const inscripcionDe = async (id: number) => (await de(id)).find((c) => c.tipo === "inscripcion")!;
  const p1 = await nuevo("Plazo siete", null);
  await e.aprobarInscripcion(p1.id, 5);
  assert.equal((await inscripcionDe(p1.id)).venceEl, mas(7));
  await e.guardarInscripciones({ abierto: false, periodo: "P1", mesInicio: mes(2), diasPago: 0 });
  const p0 = await nuevo("Plazo cero", null);
  await e.aprobarInscripcion(p0.id, 5);
  assert.equal((await inscripcionDe(p0.id)).venceEl, e.hoy());
  assert.equal(e.estadoCargo(await inscripcionDe(p0.id)), "pendiente");
  await e.guardarInscripciones({ abierto: false, periodo: "P1", mesInicio: mes(2), diasPago: 15 });
  assert.deepEqual(await e.leerInscripciones(), { abierto: false, periodo: "P1", mesInicio: mes(2), diasPago: 15 });
  await e.guardarInscripciones({ abierto: true, periodo: "P2", mesInicio: mes(2) });
  assert.equal((await e.leerInscripciones()).diasPago, 15, "guardar otra cosa conserva los días");
  await e.renovarEstudiante(p1.id, nivelId, 5);
  assert.deepEqual((await de(p1.id)).filter((c) => c.tipo === "inscripcion").map((c) => c.venceEl), [mas(7), mas(15)], "no cambia los cargos ya creados");
  for (const diasPago of [-1, 61, 1.5, Number.NaN]) await falla(e.guardarInscripciones({ abierto: false, periodo: "P2", mesInicio: "", diasPago }), /0 a 60/);
  paso("plazo de la inscripción: 7 por defecto, 0 vence el mismo día, se aplica al aprobar y renovar y no cambia lo ya creado");

  // ---- Primera mensualidad elegida (mes de inicio general: dos meses adelante)
  const mensualidades = async (id: number) => (await de(id)).filter((c) => c.tipo === "mensualidad").map((c) => c.periodo).sort();
  const sugerida = await nuevo("Sugerida", null);
  await e.aprobarInscripcion(sugerida.id, 5);
  assert.equal((await alumnoDe(sugerida.id)).fechaIngreso, `${mes(2)}-01`);
  const tarde = await nuevo("Entra despues", null, { repNombre: "Rosa", repTelefono: "04121234567" });
  await falla(e.aprobarInscripcion(tarde.id, 5, nivelId, mes(-1)), /primera mensualidad/);
  await falla(e.aprobarInscripcion(tarde.id, 5, nivelId, mes(12)), /primera mensualidad/);
  assert.equal((await alumnoDe(tarde.id)).estado, "solicitud");
  await e.aprobarInscripcion(tarde.id, 5, nivelId, mes(3));
  assert.equal((await alumnoDe(tarde.id)).fechaIngreso, `${mes(3)}-01`);
  await e.generarMensualidades(mes(2), 5);
  assert.deepEqual(await mensualidades(tarde.id), []);
  await e.generarMensualidades(mes(3), 5);
  assert.deepEqual(await mensualidades(tarde.id), [mes(3)]);
  assert.match((await e.avisoInscripcion(tarde.id, "https://ejemplo.prueba")).texto, new RegExp(`primera mensualidad es la de \\*${nombreMes(mes(3))}`));
  // En persona (sin grupo elegido aparte) y empezando este mes aunque las clases sean después.
  const ya = await nuevo("En persona", null);
  await e.aprobarInscripcion(ya.id, 5, undefined, actual);
  assert.deepEqual([(await alumnoDe(ya.id)).fechaIngreso, await mensualidades(ya.id)], [e.hoy(), [actual]]);
  assert.match((await e.avisoInscripcion(ya.id, "https://ejemplo.prueba")).texto, new RegExp(`primera mensualidad es la de \\*${nombreMes(actual)}`));
  // Renovación: sin cambios, mes futuro y mes actual.
  await db().execute(sql`TRUNCATE abonos, cargos, reportes_pago, estudiantes RESTART IDENTITY CASCADE`);
  const antiguo = async (nombres: string, estado = "activo") => nuevo(nombres, null, { estado, fechaIngreso: "2020-01-15" });
  const [igual, despues, vuelve] = [await antiguo("Sin cambios"), await antiguo("Desde despues"), await antiguo("Regresa", "retirado")];
  await e.renovarEstudiante(igual.id, nivelId, 5, "");
  assert.deepEqual([(await alumnoDe(igual.id)).fechaIngreso, await mensualidades(igual.id)], ["2020-01-15", []]);
  await e.renovarEstudiante(despues.id, nivelId, 5, mes(4));
  assert.equal((await alumnoDe(despues.id)).fechaIngreso, `${mes(4)}-01`);
  await e.generarMensualidades(actual, 5);
  await e.generarMensualidades(mes(3), 5);
  assert.deepEqual(await mensualidades(despues.id), [], "nada antes del mes elegido");
  await e.generarMensualidades(mes(4), 5);
  assert.deepEqual(await mensualidades(despues.id), [mes(4)]);
  await e.renovarEstudiante(vuelve.id, nivelId, 5, actual);
  assert.deepEqual([(await alumnoDe(vuelve.id)).fechaIngreso, await mensualidades(vuelve.id)], ["2020-01-15", [actual]]);
  await db().update(estudiantes).set({ periodoInscripcion: "", fechaIngreso: `${mes(5)}-01` }).where(eq(estudiantes.id, despues.id));
  await db().delete(cargos).where(and(eq(cargos.estudianteId, despues.id), eq(cargos.tipo, "inscripcion")));
  await e.renovarEstudiante(despues.id, nivelId, 5, actual);
  assert.deepEqual([(await alumnoDe(despues.id)).fechaIngreso, (await mensualidades(despues.id)).includes(actual)], [e.hoy(), true]);
  paso("la primera mensualidad se elige al aprobar, en persona y al renovar; el aviso dice ese mes");

  // ---- $10 de $15: dejar pendiente y completar después
  await limpiar();
  const ana = await nuevo("Ana", rosa, { estado: "activo", becaPct: 50 });
  const beto = await nuevo("Beto", rosa, { estado: "activo", becaPct: 50 });
  const ajena = await nuevo("Ajena", otra, { estado: "activo" });
  const c1 = await cargo(ana.id, "15", "Mensualidad enero");
  const r1 = await cobrar(ana.id, "10", [{ cargoId: c1, montoUsd: "10" }]);
  let c = await uno(c1);
  assert.deepEqual([c.estado, Number(c.montoUsd), Number(c.abonado), Number(c.saldo), e.estadoCargo(c), c.reporteId], ["pendiente", 15, 10, 5, "en_mora", null]);
  let r = await reporte(r1);
  assert.deepEqual([Number(r.montoUsd), Number(r.montoBs), r.detalle[0].monto, r.detalle[0].abono, r.detalle[0].queda], [10, 1000, 10, true, 5]);
  assert.equal(Number((await listaEstudiantes()).find((x) => x.nombres === "Ana")!.debe), 5);
  assert.equal(Number((await e.cargosPorAvisar()).enMora.find((x) => x.c.id === c1)!.saldo), 5);
  await falla(e.anularCargo(c1), /ya tiene dinero abonado/);
  const r2 = await cobrar(ana.id, "5", [{ cargoId: c1, montoUsd: "5" }]);
  c = await uno(c1);
  assert.deepEqual([c.estado, Number(c.saldo), Number(c.abonado), c.reporteId], ["pagado", 0, 15, r2]);
  r = await reporte(r2);
  assert.deepEqual([r.detalle[0].abono, r.detalle[0].queda, r.numeroRecibo! > (await reporte(r1)).numeroRecibo!], [true, undefined, true]);
  assert.deepEqual((await e.abonosDe([c1])).map((a) => [a.reporteId, Number(a.monto)]), [[r1, 10], [r2, 5]]);
  paso("$10 de $15 dejando pendiente: queda en mora por $5 y se completa con un segundo recibo");

  // ---- $10 de $15 perdonando $5, y quitar el perdón
  const c2 = await cargo(ana.id, "15", "Mensualidad febrero");
  const antes = await recibidoTotal();
  const r3 = await cobrar(ana.id, "10", [{ cargoId: c2, montoUsd: "10", perdonar: true, nota: "Situación familiar" }]);
  c = await uno(c2);
  assert.deepEqual([c.estado, Number(c.montoUsd), Number(c.perdonadoUsd), Number(c.saldo), c.perdonNota, c.perdonadoPor], ["pagado", 15, 5, 0, "Situación familiar", admin]);
  r = await reporte(r3);
  assert.deepEqual([Number(r.montoUsd), r.detalle[0].descuento, r.detalle[0].queda], [10, 5, undefined]);
  assert.doesNotMatch(JSON.stringify(r.detalle), /familiar/, "el motivo no llega al recibo");
  assert.equal(await recibidoTotal() - antes, 10, "lo perdonado no es dinero cobrado");
  assert.equal(await abonadoTotal(), 25);
  await e.quitarPerdon(c2);
  c = await uno(c2);
  assert.deepEqual([c.estado, Number(c.perdonadoUsd), Number(c.saldo), c.perdonNota, c.perdonadoPor], ["pendiente", 0, 5, "", null]);
  await falla(e.quitarPerdon(c2), /nada perdonado/);
  await e.perdonarCargo(c2, admin, "");
  assert.deepEqual([(await uno(c2)).estado, Number((await uno(c2)).perdonadoUsd)], ["pagado", 5]);
  const c3 = await cargo(ana.id, "15", "Sin pagar");
  await e.perdonarCargo(c3, admin, "Beca puntual");
  assert.deepEqual([(await uno(c3)).estado, Number((await uno(c3)).perdonadoUsd), (await e.abonosDe([c3])).length], ["pagado", 15, 0]);
  await falla(e.perdonarCargo(c3, admin, ""), /pendiente/);
  await e.quitarPerdon(c3);
  assert.deepEqual([(await uno(c3)).estado, Number((await uno(c3)).saldo)], ["pendiente", 15]);
  await e.anularCargo(c3);
  assert.equal(await recibidoTotal(), 25);
  paso("perdonar (con o sin pago) no cuenta como dinero; quitar el perdón devuelve el saldo");

  // ---- Repartir entre meses y hermanos, y rechazos
  const m1 = await cargo(ana.id, "15", "Marzo"), m2 = await cargo(ana.id, "15", "Abril"), h1 = await cargo(beto.id, "15", "Marzo"), x1 = await cargo(ajena.id, "30", "Ajeno");
  const reportesAntes = (await db().select().from(reportesPago)).length;
  await falla(cobrar(ana.id, "20", [{ cargoId: m1, montoUsd: "15" }]), /Sobran \$5/);
  await falla(cobrar(ana.id, "10", [{ cargoId: m1, montoUsd: "15" }]), /más de lo recibido/);
  await falla(cobrar(ana.id, "20", [{ cargoId: m1, montoUsd: "20" }]), /faltan \$15/);
  await falla(cobrar(ana.id, "0", [{ cargoId: m1, montoUsd: "0" }]), /cuánto dinero/);
  for (const malo of ["-5", "abc", "1.234", "", "1e3"]) await falla(cobrar(ana.id, malo, [{ cargoId: m1, montoUsd: "5" }]), /montos/);
  await falla(cobrar(ana.id, "5", [{ cargoId: m1, montoUsd: "-5" }]), /montos/);
  await falla(cobrar(ana.id, "10", [{ cargoId: m1, montoUsd: "5" }, { cargoId: m1, montoUsd: "5" }]), /repetido/);
  await falla(cobrar(ana.id, "30", [{ cargoId: x1, montoUsd: "30" }]), /no es de esta familia/);
  await falla(cobrar(ana.id, "30", [{ estudianteId: ajena.id, periodo: mes(1), montoUsd: "30" }]), /no es de esta familia/);
  await falla(cobrar(ana.id, "5", [{ cargoId: c1, montoUsd: "5" }]), /ya fue pagado/);
  assert.equal((await db().select().from(reportesPago)).length, reportesAntes, "un rechazo no deja nada a medias");
  const r4 = await cobrar(ana.id, "35", [{ cargoId: m1, montoUsd: "15" }, { cargoId: m2, montoUsd: "5" }, { cargoId: h1, montoUsd: "15" }]);
  assert.deepEqual([(await uno(m1)).estado, Number((await uno(m2)).saldo), (await uno(h1)).estado], ["pagado", 10, "pagado"]);
  assert.equal((await reporte(r4)).detalle.length, 3);
  paso("un pago se reparte entre meses y hermanos; el sobrante y los montos inválidos se rechazan enteros");

  // ---- Adelantar un mes
  const opciones = await e.opcionesDeAdelanto([ana.id, beto.id]);
  assert.deepEqual(opciones.map((o) => [o.estudianteId, o.centavos, o.meses.length, o.meses[0].periodo]), [[ana.id, 1500, 12, mes(1)], [beto.id, 1500, 12, mes(1)]]);
  await falla(cobrar(ana.id, "15", [{ estudianteId: ana.id, periodo: actual, montoUsd: "15" }]), /12 meses siguientes/);
  await falla(cobrar(ana.id, "15", [{ estudianteId: ana.id, periodo: mes(13), montoUsd: "15" }]), /12 meses siguientes/);
  await cobrar(ana.id, "10", [{ estudianteId: ana.id, periodo: mes(2), montoUsd: "10" }]);
  const adelantada = async () => (await de(ana.id)).filter((x) => x.periodo === mes(2));
  assert.deepEqual((await adelantada()).map((x) => [x.tipo, Number(x.montoUsd), Number(x.saldo), x.estado]), [["mensualidad", 15, 5, "pendiente"]]);
  await e.generarMensualidades(mes(2), 5);
  assert.equal((await adelantada()).length, 1, "el cron no la repite");
  await falla(cobrar(ana.id, "5", [{ estudianteId: ana.id, periodo: mes(2), montoUsd: "5" }]), /ya existe/);
  assert.equal((await e.opcionesDeAdelanto([ana.id]))[0].meses.some((x) => x.periodo === mes(2)), false);
  const anulada = (await de(beto.id)).find((x) => x.periodo === mes(2))!;
  await e.anularCargo(anulada.id);
  await cobrar(ana.id, "15", [{ estudianteId: beto.id, periodo: mes(2), montoUsd: "15" }]);
  assert.deepEqual([(await uno(anulada.id)).estado, (await de(beto.id)).filter((x) => x.periodo === mes(2)).length], ["pagado", 1]);
  paso("adelantar un mes crea solo el de ese alumno, con su beca, y no se duplica");

  // ---- Dos cobros a la vez
  const s1 = await cargo(ana.id, "15", "Simultaneo");
  let veces = await Promise.allSettled(Array.from({ length: 4 }, () => cobrar(ana.id, "10", [{ cargoId: s1, montoUsd: "10" }])));
  assert.equal(veces.filter((v) => v.status === "fulfilled").length, 1);
  assert.ok(veces.every((v) => v.status === "fulfilled" || v.reason instanceof e.ErrorEscuela));
  assert.equal(Number((await uno(s1)).saldo), 5);
  veces = await Promise.allSettled([1, 2].map(() => cobrar(ana.id, "15", [{ estudianteId: ana.id, periodo: mes(6), montoUsd: "15" }])));
  assert.equal(veces.filter((v) => v.status === "fulfilled").length, 1);
  veces = await Promise.allSettled<unknown>([cobrar(ana.id, "5", [{ cargoId: s1, montoUsd: "5" }]), e.perdonarCargo(s1, admin, "")]) as typeof veces;
  assert.equal(veces.filter((v) => v.status === "fulfilled").length, 1);
  assert.equal(Number((await uno(s1)).abonado) + Number((await uno(s1)).perdonadoUsd), 15);
  paso("dos cobros a la vez nunca pasan del saldo");

  // ---- Reportar menos, confirmar y mover
  await falla(e.reportarPagoEscuela({ ...pm(rosa, [m2]), montoUsd: "11" }), /suma \$10/);
  await falla(e.reportarPagoEscuela({ ...pm(rosa, [m2]), montoUsd: "0" }), /cuánto pagaste/);
  const a1 = await cargo(ana.id, "15", "Mayo"), a2 = await cargo(ana.id, "15", "Junio", "2021-01-05");
  const q1 = await e.reportarPagoEscuela({ ...pm(rosa, [a1, a2]), montoUsd: "20" });
  assert.deepEqual([Number((await reporte(q1)).montoUsd), (await uno(a1)).estado, (await e.abonosDe([a1, a2])).length], [20, "por_confirmar", 0]);
  await falla(e.anularCargo(a1), /pendiente/);
  await falla(e.perdonarCargo(a1, admin, ""), /pendiente/);
  await e.confirmarReporte(q1, admin);
  assert.deepEqual([(await uno(a1)).estado, (await uno(a2)).estado, Number((await uno(a2)).saldo)], ["pagado", "pendiente", 10]);
  assert.equal((await reporte(q1)).montoReportadoUsd, null);
  // Confirmar un reporte por menos de lo dicho y pasarlo a otro cargo del hermano.
  const h2 = await cargo(beto.id, "15", "Julio");
  const q2 = await e.reportarPagoEscuela(pm(rosa, [a2]));
  await falla(e.confirmarReporte(q2, admin, { recibido: "8", lineas: [{ cargoId: x1, montoUsd: "8" }], diaVencimiento: 5 }), /familia/);
  await falla(e.confirmarReporte(q2, admin, { recibido: "8", lineas: [{ cargoId: h2, montoUsd: "7" }], diaVencimiento: 5 }), /Sobran \$1/);
  assert.equal((await uno(a2)).estado, "por_confirmar");
  await e.confirmarReporte(q2, admin, { recibido: "8", lineas: [{ cargoId: h2, montoUsd: "8" }], diaVencimiento: 5 });
  r = await reporte(q2);
  assert.deepEqual([Number(r.montoUsd), Number(r.montoReportadoUsd), Number(r.montoBs), r.estado], [8, 10, 7200, "confirmado"]);
  assert.deepEqual([(await uno(a2)).estado, (await uno(a2)).reporteId, Number((await uno(a2)).saldo), Number((await uno(h2)).saldo)], ["pendiente", null, 10, 7]);
  await falla(e.confirmarReporte(q2, admin), /ya fue atendido/);
  // Rechazar un reporte sobre un cargo que ya tenía un abono no toca ese abono.
  const q3 = await e.reportarPagoEscuela(pm(rosa, [a2]));
  assert.equal(r.estado, "confirmado");
  assert.equal(Number((await reporte(q3)).montoUsd), 10);
  await e.rechazarReporte(q3, admin, "No llegó");
  assert.deepEqual([(await uno(a2)).estado, Number((await uno(a2)).abonado), Number((await uno(a2)).saldo)], ["pendiente", 5, 10]);
  assert.equal(await recibidoTotal(), await abonadoTotal(), "cobrado = abonos confirmados");
  paso("reportar menos, confirmar, moverlo a otro cargo y rechazar sin perder abonos anteriores");

  // ---- Un pago de la versión anterior confirmado durante la publicación
  const v1 = await cargo(ana.id, "12", "Viejo");
  const [vr] = await db().insert(reportesPago).values({ usuarioId: rosa, metodo: "efectivo", montoUsd: "12", estado: "confirmado", numeroRecibo: 9000, confirmadoEl: new Date(), detalle: [] }).returning();
  await db().update(cargos).set({ estado: "pagado", reporteId: vr.id }).where(eq(cargos.id, v1));
  await e.completarAbonos();
  await e.completarAbonos();
  assert.deepEqual((await e.abonosDe([v1])).map((x) => Number(x.monto)), [12]);
  paso("un cargo pagado sin abono se completa una sola vez");

  // ---- Borrar estudiantes con pagos compartidos (también cuando el único vínculo es un abono)
  await db().execute(sql`TRUNCATE abonos, cargos, reportes_pago, estudiantes RESTART IDENTITY CASCADE`);
  const u = await nuevo("Uno", rosa, { estado: "activo" }), d = await nuevo("Dos", rosa, { estado: "activo" });
  const cu = await cargo(u.id, "15"), cd = await cargo(d.id, "15");
  const comp = await cobrar(u.id, "20", [{ cargoId: cu, montoUsd: "10" }, { cargoId: cd, montoUsd: "10" }]);
  const resumen = (await e.resumenBorrado(u.id))!;
  assert.deepEqual([resumen.pagosPropios, resumen.pagosCompartidos, resumen.recibos], [0, 1, []]);
  await e.eliminarEstudiante(u.id, true);
  assert.ok(await reporte(comp), "el pago compartido se conserva");
  assert.deepEqual([(await e.abonosDe([cu])).length, (await e.abonosDe([cd])).length], [0, 1]);
  const ultimo = (await e.resumenBorrado(d.id))!;
  assert.deepEqual([ultimo.pagosPropios, ultimo.montoPropio], [1, 20]);
  await e.eliminarEstudiante(d.id, true);
  assert.equal((await db().select().from(reportesPago)).length, 0);
  assert.equal(await abonadoTotal(), 0);
  paso("borrar un estudiante respeta los abonos compartidos con hermanos");
  await limpiar();
}

/** La migración de abonos sobre datos viejos, en una base aparte que se crea y se borra. */
async function migracion() {
  const url = new URL(process.env.DATABASE_URL!);
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname), "solo contra una base local");
  const nombre = "anelo_migracion_prueba";
  await db().execute(sql.raw(`DROP DATABASE IF EXISTS ${nombre}`));
  await db().execute(sql.raw(`CREATE DATABASE ${nombre}`));
  url.pathname = `/${nombre}`;
  const pool = new pg.Pool({ connectionString: url.toString(), max: 1 });
  const carpeta = await mkdtemp(path.join(tmpdir(), "anelo-mig-"));
  try {
    await cp("db/migraciones", carpeta, { recursive: true });
    const diario = JSON.parse(await readFile(path.join(carpeta, "meta/_journal.json"), "utf8"));
    const todas = diario.entries as { tag: string }[];
    const corte = todas.findIndex((x) => x.tag === "0013_abonos");
    assert.ok(corte > 0);
    await writeFile(path.join(carpeta, "meta/_journal.json"), JSON.stringify({ ...diario, entries: todas.slice(0, corte) }));
    await migrate(drizzle(pool), { migrationsFolder: carpeta });
    await pool.query(`INSERT INTO niveles (slug, nombre) VALUES ('n', 'N');
      INSERT INTO estudiantes (nombres, apellidos, estado) VALUES ('Vieja', 'Prueba', 'activo');
      INSERT INTO reportes_pago (metodo, monto_usd, estado, numero_recibo, detalle, confirmado_el) VALUES ('efectivo', 35, 'confirmado', 1, '[]', '2026-01-10T12:00:00Z');
      INSERT INTO reportes_pago (metodo, monto_usd, estado, detalle) VALUES ('pago_movil', 15, 'reportado', '[]');
      INSERT INTO cargos (estudiante_id, tipo, concepto, monto_usd, vence_el, estado, reporte_id) VALUES
        (1, 'otro', 'Pagado', 15, '2026-01-05', 'pagado', 1), (1, 'otro', 'Pagado 2', 20, '2026-01-05', 'pagado', 1),
        (1, 'otro', 'Por confirmar', 15, '2026-01-05', 'por_confirmar', 2), (1, 'otro', 'Pendiente', 15, '2026-01-05', 'pendiente', NULL)`);
    await migrate(drizzle(pool), { migrationsFolder: "db/migraciones" });
    const abonos = (await pool.query("SELECT reporte_id, cargo_id, monto_usd::text AS m, creado_el FROM abonos ORDER BY cargo_id")).rows;
    assert.deepEqual(abonos.map((a) => [a.reporte_id, a.cargo_id, a.m]), [[1, 1, "15.00"], [1, 2, "20.00"]]);
    assert.equal(abonos[0].creado_el.toISOString(), "2026-01-10T12:00:00.000Z");
    const cs = (await pool.query("SELECT monto_usd::text AS m, perdonado_usd::text AS p, estado FROM cargos ORDER BY id")).rows;
    assert.deepEqual(cs.map((c) => [c.m, c.p, c.estado]), [["15.00", "0.00", "pagado"], ["20.00", "0.00", "pagado"], ["15.00", "0.00", "por_confirmar"], ["15.00", "0.00", "pendiente"]]);
  } finally {
    await pool.end();
    await rm(carpeta, { recursive: true, force: true });
    await db().execute(sql.raw(`DROP DATABASE IF EXISTS ${nombre}`));
  }
  paso("la migración crea los abonos de lo ya pagado sin tocar ningún monto");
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
  await cobros(nivel.id, admin, crearUsuario);
  await migracion();

  await db().execute(sql`TRUNCATE cargos, reportes_pago, estudiantes RESTART IDENTITY CASCADE`);
  await db().execute(sql`DELETE FROM usuarios WHERE correo LIKE '%@escuela.prueba'`);
  await db().execute(sql`DELETE FROM niveles WHERE slug = 'nivel-prueba'`);
  await db().execute(sql`ALTER SEQUENCE recibos_seq RESTART WITH 1`);
  await db().execute(sql`DELETE FROM configuracion WHERE clave = 'inscripciones'`);
  console.log("Todas las pruebas de la escuela pasaron.");
  process.exit(0);
}
main().catch((x) => { console.error("FALLÓ:", x); process.exit(1); });
