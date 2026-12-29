// Pestañas de adentro de una sección. opciones: [{ id, nombre, Icono, numero }]
// En el celular se acomodan en dos columnas: se ven todas sin deslizar.
export default function Pestanas({ opciones, valor, onCambio, etiqueta }) {
  return (
    <div className="grid grid-cols-2 gap-1 rounded-xl bg-borde/50 p-1 sm:flex sm:flex-wrap" role="tablist" aria-label={etiqueta}>
      {opciones.map(({ id, nombre, Icono, numero }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={valor === id}
          onClick={() => onCambio(id)}
          className={`flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition ${
            valor === id ? "bg-papel text-tinta shadow-sm" : "text-tinta-suave hover:text-tinta"
          }`}
        >
          {Icono && <Icono className="size-4 shrink-0" />}
          {nombre}
          {numero > 0 && <span className="cifras rounded-full bg-tinta px-1.5 text-xs font-bold text-fondo">{numero}</span>}
        </button>
      ))}
    </div>
  );
}
