import { HORA_CORTE, fechaInput, jornadaDe } from "../../lib/formato";
import { opcionesDe } from "../../lib/opciones";
import { conPromo, entradasDePromos, precioListaDe } from "../../lib/promos";

// Turnos del negocio. La noche es la carta online; el mediodía es solo de uso interno.
// "cancha" son los cobros de los turnos de la cancha de fútbol (sección Cancha).
export const TURNOS = {
  noche: { nombre: "Noche", corto: "Noche", detalle: "Carta online y pedidos por WhatsApp" },
  mediodia: { nombre: "Mediodía", corto: "Mediodía", detalle: "Menú del mediodía · uso interno" },
  cancha: { nombre: "Cancha", corto: "Cancha", detalle: "Alquiler de la cancha de fútbol" },
};

// Comidas de las categorías de kiosco (bebidas, golosinas): llevan stock y
// no pasan por la cocina.
export function idsDeKiosco(categorias, comidas) {
  const kiosco = new Set(categorias.filter((c) => c.controla_stock).map((c) => c.id));
  return new Set(comidas.filter((c) => kiosco.has(c.categoria_id)).map((c) => c.id));
}

// ¿Hace falta la comanda? Solo si hay algo que no sea de kiosco
export function necesitaCocina(items, kiosco) {
  return items.some((i) => !i.comida_id || !kiosco.has(i.comida_id));
}

// Stock que se muestra: solo en categorías de kiosco y si está cargado
export function stockDe(comida, kiosco) {
  return kiosco.has(comida.id) && comida.stock != null ? comida.stock : null;
}

// "sin" (0 o menos), "bajo" (llegó al mínimo), "ok" o null (sin cargar)
export function estadoStock(comida) {
  if (comida.stock == null) return null;
  if (comida.stock <= 0) return "sin";
  if (comida.stock <= (comida.stock_minimo ?? 5)) return "bajo";
  return "ok";
}

export const ESTADOS_STOCK = {
  sin: { nombre: "Sin stock", clase: "bg-brasa/15 text-brasa" },
  bajo: { nombre: "Queda poco", clase: "bg-amber-100 text-amber-900" },
  ok: { nombre: "Hay", clase: "bg-emerald-100 text-emerald-900" },
};

// Comidas de kiosco con stock bajo o sin stock (para el aviso del panel)
export function conStockBajo(categorias, comidas) {
  const kiosco = idsDeKiosco(categorias, comidas);
  return comidas.filter((c) => kiosco.has(c.id) && c.activo && ["sin", "bajo"].includes(estadoStock(c)));
}

// Recorrido de un pedido: nuevo → en preparación → en camino → entregado → cobrado.
// "Cobrado" (cerrado) = se registró el pago: solo esas ventas cuentan en la facturación.
// Los cancelados se eliminan automáticamente (no quedan en el historial).
export const ESTADOS = {
  pendiente: { nombre: "Nuevo", clase: "bg-brasa/15 text-brasa border-brasa/40", color: "#c2371c" },
  en_preparacion: { nombre: "En preparación", clase: "bg-amber-100 text-amber-900 border-amber-300", color: "#d97706" },
  enviado: { nombre: "En camino", clase: "bg-sky-100 text-sky-900 border-sky-300", color: "#0284c7" },
  entregado: { nombre: "Entregado", clase: "bg-violet-100 text-violet-900 border-violet-300", color: "#7c3aed" },
  cerrado: { nombre: "Cobrado", clase: "bg-emerald-100 text-emerald-900 border-emerald-300", color: "#059669" },
  cancelado: { nombre: "Cancelado", clase: "bg-borde text-tinta-suave border-borde", color: "#6b5b4e" },
};

// Pedidos que todavía falta cobrar (se muestran en el tablero), en orden
export const ESTADOS_ABIERTOS = ["pendiente", "en_preparacion", "enviado", "entregado"];

export function estaAbierto(venta) {
  return ESTADOS_ABIERTOS.includes(venta.estado);
}

// La entrega viaja en la nota: "Envío a domicilio: …" o "Retira en el local"
export function esEnvio(venta) {
  return /^env[ií]o a domicilio/i.test(venta?.nota ?? "");
}

// Nombre del estado según el tipo de pedido (en camino / listo para retirar / servido)
export function nombreEstado(venta, estado = venta.estado) {
  if (estado === "enviado") {
    if (venta.origen === "manual") return "Servido";
    return esEnvio(venta) ? "En camino" : "Listo para retirar";
  }
  return ESTADOS[estado]?.nombre ?? estado;
}

// Próximo paso del pedido y el texto del botón que lo hace avanzar
export function siguientePaso(venta) {
  switch (venta.estado) {
    case "pendiente":
      return { estado: "en_preparacion", texto: venta.origen === "web" ? "Confirmar pedido" : "Pasar a cocina" };
    case "en_preparacion":
      return {
        estado: "enviado",
        texto: venta.origen === "manual" ? "Marcar servido" : esEnvio(venta) ? "Salió el delivery" : "Listo para retirar",
      };
    case "enviado":
      return { estado: "entregado", texto: "Marcar entregado" };
    case "entregado":
      return { estado: "cerrado", texto: "Cobrar y cerrar cuenta" };
    default:
      return null;
  }
}

export const METODOS_PAGO = {
  efectivo: { nombre: "Efectivo" },
  transferencia: { nombre: "Transferencia" },
  cuenta_corriente: { nombre: "Cuenta corriente" },
};

// "Efectivo $ 5.000 + Transferencia $ 17.000"
export function textoPagos(pagos, formatear) {
  return (pagos ?? []).map((p) => `${METODOS_PAGO[p.metodo]?.nombre ?? p.metodo} ${formatear(p.monto)}`).join(" + ");
}

// Lo que se puede vender en la caja: una entrada por comida (o por variante, si
// las tiene) y una por cada combo o 2x1 vigente.
//   piezas: lo que sale de la cocina o de la heladera con cada unidad
//   precioLista: lo que vale sin la promo (null si no tiene)
export function entradasDeComidas(comidas, promos = []) {
  const lista = [];
  for (const c of [...comidas].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"))) {
    const { variantes } = opcionesDe(c);
    for (const variante of variantes.length ? variantes.map((v) => v.nombre) : [null]) {
      const deLista = precioListaDe(c, variante);
      if (deLista == null) continue; // todavía sin precio: no se puede vender
      const rebaja = conPromo(c, variante, promos);
      lista.push({
        valor: variante ? `${c.id}|${variante}` : c.id,
        comida: c,
        variante,
        nombre: variante ? `${c.nombre} · ${variante}` : c.nombre,
        precio: rebaja?.precio ?? deLista,
        precioLista: rebaja ? deLista : null,
        promo: rebaja?.promo ?? null,
        piezas: [{ comida: c, variante, cantidad: 1 }],
      });
    }
  }
  return [...entradasDePromos(promos, comidas), ...lista];
}

// Lo que se manda a la base por cada línea
export function itemParaBase(entrada, cantidad, { regalo = false, aclaracion } = {}) {
  const base = { cantidad, comida_id: entrada.comida?.id ?? null, variante: entrada.variante ?? null };
  return entrada.grupo ? { ...base, promo_id: entrada.promo.id } : { ...base, regalo, aclaracion: regalo ? aclaracion : undefined };
}

// "hace 5 min", "hace 2 h 10 min"
export function tiempoDesde(iso, ahora) {
  const minutos = Math.max(0, Math.floor((ahora - new Date(iso).getTime()) / 60000));
  if (minutos < 1) return "recién";
  if (minutos < 60) return `hace ${minutos} min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `hace ${horas} h${minutos % 60 ? ` ${minutos % 60} min` : ""}`;
  const dias = Math.floor(horas / 24);
  return `hace ${dias} día${dias === 1 ? "" : "s"}`;
}

// Períodos para las secciones de dinero (gastos, finanzas)
export const RANGOS_MES = [
  { id: "mes", nombre: "Este mes" },
  { id: "mes_anterior", nombre: "Mes anterior" },
  { id: "30", nombre: "Últimos 30 días" },
  { id: "anio", nombre: "Este año" },
  { id: "personalizado", nombre: "Personalizado" },
];

// Todos los períodos: del día al año
export const RANGOS_TODOS = [
  { id: "hoy", nombre: "Hoy" },
  { id: "ayer", nombre: "Ayer" },
  { id: "semana", nombre: "Esta semana" },
  { id: "semana_anterior", nombre: "Semana anterior" },
  ...RANGOS_MES,
];

// "2026-10-02" → Date local a las 00:00
export function desdeInput(texto) {
  const [a, m, d] = texto.split("-").map(Number);
  return new Date(a, m - 1, d);
}

// "2026-10-02" → cuándo empieza esa jornada (a las 6 de la mañana)
export function inicioJornada(texto) {
  const d = desdeInput(texto);
  d.setHours(HORA_CORTE);
  return d;
}

// Devuelve { desde, hasta } (hasta exclusivo) o null si el rango es inválido.
// Los días son jornadas de 6 a 6.
export function calcularRango(rango, desdeTexto, hastaTexto) {
  const hoy = inicioJornada(hoyInput());
  const primero = (anio, mes) => new Date(anio, mes, 1, HORA_CORTE);
  const manana = new Date(hoy);
  manana.setDate(manana.getDate() + 1);

  if (rango === "hoy") return { desde: hoy, hasta: manana };
  if (rango === "ayer") {
    const desde = new Date(hoy);
    desde.setDate(desde.getDate() - 1);
    return { desde, hasta: hoy };
  }
  if (rango === "7" || rango === "30") {
    const desde = new Date(hoy);
    desde.setDate(desde.getDate() - (Number(rango) - 1));
    return { desde, hasta: manana };
  }
  if (rango === "semana" || rango === "semana_anterior") {
    const lunes = new Date(hoy);
    lunes.setDate(lunes.getDate() - ((lunes.getDay() + 6) % 7));
    if (rango === "semana") return { desde: lunes, hasta: manana };
    const anterior = new Date(lunes);
    anterior.setDate(anterior.getDate() - 7);
    return { desde: anterior, hasta: lunes };
  }
  if (rango === "mes") return { desde: primero(hoy.getFullYear(), hoy.getMonth()), hasta: manana };
  if (rango === "mes_anterior") {
    return { desde: primero(hoy.getFullYear(), hoy.getMonth() - 1), hasta: primero(hoy.getFullYear(), hoy.getMonth()) };
  }
  if (rango === "anio") return { desde: primero(hoy.getFullYear(), 0), hasta: manana };
  if (!desdeTexto || !hastaTexto) return null;
  const desde = inicioJornada(desdeTexto);
  const hasta = inicioJornada(hastaTexto);
  hasta.setDate(hasta.getDate() + 1);
  if (hasta <= desde) return null;
  return { desde, hasta };
}

// La jornada de hoy (a las 2 de la mañana todavía es la de ayer)
export function hoyInput() {
  return jornadaDe(new Date());
}

// "2026-12-30" → "2026-12-28" (el lunes de esa semana)
export function lunesDe(texto) {
  const d = desdeInput(texto);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return fechaInput(d);
}

// "16/10/2026 al 31/10/2026" para títulos de reportes y nombres de archivo
export function textoPeriodo(periodo) {
  const fin = new Date(periodo.hasta.getTime() - 864e5);
  const f = (d) => d.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" });
  return f(periodo.desde) === f(fin) ? f(fin) : `${f(periodo.desde)} al ${f(fin)}`;
}

export function sufijoArchivo(periodo) {
  return `${fechaInput(periodo.desde)}_a_${fechaInput(periodo.hasta.getTime() - 864e5)}`;
}

export function unidadesDeVenta(venta) {
  return (venta.venta_items ?? []).reduce((acc, i) => acc + i.cantidad, 0);
}

// Facturación (solo ventas cobradas) por día, incluyendo días sin ventas
export function facturacionPorDia(ventas, desde, hasta) {
  const totales = new Map();
  for (const v of ventas) {
    if (v.estado !== "cerrado") continue;
    const clave = jornadaDe(v.created_at);
    totales.set(clave, (totales.get(clave) ?? 0) + Number(v.total));
  }
  const dias = [];
  const cursor = new Date(desde);
  // Para rangos muy largos limitamos a 366 barras
  while (cursor < hasta && dias.length < 366) {
    const clave = jornadaDe(cursor);
    dias.push({ clave, fecha: new Date(cursor), total: totales.get(clave) ?? 0 });
    cursor.setDate(cursor.getDate() + 1);
  }
  return dias;
}

// Las 5 comidas más vendidas (por unidades) entre las ventas cobradas (sin lo que salió sin cargo)
export function masVendidas(ventas, limite = 5) {
  const porNombre = new Map();
  for (const v of ventas) {
    if (v.estado !== "cerrado") continue;
    for (const item of v.venta_items ?? []) {
      if (item.regalo) continue;
      const clave = item.comida_id ?? `nombre:${item.nombre}`;
      const actual = porNombre.get(clave) ?? { nombre: item.nombre, unidades: 0, total: 0 };
      actual.unidades += item.cantidad;
      actual.total += Number(item.subtotal);
      porNombre.set(clave, actual);
    }
  }
  return [...porNombre.values()].sort((a, b) => b.unidades - a.unidades || b.total - a.total).slice(0, limite);
}

// Lo que vale en la carta lo que salió sin cargo
export function valorSinCargo(items) {
  return (items ?? []).filter((i) => i.regalo).reduce((acc, i) => acc + Number(i.precio_lista ?? 0) * i.cantidad, 0);
}

// Lo que ya se pagó de una venta (señas) y lo que falta
export function pagadoDeVenta(venta) {
  return (venta?.pagos ?? []).reduce((acc, p) => acc + Number(p.monto), 0);
}

export function faltaCobrar(venta) {
  return Math.round((Number(venta.total) - pagadoDeVenta(venta)) * 100) / 100;
}

// Carta que se usa según la hora: hasta las 17 h el mediodía, después la noche
export function turnoPorHora(fecha = new Date()) {
  const hora = fecha.getHours();
  return hora >= 6 && hora < 17 ? "mediodia" : "noche";
}
