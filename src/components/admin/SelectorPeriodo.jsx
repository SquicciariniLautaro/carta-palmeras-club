import { RANGOS_SEMANA, textoPeriodo } from "./ventasUtils";

export default function SelectorPeriodo({ valor }) {
  const { rango, setRango, desde, setDesde, hasta, setHasta, periodo } = valor;
  return (
    <div className="tarjeta flex flex-wrap items-end gap-3 p-3">
      <div className="sin-scrollbar flex gap-1 overflow-x-auto" role="group" aria-label="Período">
        {RANGOS_SEMANA.map((r) => (
          <button
            key={r.id}
            type="button"
            aria-pressed={rango === r.id}
            onClick={() => setRango(r.id)}
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium ${rango === r.id ? "bg-tinta text-fondo" : "bg-fondo text-tinta-suave hover:text-tinta"}`}
          >
            {r.nombre}
          </button>
        ))}
      </div>
      {rango === "personalizado" && (
        <div className="flex gap-2">
          <label>
            <span className="etiqueta">Desde</span>
            <input type="date" className="campo py-1.5" value={desde} max={hasta} onChange={(e) => setDesde(e.target.value)} />
          </label>
          <label>
            <span className="etiqueta">Hasta</span>
            <input type="date" className="campo py-1.5" value={hasta} min={desde} onChange={(e) => setHasta(e.target.value)} />
          </label>
        </div>
      )}
      <p className="text-xs text-tinta-suave sm:ml-auto">{periodo ? textoPeriodo(periodo) : "Elegí un rango de fechas válido."}</p>
    </div>
  );
}
