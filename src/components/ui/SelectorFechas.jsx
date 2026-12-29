import { textoPeriodo } from "../admin/ventasUtils";

// Elegir el período. valor: lo que devuelve usePeriodo · rangos: [{ id, nombre }]
export default function SelectorFechas({ valor, rangos, children }) {
  const { rango, setRango, desde, setDesde, hasta, setHasta, periodo } = valor;
  return (
    <div className="tarjeta flex flex-wrap items-end gap-3 p-3">
      <label className="w-full sm:w-48">
        <span className="etiqueta">Período</span>
        <select className="campo" value={rango} onChange={(e) => setRango(e.target.value)}>
          {rangos.map((r) => (
            <option key={r.id} value={r.id}>
              {r.nombre}
            </option>
          ))}
        </select>
      </label>
      {rango === "personalizado" && (
        <div className="grid w-full grid-cols-2 gap-2 sm:w-auto">
          <label>
            <span className="etiqueta">Desde</span>
            <input type="date" className="campo" value={desde} max={hasta} onChange={(e) => setDesde(e.target.value)} />
          </label>
          <label>
            <span className="etiqueta">Hasta</span>
            <input type="date" className="campo" value={hasta} min={desde} onChange={(e) => setHasta(e.target.value)} />
          </label>
        </div>
      )}
      {children}
      {periodo && <p className="w-full text-xs text-tinta-suave sm:ml-auto sm:w-auto sm:pb-3">{textoPeriodo(periodo)}</p>}
    </div>
  );
}
