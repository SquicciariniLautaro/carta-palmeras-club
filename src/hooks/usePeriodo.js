import { useMemo, useState } from "react";
import { fechaInput } from "../lib/formato";
import { calcularRango, hoyInput } from "../components/admin/ventasUtils";

// Estado del período elegido (semana, mes o fechas a mano)
export function usePeriodo(inicial = "semana") {
  const [rango, setRango] = useState(inicial);
  const [desde, setDesde] = useState(() => fechaInput(new Date(new Date().getFullYear(), new Date().getMonth(), 1)));
  const [hasta, setHasta] = useState(hoyInput);
  const periodo = useMemo(() => calcularRango(rango, desde, hasta), [rango, desde, hasta]);
  return { rango, setRango, desde, setDesde, hasta, setHasta, periodo };
}
