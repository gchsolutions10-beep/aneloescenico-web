@AGENTS.md

# A-Nelo Escénico

Sitio, taquilla y gestión de **A-Nelo | Escuela de Teatro** (Acarigua, Venezuela). Interfaz, código y commits en **español**.

- Producción: https://aneloescenico.vercel.app · Vercel + Neon + Vercel Blob. Todo lo construido está en producción.
- Rama de trabajo y de producción: `claude/dazzling-ride-eelsip`. No abrir PR sin que lo pidan.
- La base de Neon se abre en Vercel › Storage › Open in Neon (no está en la organización personal de Neon).

## Dónde está cada cosa

- Cierre de venta: `yaPaso` = inicio + `HORAS_CIERRE` (3 h). Bloquea apartar, vender y reportar pagos; `finalizarPasadas` las marca finalizadas (cron diario, Taquilla y Funciones del panel); `getFunciones` las saca de "próximas" por hora.
- Taquilla: `apartarEnTaquilla` / `cobrarApartado` / `liberarApartado` (órdenes `canal=taquilla`, `estado=apartada` con `venceEl`); el cobro en sala está en `cobrarEnSala`. Ticket con datos de Pago Móvil/transferencia y QR (`cobros`).
- Anular: `anularEntradas` marca `entradas.anuladaEl` (la butaca vuelve a libre); con devolución inserta un pago `devolucion` negativo. Toda cuenta de entradas filtra `anulada_el IS NULL`.
- `lib/taquilla.ts`: butacas, apartado de 15 min, pagos, bonos (`saldoBono` no descuenta), reservas (estado `bloqueada` + `butacas.reserva`), venta en sala. `estadoPlano(f, "publico")` muestra las reservadas como vendidas.
- Llegada en el plano: `estadoPlano(f, "equipo")` marca `i` ("d" en la sala, "f" salió) en las vendidas; el público nunca lo recibe y ve apartadas/en pago/reservadas como vendidas. `components/panel/SalaEnVivo.tsx` en Validar y Cierre.
- Cupones (`lib/cupones.ts`): función `soloCupon` (una sola zona gratis, la web no vende); cupón = código que vale por N entradas, canjeable en varias veces (cupón bloqueado con FOR UPDATE). Canje público en `/cupon/CODIGO` → `/funciones/slug?cupon=…`, nombre obligatorio, orden `canal=cupon` pagada a $0 (pago `cortesia`). Panel: pestaña Cupones y hoja `/admin/funciones/[id]/cupones`. Sorteo opcional (`sortearButacas`/`repartirJuntos`): grupos enteros por lado y zigzag por filas; butacas `bloqueada` con `reserva = "Cupón XXX-XXX"` y `cupones.butacas`; intercambiar, asignar a mano, repetir y deshacer solo en cupones sin usar. Nombres desde Excel pegado: `leerLista` + `nombrarCupones` (al azar entre cupones de la misma cantidad). Ruleta (`funciones.ruleta_cupon`, `girarRuleta` + `elegirGrupo`): en cada giro planifica al azar a todos los cupones pendientes por tramos libres (zigzag, grandes al centro) y le da al que gira su lugar en ese plan; bloqueo `pg_advisory_xact_lock(4201, funcion)`; se gira una vez; sin `updateTag` en la acción (redibujaría la página antes de girar). Búsqueda por nombre pegado (`resolverCupon`, por función en `/funciones/slug`). `moverEntradasCupon` mueve entradas de un cupón usado (mismo QR). `numerarAlFinal` (pestaña Butacas): sillas agregadas al final sin cambiar las demás. `emitirCupones`/`deshacerEmision`: emite las entradas de los sorteados a nombre de la etiqueta; la tarjeta es la entrada: `deCupon` en `lib/puerta.ts` resuelve el código del cupón a su grupo (entrada parcial), y `/cupon/CODIGO` lleva al equipo a Validar y al público usado a su orden.
- Marco del panel (`components/panel/Marco.tsx`, `admin.css`): menú de 212px (>1150px), íconos de 60px (601–1150) y barra inferior en teléfono (≤600); cabecera única con `Buscador` (alumnos por `app/api/panel/alumnos`, solo administradores). El h1 de las pantallas del menú queda oculto a la vista (`data-raiz`): cada página conserva un solo h1. `--h` es el alto de controles, `--abajo` el de la barra inferior (súmalo a lo fijo abajo). No usar la clase `sec` para otra cosa que botones secundarios.
- Lista con ficha (partes 2 y 3 del rediseño): página en `<div className="pg-lf">` con `ListaFicha` + `Filas` (`components/panel/ListaFicha.tsx`); la selección va en `?ver=ID` y la ficha se arma en el servidor con `<Ficha titulo cerrar pie>` (secciones `.tramo`, datos `.pares`, renglones `.renglon`). Acciones desde una ficha: campo oculto `volver` (`volver()` en `lib/acciones-escuela.ts`). `FichaAlumno` es la ficha resumida con cobro. Franja de cifras: `.cifras > .cifra`.
- Plano único: `MapaButacas` con `publico` (solo disponible/vendida) o del equipo (todos los estados, llegada y ficha `infoButaca` al tocar una butaca no elegible). Mismo plano en Taquilla, Validar, Cierre y la ficha de la función.
- `lib/puerta.ts`: solo se da entrada el día de la función (hora de Venezuela); `ingresosDeOtroDia` / `deshacerIngresosDeOtroDia` corrigen ingresos marcados otro día (aviso en la Taquilla). Validación QR, salida temporal y regreso (`movimientos_puerta`). Sin QR: `buscarEnPuerta` (código, butaca, nombre sin acentos o teléfono; solo funciones de hoy) y "Dar entrada sin QR" en la ficha del plano (`?sinqr=1`) muestran el aviso de pedir identificación. El QR apunta a `/admin/validar?c=CODIGO`.
- `lib/diseno-entrada.ts` + `lib/adornos.ts` + `components/TarjetaEntrada.tsx`: una sola geometría (300 × 500) para la entrada web y el PDF (`app/api/entradas/[codigo]`). QR siempre oscuro sobre claro (contraste ≥ 4.5), ningún adorno encima.
- `components/MisCompras.tsx`: compras guardadas en el teléfono del comprador (localStorage, solo el código) y página `/mis-entradas`; estados por `app/api/mis-compras`. Con sesión del equipo, abrir `/orden/…` no guarda la compra (y la quita si estaba).
- Envío de entradas: botón de WhatsApp al confirmar en `/admin/pagos` (`mensajeEntradas` en `lib/util.ts`); "Todas las compras" en esa página tiene búsqueda, filtros y páginas, sin tope (listas con tope ocultan compras viejas). Correo opcional con Resend, configurado en el panel; sin dominio propio no se usa.
- `lib/cierre.ts` + `/admin/cierre`: cierre por funciones (dinero real sin bonos, bonos, cortesías, llegada en vivo el día de la función, ritmo por tramos de 10 min). Colores de barras validados: `#b3293f` (en la sala) y `#a87a1f` (salió y vuelve).
- QR de pago: `cobros.pagoMovil.qrUrl` / `transferencia.qrUrl` (SubirImagen `sinRecorte`), descarga en `app/api/qr-pago`.
- Inscripciones: interruptor en `configuracion` clave `inscripciones` `{abierto, periodo, mesInicio}` (cerrado por defecto; `getConfig` para pintar, `leerInscripciones` sin caché para decidir). Público `/inscripciones` (sin cuenta, honeypot, `enviarSolicitud` valida y evita repetidos con `pg_advisory_xact_lock(4202, hashtext(correo))`; misma respuesta exista o no). Portal `/portal/inscribir` con sesión; `/portal/registro` redirige. Grupo: `niveles.edad_min/max` + `sugerirNivel`. `aprobarInscripcion` crea/vincula la cuenta (`claveHash = SIN_CLAVE`), cobra la inscripción del período y deja `fecha_ingreso` en el mes de inicio si es futuro (la mensualidad la genera el cron). Renovar: `renovarEstudiante`, marca en `estudiantes.periodo_inscripcion`. Clave: `avisoInscripcion` genera un enlace de 7 días `/ingresar/crear-clave#token` (tokens_clave con prefijo `inv:`); el token va tras `#` y se devuelve a la pantalla, nunca en la URL del panel ni en registros.
- Cobros de la escuela: saldo = `cargos.monto_usd` (nunca cambia) − `beca_usd` − `perdonado_usd` − `abonos`; usar siempre `saldoSql`/`cargosConSaldo` (nunca sumar `monto_usd` de pendientes) y calcular en centavos. `abonos` solo se crean al confirmar (`aplicar`, único camino: cargos FOR UPDATE, suma aplicada = recibido); mientras está reportado el cargo queda `por_confirmar`. Cobrado = abonos / `reportes_pago.monto_usd` (dinero real; `monto_reportado_usd` si se corrigió). `detalle` del recibo es copia (`abono`, `queda`, `descuento`); el motivo del perdón nunca va al representante. `components/panel/Reparto.tsx` en la ficha y Cobranza. Adelantar un mes usa `generarMensualidades(..., adelanto)`. `completarAbonos` cubre pagos sin abono (idempotente).
- Inscripciones `diasPago` (0–60, 7) fija el vencimiento de la inscripción; "Primera mensualidad" se guarda en `estudiantes.fecha_ingreso` (mes futuro = día 1).
- Becas (`estudiantes.beca_*`: porcentaje, primer y último mes, qué cubre): `monto_usd` es el precio completo y `beca_usd` lo cubierto; con 100% el cargo nace `pagado` sin recibo y se muestra "Becado" (`esBecado`). La regla por mes está en `generarMensualidades` (SQL) y `becaCubreMes` (`lib/util.ts`): cambiar las dos juntas. `aplicarBeca` recalcula solo pendientes sin abonos ni perdón y conserva lo ya becado de meses pasados. `beca_en_monto` marca los cargos viejos ya rebajados: no se recalculan. `components/panel/CamposBeca.tsx` (ficha, aprobar, inscribir, renovar); las que vencen salen en el Inicio.
- Precio acordado: `acordarPrecio` suma la diferencia a `perdonado_usd` (la familia ve "Descuento de la escuela"); `components/panel/Acuerdo.tsx`, reparto en `repartirAcuerdo`.
- `lib/escuela.ts`, `lib/reportes.ts`, `lib/archivos.ts` (limpieza de Blob), `lib/reinicio.ts` (reiniciar datos, conserva cuentas master).
- Cuenta de soporte del programador: `SOPORTE_USUARIO` / `SOPORTE_CLAVE` en Vercel (lógica en `lib/acciones.ts`).
- Guía del cliente: `docs/instructivo/plantilla.html` + `capturas/` → `python3 docs/instructivo/armar.py https://aneloescenico.vercel.app`. Si cambia una pantalla descrita, actualizar texto y captura.

## Reglas que ya costaron errores

- Next.js 16 con `cacheComponents`: consultar `node_modules/next/dist/docs/`. `proxy.ts` en vez de middleware. `cookies`/`searchParams` dentro de `<Suspense>`; `connection()` antes de usar la hora. `updateTag` en las acciones.
- `"use server"` solo exporta funciones async; una página solo exporta `default`/`metadata`/config.
- Lint `react-hooks`: sin `Date.now()` en el render (helpers como `haceHoras`), sin `setState` síncrono en efectos.
- Arreglos en `sql` de Drizzle: como JSON (`jsonb_array_elements_text(${JSON.stringify(x)}::jsonb)`).
- Butacas y entradas: UPDATE condicionado, nunca leer y luego escribir.
- Acciones redirigen con `?ok=${Date.now()}`.
- Migraciones: `db/schema.ts` → `npx drizzle-kit generate --name <nombre>`; se aplican en cada build. Tabla nueva → sumarla al TRUNCATE de `lib/reinicio.ts`. Imagen nueva guardada en una columna o JSON → sumarla a `enUso` de `lib/archivos.ts`.
- La zona (precio) de una butaca vive en `butacas.zona_id` por función; la entrada vendida guarda su zona y precio propios.

## Verificar antes de subir

```bash
npx tsc --noEmit && npx eslint app components lib pruebas && npm run prueba && npx next build
```

Local: Postgres en el puerto 5433 (`/var/tmp/anelo-pg/data`, arrancar con `pg_ctl` como `postgres`), variables en `.env.local`. `npm run prueba` vacía funciones y compras de la base local. `next build` prerenderiza con los datos del momento: recompilar después de cargar datos de prueba, y matar el `next start` anterior antes de levantar otro.

## Privacidad

Nada de claves ni del correo personal del programador en el repositorio, la guía o servicios externos. La clave del cliente la entrega el programador en persona.
