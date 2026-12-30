import { and, asc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { ESTADOS_ESTUDIANTE } from "@/lib/escuela";
import { leerSesion } from "@/lib/sesion";
import { sinAcentos } from "@/lib/util";

const LIMITE = 8;

/** Buscador de la cabecera del panel. Solo administradores: un vendedor nunca recibe alumnos. */
export async function GET(peticion: Request) {
  const s = await leerSesion();
  if (!s || (s.rol !== "master" && s.rol !== "admin")) return Response.json({ alumnos: [] }, { status: s ? 403 : 401 });
  const palabras = sinAcentos(new URL(peticion.url).searchParams.get("q") ?? "").slice(0, 60).split(" ").filter(Boolean).slice(0, 4);
  if (palabras.join("").length < 2) return Response.json({ alumnos: [] });

  const { estudiantes, niveles } = schema;
  const donde = sql`translate(lower(${estudiantes.nombres} || ' ' || ${estudiantes.apellidos} || ' ' || ${estudiantes.repNombre}), 'áàäâéèëêíìïîóòöôúùüûñÁÀÄÂÉÈËÊÍÌÏÎÓÒÖÔÚÙÜÛÑ', 'aaaaeeeeiiiioooouuuunaaaaeeeeiiiioooouuuun')`;
  const filas = await db()
    .select({ id: estudiantes.id, nombres: estudiantes.nombres, apellidos: estudiantes.apellidos, rep: estudiantes.repNombre, estado: estudiantes.estado, nivel: niveles.nombre })
    .from(estudiantes).leftJoin(niveles, eq(estudiantes.nivelId, niveles.id))
    .where(and(...palabras.map((p) => sql`strpos(${donde}, ${p}) > 0`)))
    .orderBy(sql`${estudiantes.estado} <> 'activo'`, asc(estudiantes.apellidos), asc(estudiantes.nombres))
    .limit(LIMITE);

  const alumnos = filas.map((f) => ({
    id: f.id,
    nombre: `${f.nombres} ${f.apellidos}`,
    detalle: [f.estado === "activo" ? f.nivel : ESTADOS_ESTUDIANTE[f.estado] ?? f.estado, f.rep].filter(Boolean).join(" · "),
    href: f.estado === "solicitud" ? `/admin/inscripciones?ver=${f.id}` : `/admin/estudiantes?estado=${f.estado}&ver=${f.id}`,
  }));
  return Response.json({ alumnos }, { headers: { "Cache-Control": "no-store" } });
}
