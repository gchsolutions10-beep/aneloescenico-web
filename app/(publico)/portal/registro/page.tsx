import { redirect } from "next/navigation";

/** Ya no se crean cuentas sueltas: la cuenta nace al aprobar la inscripción. Se conserva el enlace antiguo. */
export default function Registro() {
  redirect("/inscripciones");
}
