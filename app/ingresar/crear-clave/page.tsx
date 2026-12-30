import type { Metadata } from "next";
import { FormularioCrearClave } from "@/components/Claves";
import "../../admin/admin.css";

export const metadata: Metadata = { title: "Crear mi clave", robots: { index: false }, referrer: "no-referrer" };

export default function CrearClave() {
  return <main className="adm adm-ingreso"><FormularioCrearClave /></main>;
}
