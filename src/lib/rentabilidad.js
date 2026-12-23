// Cuentas de la rentabilidad. Solo números: no toca la base ni la pantalla,
// así se puede probar solo (npm run probar).
//
//   ganancia real = ventas − costo de lo vendido − gastos variables − costos fijos
//                   − deudas perdonadas (ventas fiadas que no se van a cobrar)
//
// El costo de lo vendido NO es lo que se compró: lo que quedó en la heladera
// todavía es del negocio. En el kiosco es la cuenta de siempre:
//   stock inicial + compras − stock final contado = lo vendido + lo que faltó

export const AREAS = [
  { id: "cocina", nombre: "Cocina" },
  { id: "kiosco", nombre: "Bebidas y kiosco" },
  { id: "cancha", nombre: "Cancha" },
];

const n = (x) => Number(x) || 0;
const suma = (lista, f) => lista.reduce((acc, x) => acc + n(f(x)), 0);

// Lo que corresponde de un costo mensual entre dos fechas (hasta sin incluir).
// Va día por día, así un mes entero da justo el monto del mes.
export function parteDelMes(mensual, desde, hasta) {
  let total = 0;
  const dia = new Date(desde.getFullYear(), desde.getMonth(), desde.getDate());
  while (dia < hasta) {
    total += n(mensual) / new Date(dia.getFullYear(), dia.getMonth() + 1, 0).getDate();
    dia.setDate(dia.getDate() + 1);
  }
  return total;
}

export function diasDelPeriodo(desde, hasta) {
  return Math.round((hasta - desde) / 864e5);
}

// Costo por mes de un costo fijo (la misma cuenta que hace la base)
export function costoMensual({ modo, monto, cantidad }) {
  if (modo === "horas") return (n(monto) * n(cantidad) * 52) / 12;
  if (modo === "duracion") return n(cantidad) > 0 ? n(monto) / n(cantidad) : 0;
  return n(monto);
}

// datos: lo que devuelve datos_rentabilidad · fijos: filas de costos_fijos
export function calcularRentabilidad(datos, fijos, { desde, hasta }) {
  const delArea = (id) => (p) => (id === "cocina" ? p.area === "noche" || p.area === "mediodia" : p.area === id);
  const variables = datos.gastos.filter((g) => g.clase === "variable");
  const areas = {};
  for (const { id } of AREAS) {
    const productos = datos.productos.filter(delArea(id));
    const a = {
      ventas: suma(productos, (p) => p.ventas),
      costo: suma(productos, (p) => p.costo),
      faltantes: id === "kiosco" ? n(datos.faltantes) : 0,
      variables: suma(variables.filter((g) => g.area === id), (g) => g.monto),
      fijos: parteDelMes(suma(fijos, (f) => (n(f.mensual) * n(f[`pct_${id}`])) / 100), desde, hasta),
      perdones: 0,
      sinCosto: suma(productos, (p) => p.sin_costo),
    };
    areas[id] = cerrar(a);
  }
  const partes = Object.values(areas);
  const generales = suma(variables.filter((g) => g.area === "general"), (g) => g.monto);
  const total = cerrar({
    ventas: suma(partes, (a) => a.ventas),
    costo: suma(partes, (a) => a.costo),
    faltantes: suma(partes, (a) => a.faltantes),
    variables: suma(partes, (a) => a.variables) + generales,
    fijos: suma(partes, (a) => a.fijos),
    perdones: n(datos.perdones), // no son de un área
    sinCosto: suma(partes, (a) => a.sinCosto),
  });

  // Punto de equilibrio: cuánto hay que vender para cubrir los fijos
  const dias = diasDelPeriodo(desde, hasta);
  const porPeso = total.ventas > 0 ? total.aporte / total.ventas : 0; // lo que deja cada $ 1 vendido
  const equilibrio = total.fijos > 0 && porPeso > 0 ? total.fijos / porPeso : null;

  const horas = n(datos.cancha.minutos) / 60;
  const costoCancha = areas.cancha.ventas - areas.cancha.resultado;
  const mercaderia = datos.gastos.filter((g) => g.clase === "mercaderia");
  return {
    areas,
    total,
    generales,
    dias,
    equilibrio,
    equilibrioPorDia: equilibrio == null ? null : equilibrio / dias,
    cancha: {
      turnos: n(datos.cancha.turnos),
      horas,
      ingresoHora: horas > 0 ? areas.cancha.ventas / horas : null,
      costoHora: horas > 0 ? costoCancha / horas : null,
      gananciaHora: horas > 0 ? areas.cancha.resultado / horas : null,
    },
    comprasCocina: suma(mercaderia.filter((g) => g.area === "cocina"), (g) => g.monto),
    gastosFijosCargados: suma(datos.gastos.filter((g) => g.clase === "fijo"), (g) => g.monto),
    delivery: suma(datos.gastos.filter((g) => g.categoria === "Delivery y transporte"), (g) => g.monto),
    envios: n(datos.envios),
  };
}

// aporte = lo que deja antes de pagar los fijos · resultado = ganancia real
function cerrar(a) {
  const aporte = a.ventas - a.costo - a.faltantes - a.variables;
  const resultado = aporte - a.fijos - a.perdones;
  return { ...a, aporte, resultado, margen: a.ventas > 0 ? resultado / a.ventas : null };
}

// Costo de una receta: líneas { insumo_id, cantidad } en gramos, mililitros o
// unidades. null si está vacía o si a algún insumo le falta el precio.
export function costoReceta(lineas, insumos) {
  if (lineas.length === 0) return null;
  let total = 0;
  for (const l of lineas) {
    const i = insumos.get(l.insumo_id);
    if (!i || i.costo == null) return null;
    total += costoLinea(l, i);
  }
  return Math.round(total * 100) / 100;
}

export function costoLinea(linea, insumo) {
  return (n(linea.cantidad) * n(insumo.costo)) / (insumo.unidad === "un" ? 1 : 1000);
}

// Cuánto sale un plato en el local y con delivery, y cuánto deja.
//   directo: ingredientes (o el costo de compra de una bebida)
//   trabajo y gas: minutos × lo que cuesta la hora. Sirven para comparar platos
//   y poner precios; en el resultado del mes el sueldo y el gas se cuentan una
//   sola vez, como costos fijos.
export function costoPlato({ directo, minutos = 0, precio, turno, ajustes }) {
  const objetivo = Math.min(n(ajustes.margen_objetivo ?? MARGEN_OBJETIVO), 95) / 100;
  const horas = n(minutos) / 60;
  const trabajo = horas * n(ajustes.hora_cocina);
  const gas = horas * n(ajustes.gas_hora);
  const delivery = n(ajustes[`delivery_${turno}`]);
  if (directo == null) return { directo: null, trabajo, gas, delivery, objetivo };
  const local = directo + trabajo + gas;
  const conDelivery = local + delivery;
  const tienePrecio = precio != null && precio > 0;
  return {
    directo,
    trabajo,
    gas,
    delivery,
    objetivo,
    local,
    conDelivery,
    sugerido: Math.ceil(directo / (1 - objetivo) / 100) * 100,
    margen: tienePrecio ? (precio - directo) / precio : null,
    gananciaDirecta: tienePrecio ? precio - directo : null,
    gananciaLocal: tienePrecio ? precio - local : null,
    gananciaDelivery: tienePrecio ? precio - conDelivery : null,
  };
}

// Margen sobre los ingredientes que se busca si el dueño no puso otro:
// 65 % = los ingredientes son el 35 % del precio.
export const MARGEN_OBJETIVO = 65;
