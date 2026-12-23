import { useState } from "react";
import RentabilidadResumen from "./RentabilidadResumen";
import CostoPlatos from "./CostoPlatos";
import Insumos from "./Insumos";
import CostosFijos from "./CostosFijos";
import ControlStock from "./ControlStock";

const PESTANAS = [
  { id: "resumen", nombre: "Cuánto gano" },
  { id: "platos", nombre: "Costo de los platos" },
  { id: "insumos", nombre: "Precios de insumos" },
  { id: "fijos", nombre: "Costos fijos" },
  { id: "stock", nombre: "Control de stock" },
];

// Rentabilidad (solo dueño): qué deja la cocina, las bebidas y la cancha
// después de pagar lo que cuesta cada cosa.
export default function Rentabilidad({ comidas, categorias, onCambioStock }) {
  const [pestana, setPestana] = useState("resumen");
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold">Rentabilidad</h1>
        <p className="text-sm text-tinta-suave">Qué te deja la cocina, las bebidas y la cancha después de pagar lo que cuesta cada una.</p>
      </div>
      <nav className="sin-scrollbar flex gap-1 overflow-x-auto rounded-xl bg-borde/50 p-1" aria-label="Secciones de Rentabilidad">
        {PESTANAS.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={pestana === p.id}
            onClick={() => setPestana(p.id)}
            className={`shrink-0 rounded-lg px-3 py-2 text-sm font-medium transition ${
              pestana === p.id ? "bg-papel text-tinta shadow-sm" : "text-tinta-suave hover:text-tinta"
            }`}
          >
            {p.nombre}
          </button>
        ))}
      </nav>
      {pestana === "platos" ? (
        <CostoPlatos comidas={comidas} categorias={categorias} onIr={setPestana} />
      ) : pestana === "insumos" ? (
        <Insumos />
      ) : pestana === "fijos" ? (
        <CostosFijos />
      ) : pestana === "stock" ? (
        <ControlStock onCambio={onCambioStock} />
      ) : (
        <RentabilidadResumen onIr={setPestana} />
      )}
    </div>
  );
}
