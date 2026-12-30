"use client";
import Link from "next/link";
import { useActionState } from "react";
import { crearMiClave } from "@/lib/acciones-escuela";
import { cambiarMiClave, cambiarMiUsuario, pedirEnlaceClave, restablecerConEnlace } from "@/lib/acciones-clave";

export function FormularioOlvide() {
  const [estado, accion, enviando] = useActionState(pedirEnlaceClave, null);
  return (
    <form action={accion} className="panel">
      <h1 style={{ textAlign: "center" }}>Olvidé mi clave</h1>
      {estado?.error && <p className="nota mal" role="alert">{estado.error}</p>}
      {estado?.ok ? <p className="nota" role="status">{estado.ok}</p> : (
        <>
          <div className="campo"><label htmlFor="o-correo">Tu correo</label><input id="o-correo" name="correo" type="email" required autoComplete="username" /></div>
          <button className="btn" disabled={enviando}>{enviando ? "Enviando…" : "Enviarme el enlace"}</button>
        </>
      )}
      <Link href="/ingresar" style={{ textAlign: "center", fontSize: ".9rem" }}>← Volver a ingresar</Link>
    </form>
  );
}

export function FormularioRestablecer({ token }: { token: string }) {
  const [estado, accion, enviando] = useActionState(restablecerConEnlace, null);
  return (
    <form action={accion} className="panel">
      <h1 style={{ textAlign: "center" }}>Elige una clave nueva</h1>
      <input type="hidden" name="t" value={token} />
      {estado?.error && <p className="nota mal" role="alert">{estado.error} <Link href="/ingresar/olvide">Pedir otro enlace</Link></p>}
      <div className="campo"><label htmlFor="n-nueva">Clave nueva (mínimo 8 caracteres)</label><input id="n-nueva" name="nueva" type="password" required minLength={8} autoComplete="new-password" /></div>
      <div className="campo"><label htmlFor="n-rep">Repítela</label><input id="n-rep" name="repetir" type="password" required minLength={8} autoComplete="new-password" /></div>
      <button className="btn" disabled={enviando}>{enviando ? "Guardando…" : "Guardar clave"}</button>
    </form>
  );
}

export function FormularioMiClave() {
  const [estado, accion, enviando] = useActionState(cambiarMiClave, null);
  return (
    <form action={accion} className="panel">
      <h2>Cambiar mi clave</h2>
      {estado?.error && <p className="nota mal" role="alert">{estado.error}</p>}
      {estado?.ok && <p className="nota" role="status">{estado.ok}</p>}
      <div className="campo"><label htmlFor="m-actual">Clave actual</label><input id="m-actual" name="actual" type="password" required autoComplete="current-password" /></div>
      <div className="campo"><label htmlFor="m-nueva">Clave nueva (mínimo 8 caracteres)</label><input id="m-nueva" name="nueva" type="password" required minLength={8} autoComplete="new-password" /></div>
      <div className="campo"><label htmlFor="m-rep">Repite la clave nueva</label><input id="m-rep" name="repetir" type="password" required minLength={8} autoComplete="new-password" /></div>
      <button className="btn" disabled={enviando}>{enviando ? "Guardando…" : "Cambiar clave"}</button>
    </form>
  );
}

export function FormularioMiUsuario({ actual }: { actual: string }) {
  const [estado, accion, enviando] = useActionState(cambiarMiUsuario, null);
  return (
    <form action={accion} className="panel">
      <h2>Mi usuario</h2>
      <p className="tenue" style={{ fontSize: 14 }}>Hoy entras con <b>{actual}</b>. Puedes cambiarlo por un nombre corto, por ejemplo <b>hgonzalez</b>.</p>
      {estado?.error && <p className="nota mal" role="alert">{estado.error}</p>}
      {estado?.ok && <p className="nota" role="status">{estado.ok}</p>}
      <div className="campo"><label htmlFor="mu-usuario">Usuario nuevo</label><input id="mu-usuario" name="usuario" required autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" defaultValue={estado?.valores?.usuario} /><small>Letras, números, punto o guion, sin espacios. También puede ser un correo.</small></div>
      <div className="campo"><label htmlFor="mu-clave">Tu clave actual, para confirmar</label><input id="mu-clave" name="clave" type="password" required autoComplete="current-password" /></div>
      <button className="btn" disabled={enviando}>{enviando ? "Guardando…" : "Cambiar usuario"}</button>
    </form>
  );
}

/** Primera clave del representante. El código del enlace va después de # y solo se lee al enviar. */
export function FormularioCrearClave() {
  const [estado, accion, enviando] = useActionState(crearMiClave, null);
  return (
    <form action={(datos) => { datos.set("t", window.location.hash.slice(1)); accion(datos); }} className="panel">
      <h1 style={{ textAlign: "center" }}>Crea tu clave</h1>
      <p className="tenue" style={{ textAlign: "center" }}>Con ella entras al portal de representantes: ves lo que hay que pagar y descargas tus recibos. Tu usuario es tu correo.</p>
      {estado?.error && <p className="nota mal" role="alert">{estado.error} <Link href="/ingresar">Ingresar</Link></p>}
      <div className="campo"><label htmlFor="c-nueva">Clave (mínimo 8 caracteres)</label><input id="c-nueva" name="nueva" type="password" required minLength={8} autoComplete="new-password" /></div>
      <div className="campo"><label htmlFor="c-rep">Repítela</label><input id="c-rep" name="repetir" type="password" required minLength={8} autoComplete="new-password" /></div>
      <button className="btn" disabled={enviando}>{enviando ? "Entrando…" : "Guardar y entrar"}</button>
    </form>
  );
}
