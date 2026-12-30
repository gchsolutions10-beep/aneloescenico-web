import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import FormularioSolicitud from "@/components/Inscripciones";
import { Portada } from "@/components/Piezas";
import { db, schema } from "@/db";
import { getConfig } from "@/lib/datos";
import { exigirRepresentante } from "@/lib/sesion";

export const metadata: Metadata = { title: "Inscribir estudiante", robots: { index: false } };

async function Formulario() {
  const s = await exigirRepresentante();
  const [{ inscripciones }, [yo]] = await Promise.all([getConfig(), db().select().from(schema.usuarios).where(eq(schema.usuarios.id, s.id))]);
  if (!inscripciones.abierto) return <p className="aviso">Las inscripciones están cerradas en este momento. Te avisaremos cuando abran.</p>;
  return <FormularioSolicitud representante={{ nombre: yo.nombre, cedula: yo.cedula, telefono: yo.telefono, correo: yo.correo }} />;
}

export default function Inscribir() {
  return (
    <>
      <Portada ceja="Portal de representantes" titulo={<>Inscribir <em>estudiante</em></>} texto="La escuela revisa la solicitud, confirma el grupo y te escribe por WhatsApp. Al aprobarla, verás aquí lo que hay que pagar." />
      <section className="seccion">
        <div className="contenedor" style={{ maxWidth: 620 }}>
          <Suspense fallback={<p className="tenue">Cargando…</p>}><Formulario /></Suspense>
          <p style={{ marginTop: 24 }}><Link href="/portal">← Volver al portal</Link></p>
        </div>
      </section>
    </>
  );
}
