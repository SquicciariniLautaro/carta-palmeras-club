// Elegir entre dos o tres vistas. opciones: [[id, nombre]]
export default function Segmentos({ opciones, valor, onCambio, etiqueta }) {
  return (
    <div className="grid auto-cols-fr grid-flow-col gap-1 rounded-xl bg-borde/50 p-1 sm:inline-grid" role="radiogroup" aria-label={etiqueta}>
      {opciones.map(([id, nombre]) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={valor === id}
          onClick={() => onCambio(id)}
          className={`min-h-11 rounded-lg px-4 py-2 text-sm font-semibold ${valor === id ? "bg-papel text-tinta shadow-sm" : "text-tinta-suave hover:text-tinta"}`}
        >
          {nombre}
        </button>
      ))}
    </div>
  );
}
