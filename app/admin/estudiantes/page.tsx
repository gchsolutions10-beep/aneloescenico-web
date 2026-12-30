import { asc, count, eq, sql } from "drizzle-orm";
import Link from "next/link";
import { Suspense } from "react";
import Cargando from "@/app/admin/loading";
import { Ayuda } from "@/components/Ayuda";
import Aviso from "@/components/panel/Aviso";
import FichaAlumno from "@/components/panel/FichaAlumno";
import ListaFicha, { Filas } from "@/components/panel/ListaFicha";
import { db, schema } from "@/db";
import { ESTADOS_ESTUDIANTE, hoy, periodoActual, saldoSql } from "@/lib/escuela";
import { exigirAdmin } from "@/lib/sesion";
import { becaDe, etiquetaBeca, sinAcentos, usd } from "@/lib/util";

export const metadata = { title: "Estudiantes" };
type Props = { searchParams: Promise<Record<string, string>> };

async function Estudiantes({ searchParams }: Props) {
  await exigirAdmin();
  const q = await searchParams;
  const soloBecados = q.estado === "becados";
  const estado = q.estado && q.estado in ESTADOS_ESTUDIANTE ? q.estado : "activo";
  const actual = periodoActual();
  const busca = sinAcentos(q.q ?? "");
  const { estudiantes, niveles } = schema;
  const [filas, cuentas, activos] = await Promise.all([
    db().select({
      e: estudiantes, nivel: niveles.nombre,
      debe: sql<string>`(SELECT coalesce(sum(${saldoSql("c")}), 0) FROM cargos c WHERE c.estudiante_id = ${estudiantes.id} AND c.estado = 'pendiente')`,
      mora: sql<number>`(SELECT count(*)::int FROM cargos c WHERE c.estudiante_id = ${estudiantes.id} AND c.estado = 'pendiente' AND c.vence_el < ${hoy()}::date)`,
      confirmar: sql<number>`(SELECT count(*)::int FROM cargos c WHERE c.estudiante_id = ${estudiantes.id} AND c.estado = 'por_confirmar')`,
    }).from(estudiantes).leftJoin(niveles, eq(estudiantes.nivelId, niveles.id)).where(eq(estudiantes.estado, estado)).orderBy(asc(estudiantes.apellidos), asc(estudiantes.nombres)),
    db().select({ estado: estudiantes.estado, n: count() }).from(estudiantes).groupBy(estudiantes.estado),
    db().select().from(estudiantes).where(eq(estudiantes.estado, "activo")),
  ]);
  const lista = filas.filter(({ e }) => (!soloBecados || Boolean(etiquetaBeca(becaDe(e), actual))) && (!busca || sinAcentos(`${e.nombres} ${e.apellidos} ${e.repNombre} ${e.apellidos} ${e.nombres}`).includes(busca)));
  const cuantos = (x: string) => cuentas.find((c) => c.estado === x)?.n ?? 0;
  const becados = activos.filter((e) => etiquetaBeca(becaDe(e), actual)).length;
  const ver = Number(q.ver) || 0;

  const url = (extra: Record<string, string | number> = {}) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ estado: soloBecados ? "becados" : estado, q: q.q, ...extra })) if (v) u.set(k, String(v));
    return `/admin/estudiantes?${u}`;
  };
  const edad = (n: string | null) => (n ? Math.floor((Date.parse(hoy()) - Date.parse(n)) / (365.25 * 86400_000)) : null);

  return (
    <div className="pg-lf">
      <h1>Estudiantes</h1>
      {q.borrado && <Aviso mensaje="Estudiante borrado." />}
      <div className="barra-pg">
        <nav className="pestanas" aria-label="Filtrar por estado">
          {["activo", "retirado", "egresado", "rechazado"].map((x) => <Link key={x} href={`/admin/estudiantes?estado=${x}`} aria-current={!soloBecados && estado === x ? "page" : undefined}>{ESTADOS_ESTUDIANTE[x]}s<small>{cuantos(x)}</small></Link>)}
          <Link href="/admin/estudiantes?estado=becados" aria-current={soloBecados ? "page" : undefined}>Becados<small>{becados}</small></Link>
        </nav>
        <form role="search" key={`${q.estado}|${q.q}`}>
          <input type="hidden" name="estado" value={soloBecados ? "becados" : estado} />
          <input type="search" name="q" defaultValue={q.q} placeholder="Buscar por nombre o representante" aria-label="Buscar" />
          <button className="btn sec">Buscar</button>
        </form>
        <Ayuda>
          <ul>
            <li>Toca un alumno para ver su ficha al lado y cobrarle. <b>Abrir la ficha completa</b> tiene datos, representante, beca, estado de cuenta y acceso al portal.</li>
            <li>La columna Debe suma lo que falta por pagar. “En mora” indica que tiene cargos vencidos.</li>
            <li>Usa las pestañas para ver los becados, retirados o egresados. Los becados siguen contando como activos.</li>
          </ul>
        </Ayuda>
        <Link className="btn al-final" href="/admin/estudiantes/nuevo">Nuevo estudiante</Link>
      </div>
      <ListaFicha
        clave={String(ver)}
        cerrar={url()}
        vacio="Toca un alumno para ver su ficha y cobrarle."
        ficha={ver ? <FichaAlumno id={ver} cerrar={url()} volver={url({ ver })} recibo={q.recibo} /> : null}
        lista={lista.length === 0 ? <p className="lf-vacio">No hay estudiantes en esta lista.</p> : (
          <>
            <Filas
              etiqueta="Estudiantes"
              ver={ver ? String(ver) : undefined}
              columnas={[{ titulo: "Estudiante", ancho: "minmax(0, 1.6fr)" }, { titulo: "Nivel" }, { titulo: "Edad", ancho: "56px" }, { titulo: "Representante", ancho: "minmax(0, 1.2fr)" }, { titulo: "Debe", ancho: "62px", prefijo: "Debe" }, { titulo: "Estado", ancho: "118px" }]}
              filas={lista.map(({ e, nivel, debe, mora, confirmar }) => ({
                id: e.id,
                href: url({ ver: e.id }),
                celdas: [
                  `${e.apellidos}, ${e.nombres}`,
                  nivel ?? "—",
                  edad(e.fechaNacimiento) != null ? `${edad(e.fechaNacimiento)} años` : "",
                  e.repNombre || "—",
                  Number(debe) > 0 ? <b key="d">{usd(debe)}</b> : "",
                  mora > 0 ? <span key="e" className="pastilla mal">En mora</span>
                    : confirmar > 0 ? <span key="e" className="pastilla oro">Por confirmar</span>
                    : etiquetaBeca(becaDe(e), actual) ? <span key="e" className="pastilla azul">{etiquetaBeca(becaDe(e), actual)}</span>
                    : Number(debe) > 0 ? <span key="e" className="pastilla">Pendiente</span>
                    : <span key="e" className="pastilla si">Al día</span>,
                ],
              }))}
            />
            <p className="tenue" style={{ padding: "6px 12px" }}>{lista.length} {lista.length === 1 ? "estudiante" : "estudiantes"}</p>
          </>
        )}
      />
    </div>
  );
}

export default function Pagina(props: Props) {
  return <Suspense fallback={<Cargando />}><Estudiantes {...props} /></Suspense>;
}
