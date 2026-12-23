// Pruebas de las cuentas de rentabilidad: npm run probar
import assert from "node:assert/strict";
import { calcularRentabilidad, costoMensual, costoPlato, costoReceta, parteDelMes } from "../src/lib/rentabilidad.js";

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
prueba("en el local, con delivery y precio sugerido", () => {
  const ajustes = { hora_cocina: 3000, gas_hora: 600, delivery_noche: 1500, delivery_mediodia: 1000, margen_objetivo: 65 };
  const p = costoPlato({ directo: 3500, minutos: 10, precio: 11000, turno: "noche", ajustes });
  cerca(p.local, 3500 + 500 + 100, "local");
  cerca(p.conDelivery, 5600, "con delivery de noche");
  cerca(p.gananciaDelivery, 5400, "gana con delivery");
  cerca(p.margen, 7500 / 11000, "margen");
  cerca(p.sugerido, 10000, "sugerido");
  cerca(costoPlato({ directo: 3500, minutos: 10, precio: 11000, turno: "mediodia", ajustes }).conDelivery, 5100, "con delivery de día");
});
console.log(`\nLas ${total} pruebas dieron bien\n`);
