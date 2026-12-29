// Pruebas de las cuentas (rentabilidad, precios y promos): npm run probar
import assert from "node:assert/strict";
import { analizarPrecio, analizarStock, calcularRentabilidad, calcularSemana, costoEntre, costoMensual, costoReceta, costoSemanal, parteDelMes, repartoPorPlato } from "../src/lib/rentabilidad.js";
import { cartaConPromos, conPromo, entradasDePromos, estadoPromo, textoVigencia } from "../src/lib/promos.js";
import { itemParaPedido } from "../src/lib/opciones.js";
import { jornadaDe } from "../src/lib/formato.js";

let total = 0;
function prueba(nombre, fn) {
  total++;
  fn();
  console.log("  ok   ", nombre);
}
const cerca = (a, b, que = "valor") => assert.ok(Math.abs(a - b) < 0.01, `${que}: esperaba ${b} y dio ${a}`);
const dia = (a, m, d) => new Date(a, m - 1, d);

console.log("\nCuentas de rentabilidad");
prueba("un mes entero da justo el monto del mes (28, 30 y 31 días)", () => {
  cerca(parteDelMes(310000, dia(2026, 12, 1), dia(2027, 1, 1)), 310000);
  cerca(parteDelMes(310000, dia(2026, 11, 1), dia(2026, 12, 1)), 310000);
  cerca(parteDelMes(310000, dia(2026, 2, 1), dia(2026, 3, 1)), 310000);
});
prueba("una semana de diciembre son 7/31 del mes", () => cerca(parteDelMes(310000, dia(2026, 12, 7), dia(2026, 12, 14)), 70000));
prueba("una semana entre dos meses toma los días de cada uno", () =>
  cerca(parteDelMes(310000, dia(2026, 11, 28), dia(2026, 12, 5)), (3 * 310000) / 30 + (4 * 310000) / 31));
prueba("costo mensual: por hora, por mes y por lo que dura", () => {
  cerca(costoMensual({ modo: "horas", monto: 3000, cantidad: 40 }), 520000);
  cerca(costoMensual({ modo: "mensual", monto: 90000, cantidad: 1 }), 90000);
  cerca(costoMensual({ modo: "duracion", monto: 60000, cantidad: 10 }), 6000);
});

const datos = {
  productos: [
    { area: "noche", nombre: "Burguer", variante: "Doble", unidades: 10, ventas: 110000, costo: 35000, sin_costo: 0 },
    { area: "mediodia", nombre: "Guiso", variante: "", unidades: 5, ventas: 40000, costo: 0, sin_costo: 40000 },
    { area: "kiosco", nombre: "Coca", variante: "", unidades: 20, ventas: 60000, costo: 30000, sin_costo: 0 },
    { area: "cancha", nombre: "Alquiler", variante: "", unidades: 4, ventas: 120000, costo: 0, sin_costo: 0 },
  ],
  gastos: [
    { area: "cocina", categoria: "Mercadería e insumos", clase: "mercaderia", monto: 80000 },
    { area: "cocina", categoria: "Delivery y transporte", clase: "variable", monto: 10000 },
    { area: "cancha", categoria: "Elementos de la cancha", clase: "variable", monto: 9000 },
    { area: "general", categoria: "Publicidad", clase: "variable", monto: 6000 },
    { area: "general", categoria: "Alquiler", clase: "fijo", monto: 450000 },
  ],
  cancha: { turnos: 4, minutos: 240 },
  faltantes: 3000,
  envios: 6,
};
const fijos = [{ mensual: 310000, pct_cocina: 50, pct_kiosco: 10, pct_cancha: 40 }];
const r = calcularRentabilidad(datos, fijos, { desde: dia(2026, 12, 7), hasta: dia(2026, 12, 14) });

prueba("cocina: 150.000 − 35.000 − 10.000 − 35.000 de fijos = 70.000", () => {
  cerca(r.areas.cocina.aporte, 105000, "aporte");
  cerca(r.areas.cocina.resultado, 70000, "resultado");
  cerca(r.areas.cocina.sinCosto, 40000, "sin costo");
});
prueba("bebidas: lo que faltó al contar también es costo", () => cerca(r.areas.kiosco.resultado, 60000 - 30000 - 3000 - 7000));
prueba("cancha: ganancia por hora", () => {
  cerca(r.areas.cancha.resultado, 120000 - 9000 - 28000, "resultado");
  cerca(r.cancha.ingresoHora, 30000, "ingreso por hora");
  cerca(r.cancha.costoHora, 9250, "costo por hora");
  cerca(r.cancha.gananciaHora, 20750, "ganancia por hora");
});
prueba("total: no resta la compra de mercadería ni el alquiler cargado en Gastos (ya están contados)", () => {
  cerca(r.total.ventas, 330000, "ventas");
  cerca(r.total.resultado, 330000 - 65000 - 3000 - 25000 - 70000, "resultado");
  const partes = Object.values(r.areas).reduce((a, x) => a + x.resultado, 0);
  cerca(r.total.resultado, partes - r.generales, "las partes menos los gastos generales");
});
prueba("vendiendo justo el punto de equilibrio no se gana ni se pierde", () => {
  const deja = r.total.aporte / r.total.ventas;
  cerca(r.equilibrio * deja - r.total.fijos, 0);
  cerca(r.equilibrioPorDia * 7, r.equilibrio, "por día");
});
prueba("una deuda perdonada baja la ganancia, sin tocar las áreas ni el punto de equilibrio", () => {
  const p = calcularRentabilidad({ ...datos, perdones: 12000 }, fijos, { desde: dia(2026, 12, 7), hasta: dia(2026, 12, 14) });
  cerca(p.total.resultado, r.total.resultado - 12000, "resultado");
  cerca(p.areas.cocina.resultado, r.areas.cocina.resultado, "cocina");
  cerca(p.equilibrio, r.equilibrio, "equilibrio");
});
prueba("sin ventas no se rompe", () => {
  const v = calcularRentabilidad({ productos: [], gastos: [], cancha: { turnos: 0, minutos: 0 }, faltantes: 0, envios: 0 }, fijos, { desde: dia(2026, 12, 7), hasta: dia(2026, 12, 14) });
  cerca(v.total.resultado, -70000);
  assert.equal(v.total.margen, null);
  assert.equal(v.equilibrio, null);
  assert.equal(v.cancha.gananciaHora, null);
});

console.log("\nCosto de un plato");
const insumos = new Map([
  ["carne", { unidad: "kg", costo: 8000 }],
  ["pan", { unidad: "un", costo: 400 }],
  ["salsa", { unidad: "kg", costo: null }],
]);
prueba("150 g de carne y un pan = 1.600", () => cerca(costoReceta([{ insumo_id: "carne", cantidad: 150 }, { insumo_id: "pan", cantidad: 1 }], insumos), 1600));
prueba("si falta un precio, no inventa el costo", () => assert.equal(costoReceta([{ insumo_id: "carne", cantidad: 150 }, { insumo_id: "salsa", cantidad: 10 }], insumos), null));

console.log("\nPersonal y precios");
const personal = [
  { rubro: "personal", modo: "turno", monto: 30000, cantidad: 5, mensual: 650000, pct_cocina: 100, pct_kiosco: 0, pct_cancha: 0 }, // 150.000 por semana
  { rubro: "personal", modo: "semanal", monto: 100000, cantidad: 1, mensual: 433333.33, pct_cocina: 50, pct_kiosco: 50, pct_cancha: 0 },
  { rubro: "local", modo: "mensual", monto: 260000, cantidad: 1, mensual: 260000, pct_cocina: 100, pct_kiosco: 0, pct_cancha: 0 }, // 60.000 por semana
];
prueba("lo que se paga por semana según cómo cobra cada uno", () => {
  cerca(costoSemanal(personal[0]), 150000);
  cerca(costoSemanal(personal[1]), 100000);
  cerca(costoSemanal(personal[2]), 60000);
  cerca(costoMensual({ modo: "turno", monto: 30000, cantidad: 5 }), 650000);
});
prueba("en una semana, el que cobra por turno cuesta justo lo que se le paga", () => cerca(costoEntre(personal[0], dia(2026, 12, 28), dia(2027, 1, 4)), 150000));
const reparto = repartoPorPlato(personal, { platos: 200, kiosco: 100 });
prueba("200.000 de cocina ÷ 200 platos = 1.000 de personal por plato", () => {
  cerca(reparto.cocina.personal, 1000, "personal");
  cerca(reparto.cocina.otros, 300, "otros");
  cerca(reparto.kiosco.personal, 500, "bebidas");
});
prueba("sin ventas todavía, no reparte ni se rompe", () => cerca(repartoPorPlato(personal, { platos: 0, kiosco: 0 }).cocina.personal, 0));
const precio = (p, directo = 2700) => analizarPrecio({ directo, reparto: reparto.cocina, precio: p, objetivo: 20 });
prueba("precio sugerido: 4.000 de costo y 20 % limpio = 5.000", () => {
  cerca(precio(5000).total, 4000, "costo total");
  cerca(precio(5000).sugerido, 5000, "sugerido");
  cerca(precio(5000).ganancia, 1000, "queda limpio");
});
prueba("subir, mantener o margen para bajar", () => {
  assert.equal(precio(4500).consejo, "subir");
  assert.equal(precio(5000).consejo, "mantener");
  assert.equal(precio(6000).consejo, "mantener");
  assert.equal(precio(7000).consejo, "bajar");
  assert.equal(precio(3500).pierde, true);
  assert.equal(precio(5000, null).consejo, "sin_costo");
  assert.equal(precio(null).consejo, "sin_precio");
});

console.log("\nStock de la semana");
const linea = (x) => ({ clase: "insumo", id: x.nombre, grupo: "cocina", unidad: "kg", costo: 8000, costo_inicial: 8000, costo_final: 8000, inicial: null, final: null, inicial_contado: false, compras: 0, compras_monto: 0, compras_sin_precio: 0, salida: 0, ...x });
const carne = linea({ nombre: "Carne", inicial: 10, inicial_contado: true, compras: 20, compras_monto: 160000, salida: 22, final: 6 });
prueba("inicial 10 + compras 20 − final 6 = se usaron 24, faltan 2", () => {
  const [l] = analizarStock([carne]);
  cerca(l.usado, 24, "usado");
  cerca(l.teorico, 8, "tendría que haber");
  cerca(l.diferencia, 2, "falta");
  cerca(l.usadoPlata, 192000, "en plata");
});
prueba("sin contar el final, vale lo que tendría que haber", () => {
  const [l] = analizarStock([{ ...carne, final: null }]);
  cerca(l.final, 8);
  assert.equal(l.diferencia, null);
});
const diaVacio = { noche: 0, mediodia: 0, cancha: 0, ventas: 0, efectivo: 0, transferencia: 0, fiado: 0, ingresos: 0, retiros: 0, compras: 0, gastos: 0, gastos_efectivo: 0 };
const semana = (x = {}) => ({
  desde: "2026-12-28",
  productos: [{ area: "noche", nombre: "Burguer", variante: "", unidades: 100, sin_cargo: 0, ventas: 900000, costo: 176000, sin_costo: 0 }],
  gastos: [],
  cancha: { turnos: 0, minutos: 0 },
  perdones: 0,
  faltantes: 0,
  envios: 0,
  bonificado: { cortesias: 0, promos: 0 },
  fijos: personal,
  stock: [carne],
  dias: [{ ...diaVacio, fecha: "2026-12-28", noche: 900000, ventas: 60, efectivo: 500000, transferencia: 300000, fiado: 100000, compras: 160000, gastos: 250000 }],
  cierre: null,
  ...x,
});
prueba("la semana resta lo que se usó de verdad, no lo que se compró", () => {
  const w = calcularSemana(semana());
  cerca(w.areas.cocina.costo + w.areas.cocina.faltantes, 192000, "mercadería usada");
  cerca(w.areas.cocina.personal, 200000, "personal");
  cerca(w.stockPlata.usado, 80000 + 160000 - 48000, "inicial + compras − final");
  cerca(w.ingreso.total, 800000, "caja de ingreso");
  cerca(w.egreso.total, 410000, "caja de egreso");
  cerca(w.total.resultado, 900000 - 192000 - w.total.fijos, "ganancia");
});
prueba("un costo cargado a ojo no se resta dos veces cuando se cuenta el stock", () => {
  const w = calcularSemana(semana({ stock: [{ ...carne, salida: 0 }] }));
  cerca(w.areas.cocina.costo + w.areas.cocina.faltantes, 240000 - 48000);
});
prueba("los productos de limpieza se restan como gasto general", () => {
  const w = calcularSemana(semana({ stock: [carne, linea({ nombre: "Lavandina", grupo: "limpieza", unidad: "l", compras: 5, compras_monto: 10000 })] }));
  cerca(w.generales, 10000);
});

console.log("\nPromos y jornada");
const coca = { id: "coca", nombre: "Coca", precio: 3000, precio_promo: null, opciones: {} };
const burguer = { id: "burguer", nombre: "Burguer", precio: 8000, precio_promo: null, opciones: { variantes: [{ nombre: "Simple", precio: 8000 }, { nombre: "Doble", precio: 11000 }] } };
const promo = (x) => ({ id: x.tipo, nombre: x.tipo, activa: true, desde: "2020-01-01", hasta: null, dias: null, promo_items: [], ...x });
const combo = promo({ tipo: "combo", nombre: "Combo noche", precio: 12000, promo_items: [{ comida_id: "burguer", variante: "Doble", cantidad: 1 }, { comida_id: "coca", variante: "", cantidad: 1 }] });
const dosPorUno = promo({ tipo: "nxm", lleva: 2, paga: 1, promo_items: [{ comida_id: "burguer", variante: "", cantidad: 1 }] });
const descuento = promo({ tipo: "porcentaje", porcentaje: 10, promo_items: [{ comida_id: "burguer", variante: "Doble", cantidad: 1 }] });
prueba("las 2 de la mañana del sábado todavía son el viernes; las 6 ya no", () => {
  assert.equal(jornadaDe(new Date(2027, 0, 2, 2, 0)), "2027-01-01");
  assert.equal(jornadaDe(new Date(2027, 0, 2, 6, 0)), "2027-01-02");
});
prueba("vigencia por fechas y por día de la semana", () => {
  const viernes = promo({ tipo: "combo", desde: "2027-01-01", hasta: "2027-01-31", dias: [5] });
  assert.equal(estadoPromo(viernes, "2026-12-31"), "programada");
  assert.equal(estadoPromo(viernes, "2027-01-01"), "vigente");
  assert.equal(estadoPromo(viernes, "2027-01-02"), "otro_dia");
  assert.equal(estadoPromo(viernes, "2027-02-01"), "vencida");
  assert.equal(estadoPromo({ ...viernes, activa: false }, "2027-01-01"), "apagada");
  assert.equal(textoVigencia(viernes, "2027-01-01"), "Del 01/01 al 31/01 · vie");
});
prueba("el descuento va solo a la variante elegida", () => {
  cerca(conPromo(burguer, "Doble", [descuento]).precio, 9900);
  assert.equal(conPromo(burguer, "Simple", [descuento]), null);
});
prueba("combo y 2x1 en la caja: precio y lo que valdrían sueltos", () => {
  const [c, simple, doble] = entradasDePromos([combo, dosPorUno], [burguer, coca]);
  assert.deepEqual([c.precio, c.precioLista], [12000, 14000]);
  assert.deepEqual([simple.precio, simple.precioLista, doble.precio], [8000, 16000, 11000]);
});
prueba("en la carta: rebajas aplicadas y combos como un producto más", () => {
  const { comidas, grupos } = cartaConPromos([burguer, coca], [combo, dosPorUno, descuento]);
  assert.deepEqual(comidas[0].opciones.variantes.map((v) => [v.precio, v.antes]), [[8000, undefined], [9900, 11000]]);
  assert.deepEqual([comidas[1].precio, comidas[1].precio_promo], [3000, null]);
  assert.deepEqual([grupos[0].precio, grupos[0].precio_promo], [14000, 12000]);
  assert.equal(grupos[1].opciones.variantes.length, 2);
  assert.deepEqual(itemParaPedido(grupos[1], 1, { variante: "Doble" }), { promo_id: "nxm", comida_id: "burguer", cantidad: 1, variante: "Doble", aclaracion: null });
});
prueba("un combo con un producto que no está en la carta no se muestra", () => assert.equal(cartaConPromos([coca], [combo]).grupos.length, 0));
console.log(`\nLas ${total} pruebas dieron bien\n`);
