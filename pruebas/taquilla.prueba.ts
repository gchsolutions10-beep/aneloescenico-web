// Pruebas de las reglas de la taquilla contra una base de datos real.
// Uso: npm run prueba   (requiere DATABASE_URL apuntando a una base de pruebas; borra sus datos de taquilla)
import assert from "node:assert/strict";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { formasAdornos } from "@/lib/adornos";
import { cierrePorFuncion, cierrePorMetodo, llegadas } from "@/lib/cierre";
import * as diseno from "@/lib/diseno-entrada";
import * as puerta from "@/lib/puerta";
import * as cup from "@/lib/cupones";
import * as t from "@/lib/taquilla";
import { limpiarArchivos } from "@/lib/archivos";
import { generarButacas, SALA_184, validarSala } from "@/lib/planos";
import { parsearBcv } from "@/lib/tasa";

const { funciones, butacas, ordenes, bonos, entradas, pagos } = schema;
const comprador = { nombre: "Persona de prueba", telefono: "04120000000", correo: "", capturaUrl: null, bono: "" };
const CFG = { minutos: 15, tasa: 900 };
let ref = 10000;
const pagoMovil = () => ({ ...comprador, metodo: "pago_movil", referencia: String(ref++) });
const estadoDe = async (fId: number, n: number) => (await db().select().from(butacas).where(sql`funcion_id = ${fId} AND numero = ${n}`))[0].estado;
const orden = async (codigo: string) => (await db().select().from(ordenes).where(eq(ordenes.codigo, codigo)))[0];
const vencer = async (codigo: string) => {
  await db().execute(sql`UPDATE butacas SET apartada_hasta = now() - interval '1 minute' WHERE orden_id = (SELECT id FROM ordenes WHERE codigo = ${codigo})`);
  await db().execute(sql`UPDATE ordenes SET vence_el = now() - interval '1 minute' WHERE codigo = ${codigo}`);
};
const falla = (p: Promise<unknown>, patron: RegExp) => assert.rejects(p, (e: Error) => e instanceof t.ErrorTaquilla && patron.test(e.message));

async function main() {
  await db().execute(sql`TRUNCATE entradas, pagos, butacas, zonas, ordenes, cupones, bonos, elenco RESTART IDENTITY CASCADE; DELETE FROM funciones WHERE slug LIKE 'prueba-%'`);
  const [u] = await db().select().from(schema.usuarios).limit(1);
  const admin = u?.id ?? (await db().insert(schema.usuarios).values({ nombre: "Prueba", correo: "prueba@anelo.test", claveHash: "x", rol: "master" }).returning())[0].id;
  const [f] = await db().insert(funciones).values({ slug: "prueba-" + Date.now(), titulo: "Función de prueba", estado: "a_la_venta", fechaHora: new Date(Date.now() + 86400_000 * 20), preventaHasta: new Date(Date.now() + 86400_000) }).returning();
  const [sala] = await db().insert(schema.salas).values(SALA_184).returning();
  await t.crearPlano(f.id, sala.id);
  const gen = generarButacas(SALA_184.definicion);
  assert.deepEqual([gen[48].numero, gen[48].bloque, gen[48].zona], [49, "Lado central", "vip"]);
  assert.deepEqual([gen[136].numero, gen[136].bloque, gen[100].zona, gen[12].zona, gen[148].zona], [137, "Lado derecho", "general", "general", "general"]);
  assert.ok("error" in validarSala({ zonas: SALA_184.definicion.zonas, bloques: [{ nombre: "A", filas: [{ butacas: 5, zona: "palco" }] }] }));
  const paso = (nombre: string) => console.log("  ✓", nombre);

  // Plano y precios
  let plano = await t.estadoPlano(f);
  assert.equal(plano.butacas.length, 184); assert.equal(plano.libres, 184);
  assert.deepEqual(plano.zonas.map((z) => z.precio), [10, 8]);
  assert.deepEqual((await t.estadoPlano({ ...f, preventaHasta: new Date(Date.now() - 1000) })).zonas.map((z) => z.precio), [15, 10]);
  paso("plano de 184 butacas; precio de preventa hasta la fecha y regular después");

  // Dos personas por la misma butaca a la vez: solo una la obtiene
  const carrera = await Promise.allSettled(Array.from({ length: 8 }, () => t.apartar(f.id, [50, 51], CFG)));
  assert.equal(carrera.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal((await db().select().from(ordenes)).length, 1, "las órdenes perdedoras no quedan guardadas");
  const cod1 = (carrera.find((r) => r.status === "fulfilled") as PromiseFulfilledResult<string>).value;
  paso("8 intentos simultáneos sobre las mismas butacas: gana exactamente uno");

  await falla(t.apartar(f.id, [51, 52], CFG), /51 ya no está disponible/);
  assert.equal(await estadoDe(f.id, 52), "libre", "un apartado fallido no deja butacas tomadas");
  await falla(t.apartar(f.id, [1, 2, 3, 4, 5, 6, 7, 8, 9], CFG), /hasta 8 butacas/);
  paso("apartado parcial imposible y límite por compra");

  // Pago normal → confirmar → entradas
  assert.equal(await t.reportarPago(cod1, pagoMovil()), "por_confirmar");
  assert.equal(await estadoDe(f.id, 50), "por_confirmar");
  await falla(t.venderEnTaquilla({ funcionId: f.id, numeros: [50], nombre: "", telefono: "", metodo: "efectivo", referencia: "", bono: "", vendedorId: admin, puedeCortesia: true, tasa: 900 }), /ya no está disponible/);
  await t.confirmarOrden((await orden(cod1)).id, admin);
  assert.equal(await estadoDe(f.id, 50), "vendida");
  assert.equal((await db().select().from(entradas)).length, 2);
  assert.equal(Number((await orden(cod1)).totalUsd), 20);
  paso("pago reportado bloquea la butaca también para taquilla; al confirmar se emiten las entradas");

  // Referencia repetida
  const cod2 = await t.apartar(f.id, [60], CFG);
  await falla(t.reportarPago(cod2, { ...comprador, metodo: "pago_movil", referencia: "10000" }), /ya fue reportada/);
  paso("una referencia de pago no se puede usar dos veces");

  // Vencimiento libera
  await vencer(cod2);
  plano = await t.estadoPlano(f);
  assert.equal(plano.butacas.find((b) => b.n === 60)!.e, "libre");
  assert.equal((await orden(cod2)).estado, "vencida");
  paso("a los 15 minutos sin pago las butacas quedan libres");

  // Pagó tarde y la butaca sigue libre → la recupera
  assert.equal(await t.reportarPago(cod2, pagoMovil()), "por_confirmar");
  assert.equal(await estadoDe(f.id, 60), "por_confirmar");
  await t.rechazarOrden((await orden(cod2)).id, admin, "No llegó el pago");
  assert.equal(await estadoDe(f.id, 60), "libre");
  paso("reporte tardío con butaca libre la recupera; rechazar el pago la libera");

  // Pagó tarde y la butaca ya se vendió → conflicto → cambia butacas
  const cod3 = await t.apartar(f.id, [70, 71], CFG);
  await vencer(cod3); await t.limpiarVencidas();
  await t.venderEnTaquilla({ funcionId: f.id, numeros: [70], nombre: "Cliente en sala", telefono: "", metodo: "efectivo", referencia: "", bono: "", vendedorId: admin, puedeCortesia: false, tasa: 900 });
  assert.equal(await t.reportarPago(cod3, pagoMovil()), "en_conflicto");
  assert.equal(await estadoDe(f.id, 71), "libre", "en conflicto no se queda con la butaca que sí estaba libre");
  await falla(t.cambiarButacas(cod3, [72, 73, 74]), /Elige esa cantidad o menos/);
  await t.cambiarButacas(cod3, [72, 73]);
  assert.equal((await orden(cod3)).estado, "por_confirmar");
  await t.confirmarOrden((await orden(cod3)).id, admin);
  assert.deepEqual((await orden(cod3)).detalle.map((d) => d.numero), [72, 73]);
  paso("butaca vendida a otra persona → conflicto; el comprador elige otras de igual valor");

  // Conflicto → reembolso
  const cod4 = await t.apartar(f.id, [80], CFG);
  await vencer(cod4); await t.limpiarVencidas();
  await t.venderEnTaquilla({ funcionId: f.id, numeros: [80], nombre: "", telefono: "", metodo: "punto", referencia: "", bono: "", vendedorId: admin, puedeCortesia: false, tasa: 900 });
  assert.equal(await t.reportarPago(cod4, pagoMovil()), "en_conflicto");
  await t.pedirReembolso(cod4);
  assert.equal((await orden(cod4)).estado, "reembolso_pendiente");
  await t.reembolsarOrden((await orden(cod4)).id, admin, "998877");
  assert.equal((await orden(cod4)).estado, "reembolsada");
  assert.equal(await estadoDe(f.id, 80), "vendida", "el reembolso no toca la butaca del otro comprador");
  paso("conflicto → reembolso sin afectar al comprador que sí tiene la butaca");

  // Bonos
  const [bono] = await db().insert(bonos).values({ codigo: "REGALO12345", montoUsd: "25", saldoUsd: "25" }).returning();
  const cod5 = await t.apartar(f.id, [90, 91], CFG); // 2 VIP preventa = 20
  assert.equal(await t.reportarPago(cod5, { ...comprador, metodo: "", referencia: "", bono: "regalo-12345" }), "pagada");
  assert.equal(Number((await db().select().from(bonos).where(eq(bonos.id, bono.id)))[0].saldoUsd), 5);
  assert.equal(await estadoDe(f.id, 90), "vendida");
  const cod6 = await t.apartar(f.id, [92], CFG); // 10; bono cubre 5
  await falla(t.reportarPago(cod6, { ...comprador, metodo: "", referencia: "", bono: "REGALO12345" }), /cubre \$5\.00.*\$5\.00 restantes/);
  assert.equal(Number((await db().select().from(bonos).where(eq(bonos.id, bono.id)))[0].saldoUsd), 5, "un intento fallido no gasta el bono");
  assert.equal(await t.reportarPago(cod6, { ...pagoMovil(), bono: "REGALO12345" }), "por_confirmar");
  assert.equal(Number((await db().select().from(bonos).where(eq(bonos.id, bono.id)))[0].saldoUsd), 0);
  await t.rechazarOrden((await orden(cod6)).id, admin, "Referencia incorrecta");
  assert.equal(Number((await db().select().from(bonos).where(eq(bonos.id, bono.id)))[0].saldoUsd), 5, "al rechazar, el bono recupera su saldo");
  // Bono de $10 y dos entradas de $10: el cliente solo reporta los $10 que faltan.
  const [bono10] = await db().insert(bonos).values({ codigo: "DIEZDOLARES1", montoUsd: "10", saldoUsd: "10" }).returning();
  assert.equal((await t.saldoBono("diez-dolares-1")).saldo, 10);
  await falla(t.saldoBono("NOEXISTE99"), /no existe/);
  const codB = await t.apartar(f.id, [95, 96], CFG); // 2 VIP preventa = 20
  assert.equal(await t.reportarPago(codB, { ...pagoMovil(), bono: "DIEZDOLARES1" }), "por_confirmar");
  const pagosB = await db().select().from(pagos).where(eq(pagos.ordenId, (await orden(codB)).id));
  assert.deepEqual(pagosB.map((x) => [x.metodo, Number(x.montoUsd)]).sort(), [["bono", 10], ["pago_movil", 10]]);
  assert.equal(Number((await db().select().from(bonos).where(eq(bonos.id, bono10.id)))[0].saldoUsd), 0);
  await falla(t.saldoBono("DIEZDOLARES1"), /ya no tiene saldo/);
  const cod7 = await t.apartar(f.id, [92], CFG);
  await falla(t.reportarPago(cod7, { ...pagoMovil(), bono: "NOEXISTE" }), /no existe/);
  paso("bono cubre todo → entradas al instante; cubre parte → resto por pago móvil; rechazo devuelve el saldo");

  // Cortesía, bloqueo, validación en puerta
  await falla(t.venderEnTaquilla({ funcionId: f.id, numeros: [100], nombre: "", telefono: "", metodo: "cortesia", referencia: "", bono: "", vendedorId: admin, puedeCortesia: false, tasa: 900 }), /Solo un administrador/);
  const cod8 = await t.venderEnTaquilla({ funcionId: f.id, numeros: [100], nombre: "Invitado", telefono: "", metodo: "cortesia", referencia: "", bono: "", vendedorId: admin, puedeCortesia: true, tasa: 900 });
  assert.equal(Number((await orden(cod8)).totalUsd), 0);
  await t.alternarBloqueo(f.id, 184); assert.equal(await estadoDe(f.id, 184), "bloqueada");
  await falla(t.apartar(f.id, [184], CFG), /ya no está disponible/);
  await falla(t.alternarBloqueo(f.id, 100), /apartada o vendida/);
  const [e] = await db().select().from(entradas).where(eq(entradas.ordenId, (await orden(cod8)).id));
  assert.equal((await t.validarEntrada(e.codigo, admin, false)).resultado, "valida");
  assert.equal((await t.validarEntrada(e.codigo.toLowerCase(), admin, true)).resultado, "valida");
  assert.equal((await t.validarEntrada(e.codigo, admin, true)).resultado, "usada");
  assert.equal((await t.validarEntrada("XXXX", admin, true)).resultado, "inexistente");
  paso("cortesías solo para administradores; bloqueo de butacas; una entrada solo entra una vez");

  // Reservas para invitados y prensa
  const res = await t.reservarButacas(f.id, [110, 111, 112, 70], "Prensa");
  assert.deepEqual([res.cambiadas, res.omitidas], [3, [70]], "una butaca vendida no se puede reservar");
  const [fr] = await db().select().from(schema.funciones).where(eq(schema.funciones.id, f.id));
  const publico = await t.estadoPlano(fr, "publico"), equipo = await t.estadoPlano(fr);
  assert.equal(publico.butacas.find((b) => b.n === 110)?.e, "vendida", "el público ve la reservada como vendida");
  assert.equal(publico.butacas.find((b) => b.n === 110)?.r, undefined, "el público no ve para quién es");
  assert.equal(equipo.butacas.find((b) => b.n === 110)?.r, "Prensa");
  await falla(t.apartar(f.id, [110], CFG), /ya no está disponible/);
  await falla(t.venderEnTaquilla({ funcionId: f.id, numeros: [111], nombre: "", telefono: "", metodo: "efectivo", referencia: "", bono: "", vendedorId: admin, puedeCortesia: false, tasa: 900 }), /ya no está disponible/);
  const codR = await t.venderEnTaquilla({ funcionId: f.id, numeros: [111], nombre: "Periodista", telefono: "", metodo: "cortesia", referencia: "", bono: "", vendedorId: admin, puedeCortesia: true, puedeReservadas: true, tasa: 900 });
  assert.equal(await estadoDe(f.id, 111), "vendida");
  assert.equal((await db().select().from(butacas).where(and(eq(butacas.funcionId, f.id), eq(butacas.numero, 111))))[0].reserva, null);
  assert.equal(Number((await orden(codR)).totalUsd), 0);
  assert.equal((await t.reservarButacas(f.id, [110, 112], "")).cambiadas, 2);
  assert.equal(await estadoDe(f.id, 110), "libre");
  paso("reservas: el público las ve vendidas; solo un administrador las vende o regala; se liberan");

  // Puerta: solo se entra el día de la función. La función de prueba pasa a ser hoy (empieza ahora).
  await db().update(funciones).set({ fechaHora: new Date() }).where(eq(funciones.id, f.id));
  // Puerta: entrada, salida temporal, regreso, grupo y dos puertas a la vez
  const codG = await t.venderEnTaquilla({ funcionId: f.id, numeros: [101, 102, 103], nombre: "Familia", telefono: "", metodo: "efectivo", referencia: "", bono: "", vendedorId: admin, puedeCortesia: true, tasa: 900 });
  const grupo = await db().select().from(entradas).where(eq(entradas.ordenId, (await orden(codG)).id));
  const c1 = grupo[0].codigo;
  const r0 = await puerta.consultar(`https://x.test/admin/validar?c=${c1.toLowerCase()}`);
  assert.ok(r0.resultado === "ok" && r0.entrada.estado === "sin_usar" && r0.hermanas.length === 3, "el enlace del QR se entiende");
  const dos = await Promise.all([puerta.mover(c1, "entrar", admin), puerta.mover(c1, "entrar", admin)]);
  assert.equal(dos.filter((x) => x.resultado === "ok" && x.hecho?.ok).length, 1, "dos puertas a la vez: solo una da entrada");
  const sal = await puerta.mover(c1, "salir", admin);
  assert.ok(sal.resultado === "ok" && sal.hecho?.ok && sal.entrada.estado === "fuera");
  assert.ok((await puerta.mover(c1, "salir", admin)).resultado === "ok");
  const vuelve = await puerta.mover(c1, "entrar", admin);
  assert.ok(vuelve.resultado === "ok" && vuelve.hecho?.ok && vuelve.entrada.estado === "dentro");
  const todas = await puerta.mover(c1, "entrar", admin, true);
  assert.ok(todas.resultado === "ok" && /^Butacas \d+, \d+: entraron\. Ya entró toda la compra\.$/.test(todas.hecho?.mensaje ?? "") && todas.hermanas.every((h) => h.estado === "dentro"));
  const sinSalir = await puerta.mover(grupo[1].codigo, "deshacer", admin);
  assert.ok(sinSalir.resultado === "ok" && sinSalir.entrada.estado === "sin_usar");
  const noSale = await puerta.mover(grupo[1].codigo, "salir", admin);
  assert.ok(noSale.resultado === "ok" && noSale.hecho?.ok === false, "sin haber entrado no se registra salida");
  const hist = await puerta.consultar(c1);
  assert.ok(hist.resultado === "ok" && hist.historial.length === 3 && hist.conteo.dentro >= 2);
  assert.equal((await puerta.consultar("NOEXISTE")).resultado, "inexistente");
  paso("puerta: el QR se lee, una puerta a la vez, salida temporal y regreso, entrada en grupo, deshacer e historial");

  // Puerta sin QR: por butaca, nombre (sin importar acentos ni el orden) o teléfono, solo funciones de hoy
  const codGC = await t.venderEnTaquilla({ funcionId: f.id, numeros: [130, 131], nombre: "Gustavo A. Chávez", telefono: "0414-555.12.34", metodo: "efectivo", referencia: "", bono: "", vendedorId: admin, puedeCortesia: true, tasa: 900 });
  for (const txt of ["130", "gustavo chavez", "CHÁVEZ gust", "04145551234", "+58 414 555 1234"]) {
    const b = await puerta.buscarEnPuerta(txt);
    assert.ok(b.tipo === "consulta" && b.sinQR && b.consulta.resultado === "ok" && b.consulta.ordenCodigo === codGC && b.consulta.hermanas.length === 2, `sin QR: "${txt}" abre la compra con su grupo`);
  }
  const porCodigo = await puerta.buscarEnPuerta(c1);
  assert.ok(porCodigo.tipo === "consulta" && !porCodigo.sinQR, "el código escrito no pide identificación");
  const nadie = await puerta.buscarEnPuerta("Nadie Inexistente");
  assert.ok(nadie.tipo === "lista" && nadie.hallazgos.length === 0 && /envíala a taquilla/.test(nadie.mensaje));
  await t.venderEnTaquilla({ funcionId: f.id, numeros: [132], nombre: "Gustavo Pérez", telefono: "", metodo: "efectivo", referencia: "", bono: "", vendedorId: admin, puedeCortesia: true, tasa: 900 });
  const varios = await puerta.buscarEnPuerta("gustavo");
  assert.ok(varios.tipo === "lista" && varios.hallazgos.length === 2 && varios.hallazgos.every((h) => h.estado === "pagada" && h.codigo), "dos Gustavo: se elige de la lista");
  assert.deepEqual(varios.tipo === "lista" && varios.hallazgos.find((h) => h.ordenCodigo === codGC)?.butacas, [130, 131]);
  assert.ok((await puerta.buscarEnPuerta("100%_")).tipo === "lista", "los comodines no rompen la búsqueda");
  paso("puerta sin QR: busca por butaca, nombre o teléfono en las funciones de hoy y pide identificación");

  // Compra de 5: entran 3 elegidas, después las otras 2; un código de otra compra se ignora
  const cod5e = await t.venderEnTaquilla({ funcionId: f.id, numeros: [120, 121, 122, 123, 124], nombre: "Familia grande", telefono: "", metodo: "efectivo", referencia: "", bono: "", vendedorId: admin, puedeCortesia: true, tasa: 900 });
  const cinco = await db().select().from(entradas).where(eq(entradas.ordenId, (await orden(cod5e)).id));
  const porNumero = (n: number) => cinco.find((x) => x.numero === n)!.codigo;
  const ajena = grupo[2].codigo;
  const ajenaAntes = await puerta.consultar(ajena);
  const estadoAntesAjena = ajenaAntes.resultado === "ok" ? ajenaAntes.entrada.estado : "";
  const tres = await puerta.mover(porNumero(122), "entrar", admin, false, [porNumero(120), porNumero(121), porNumero(123), ajena]);
  assert.ok(tres.resultado === "ok" && tres.hecho?.ok, "entran las elegidas");
  assert.match(tres.hecho!.mensaje, /Butacas 120, 121, 123: entraron\. Faltan 2/);
  assert.deepEqual(tres.hermanas.map((h) => [h.numero, h.estado]), [[120, "dentro"], [121, "dentro"], [122, "sin_usar"], [123, "dentro"], [124, "sin_usar"]]);
  const ajenaDespues = await puerta.consultar(ajena);
  assert.ok(ajenaDespues.resultado === "ok" && ajenaDespues.entrada.estado === estadoAntesAjena, "la entrada de otra compra no se toca");
  const resto = await puerta.mover(porNumero(124), "entrar", admin, false, [porNumero(122), porNumero(124), porNumero(120)]);
  assert.ok(resto.resultado === "ok" && /Butacas 122, 124: entraron\. Ya entró toda la compra/.test(resto.hecho!.mensaje));
  const nada = await puerta.mover(porNumero(120), "entrar", admin, false, [porNumero(120)]);
  assert.ok(nada.resultado === "ok" && nada.hecho?.ok === false, "una ya adentro no vuelve a entrar");
  const sale = await puerta.mover(porNumero(120), "salir", admin, false, [porNumero(121), porNumero(124)]);
  assert.ok(sale.resultado === "ok" && sale.hermanas.filter((h) => h.estado === "fuera").map((h) => h.numero).join() === "121,124");
  // El plano del equipo marca quién está en la sala; el del público no lo dice
  const [fSala] = await db().select().from(funciones).where(eq(funciones.id, f.id));
  const vistaEquipo = await t.estadoPlano(fSala, "equipo"), vistaPublico = await t.estadoPlano(fSala, "publico");
  const enPlano = (pl: t.EstadoPlano, n: number) => pl.butacas.find((b) => b.n === n)!;
  assert.equal(enPlano(vistaEquipo, 120).i, "d");
  assert.equal(enPlano(vistaEquipo, 121).i, "f");
  assert.equal(enPlano(vistaEquipo, 50).i, undefined, "una butaca libre no tiene llegada");
  assert.ok(vistaPublico.butacas.every((b) => b.i === undefined), "el público no ve quién entró");
  paso("puerta: de una compra de 5 entran solo las elegidas y las demás después; códigos ajenos se ignoran");

  // Una entrada de otro día no entra; los ingresos marcados otro día se corrigen
  const [fm] = await db().insert(funciones).values({ slug: "prueba-manana-" + Date.now(), titulo: "Función de mañana", estado: "a_la_venta", fechaHora: new Date(Date.now() + 2 * 86400_000) }).returning();
  await t.crearPlano(fm.id, sala.id);
  const codM = await t.venderEnTaquilla({ funcionId: fm.id, numeros: [40, 41, 42], nombre: "Se equivocaron de día", telefono: "", metodo: "efectivo", referencia: "", bono: "", vendedorId: admin, puedeCortesia: true, tasa: 900 });
  const manana = await db().select().from(entradas).where(eq(entradas.ordenId, (await orden(codM)).id)).orderBy(entradas.numero);
  const intento = await puerta.mover(manana[0].codigo, "entrar", admin);
  assert.ok(intento.resultado === "ok" && intento.hecho?.ok === false && /no para hoy/.test(intento.hecho.mensaje) && intento.entrada.estado === "sin_usar", "una entrada de otro día no entra");
  const grupoManana = await puerta.mover(manana[0].codigo, "entrar", admin, true);
  assert.ok(grupoManana.resultado === "ok" && grupoManana.hermanas.every((h) => h.estado === "sin_usar"), "tampoco en grupo");
  // Simula el error de ayer: dos quedaron marcadas como adentro un día distinto al de su función
  await db().update(entradas).set({ usadaEl: new Date(Date.now() - 86400_000) }).where(inArray(entradas.id, [manana[0].id, manana[1].id]));
  assert.deepEqual((await puerta.ingresosDeOtroDia(fm.id)).map((x) => x.numero), [40, 41]);
  assert.deepEqual(await puerta.deshacerIngresosDeOtroDia(fm.id, admin), [40, 41]);
  assert.equal((await puerta.ingresosDeOtroDia(fm.id)).length, 0);
  const tras = await puerta.consultar(manana[0].codigo);
  assert.ok(tras.resultado === "ok" && tras.hermanas.every((h) => h.estado === "sin_usar") && tras.historial[0].tipo === "anulado");
  assert.equal((await puerta.ingresosDeOtroDia(f.id)).length, 0, "los ingresos del día correcto no se tocan");
  await t.eliminarFuncion(fm.id);
  paso("puerta: una entrada de otro día no entra, y los ingresos marcados otro día se dejan sin usar");

  // Apartar en la taquilla y cobrar después
  await falla(t.apartarEnTaquilla({ funcionId: f.id, numeros: [150], nombre: "", telefono: "", duracion: "60", vendedorId: admin, tasa: 900 }), /nombre/);
  await falla(t.apartarEnTaquilla({ funcionId: f.id, numeros: [150], nombre: "Ana", telefono: "0414", duracion: "60", vendedorId: admin, tasa: 900 }), /teléfono/);
  await falla(t.apartarEnTaquilla({ funcionId: f.id, numeros: [150], nombre: "Ana", telefono: "04141234567", duracion: "funcion", vendedorId: admin, tasa: 900 }), /menos de una hora/);
  const codAp = await t.apartarEnTaquilla({ funcionId: f.id, numeros: [150, 151], nombre: "Ana Pérez", telefono: "04141234567", duracion: "60", vendedorId: admin, tasa: 900 });
  assert.equal(await estadoDe(f.id, 150), "apartada");
  await falla(t.apartar(f.id, [150], CFG), /ya no está disponible/);
  await falla(t.venderEnTaquilla({ funcionId: f.id, numeros: [151], nombre: "", telefono: "", metodo: "efectivo", referencia: "", bono: "", vendedorId: admin, puedeCortesia: true, tasa: 900 }), /ya no está disponible/);
  assert.deepEqual((await t.apartadosTaquilla(f.id)).map((x) => x.codigo), [codAp]);
  assert.equal(await t.cobrarApartado(codAp, { metodo: "pago_movil", referencia: "778811", bono: "", vendedorId: admin, puedeCortesia: false, tasa: 950 }), codAp);
  assert.equal((await orden(codAp)).estado, "pagada");
  assert.equal(await estadoDe(f.id, 150), "vendida");
  assert.equal((await db().select().from(entradas).where(eq(entradas.ordenId, (await orden(codAp)).id))).length, 2);
  await falla(t.cobrarApartado(codAp, { metodo: "efectivo", referencia: "", bono: "", vendedorId: admin, puedeCortesia: false, tasa: 950 }), /ya no existe/);
  assert.equal((await t.apartadosTaquilla(f.id)).length, 0);
  const codLib = await t.apartarEnTaquilla({ funcionId: f.id, numeros: [152], nombre: "No volvió", telefono: "04140000000", duracion: "30", vendedorId: admin, tasa: 900 });
  await t.liberarApartado(codLib);
  assert.equal(await estadoDe(f.id, 152), "libre");
  const codVence = await t.apartarEnTaquilla({ funcionId: f.id, numeros: [153], nombre: "Se venció", telefono: "04140000001", duracion: "30", vendedorId: admin, tasa: 900 });
  await db().update(butacas).set({ apartadaHasta: new Date(Date.now() - 1000) }).where(and(eq(butacas.funcionId, f.id), eq(butacas.numero, 153)));
  await db().update(ordenes).set({ venceEl: new Date(Date.now() - 1000) }).where(eq(ordenes.codigo, codVence));
  await falla(t.cobrarApartado(codVence, { metodo: "efectivo", referencia: "", bono: "", vendedorId: admin, puedeCortesia: false, tasa: 900 }), /se venció/);
  await t.limpiarVencidas(); // corre cada vez que alguien abre el plano
  assert.equal(await estadoDe(f.id, 153), "libre");
  paso("taquilla: apartar (nadie más las toma), cobrar después, liberar y vencer");

  // Anular entradas: la butaca vuelve a la venta; sin devolución el dinero queda, con devolución se resta
  const codAn = await t.venderEnTaquilla({ funcionId: f.id, numeros: [160, 161, 162], nombre: "Anulaciones", telefono: "", metodo: "efectivo", referencia: "", bono: "", vendedorId: admin, puedeCortesia: true, tasa: 900 });
  const tresAn = await db().select().from(entradas).where(eq(entradas.ordenId, (await orden(codAn)).id)).orderBy(entradas.numero);
  await puerta.mover(tresAn[0].codigo, "entrar", admin); // la 160 ya había entrado
  const [antesAn] = await cierrePorFuncion([f.id]);
  await falla(t.anularEntradas({ ordenCodigo: codAn, codigos: [tresAn[0].codigo], devolver: false, motivo: "", usuarioId: admin }), /motivo/);
  const sinDev = await t.anularEntradas({ ordenCodigo: codAn, codigos: [tresAn[0].codigo], devolver: false, motivo: "Se le dio otro puesto", usuarioId: admin });
  assert.deepEqual(sinDev, { numeros: [160], devuelto: 0 });
  assert.equal(await estadoDe(f.id, 160), "libre");
  const [trasSinDev] = await cierrePorFuncion([f.id]);
  assert.equal(trasSinDev.entradas, antesAn.entradas - 1, "una entrada menos");
  assert.equal(trasSinDev.dineroUsd, antesAn.dineroUsd, "sin devolución el dinero no cambia");
  assert.equal(trasSinDev.usadas, antesAn.usadas - 1, "la anulada no cuenta como llegada");
  const trasPuerta = await puerta.mover(tresAn[0].codigo, "entrar", admin);
  assert.ok(trasPuerta.resultado === "ok" && trasPuerta.entrada.estado === "anulada" && trasPuerta.hecho?.ok === false, "una entrada anulada no entra");
  await falla(t.anularEntradas({ ordenCodigo: codAn, codigos: [tresAn[0].codigo], devolver: false, motivo: "otra vez", usuarioId: admin }), /al menos una/);
  const conDev = await t.anularEntradas({ ordenCodigo: codAn, codigos: [tresAn[1].codigo], devolver: true, motivo: "Pidió devolución", usuarioId: admin });
  assert.equal(conDev.devuelto, Number(tresAn[1].precioUsd));
  const [trasConDev] = await cierrePorFuncion([f.id]);
  assert.equal(Math.round(trasConDev.dineroUsd * 100), Math.round((antesAn.dineroUsd - conDev.devuelto) * 100), "con devolución el dinero baja");
  // La butaca anulada se vuelve a vender a otra persona, que aún no ha entrado
  const codNueva = await t.venderEnTaquilla({ funcionId: f.id, numeros: [160], nombre: "Nueva dueña", telefono: "", metodo: "efectivo", referencia: "", bono: "", vendedorId: admin, puedeCortesia: true, tasa: 900 });
  assert.equal((await orden(codNueva)).estado, "pagada");
  const [fAn] = await db().select().from(funciones).where(eq(funciones.id, f.id));
  assert.equal((await t.estadoPlano(fAn, "equipo")).butacas.find((b) => b.n === 160)?.i, undefined, "la nueva dueña no aparece en la sala por la entrada anulada");
  paso("anular entradas: la butaca vuelve a la venta, el QR deja de servir; sin devolución el dinero queda y con devolución se resta");

  // Cierre por funciones: cuadra con la base y no cuenta los bonos como dinero
  const [cf] = await cierrePorFuncion([f.id]);
  const [esperado] = (await db().execute<{ entradas: number; usadas: number; dinero: string; bonos: string }>(sql`
    SELECT (SELECT count(*) FROM entradas e JOIN ordenes o ON o.id = e.orden_id WHERE e.funcion_id = ${f.id} AND o.estado = 'pagada' AND e.anulada_el IS NULL)::int AS entradas,
           (SELECT count(*) FROM entradas e JOIN ordenes o ON o.id = e.orden_id WHERE e.funcion_id = ${f.id} AND o.estado = 'pagada' AND e.usada_el IS NOT NULL AND e.anulada_el IS NULL)::int AS usadas,
           (SELECT coalesce(sum(p.monto_usd), 0) FROM pagos p JOIN ordenes o ON o.id = p.orden_id WHERE o.funcion_id = ${f.id} AND p.estado = 'confirmado' AND p.metodo NOT IN ('bono', 'cortesia'))::text AS dinero,
           (SELECT coalesce(sum(p.monto_usd), 0) FROM pagos p JOIN ordenes o ON o.id = p.orden_id WHERE o.funcion_id = ${f.id} AND p.estado = 'confirmado' AND p.metodo = 'bono')::text AS bonos`)).rows;
  assert.equal(cf.entradas, esperado.entradas);
  assert.equal(cf.usadas, esperado.usadas);
  assert.ok(cf.usadas > 0 && cf.dentro <= cf.usadas, "hubo ingresos en la puerta");
  assert.equal(cf.dineroUsd, Number(esperado.dinero));
  assert.ok(cf.bonosUsd > 0 && cf.bonosUsd === Number(esperado.bonos), "los bonos van aparte del dinero");
  const metodosCierre = await cierrePorMetodo([f.id]);
  assert.equal(metodosCierre.filter((m) => m.metodo !== "bono" && m.metodo !== "cortesia").reduce((x, m) => x + m.usd, 0), cf.dineroUsd);
  assert.ok((await llegadas(f.id)).reduce((x, r) => x + r.n, 0) === cf.usadas, "el ritmo de llegada suma todos los ingresos");
  paso("cierre por funciones: entradas, dinero sin bonos, bonos aparte y llegadas cuadran con la base");

  // Una función que ya pasó (tres horas después de empezar) no se vende ni recibe pagos, y se finaliza sola
  const [fp] = await db().insert(funciones).values({ slug: "prueba-pasada-" + Date.now(), titulo: "Función que ya pasó", estado: "a_la_venta", fechaHora: new Date(Date.now() + 3600_000) }).returning();
  await t.crearPlano(fp.id, sala.id);
  const codP = await t.apartar(fp.id, [5, 6], CFG); // se aparta antes de que empiece
  await db().update(funciones).set({ fechaHora: new Date(Date.now() - 3.5 * 3600_000) }).where(eq(funciones.id, fp.id)); // empezó hace 3 h 30
  await falla(t.apartar(fp.id, [7], CFG), /ya pasó/);
  await falla(t.venderEnTaquilla({ funcionId: fp.id, numeros: [8], nombre: "", telefono: "", metodo: "efectivo", referencia: "", bono: "", vendedorId: admin, puedeCortesia: true, tasa: 900 }), /ya pasó/);
  await falla(t.reportarPago(codP, pagoMovil()), /ya se presentó/);
  assert.equal((await orden(codP)).estado, "apartada", "el intento fallido no cambia la orden");
  const [fq] = await db().insert(funciones).values({ slug: "prueba-reciente-" + Date.now(), titulo: "Empezó hace 2 horas", estado: "a_la_venta", fechaHora: new Date(Date.now() - 2 * 3600_000) }).returning();
  assert.ok((await t.finalizarPasadas()) >= 1);
  const estadoDeF = async (id: number) => (await db().select({ e: funciones.estado }).from(funciones).where(eq(funciones.id, id)))[0].e;
  assert.equal(await estadoDeF(fp.id), "finalizada");
  assert.equal(await estadoDeF(fq.id), "a_la_venta", "dentro de las tres horas sigue a la venta");
  assert.equal(await estadoDeF(f.id), "a_la_venta", "las funciones futuras no se tocan");
  paso("una función que ya pasó no se vende ni recibe pagos, y se marca finalizada sola; las demás no se tocan");

  // Función gratis con cupones: 39×4 + 3×6 + 2×5 = 184, la sala completa
  const [fc] = await db().insert(funciones).values({ slug: "prueba-cupon-" + Date.now(), titulo: "Función gratis", estado: "a_la_venta", fechaHora: new Date(Date.now() + 86400_000) }).returning();
  await t.crearPlano(fc.id, sala.id);
  await cup.soloConCupon(fc.id, true);
  const fcv = (await db().select().from(funciones).where(eq(funciones.id, fc.id)))[0];
  const pc = await t.estadoPlano(fcv, "publico");
  assert.equal(pc.zonas.length, 1); assert.equal(pc.zonas[0].precio, 0);
  assert.ok(pc.butacas.every((b) => b.z === pc.zonas[0].id), "todas las butacas en la misma zona gratis");
  await falla(t.apartar(fc.id, [1], CFG), /solo con un cupón/);
  await falla(cup.generarCupones(fc.id, [{ cupones: 39, entradas: 4 }, { cupones: 3, entradas: 6 }, { cupones: 2, entradas: 5 }, { cupones: 1, entradas: 1 }]), /pasarían de las 184/);
  assert.equal(await cup.generarCupones(fc.id, [{ cupones: 39, entradas: 4 }, { cupones: 3, entradas: 6 }, { cupones: 2, entradas: 5 }]), 44);
  await falla(cup.generarCupones(fc.id, [{ cupones: 1, entradas: 1 }]), /ya hay 184/);
  let lista = await cup.cuponesDe(fc.id);
  assert.equal(lista.length, 44); assert.equal(lista.reduce((x, c) => x + c.cantidad, 0), 184);
  assert.equal(new Set(lista.map((c) => c.codigo)).size, 44, "códigos distintos");
  const de4 = lista.find((c) => c.cantidad === 4)!, de6 = lista.find((c) => c.cantidad === 6)!;
  assert.equal((await cup.leerCupon(cup.verCupon(de4.codigo).toLowerCase())).restantes, 4, "se acepta con guion y minúsculas");
  await falla(cup.leerCupon(de4.codigo, f.id), /otra función/);
  await falla(cup.canjearCupon({ codigo: de4.codigo, numeros: [10, 11], nombre: "  ", telefono: "" }), /nombre/);
  await falla(cup.canjearCupon({ codigo: de4.codigo, numeros: [10, 11, 12, 13, 14], nombre: "Familia Pérez", telefono: "" }), /4 butacas más/);
  const cc1 = await cup.canjearCupon({ codigo: de4.codigo, numeros: [10, 11, 12], nombre: "Familia Pérez", telefono: "04140000000" });
  const oc = await orden(cc1);
  assert.deepEqual([oc.canal, oc.estado, Number(oc.totalUsd)], ["cupon", "pagada", 0]);
  assert.equal((await db().select().from(entradas).where(eq(entradas.ordenId, oc.id))).length, 3);
  assert.equal((await cup.leerCupon(de4.codigo)).restantes, 1);
  await falla(cup.canjearCupon({ codigo: de4.codigo, numeros: [20, 21], nombre: "Familia Pérez", telefono: "" }), /1 butaca más/);
  await falla(cup.canjearCupon({ codigo: de6.codigo, numeros: [12], nombre: "Otra familia", telefono: "" }), /12 ya no está disponible/);
  // Dos teléfonos con el mismo cupón a la vez: no se pasan del total
  const doble = await Promise.allSettled([cup.canjearCupon({ codigo: de4.codigo, numeros: [30], nombre: "A B", telefono: "" }), cup.canjearCupon({ codigo: de4.codigo, numeros: [31], nombre: "C D", telefono: "" })]);
  assert.equal(doble.filter((r) => r.status === "fulfilled").length, 1);
  await falla(cup.leerCupon(de4.codigo).then(async (x) => { if (x.restantes === 0) throw new t.ErrorTaquilla("completo"); }), /completo/);
  // Anular una entrada devuelve ese cupo al cupón
  const ec = (await db().select().from(entradas).where(eq(entradas.ordenId, oc.id)))[0];
  await t.anularEntradas({ ordenCodigo: cc1, codigos: [ec.codigo], devolver: false, motivo: "cambio de puesto", usuarioId: admin });
  assert.equal((await cup.leerCupon(de4.codigo)).restantes, 1);
  await cup.anularCupon(de6.id, true);
  await falla(cup.canjearCupon({ codigo: de6.codigo, numeros: [40], nombre: "Otra familia", telefono: "" }), /anulado/);
  lista = await cup.cuponesDe(fc.id);
  const nom4 = lista.find((c) => c.id === de4.id)!.nombres;
  assert.ok(nom4.length === 2 && nom4.includes("Familia Pérez"), "se ve quién usó el cupón");
  const cfc = (await cierrePorFuncion([fc.id]))[0];
  assert.equal(cfc.cortesias, cfc.entradas, "las entradas de cupón cuentan como invitaciones");
  assert.equal(cfc.dineroUsd, 0);
  // Sorteo: cada cupón sin usar recibe al azar un grupo de butacas seguidas
  const sorteo = await cup.sortearButacas(fc.id);
  assert.equal(sorteo.cupones, 42);
  await falla(cup.sortearButacas(fc.id), /No hay cupones/);
  lista = await cup.cuponesDe(fc.id);
  const conButacas = lista.filter((c) => c.butacas?.length);
  assert.equal(conButacas.length, 42);
  const todasS = conButacas.flatMap((c) => c.butacas!);
  assert.equal(new Set(todasS).size, todasS.length, "ninguna butaca se repite");
  assert.ok((await t.estadoPlano(fcv, "publico")).butacas.filter((b) => todasS.includes(b.n)).every((b) => b.e === "vendida"), "el público las ve ocupadas");
  const s6 = conButacas.find((c) => c.cantidad === 6)!;
  assert.deepEqual((await cup.leerCupon(s6.codigo)).asignadas, s6.butacas);
  const cs = await cup.canjearCupon({ codigo: s6.codigo, numeros: [1], nombre: "Familia Sorteada", telefono: "" });
  assert.deepEqual((await orden(cs)).detalle.map((d) => d.numero), s6.butacas, "recibe sus butacas sorteadas, no las que pida");
  assert.equal(await cup.deshacerSorteo(fc.id), 41, "el cupón ya usado conserva sus butacas");
  assert.equal(await estadoDe(fc.id, conButacas.find((c) => c.id !== s6.id)!.butacas![0]), "libre");
  await t.eliminarFuncion(fc.id);
  // La función de hoy: sala vacía, 39×4 + 3×6 + 2×5. Cada familia junta y sin cruzar el pasillo.
  for (let vuelta = 0; vuelta < 5; vuelta++) {
    const [fs] = await db().insert(funciones).values({ slug: `prueba-sorteo-${vuelta}-${Date.now()}`, titulo: "Sorteo", estado: "a_la_venta", fechaHora: new Date(Date.now() + 86400_000) }).returning();
    await t.crearPlano(fs.id, sala.id); await cup.soloConCupon(fs.id, true);
    await cup.generarCupones(fs.id, [{ cupones: 39, entradas: 4 }, { cupones: 3, entradas: 6 }, { cupones: 2, entradas: 5 }]);
    assert.equal((await cup.sortearButacas(fs.id)).butacas, 184);
    const geo = new Map((await db().select().from(butacas).where(eq(butacas.funcionId, fs.id))).map((b) => [b.numero, b]));
    assert.ok([...geo.values()].every((b) => b.estado === "bloqueada"), "la sala completa queda repartida");
    const centrales = new Set([...geo.values()].filter((b) => b.bloque === "Lado central").map((b) => b.numero));
    for (const c of await db().select().from(schema.cupones).where(eq(schema.cupones.funcionId, fs.id))) {
      if (c.cantidad > 4) assert.ok(c.butacas!.every((n) => centrales.has(n)), `el cupón de ${c.cantidad} va al centro`);
    }
    for (const c of await db().select().from(schema.cupones).where(eq(schema.cupones.funcionId, fs.id))) {
      const bs = c.butacas!.map((n) => geo.get(n)!);
      assert.equal(new Set(bs.map((b) => b.bloque)).size, 1, `cupón de ${c.cantidad}: sin cruzar el pasillo`);
      for (let k = 1; k < bs.length; k++) {
        const a0 = bs[k - 1], b0 = bs[k];
        const alLado = a0.fila === b0.fila && Math.abs(a0.pos - b0.pos) === 1;
        const debajo = Math.abs(a0.fila - b0.fila) === 1 && Math.abs(a0.pos - b0.pos) <= 1;
        assert.ok(alLado || debajo, `butacas ${a0.numero} y ${b0.numero} no quedan juntas`);
      }
    }
    if (vuelta === 0) {
      const cs = await cup.cuponesDe(fs.id);
      const [x, y] = cs.filter((c) => c.cantidad === 4), z = cs.find((c) => c.cantidad === 6)!;
      await cup.intercambiarCupones(fs.id, x.codigo, cup.verCupon(y.codigo).toLowerCase());
      const tras = new Map((await cup.cuponesDe(fs.id)).map((c) => [c.id, c.butacas]));
      assert.deepEqual([tras.get(x.id), tras.get(y.id)], [y.butacas, x.butacas]);
      assert.equal((await db().select().from(butacas).where(and(eq(butacas.funcionId, fs.id), eq(butacas.numero, y.butacas![0]))))[0].reserva, `Cupón ${cup.verCupon(x.codigo)}`);
      await falla(cup.intercambiarCupones(fs.id, x.codigo, z.codigo), /misma cantidad/);
      await falla(cup.asignarButacasCupon(fs.id, x.codigo, z.butacas!.slice(0, 4)), /no están libres/);
      await cup.deshacerSorteo(fs.id);
      assert.deepEqual(await cup.asignarButacasCupon(fs.id, x.codigo, [1, 2, 5, 6]), [1, 2, 5, 6]);
      assert.deepEqual(await cup.asignarButacasCupon(fs.id, x.codigo, [5, 6, 9, 10]), [5, 6, 9, 10]);
      assert.equal(await estadoDe(fs.id, 1), "libre", "las butacas que deja quedan libres");
      await falla(cup.asignarButacasCupon(fs.id, x.codigo, [20, 21]), /4 butacas/);
      assert.equal((await cup.sortearButacas(fs.id)).cupones, 43, "repetir el sorteo respeta lo asignado a mano");
      assert.deepEqual((await cup.cuponesDe(fs.id)).find((c) => c.id === x.id)!.butacas, [5, 6, 9, 10]);
      // Nombres desde Excel: cada uno al azar a un cupón de su cantidad
      const l = cup.leerLista("Nombre\tCantidad\nAna Pérez\t4\n\nLuis Gómez;6\nRosa Díaz, 5 entradas\nCupón de 4\tPedro Ruiz\nSin número");
      assert.deepEqual(l.filas, [{ nombre: "Ana Pérez", cantidad: 4 }, { nombre: "Luis Gómez", cantidad: 6 }, { nombre: "Rosa Díaz", cantidad: 5 }, { nombre: "Pedro Ruiz", cantidad: 4 }]);
      assert.equal(l.errores.length, 1);
      const lc = cup.leerLista("Mauricio Chavez, 4\nGustavo Mendez, 6\nSantiago Pérez   6\nAna María Díaz - 5\n4 Luis Gómez\nRosa | 5");
      assert.deepEqual(lc.filas.map((x) => [x.nombre, x.cantidad]), [["Mauricio Chavez", 4], ["Gustavo Mendez", 6], ["Santiago Pérez", 6], ["Ana María Díaz", 5], ["Luis Gómez", 4], ["Rosa", 5]], "coma, espacios, guion o barra");
      assert.equal(lc.errores.length, 0);
      const lista44 = [...Array.from({ length: 39 }, (_, k) => ({ nombre: `Estudiante ${k + 1}`, cantidad: 4 })), ...[1, 2, 3].map((k) => ({ nombre: `Grande ${k}`, cantidad: 6 })), ...[1, 2].map((k) => ({ nombre: `Mediano ${k}`, cantidad: 5 }))];
      await falla(cup.nombrarCupones(fs.id, [...lista44, { nombre: "Uno más", cantidad: 6 }]), /4 personas con 6 entradas y solo 3/);
      assert.equal(await cup.nombrarCupones(fs.id, lista44), 44);
      const nombrados = await cup.cuponesDe(fs.id);
      assert.equal(new Set(nombrados.map((c) => c.etiqueta)).size, 44, "cada estudiante en un cupón distinto");
      assert.ok(nombrados.every((c) => (c.etiqueta.startsWith("Grande") ? 6 : c.etiqueta.startsWith("Mediano") ? 5 : 4) === c.cantidad), "cada nombre en un cupón de su cantidad");
      // Emitir todo: la tarjeta del cupón es la entrada y la puerta la acepta como un grupo
      const em = await cup.emitirCupones(fs.id);
      assert.deepEqual([em.emitidos, em.errores.length], [44, 0]);
      const c4 = (await cup.cuponesDe(fs.id)).find((c) => c.cantidad === 4)!;
      assert.equal(c4.usadas, 4); assert.ok(c4.nombres[0].startsWith("Estudiante") || c4.nombres[0].startsWith("Ana"));
      await db().update(funciones).set({ fechaHora: new Date() }).where(eq(funciones.id, fs.id)); // hoy, para la puerta
      const pc = await puerta.consultar(`https://x/cupon/${c4.codigo}`);
      assert.equal(pc.resultado, "ok");
      if (pc.resultado === "ok") {
        assert.equal(pc.hermanas.length, 4, "el cupón muestra su grupo completo");
        const dos = pc.hermanas.slice(0, 2).map((h) => h.codigo);
        await puerta.mover(cup.verCupon(c4.codigo), "entrar", admin, false, dos);
        const tras = await puerta.consultar(c4.codigo);
        assert.ok(tras.resultado === "ok" && tras.hermanas.filter((h) => h.estado === "dentro").length === 2, "entran 2 y quedan 2");
        await puerta.mover(c4.codigo, "entrar", admin, true);
        const fin = await puerta.consultar(c4.codigo);
        assert.ok(fin.resultado === "ok" && fin.hermanas.every((h) => h.estado === "dentro"), "luego el resto con la misma tarjeta");
      }
      assert.equal(await cup.deshacerEmision(fs.id), 43, "deshacer no toca el cupón que ya entró");
      assert.equal((await cup.cuponesDe(fs.id)).filter((c) => c.usadas === 0).length, 43);
      assert.equal((await cup.emitirCupones(fs.id)).emitidos, 43, "se puede volver a emitir");
    }
    await t.eliminarFuncion(fs.id);
  }
  assert.equal((await db().select().from(schema.cupones).where(eq(schema.cupones.funcionId, fc.id))).length, 0, "al borrar la función se van sus cupones");

  // Numeración especial: sillas agregadas al final, las demás con su número de siempre
  {
    const [fn] = await db().insert(funciones).values({ slug: `prueba-numeracion-${Date.now()}`, titulo: "Numeración", estado: "a_la_venta", fechaHora: new Date(Date.now() + 86400_000) }).returning();
    await t.crearPlano(fn.id, sala.id);
    const antes = new Map((await db().select().from(butacas).where(eq(butacas.funcionId, fn.id))).map((b) => [b.id, b.numero]));
    await t.reservarButacas(fn.id, [60], "Prensa");
    assert.deepEqual(await t.numerarAlFinal(fn.id, [5, 50, 100]), { total: 184, alFinal: 3 });
    const tras = new Map((await db().select().from(butacas).where(eq(butacas.funcionId, fn.id))).map((b) => [b.id, b]));
    const nuevo = (viejo: number) => tras.get([...antes].find(([, n]) => n === viejo)![0])!;
    assert.deepEqual([nuevo(5).numero, nuevo(50).numero, nuevo(100).numero], [182, 183, 184], "las agregadas van al final");
    assert.deepEqual([nuevo(4).numero, nuevo(6).numero, nuevo(51).numero, nuevo(184).numero], [4, 5, 49, 181], "las demás quedan seguidas");
    assert.equal(nuevo(60).reserva, "Prensa", "la reserva sigue en su silla");
    await t.numerarAlFinal(fn.id, []);
    assert.ok([...antes].every(([id, n]) => tras.get(id) && n === antes.get(id)) && (await db().select().from(butacas).where(eq(butacas.funcionId, fn.id))).every((b) => b.numero === antes.get(b.id)), "vuelve a la numeración seguida");
    await t.venderEnTaquilla({ funcionId: fn.id, numeros: [1], nombre: "Ana", telefono: "", metodo: "efectivo", referencia: "", bono: "", vendedorId: admin, puedeCortesia: true, tasa: 900 });
    await falla(t.numerarAlFinal(fn.id, [5]), /solo se cambia antes/);
    await t.eliminarFuncion(fn.id);
  }
  paso("numeración especial: sillas agregadas al final sin cambiar el número de las demás");

  // Ruleta al canjear: cada familia gira y recibe un grupo junto al azar; reservas intactas; una sola vez
  {
    const [fr] = await db().insert(funciones).values({ slug: `prueba-ruleta-${Date.now()}`, titulo: "Ruleta", estado: "a_la_venta", fechaHora: new Date(Date.now() + 86400_000) }).returning();
    await t.crearPlano(fr.id, sala.id); await cup.soloConCupon(fr.id, true);
    await cup.generarCupones(fr.id, [{ cupones: 37, entradas: 4 }, { cupones: 3, entradas: 6 }, { cupones: 2, entradas: 5 }]);
    await cup.sortearButacas(fr.id);
    const prensa = [49, 50, 51, 52];
    assert.equal(await cup.usarRuleta(fr.id, true), 42, "al activar la ruleta se deshace el sorteo previo");
    await t.reservarButacas(fr.id, prensa, "Prensa");
    const cs = await cup.cuponesDe(fr.id);
    await cup.etiquetarCupon(cs[0].id, "Mauricio Chávez"); await cup.etiquetarCupon(cs[1].id, "Ana Pérez"); await cup.etiquetarCupon(cs[2].id, "Ana Perez");
    assert.equal(await cup.resolverCupon("MauricioChavez"), cs[0].codigo, "se encuentra por el nombre pegado");
    assert.equal((await cup.leerCupon("mauricio chavez", fr.id)).cupon.id, cs[0].id);
    await falla(cup.resolverCupon("AnaPerez"), /más de un cupón/);
    await cup.etiquetarCupon(cs[4].id, "Mónica Puche y MaryAlex Puche"); await cup.etiquetarCupon(cs[5].id, "Luciana Amaro e Ignacio Linares");
    assert.equal(await cup.resolverCupon("MaryAlexPuche"), cs[4].codigo, "hermanos: con el nombre de cualquiera");
    assert.equal(await cup.resolverCupon("monica puche"), cs[4].codigo);
    assert.equal(await cup.resolverCupon("IgnacioLinares"), cs[5].codigo);
    assert.equal(await cup.resolverCupon("Puche"), null, "un apellido solo no basta");
    await falla(cup.canjearCupon({ codigo: cs[3].codigo, numeros: [100, 101, 102, 103], nombre: "Elige Sola", telefono: "" }), /ruleta/);
    await falla(cup.girarRuleta({ codigo: cs[3].codigo, nombre: "A", telefono: "" }), /nombre/);
    // 42 familias giran (de a 8 al mismo tiempo): nadie comparte butaca ni toca la prensa.
    const giros: { orden: string; butacas: number[] }[] = [];
    for (let i = 0; i < cs.length; i += 8) giros.push(...await Promise.all(cs.slice(i, i + 8).map((c, k) => cup.girarRuleta({ codigo: c.codigo, nombre: `Familia ${i + k}`, telefono: "" }))));
    const todas = giros.flatMap((g) => g.butacas);
    assert.equal(new Set(todas).size, 176, "176 butacas distintas para 42 cupones (con 4 de prensa y 4 de sobra)");
    assert.ok(!todas.some((n) => prensa.includes(n)), "la ruleta no toca las reservadas");
    const geo = new Map((await db().select().from(butacas).where(eq(butacas.funcionId, fr.id))).map((b) => [b.numero, b]));
    for (const c of await db().select().from(schema.cupones).where(eq(schema.cupones.funcionId, fr.id))) {
      const bs = c.butacas!.map((n) => geo.get(n)!);
      assert.equal(new Set(bs.map((b) => b.bloque)).size, 1, `ruleta: cupón de ${c.cantidad} sin cruzar el pasillo`);
      if (c.cantidad > 4) assert.equal(bs[0].bloque, "Lado central", "los grandes al centro");
      for (let k = 1; k < bs.length; k++) {
        const a0 = bs[k - 1], b0 = bs[k];
        assert.ok((a0.fila === b0.fila && Math.abs(a0.pos - b0.pos) === 1) || (Math.abs(a0.fila - b0.fila) === 1 && Math.abs(a0.pos - b0.pos) <= 1), `ruleta: ${a0.numero} y ${b0.numero} juntas`);
      }
    }
    await falla(cup.girarRuleta({ codigo: cs[0].codigo, nombre: "Otra Vez", telefono: "" }), /ya se usó/);
    // Mover a mano un cupón que ya giró: mismas entradas (mismo QR), butacas nuevas
    const c0 = (await cup.cuponesDe(fr.id)).find((c) => c.id === cs[0].id)!;
    const libres = (await db().select().from(butacas).where(and(eq(butacas.funcionId, fr.id), eq(butacas.estado, "libre")))).map((b) => b.numero);
    const codigosAntes = (await db().select().from(entradas).innerJoin(schema.ordenes, eq(entradas.ordenId, schema.ordenes.id)).where(eq(schema.ordenes.cuponId, c0.id))).map((x) => x.entradas.codigo).sort();
    const destino = [...prensa.slice(0, 2), ...libres.slice(0, c0.cantidad - 2)];
    const ajena = (await cup.cuponesDe(fr.id)).find((c) => c.id === cs[1].id)!.butacas![0];
    await falla(cup.moverEntradasCupon(fr.id, c0.codigo, [ajena, ...destino.slice(1)]), /no está libre/);
    assert.deepEqual(await cup.moverEntradasCupon(fr.id, cup.verCupon(c0.codigo), destino), [...destino].sort((x, y) => x - y));
    const e0 = await db().select().from(entradas).innerJoin(schema.ordenes, eq(entradas.ordenId, schema.ordenes.id)).where(eq(schema.ordenes.cuponId, c0.id));
    assert.deepEqual(e0.map((x) => x.entradas.codigo).sort(), codigosAntes, "el QR sigue siendo el mismo");
    assert.deepEqual(e0.map((x) => x.entradas.numero).sort((x, y) => x - y), [...destino].sort((x, y) => x - y));
    assert.deepEqual(e0[0].ordenes.detalle.map((d) => d.numero), [...destino].sort((x, y) => x - y), "la compra dice las butacas nuevas");
    for (const n of c0.butacas!) assert.equal(await estadoDe(fr.id, n), "libre", "las que deja quedan libres");
    for (const n of destino) assert.equal(await estadoDe(fr.id, n), "vendida");
    await t.eliminarFuncion(fr.id);
  }
  paso("ruleta: al azar, juntas, sin tocar reservas, de a una aunque giren a la vez, una sola vez, por nombre y movible a mano");
  paso("función gratis: 44 cupones = 184 butacas, nombre obligatorio, tope por cupón aun en simultáneo, anulado no sirve, cierre como invitación, sorteo de butacas");

  // Diseño de la entrada
  assert.deepEqual(diseno.normalizar(null), diseno.DISENO_INICIAL);
  assert.equal(diseno.normalizar({ posicion: "volando", colorQr: "rojo", estilo: "completa" }).posicion, "centro");
  assert.equal(diseno.normalizar({ colorQr: "#ABCDEF" }).colorQr, "#abcdef");
  assert.match(diseno.problemaQr({ colorQr: "#ffffff", colorQrFondo: "#140a0c" }) ?? "", /más oscuro/);
  assert.match(diseno.problemaQr({ colorQr: "#777777", colorQrFondo: "#999999" }) ?? "", /se parecen/);
  for (const [n, p] of diseno.PALETAS) assert.equal(diseno.problemaQr({ ...diseno.DISENO_INICIAL, ...p }), null, `la paleta ${n} se lee`);
  for (const estilo of ["banda", "completa"] as const) for (const [posicion] of diseno.POSICIONES) {
    const pl = diseno.plano({ ...diseno.DISENO_INICIAL, estilo, posicion }, true);
    const r = pl.qr.recuadro;
    assert.ok(pl.qr.x - r >= 0 && pl.qr.x + pl.qr.lado + r <= diseno.ANCHO && pl.qr.y - r >= 0 && pl.codigo.y < pl.pie.y, `${estilo}/${posicion}: el QR cabe en la entrada`);
  }
  assert.deepEqual(diseno.normalizar({ adornos: ["telon", "dragon", "telon", "estrellas"] }).adornos, ["telon", "estrellas"]);
  const todos = diseno.ADORNOS.map(([k]) => k);
  for (const estilo of ["banda", "completa"] as const) for (const [posicion] of diseno.POSICIONES) {
    const dd = { ...diseno.DISENO_INICIAL, estilo, posicion, adornos: todos };
    const pl = diseno.plano(dd, true);
    const r = pl.qr.recuadro, q = { x0: pl.qr.x - r, y0: pl.qr.y - r, x1: pl.qr.x + pl.qr.lado + r, y1: pl.qr.y + pl.qr.lado + r };
    for (const f of formasAdornos(dd, pl)) {
      const xs: number[] = [], ys: number[] = [];
      if (f.tipo === "circulo") { xs.push(f.x - f.r, f.x + f.r); ys.push(f.y - f.r, f.y + f.r); }
      else for (const [, a, b] of f.d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)) { xs.push(Number(a)); ys.push(Number(b)); }
      const toca = Math.max(...xs) > q.x0 && Math.min(...xs) < q.x1 && Math.max(...ys) > q.y0 && Math.min(...ys) < q.y1;
      assert.ok(!toca, `${estilo}/${posicion}: un adorno toca el QR`);
    }
  }
  paso("diseño de la entrada: valores seguros, el QR siempre oscuro sobre claro, dentro de la hoja y sin adornos encima");

  // BCV
  assert.equal(parsearBcv('<div id="dolar" class="col-sm-12"><div class="field-content"><div class="row recuadrotsmc"><div class="col-sm-6"><span> USD</span></div><div class="col-sm-6 centrado"><strong> 901,61750000 </strong></div></div></div></div>'), 901.6175);
  assert.equal(parsearBcv("<html>sin dato</html>"), null);
  paso("lectura del formato de la página del BCV");

  // Borrar la función: desaparece todo lo suyo y los bonos recuperan su saldo
  const saldoAntes = Number((await db().select().from(bonos).where(eq(bonos.id, bono.id)))[0].saldoUsd);
  assert.equal(saldoAntes, 5);
  const resumen = await t.resumenFuncion(f.id);
  assert.ok(resumen.ordenes > 5 && resumen.entradas > 5 && resumen.cobrado > 0);
  await t.eliminarFuncion(f.id);
  const quedan = await db().execute<{ n: number }>(sql`SELECT
    (SELECT count(*) FROM ordenes WHERE funcion_id = ${f.id}) + (SELECT count(*) FROM entradas WHERE funcion_id = ${f.id}) +
    (SELECT count(*) FROM butacas WHERE funcion_id = ${f.id}) + (SELECT count(*) FROM zonas WHERE funcion_id = ${f.id}) +
    (SELECT count(*) FROM funciones WHERE id = ${f.id}) + (SELECT count(*) FROM pagos) AS n`);
  assert.equal(Number(quedan.rows[0].n), 0);
  assert.equal(Number((await db().select().from(bonos).where(eq(bonos.id, bono.id)))[0].saldoUsd), 25, "el bono recupera lo que se había gastado");
  paso("borrar una función elimina compras, pagos, entradas, butacas y zonas, y devuelve el saldo de los bonos");

  // Fotos: solo se borran cuando ya nada las usa
  const { mkdir, writeFile, access } = await import("node:fs/promises");
  const path = await import("node:path");
  const carpeta = path.join(process.cwd(), "public", "uploads");
  await mkdir(carpeta, { recursive: true });
  const archivo = "0123456789abcdef0123456789abcdef.jpg", url = `/uploads/${archivo}`;
  await writeFile(path.join(carpeta, archivo), "x");
  const existe = () => access(path.join(carpeta, archivo)).then(() => true, () => false);
  const [s1] = await db().insert(schema.carrusel).values({ imagenUrl: url, titulo: "prueba" }).returning();
  const [s2] = await db().insert(schema.carrusel).values({ imagenUrl: url, titulo: "prueba 2" }).returning();
  await db().delete(schema.carrusel).where(eq(schema.carrusel.id, s1.id));
  await limpiarArchivos([url]);
  assert.equal(await existe(), true, "otra foto del carrusel todavía la usa");
  await db().delete(schema.carrusel).where(eq(schema.carrusel.id, s2.id));
  await limpiarArchivos([url, "https://ejemplo.com/ajena.jpg", "/uploads/../../package.json"]);
  assert.equal(await existe(), false);
  paso("una foto se borra solo cuando ningún registro la usa; nunca se tocan archivos ajenos");

  await db().execute(sql`TRUNCATE entradas, pagos, butacas, zonas, ordenes, cupones, bonos RESTART IDENTITY CASCADE; DELETE FROM funciones WHERE slug LIKE 'prueba-%'`);
  await db().delete(schema.salas).where(eq(schema.salas.id, sala.id));
  console.log("Todas las pruebas pasaron.");
  process.exit(0);
}
main().catch((e) => { console.error("FALLÓ:", e); process.exit(1); });
