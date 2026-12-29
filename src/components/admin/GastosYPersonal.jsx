import { useState } from "react";
import CostosFijos from "./CostosFijos";
import Gastos from "./Gastos";
import Segmentos from "../ui/Segmentos";

// Lo que se paga: los gastos de cada día, y el personal y costos que se repiten
export default function GastosYPersonal({ onCambio }) {
  const [vista, setVista] = useState("gastos");
  return (
    <div className="space-y-4">
      <Segmentos
        etiqueta="Gastos o costos fijos"
        valor={vista}
        onCambio={setVista}
        opciones={[
          ["gastos", "Gastos y pagos"],
          ["fijos", "Personal y costos fijos"],
        ]}
      />
      {vista === "gastos" ? <Gastos onCambio={onCambio} /> : <CostosFijos onCambio={onCambio} />}
    </div>
  );
}
