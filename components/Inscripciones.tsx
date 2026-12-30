"use client";
import Link from "next/link";
import { startTransition, useActionState, useState } from "react";
import { enviarInscripcion, inscribirDesdePortal } from "@/lib/acciones-escuela";
import { MAX_HERMANOS } from "@/lib/util";

export type Representante = { nombre: string; cedula: string; telefono: string; correo: string };

/** Formulario de inscripción: público (sin cuenta) o desde el portal, con los datos del representante ya puestos. */
export default function FormularioSolicitud({ representante }: { representante?: Representante }) {
  const [estado, accion, enviando] = useActionState(representante ? inscribirDesdePortal : enviarInscripcion, null);
  const [ninos, setNinos] = useState([0]);

  if (estado?.enviado) {
    const varios = estado.enviado.creadas > 1;
    return (
      <div className="caja" role="status">
        <h2>¡Solicitud enviada!</h2>
        <p style={{ margin: 0 }}>Recibimos {varios ? "las solicitudes" : "la solicitud"}. <strong>La escuela te escribirá por WhatsApp</strong> para confirmar el grupo, el horario y cómo pagar.</p>
        <p className="tenue" style={{ margin: 0 }}>No tienes que hacer nada más por ahora. <Link href="/">Volver al inicio</Link></p>
      </div>
    );
  }

  return (
    // Se envía sin reiniciar el formulario: si hay un error, todo lo escrito se conserva.
    <form action={accion} onSubmit={(e) => { e.preventDefault(); const datos = new FormData(e.currentTarget); startTransition(() => accion(datos)); }} className="formulario">
      <fieldset className="grupo-campos">
        <legend>Representante</legend>
        <div className="campo"><label htmlFor="i-nombre">Tu nombre y apellido</label><input id="i-nombre" name="repNombre" required autoComplete="name" defaultValue={representante?.nombre} /></div>
        <div className="campo"><label htmlFor="i-cedula">Cédula</label><input id="i-cedula" name="repCedula" required autoComplete="off" defaultValue={representante?.cedula} /></div>
        <div className="campo"><label htmlFor="i-tel">WhatsApp</label><input id="i-tel" name="repTelefono" type="tel" required autoComplete="tel" placeholder="0412 1234567" defaultValue={representante?.telefono} /></div>
        <div className="campo">
          <label htmlFor="i-correo">Correo</label>
          <input id="i-correo" name="repCorreo" type="email" required autoComplete="email" defaultValue={representante?.correo} readOnly={Boolean(representante)} />
          {!representante && <small className="tenue">Será tu usuario para entrar al portal de representantes.</small>}
        </div>
      </fieldset>

      {ninos.map((k, i) => (
        <fieldset key={k} className="grupo-campos">
          <legend>{ninos.length > 1 ? `Niño o joven ${i + 1}` : "Niño o joven"}</legend>
          <div className="campo"><label htmlFor={`n-nom-${k}`}>Nombres</label><input id={`n-nom-${k}`} name="nombres" required /></div>
          <div className="campo"><label htmlFor={`n-ape-${k}`}>Apellidos</label><input id={`n-ape-${k}`} name="apellidos" required /></div>
          <div className="campo"><label htmlFor={`n-nac-${k}`}>Fecha de nacimiento</label><input id={`n-nac-${k}`} name="fechaNacimiento" type="date" required /></div>
          <div className="campo"><label htmlFor={`n-obs-${k}`}>¿Algo que debamos saber? (alergias, condiciones, experiencia)</label><textarea id={`n-obs-${k}`} name="observaciones" /></div>
          {ninos.length > 1 && <div><button type="button" className="boton sec" onClick={() => setNinos(ninos.filter((x) => x !== k))}>Quitar</button></div>}
        </fieldset>
      ))}
      {ninos.length < MAX_HERMANOS && <div><button type="button" className="boton sec" onClick={() => setNinos([...ninos, Math.max(...ninos) + 1])}>+ Agregar un hermano</button></div>}

      <label className="autorizo"><input type="checkbox" name="autorizo" required /> <span>Soy su representante y autorizo su inscripción en la escuela.</span></label>
      <div className="trampa" aria-hidden="true"><label>No llenar<input name="sitio" tabIndex={-1} autoComplete="off" /></label></div>
      {estado?.error && <p className="aviso error" role="alert">{estado.error}</p>}
      <div><button className="boton" disabled={enviando}>{enviando ? "Enviando…" : "Enviar solicitud"}</button></div>
    </form>
  );
}
