import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import { fechaInput } from "../lib/formato";
import { entradasDeComidas, idsDeKiosco, itemParaBase, stockDe } from "../components/admin/ventasUtils";
import { usePromos } from "./usePromos";

const MAX_POR_LINEA = 50;
export const claveLinea = (l) => `${l.valor}|${l.regalo ? 1 : 0}`;

// Lo que se va tocando para vender: líneas, totales, stock y si va a la cocina.
// Lo comparten la venta en caja y "Sumar a la cuenta".
// sinCargo: lo que se toca entra sin cargo
export function useLineasVenta({ comidas, categorias, sinCargo: sinCargoInicial = false }) {
  const promos = usePromos();
  const [lineas, setLineas] = useState([]); // [{ valor, cantidad, regalo }]
  const [sinCargo, setSinCargo] = useState(sinCargoInicial);
  const [menuHoy, setMenuHoy] = useState([]);

  // Platos del menú de hoy: tienen su propio grupo de botones
  useEffect(() => {
    let activo = true;
    supabase
      .from("menu_dia")
      .select("comida_id")
      .eq("fecha", fechaInput(new Date()))
      .order("orden")
      .then(({ data }) => activo && setMenuHoy((data ?? []).map((f) => f.comida_id)));
    return () => {
      activo = false;
    };
  }, []);

  const kiosco = useMemo(() => idsDeKiosco(categorias, comidas), [categorias, comidas]);
  const entradas = useMemo(() => entradasDeComidas(comidas, promos), [comidas, promos]);
  const porValor = useMemo(() => new Map(entradas.map((e) => [e.valor, e])), [entradas]);

  const completas = lineas.map((l) => ({ ...l, entrada: porValor.get(l.valor) })).filter((l) => l.entrada);
  const valorDeLista = (l) => (l.entrada.precioLista ?? l.entrada.precio) * l.cantidad;
  const aCobrar = completas.filter((l) => !l.regalo).reduce((acc, l) => acc + l.entrada.precio * l.cantidad, 0);
  const bonificado = completas.filter((l) => l.regalo).reduce((acc, l) => acc + valorDeLista(l), 0);
  const paraCocina = completas.some((l) => l.entrada.piezas.some((p) => !kiosco.has(p.comida.id)));

  // Stock que no alcanza (la venta se registra igual y queda en negativo)
  const pedidas = new Map();
  for (const l of completas) {
    for (const p of l.entrada.piezas) {
      const cantidad = (pedidas.get(p.comida.id)?.cantidad ?? 0) + p.cantidad * l.cantidad;
      pedidas.set(p.comida.id, { comida: p.comida, cantidad });
    }
  }
  const sinStock = [...pedidas.values()].filter(({ comida, cantidad }) => stockDe(comida, kiosco) != null && cantidad > stockDe(comida, kiosco));

  function sumar(valor, regalo = sinCargo, delta = 1) {
    // Un combo o un 2x1 ya tienen su precio: no van sin cargo
    const linea = { valor, regalo: regalo && !porValor.get(valor)?.grupo };
    const k = claveLinea(linea);
    setLineas((prev) => {
      if (!prev.some((l) => claveLinea(l) === k)) return delta > 0 ? [...prev, { ...linea, cantidad: delta }] : prev;
      return prev
        .map((l) => (claveLinea(l) === k ? { ...l, cantidad: Math.min(MAX_POR_LINEA, l.cantidad + delta) } : l))
        .filter((l) => l.cantidad > 0);
    });
  }

  const quitar = (linea) => setLineas((prev) => prev.filter((l) => claveLinea(l) !== claveLinea(linea)));

  // Pasa una línea de "se cobra" a "sin cargo" (o al revés), juntándola si ya había otra igual
  function alternarSinCargo(linea) {
    setLineas((prev) => {
      const otra = { valor: linea.valor, cantidad: linea.cantidad, regalo: !linea.regalo };
      const resto = prev.filter((l) => claveLinea(l) !== claveLinea(linea));
      const igual = resto.find((l) => claveLinea(l) === claveLinea(otra));
      if (!igual) return prev.map((l) => (claveLinea(l) === claveLinea(linea) ? otra : l));
      return resto.map((l) => (l === igual ? { ...l, cantidad: Math.min(MAX_POR_LINEA, l.cantidad + linea.cantidad) } : l));
    });
  }

  const paraBase = (aclaracion) => completas.map((l) => itemParaBase(l.entrada, l.cantidad, { regalo: l.regalo, aclaracion }));

  return {
    lineas: completas,
    entradas,
    kiosco,
    menuHoy,
    categorias,
    sinCargo,
    setSinCargo,
    sumar,
    quitar,
    alternarSinCargo,
    aCobrar,
    bonificado,
    haySinCargo: completas.some((l) => l.regalo),
    paraCocina,
    sinStock,
    paraBase,
  };
}
