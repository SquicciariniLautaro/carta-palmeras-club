const formatoPrecio = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  maximumFractionDigits: 0,
});

// 12000 → "$ 12.000"
export function formatearPrecio(numero) {
  return formatoPrecio.format(Number(numero) || 0);
}

// Precio que se cobra: el promo si existe, si no el normal
export function precioFinal(comida) {
  return Number(comida.precio_promo ?? comida.precio);
}

export function tienePromo(comida) {
  return comida.precio_promo != null && Number(comida.precio_promo) < Number(comida.precio);
}

const formatoFechaHora = new Intl.DateTimeFormat("es-AR", {
  day: "2-digit",
  month: "2-digit",
  year: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23", // 21:15 y no 9:15 p. m.
});

export function formatearFechaHora(iso) {
  return formatoFechaHora.format(new Date(iso));
}

const formatoDia = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit" });

export function formatearDia(fecha) {
  return formatoDia.format(fecha);
}

// "Hamburguésa" → "hamburguesa": para buscar sin importar tildes ni mayúsculas
export function normalizarTexto(texto) {
  return (texto || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

// Fecha local en formato YYYY-MM-DD (para inputs type="date")
export function fechaInput(fecha) {
  const d = new Date(fecha);
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  const dia = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mes}-${dia}`;
}

// La jornada va de 6 a 6: lo vendido a las 2 de la mañana es de la noche
// anterior. Es la misma regla que _jornada() en la base.
export const HORA_CORTE = 6;

// Fecha y hora → jornada "YYYY-MM-DD"
export function jornadaDe(fecha) {
  const d = new Date(fecha);
  d.setHours(d.getHours() - HORA_CORTE);
  return fechaInput(d);
}

const formatoPesos = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

// 12000.5 → "$ 12.000,50" (para caja, arqueos y reportes)
export function formatearPesos(numero) {
  return formatoPesos.format(Number(numero) || 0);
}

const formatoFecha = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" });
const formatoHora = new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

// Acepta un ISO, un Date o una fecha "2026-10-16" (sin hora: se toma como día local)
function aFecha(valor) {
  if (typeof valor === "string" && /^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    const [a, m, d] = valor.split("-").map(Number);
    return new Date(a, m - 1, d);
  }
  return new Date(valor);
}

// "16/10/2026"
export function formatearFecha(valor) {
  return formatoFecha.format(aFecha(valor));
}

// "21:34"
export function formatearHora(valor) {
  return formatoHora.format(new Date(valor));
}

// 0.256 → "25,6 %"
export function formatearPorcentaje(valor) {
  return `${(Number(valor) * 100).toLocaleString("es-AR", { maximumFractionDigits: 1 })} %`;
}

// "1 venta" / "3 ventas"
export function cantidad(n, uno, varios) {
  const numero = Number(n ?? 0);
  return `${numero} ${numero === 1 ? uno : varios}`;
}
