// Unidades de los insumos: se compran por kilo, litro o unidad y en la receta
// se cargan en gramos, mililitros o unidades.
export const UNIDADES = {
  kg: { nombre: "Kilo", plural: "kilos", por: "por kilo", cada: "el kilo", receta: "g" },
  l: { nombre: "Litro", plural: "litros", por: "por litro", cada: "el litro", receta: "ml" },
  un: { nombre: "Unidad", plural: "unidades", por: "por unidad", cada: "cada una", receta: "un." },
};

const conDecimales = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 3 });
// 2.5, "kg" → "2,5 kg" · 12, "un" → "12 u."
export function cantidadConUnidad(n, unidad) {
  return n == null ? "—" : `${conDecimales.format(Number(n))} ${unidad === "un" ? "u." : unidad}`;
}

// Clave de una comida + variante en los mapas de costos
export const claveCosto = (comidaId, variante) => `${comidaId}|${variante ?? ""}`;

// Grupos de los insumos. Los de bebidas y kiosco son las categorías de la carta.
export const GRUPOS = {
  cocina: "Cocina",
  descartables: "Descartables y packaging",
  limpieza: "Limpieza",
  cancha: "Cancha",
  otros: "Otros",
};
export const nombreGrupo = (grupo) => GRUPOS[grupo] ?? grupo;

// "2026-12-28" → "28/12"
export const diaCorto = (fecha) => `${fecha.slice(8, 10)}/${fecha.slice(5, 7)}`;

// "2026-12-28" → "Lunes 28/12 al domingo 03/01"
export function textoSemana(lunes) {
  const [a, m, d] = lunes.split("-").map(Number);
  const fin = new Date(a, m - 1, d + 6);
  return `Lunes ${diaCorto(lunes)} al domingo ${String(fin.getDate()).padStart(2, "0")}/${String(fin.getMonth() + 1).padStart(2, "0")}`;
}

// Resultado de analizarPrecio, en palabras
export const CONSEJOS = {
  perdida: { nombre: "Subir: se pierde plata", clase: "bg-rojo text-white" },
  subir: { nombre: "Subir", clase: "bg-amber-200 text-amber-950" },
  mantener: { nombre: "Mantener", clase: "bg-emerald-100 text-emerald-900" },
  bajar: { nombre: "Hay margen para bajar", clase: "bg-sky-100 text-sky-900" },
  sin_costo: { nombre: "Falta el costo", clase: "bg-borde text-tinta" },
  sin_precio: { nombre: "Sin precio", clase: "bg-borde text-tinta" },
};
