import { CONSEJOS } from "./costosUtils";

// Qué conviene hacer con el precio: subirlo, mantenerlo o que se puede bajar
export default function Consejo({ analisis: a }) {
  const c = CONSEJOS[a.pierde ? "perdida" : a.consejo];
  return <span className={`inline-block rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${c.clase}`}>{c.nombre}</span>;
}
