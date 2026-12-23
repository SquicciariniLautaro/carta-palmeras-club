// Unidades de los insumos: se compran por kilo, litro o unidad y en la receta
// se cargan en gramos, mililitros o unidades.
export const UNIDADES = {
  kg: { nombre: "Kilo", plural: "kilos", por: "por kilo", receta: "g" },
  l: { nombre: "Litro", plural: "litros", por: "por litro", receta: "ml" },
  un: { nombre: "Unidad", plural: "unidades", por: "por unidad", receta: "un." },
};

// Clave de una comida + variante en los mapas de costos
export const claveCosto = (comidaId, variante) => `${comidaId}|${variante ?? ""}`;
