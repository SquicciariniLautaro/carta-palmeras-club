// Promos del negocio (tabla "promos" con sus "promo_items"). Misma regla que en
// la base, que es la que pone el precio de verdad; esto es para mostrarlo.
//   precio     → cada producto a ese precio      · se aplica solo al vender
//   porcentaje → cada producto con ese descuento · se aplica solo al vender
//   combo      → varios productos a un solo precio
//   nxm        → llevás N y pagás M del mismo producto (2x1, 3x2)
import { formatearPrecio, jornadaDe } from "./formato.js";
import { opcionesDe } from "./opciones.js";

export const COLUMNAS_PROMO = "*, promo_items(comida_id, variante, cantidad)";

export const TIPOS_PROMO = {
  precio: { nombre: "Precio especial", ayuda: "Uno o varios productos a un precio fijo mientras dure la promo." },
  porcentaje: { nombre: "Descuento %", ayuda: "Uno o varios productos con un porcentaje de descuento." },
  combo: { nombre: "Combo", ayuda: "Varios productos juntos a un solo precio." },
  nxm: { nombre: "2x1 / 3x2", ayuda: "Llevan más unidades del mismo producto y pagan menos." },
};

// Combo y 2x1 se eligen como un producto más; los otros dos rebajan el precio solos
export const esGrupo = (promo) => promo.tipo === "combo" || promo.tipo === "nxm";

const DIAS_CORTOS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const diaDe = (jornada) => {
  const [a, m, d] = jornada.split("-").map(Number);
  return new Date(a, m - 1, d).getDay();
};

// "vigente", "otro_dia" (rige, pero no este día de la semana), "programada", "vencida" o "apagada"
export function estadoPromo(promo, jornada = jornadaDe(new Date())) {
  if (promo.hasta && jornada > promo.hasta) return "vencida";
  if (!promo.activa) return "apagada";
  if (jornada < promo.desde) return "programada";
  if (promo.dias?.length && !promo.dias.includes(diaDe(jornada))) return "otro_dia";
  return "vigente";
}
export const estaVigente = (promo, jornada) => estadoPromo(promo, jornada) === "vigente";

// Precio de lista (sin promos). Con variantes: el de la elegida, o el de la primera.
export function precioListaDe(comida, variante) {
  const { variantes } = opcionesDe(comida);
  if (variantes.length) return (variante ? variantes.find((v) => v.nombre === variante) : variantes[0])?.precio ?? null;
  const precio = comida.precio_promo ?? comida.precio;
  return precio == null ? null : Number(precio);
}

// La mejor rebaja vigente para un producto: { precio, promo } o null
export function conPromo(comida, variante, promos, jornada) {
  const lista = precioListaDe(comida, variante);
  if (lista == null) return null;
  const elegida = variante ?? opcionesDe(comida).variantes[0]?.nombre ?? "";
  let mejor = null;
  for (const promo of promos) {
    if (esGrupo(promo) || !estaVigente(promo, jornada)) continue;
    if (!promo.promo_items.some((i) => i.comida_id === comida.id && (!i.variante || i.variante === elegida))) continue;
    const precio = promo.tipo === "precio" ? Number(promo.precio) : Math.round(lista * (1 - Number(promo.porcentaje) / 100));
    if (precio > 0 && precio < lista && (!mejor || precio < mejor.precio)) mejor = { precio, promo };
  }
  return mejor;
}

// Productos de un combo con lo que valen por separado
export function piezasDeCombo(promo, comidas) {
  const porId = new Map(comidas.map((c) => [c.id, c]));
  return promo.promo_items.map((i) => {
    const comida = porId.get(i.comida_id) ?? null;
    const variante = i.variante || (comida ? (opcionesDe(comida).variantes[0]?.nombre ?? null) : null);
    return { comida, variante, cantidad: i.cantidad, precio: comida ? precioListaDe(comida, variante) : null };
  });
}

// Los combos y 2x1 vigentes, con la forma de un producto de la caja
export function entradasDePromos(promos, comidas) {
  const porId = new Map(comidas.map((c) => [c.id, c]));
  const lista = [];
  for (const promo of promos) {
    if (!esGrupo(promo) || !estaVigente(promo)) continue;
    if (promo.tipo === "combo") {
      const piezas = piezasDeCombo(promo, comidas);
      if (piezas.some((p) => p.precio == null)) continue;
      lista.push({
        valor: `promo|${promo.id}`,
        grupo: true,
        promo,
        comida: null,
        variante: null,
        nombre: promo.nombre,
        detalle: piezas.map((p) => `${p.cantidad > 1 ? `${p.cantidad} ` : ""}${p.comida.nombre}${p.variante ? ` ${p.variante}` : ""}`).join(" + "),
        precio: Number(promo.precio),
        precioLista: piezas.reduce((acc, p) => acc + p.precio * p.cantidad, 0),
        piezas,
      });
      continue;
    }
    for (const i of promo.promo_items) {
      const comida = porId.get(i.comida_id);
      if (!comida) continue;
      const { variantes } = opcionesDe(comida);
      for (const variante of i.variante ? [i.variante] : variantes.length ? variantes.map((v) => v.nombre) : [null]) {
        const precio = precioListaDe(comida, variante);
        if (precio == null) continue;
        lista.push({
          valor: `promo|${promo.id}|${comida.id}|${variante ?? ""}`,
          grupo: true,
          promo,
          comida,
          variante,
          nombre: `${promo.lleva}x${promo.paga} ${comida.nombre}${variante ? ` · ${variante}` : ""}`,
          detalle: `Lleva ${promo.lleva} y paga ${promo.paga}`,
          precio: precio * promo.paga,
          precioLista: precio * promo.lleva,
          piezas: [{ comida, variante, cantidad: promo.lleva, precio }],
        });
      }
    }
  }
  return lista;
}

// La carta online con las promos puestas: los productos rebajados ya con su precio
// nuevo, y los combos y 2x1 como un producto más ("grupo" dice qué promo es).
export function cartaConPromos(comidas, promos) {
  const rebajadas = comidas.map((c) => {
    const { variantes } = opcionesDe(c);
    if (variantes.length === 0) {
      const r = conPromo(c, null, promos);
      return r ? { ...c, precio: Number(c.precio), precio_promo: r.precio, enPromo: r.promo.nombre } : c;
    }
    const rebajas = variantes.map((v) => conPromo(c, v.nombre, promos));
    const r = rebajas.find(Boolean);
    if (!r) return c;
    return { ...c, enPromo: r.promo.nombre, opciones: { ...c.opciones, variantes: variantes.map((v, i) => (rebajas[i] ? { ...v, precio: rebajas[i].precio, antes: v.precio } : v)) } };
  });

  const grupos = new Map();
  for (const e of entradasDePromos(promos, comidas)) {
    const id = e.comida ? `promo|${e.promo.id}|${e.comida.id}` : `promo|${e.promo.id}`;
    const variante = e.variante && { nombre: e.variante, precio: e.precio, antes: e.precioLista };
    if (grupos.has(id)) {
      grupos.get(id).opciones.variantes.push(variante);
      continue;
    }
    const conRebaja = e.precioLista > e.precio;
    grupos.set(id, {
      id,
      nombre: e.comida ? `${e.promo.lleva}x${e.promo.paga} ${e.comida.nombre}` : e.nombre,
      descripcion: [e.detalle, e.promo.descripcion].filter(Boolean).join(". "),
      precio: conRebaja ? e.precioLista : e.precio,
      precio_promo: conRebaja ? e.precio : null,
      destacado: false,
      enPromo: e.promo.nombre,
      opciones: { variantes: variante ? [variante] : [] },
      grupo: { promo_id: e.promo.id, comida_id: e.comida?.id ?? null },
    });
  }
  return { comidas: rebajadas, grupos: [...grupos.values()] };
}

// "20 % de descuento" · "Combo a $ 12.000" · "2x1"
export function textoOferta(promo) {
  if (promo.tipo === "porcentaje") return `${Number(promo.porcentaje).toLocaleString("es-AR")} % de descuento`;
  if (promo.tipo === "nxm") return `${promo.lleva}x${promo.paga}`;
  return promo.tipo === "combo" ? `Combo a ${formatearPrecio(promo.precio)}` : `A ${formatearPrecio(promo.precio)}`;
}

const corta = (f) => `${f.slice(8, 10)}/${f.slice(5, 7)}`;

// "Hoy" · "Del 28/12 al 31/12 · vie, sáb" · "Desde el 28/12, sin fecha de fin"
export function textoVigencia(promo, jornada = jornadaDe(new Date())) {
  const fechas = !promo.hasta
    ? `Desde el ${corta(promo.desde)}, sin fecha de fin`
    : promo.desde === promo.hasta
      ? promo.desde === jornada
        ? "Solo hoy"
        : `Solo el ${corta(promo.desde)}`
      : `Del ${corta(promo.desde)} al ${corta(promo.hasta)}`;
  if (!promo.dias?.length) return fechas;
  const orden = [1, 2, 3, 4, 5, 6, 0].filter((d) => promo.dias.includes(d));
  return `${fechas} · ${orden.map((d) => DIAS_CORTOS[d]).join(", ")}`;
}
