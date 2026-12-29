import { supabase } from "../../lib/supabase";
import { fechaInput } from "../../lib/formato";
import { imprimirCuenta, imprimirTicket } from "../../lib/impresion";
import { desdeInput } from "./ventasUtils";

// Turno con su cuenta: el alquiler, lo que consumieron (bebidas, comida, lo que va sin cargo) y lo pagado
export const COLUMNAS_TURNO =
  "*, ventas(id, numero, estado, total, created_at, cliente_nombre, turno, origen, nota, venta_items(*), pagos(id, metodo, monto, nota, usuario, cliente_id, clientes(nombre)))";

// "20:00:00" → minutos desde las 00
export function aMinutos(hora) {
  const [h, m] = String(hora).split(":").map(Number);
  return h * 60 + m;
}

// 1290 → "21:30" (pasada la medianoche vuelve a 00:00)
export function aHora(minutos) {
  const total = ((minutos % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

// "2026-12-05" + 1 → "2026-12-06"
export function sumarDias(fecha, dias) {
  const d = desdeInput(fecha);
  d.setDate(d.getDate() + dias);
  return fechaInput(d);
}

// Turnos de madrugada (ej.: los de las 00:00): son de la noche anterior. Se guardan
// con su fecha real (el 00:00 del sábado es del sábado, así la base controla bien que
// no se pisen con el de las 23:00 del viernes), pero se ven en la grilla del viernes.
export const CORTE_MADRUGADA = 6 * 60; // antes de las 06:00 es "pasada la medianoche"
export const esMadrugada = (desde) => aMinutos(desde) < CORTE_MADRUGADA;
// Día de la grilla (noche) → fecha real del turno
export const fechaReal = (noche, desde) => (esMadrugada(desde) ? sumarDias(noche, 1) : noche);
// Fecha real del turno → día de la grilla en el que se ve
export const nocheDe = (t) => (esMadrugada(t.desde) ? sumarDias(t.fecha, -1) : t.fecha);
// Lo mismo para el día de la semana de un turno fijo (0 = domingo)
export const diaReal = (dia, desde) => (esMadrugada(desde) ? (Number(dia) + 1) % 7 : Number(dia));
export const diaNocheDe = (f) => (esMadrugada(f.desde) ? (f.dia_semana + 6) % 7 : f.dia_semana);

export function textoDuracion(minutos) {
  const h = Math.floor(minutos / 60);
  const m = minutos % 60;
  return [h ? `${h} h` : "", m ? `${m} min` : ""].filter(Boolean).join(" ");
}

export function horario(t) {
  const inicio = aMinutos(t.desde);
  return `${aHora(inicio)} a ${aHora(inicio + t.minutos)}`;
}

export const redondo = (n) => Math.round(n * 100) / 100;

// Estado de la plata de un turno: el total (alquiler + consumos), lo pagado (señas incluidas) y lo que falta
export const estaCobrado = (t) => t.ventas?.estado === "cerrado";
export const totalTurnoDe = (t) => Number(t.ventas?.total ?? t.precio);
export const pagadoDe = (t) => (t.ventas?.pagos ?? []).reduce((acc, p) => acc + Number(p.monto), 0);
export const estaSenado = (t) => !estaCobrado(t) && pagadoDe(t) > 0;
export const restaDe = (t) => redondo(totalTurnoDe(t) - pagadoDe(t));
// Lo que consumieron (todo lo que no es el alquiler)
export const consumosDe = (t) => (t.ventas?.venta_items ?? []).filter((i) => i.comida_id != null || !/^Alquiler de cancha/.test(i.nombre));

// La cuenta del turno sin cobrar (alquiler + consumos − seña) para llevarle al cliente
export function imprimirCuentaTurno(t) {
  const nombre = `${t.cliente_nombre} · Cancha ${horario(t)}`;
  if (t.ventas) {
    imprimirCuenta({ ...t.ventas, cliente_nombre: nombre }, t.ventas.pagos ?? []);
    return;
  }
  imprimirCuenta({
    numero: null,
    created_at: new Date().toISOString(),
    cliente_nombre: nombre,
    total: t.precio,
    venta_items: [{ nombre: "Alquiler de cancha", cantidad: 1, precio_unitario: t.precio, subtotal: t.precio }],
  });
}

export async function imprimirTicketDeVenta(ventaId) {
  const { data } = await supabase.from("ventas").select("*, venta_items(*), pagos(metodo, monto)").eq("id", ventaId).single();
  if (data) imprimirTicket(data, data.pagos ?? []);
}
