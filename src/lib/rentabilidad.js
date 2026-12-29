// Cuentas de la rentabilidad. Solo números: no toca la base ni la pantalla,
// así se puede probar solo (npm run probar).
//
//   ganancia real = ventas − costo de lo vendido − gastos variables − costos fijos
//                   − deudas perdonadas (ventas fiadas que no se van a cobrar)
//
// El costo de lo vendido NO es lo que se compró: lo que quedó en la heladera
// todavía es del negocio. En el kiosco es la cuenta de siempre:
//   stock inicial + compras − stock final contado = lo vendido + lo que faltó
// La semana va de lunes a lunes: el final de una es el inicial de la siguiente.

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
  if (modo === "horas" || modo === "turno") return (n(monto) * n(cantidad) * 52) / 12;
  if (modo === "semanal") return (n(monto) * 52) / 12;
  if (modo === "duracion") return n(cantidad) > 0 ? n(monto) / n(cantidad) : 0;
  return n(monto);
}

// Lo que se paga por semana: por turno y por hora es exacto; lo mensual, promedio
export function costoSemanal(f) {
  if (f.modo === "horas" || f.modo === "turno") return n(f.monto) * n(f.cantidad);
  if (f.modo === "semanal") return n(f.monto);
  return (n(f.mensual ?? costoMensual(f)) * 12) / 52;
}

// La parte de un costo fijo que toca entre dos fechas
export function costoEntre(f, desde, hasta) {
  if (["horas", "turno", "semanal"].includes(f.modo)) return (costoSemanal(f) * diasDelPeriodo(desde, hasta)) / 7;
  return parteDelMes(f.mensual, desde, hasta);
}

const GRUPOS_COCINA = ["cocina", "descartables"];

// Cuenta del stock, línea por línea:
//   se usó = inicial + compras − final
//   diferencia = lo que tendría que haber (inicial + compras − lo que salió por ventas) − lo contado
// Si no se contó el final, se toma lo que tendría que haber. Los pesos usan lo
// que costaba cada cosa en cada punta y lo que se pagó de verdad por las compras.
export function analizarStock(stock) {
  return stock.map((x) => {
    const costo = n(x.costo_final ?? x.costo);
    const conInicial = x.inicial != null;
    const teorico = conInicial ? n(x.inicial) + n(x.compras) - n(x.salida) : null;
    const contado = x.final != null;
    const final = contado ? n(x.final) : teorico;
    const completo = conInicial && contado;
    const comprasPlata = n(x.compras_monto) + n(x.compras_sin_precio) * costo;
    const inicialPlata = n(x.inicial) * n(x.costo_inicial ?? costo);
    const finalPlata = n(final) * costo;
    const usado = completo ? n(x.inicial) + n(x.compras) - n(x.final) : n(x.salida);
    return {
      ...x,
      clave: `${x.clase}-${x.id}`,
      cocina: x.clase === "insumo" && GRUPOS_COCINA.includes(x.grupo),
      sinCosto: x.costo == null,
      teorico,
      contado,
      completo,
      final,
      usado,
      diferencia: completo ? redondear(teorico - n(x.final)) : null, // positivo: falta
      inicialPlata,
      comprasPlata,
      finalPlata,
      usadoPlata: completo ? inicialPlata + comprasPlata - finalPlata : n(x.salida) * costo,
      salidaPlata: n(x.salida) * costo,
      diferenciaPlata: completo ? redondear(teorico - n(x.final)) * costo : 0,
    };
  });
}
const redondear = (x) => Math.round(x * 1000) / 1000;

// Lo que el conteo agrega al costo de lo vendido: faltantes, desperdicio y lo que
// se usó en platos que no tienen receta.
function mermaDe(lineas, costoVendido) {
  if (!lineas.some((l) => l.completo)) return 0;
  const merma = suma(lineas.filter((l) => l.completo), (l) => l.usadoPlata - l.salidaPlata);
  // Costo de los platos cargado a ojo: ya está adentro de lo que se usó
  const aOjo = Math.max(0, costoVendido - suma(lineas, (l) => l.salidaPlata));
  return aOjo > costoVendido * 0.02 ? Math.max(0, merma - aOjo) : merma;
}

// datos: lo que devuelve datos_rentabilidad (o una semana, que además trae el
// stock) · fijos: filas de costos_fijos
export function calcularRentabilidad(datos, fijos, { desde, hasta }) {
  const delArea = (id) => (p) => (id === "cocina" ? p.area === "noche" || p.area === "mediodia" : p.area === id);
  const variables = datos.gastos.filter((g) => g.clase === "variable");
  const stock = datos.stock ? analizarStock(datos.stock) : null;
  // Limpieza, cancha y otros insumos: lo que se usó o, si no se cuentan, lo que se compró
  const deInsumos = (grupos) =>
    suma((stock ?? []).filter((l) => l.clase === "insumo" && grupos.includes(l.grupo)), (l) => (l.completo ? l.usadoPlata : l.comprasPlata));
  const areas = {};
  for (const { id } of AREAS) {
    const productos = datos.productos.filter(delArea(id));
    const costo = suma(productos, (p) => p.costo);
    const a = {
      ventas: suma(productos, (p) => p.ventas),
      costo,
      faltantes:
        id === "cancha" ? 0 : stock ? mermaDe(stock.filter((l) => (id === "kiosco" ? l.clase === "producto" : l.cocina)), costo) : id === "kiosco" ? n(datos.faltantes) : 0,
      variables: suma(variables.filter((g) => g.area === id), (g) => g.monto) + (id === "cancha" ? deInsumos(["cancha"]) : 0),
      personal: suma(fijos.filter((f) => f.rubro === "personal"), (f) => (costoEntre(f, desde, hasta) * n(f[`pct_${id}`])) / 100),
      fijos: suma(fijos, (f) => (costoEntre(f, desde, hasta) * n(f[`pct_${id}`])) / 100),
      perdones: 0,
      sinCosto: suma(productos, (p) => p.sin_costo),
    };
    areas[id] = cerrar(a);
  }
  const partes = Object.values(areas);
  const generales = suma(variables.filter((g) => g.area === "general"), (g) => g.monto) + deInsumos(["limpieza", "otros"]);
  const total = cerrar({
    ventas: suma(partes, (a) => a.ventas),
    costo: suma(partes, (a) => a.costo),
    faltantes: suma(partes, (a) => a.faltantes),
    variables: suma(partes, (a) => a.variables) + generales,
    personal: suma(partes, (a) => a.personal),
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
    stock,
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
  return { ...a, otrosFijos: a.fijos - a.personal, aporte, resultado, margen: a.ventas > 0 ? resultado / a.ventas : null };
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

// Una semana de rentabilidad_semanas() con todas sus cuentas
export function calcularSemana(semana) {
  const [a, m, d] = semana.desde.split("-").map(Number);
  const desde = new Date(a, m - 1, d);
  const hasta = new Date(a, m - 1, d + 7);
  const r = calcularRentabilidad(semana, semana.fijos, { desde, hasta });
  const del = (f) => suma(semana.dias, f);
  const ingreso = { efectivo: del((x) => x.efectivo), transferencia: del((x) => x.transferencia), otros: del((x) => x.ingresos) };
  const egreso = { compras: del((x) => x.compras), gastos: del((x) => x.gastos) };
  ingreso.total = ingreso.efectivo + ingreso.transferencia + ingreso.otros;
  egreso.total = egreso.compras + egreso.gastos;
  const lineas = r.stock;
  const plata = {
    inicial: suma(lineas, (l) => l.inicialPlata),
    compras: suma(lineas, (l) => l.comprasPlata),
    final: suma(lineas, (l) => l.finalPlata),
    faltantes: suma(lineas, (l) => l.diferenciaPlata),
  };
  plata.usado = plata.inicial + plata.compras - plata.final;
  return {
    ...r,
    desde: semana.desde,
    hastaFecha: hasta,
    cierre: semana.cierre,
    dias: semana.dias,
    ingreso,
    egreso,
    saldo: ingreso.total - egreso.total,
    fiado: del((x) => x.fiado),
    retiros: del((x) => x.retiros),
    bonificado: semana.bonificado ?? { cortesias: 0, promos: 0 },
    stockPlata: plata,
    contados: {
      total: lineas.length,
      inicial: lineas.filter((l) => l.inicial_contado).length,
      final: lineas.filter((l) => l.contado).length,
    },
    sinPrecio: suma(lineas, (l) => (n(l.compras_sin_precio) > 0 ? 1 : 0)),
    fijosCargados: semana.fijos.length,
    productos: semana.productos,
  };
}

// Personal y demás costos fijos que le tocan a cada plato (o a cada bebida):
//   lo que se paga por semana ÷ lo que se vende por semana
// promedio: { platos, kiosco } unidades por semana (promedio_ventas())
export function repartoPorPlato(fijos, promedio) {
  const parte = (id, unidades) => {
    const semanal = (lista) => suma(lista, (f) => (costoSemanal(f) * n(f[`pct_${id}`])) / 100);
    const personal = semanal(fijos.filter((f) => f.rubro === "personal"));
    const otros = semanal(fijos.filter((f) => f.rubro !== "personal"));
    const u = n(unidades);
    return { semanaPersonal: personal, semanaOtros: otros, unidades: u, personal: u > 0 ? personal / u : 0, otros: u > 0 ? otros / u : 0 };
  };
  return { cocina: parte("cocina", promedio?.platos), kiosco: parte("kiosco", promedio?.kiosco) };
}

// % del precio que tiene que quedar limpio, después de pagar todo, si no se puso otro
export const GANANCIA_OBJETIVO = 20;
// Entre el precio sugerido y este tanto más, conviene dejarlo como está
const MARGEN_PARA_BAJAR = 1.3;
const TOLERANCIA = 0.03;

// Qué conviene hacer con un precio:
//   total = ingredientes + personal + demás costos fijos que le tocan
//   sugerido = precio con el que queda la ganancia buscada, redondeado a $ 100
export function analizarPrecio({ directo, reparto, precio, objetivo = GANANCIA_OBJETIVO }) {
  if (directo == null) return { directo: null, consejo: "sin_costo" };
  const meta = Math.min(Math.max(n(objetivo), 0), 90) / 100;
  const { personal, otros } = reparto;
  const total = directo + personal + otros;
  const sugerido = Math.ceil(total / (1 - meta) / 100) * 100;
  const tiene = precio != null && precio > 0;
  const ganancia = tiene ? precio - total : null;
  const consejo = !tiene ? "sin_precio" : precio < sugerido * (1 - TOLERANCIA) ? "subir" : precio > sugerido * MARGEN_PARA_BAJAR ? "bajar" : "mantener";
  return { directo, personal, otros, total, sugerido, ganancia, margen: tiene ? ganancia / precio : null, pierde: tiene && ganancia < 0, consejo };
}
