import { usePaginas } from "../../hooks/usePaginas";
import Paginas from "./Paginas";

const ANCHOS = { md: ["md:block", "md:hidden"], lg: ["lg:block", "lg:hidden"] };

// Lista en páginas: tabla en la compu y tarjetas en el celular (sin deslizar
// para el costado).
//   columnas: [{ titulo, celda: (fila) => nodo, derecha, clase, enTarjeta }]
//     enTarjeta: "titulo" (arriba a la izquierda), "valor" (arriba a la derecha),
//                "no" (no va) o nada (renglón con su título)
//   acciones: (fila) => botones
//   desde: "md" | "lg", a partir de qué ancho se ve como tabla
export default function TablaPaginada({ columnas, filas, porPagina = 10, reinicio = "", nombre, clave = (f) => f.id, acciones, claseFila, vacio = "No hay nada para mostrar.", desde = "md" }) {
  const { visibles, paginador } = usePaginas(filas, porPagina, reinicio);
  if (filas.length === 0) return <p className="tarjeta p-6 text-center text-sm text-tinta-suave">{vacio}</p>;

  const [verTabla, verTarjetas] = ANCHOS[desde];
  const de = (lugar) => columnas.filter((c) => c.enTarjeta === lugar);
  const renglones = columnas.filter((c) => !c.enTarjeta);
  return (
    <div className="space-y-3">
      <div className={`tarjeta hidden overflow-x-auto ${verTabla}`}>
        <table className="cifras w-full text-left text-sm">
          <thead className="text-xs text-tinta-suave">
            <tr className="border-b border-borde">
              {columnas.map((c) => (
                <th key={c.titulo} scope="col" className={`px-3 py-2.5 font-medium ${c.derecha ? "text-right" : ""}`}>
                  {c.titulo}
                </th>
              ))}
              {acciones && (
                <th scope="col" className="px-3 py-2.5">
                  <span className="sr-only">Acciones</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {visibles.map((f) => (
              <tr key={clave(f)} className={`border-b border-borde/60 last:border-0 hover:bg-borde/30 ${claseFila?.(f) ?? ""}`}>
                {columnas.map((c) => (
                  <td key={c.titulo} className={`px-3 py-2.5 ${c.derecha ? "text-right whitespace-nowrap" : ""} ${c.clase ?? ""}`}>
                    {c.celda(f)}
                  </td>
                ))}
                {acciones && (
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1">{acciones(f)}</div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className={`space-y-2 ${verTarjetas}`}>
        {visibles.map((f) => (
          <li key={clave(f)} className={`tarjeta cifras p-3 text-sm ${claseFila?.(f) ?? ""}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 font-semibold">
                {de("titulo").map((c) => (
                  <div key={c.titulo}>{c.celda(f)}</div>
                ))}
              </div>
              <div className="shrink-0 text-right font-bold">
                {de("valor").map((c) => (
                  <div key={c.titulo}>{c.celda(f)}</div>
                ))}
              </div>
            </div>
            {renglones.length > 0 && (
              <dl className="mt-2 space-y-1 text-xs">
                {renglones.map((c) => {
                  const valor = c.celda(f);
                  if (valor == null || valor === "" || valor === "—") return null;
                  return (
                    <div key={c.titulo} className="flex justify-between gap-3">
                      <dt className="shrink-0 text-tinta-suave">{c.titulo}</dt>
                      <dd className="min-w-0 text-right">{valor}</dd>
                    </div>
                  );
                })}
              </dl>
            )}
            {acciones && <div className="mt-2 flex flex-wrap justify-end gap-1.5 empty:hidden">{acciones(f)}</div>}
          </li>
        ))}
      </ul>

      <Paginas paginador={paginador} nombre={nombre} />
    </div>
  );
}
