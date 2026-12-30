import type { Metadata } from "next";
import Link from "next/link";
import FormularioSolicitud from "@/components/Inscripciones";
import { Portada } from "@/components/Piezas";
import { getConfig, getNiveles } from "@/lib/datos";
import { enlaceWhatsApp, monto, nombreMes } from "@/lib/util";

export const metadata: Metadata = { title: "Inscripciones", description: "Inscribe a tus hijos en la escuela de teatro A-Nelo Escénico." };

export default async function Inscripciones() {
  const [{ inscripciones: ins, escuela }, niveles] = await Promise.all([getConfig(), getNiveles()]);
  const wa = escuela.whatsapp ? enlaceWhatsApp(escuela.whatsapp, "Hola, quiero información sobre las inscripciones.") : "";

  if (!ins.abierto) {
    return (
      <>
        <Portada ceja="Inscripciones" titulo={<>Inscripciones <em>cerradas</em></>} texto="En este momento no estamos recibiendo solicitudes. Escríbenos y te avisamos cuando abran." />
        <section className="seccion"><div className="contenedor" style={{ maxWidth: 640, display: "flex", gap: 12, flexWrap: "wrap" }}>
          {wa && <a className="boton" href={wa} target="_blank" rel="noopener">Escribir por WhatsApp</a>}
          <Link className="boton sec" href="/contacto">Contáctanos</Link>
        </div></section>
      </>
    );
  }

  return (
    <>
      <Portada ceja="Inscripciones abiertas" titulo={<>Inscripciones <em>{ins.periodo}</em></>} texto={`${ins.mesInicio ? `Las clases empiezan en ${nombreMes(ins.mesInicio)}. ` : ""}Llena un solo formulario, aunque sean varios hermanos. No necesitas crear una clave: la escuela te escribe por WhatsApp.`} />
      {niveles.length > 0 && (
        <section className="seccion">
          <div className="contenedor">
            <div className="cabecera-seccion"><h2>Nuestros grupos</h2></div>
            <div className="niveles">
              {niveles.map((n) => (
                <div key={n.id} className="nivel fijo">
                  {n.edades && <span className="edades">{n.edades}</span>}
                  <h3>{n.nombre}</h3>
                  {n.horario && <p><strong>Horario:</strong> {n.horario}</p>}
                  {monto(n.montoInscripcion) && <p>Inscripción: <strong>{monto(n.montoInscripcion)}</strong></p>}
                  {monto(n.montoMensualidad) && <p>Mensualidad: <strong>{monto(n.montoMensualidad)}</strong></p>}
                </div>
              ))}
            </div>
            <p className="tenue" style={{ marginBottom: 0 }}>No tienes que elegir grupo: la escuela lo confirma según la edad.</p>
          </div>
        </section>
      )}
      <section className="seccion">
        <div className="contenedor" style={{ maxWidth: 620 }}>
          <div className="cabecera-seccion"><h2>Tus datos</h2></div>
          <p className="tenue">¿Ya tienes cuenta? <Link href="/portal/inscribir">Inscribe desde tu portal</Link>.</p>
          <FormularioSolicitud />
        </div>
      </section>
    </>
  );
}
