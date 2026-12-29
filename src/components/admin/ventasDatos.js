import { supabase, traerTodo } from "../../lib/supabase";

export const COLUMNAS_VENTA = "*, venta_items(*), pagos(id, metodo, monto, cliente_id, usuario, clientes(nombre))";

// Todas las ventas de un período { desde, hasta }, de los turnos que sean
export function traerVentas({ desde, hasta }) {
  return traerTodo(() =>
    supabase
      .from("ventas")
      .select(COLUMNAS_VENTA)
      .gte("created_at", desde.toISOString())
      .lt("created_at", hasta.toISOString())
      .order("created_at", { ascending: false })
      .order("id")
  );
}

// Totales de las ventas cobradas, por turno y por forma de pago
export function resumenDeVentas(ventas) {
  const porTurno = { mediodia: 0, noche: 0, cancha: 0 };
  const porMetodo = { efectivo: 0, transferencia: 0, cuenta_corriente: 0 };
  let cobradas = 0;
  let facturado = 0;
  for (const v of ventas) {
    if (v.estado !== "cerrado") continue;
    cobradas += 1;
    facturado += Number(v.total);
    porTurno[v.turno ?? "noche"] += Number(v.total);
    for (const p of v.pagos ?? []) porMetodo[p.metodo] += Number(p.monto);
  }
  return { cobradas, facturado, ticket: cobradas ? facturado / cobradas : 0, porTurno, porMetodo };
}
