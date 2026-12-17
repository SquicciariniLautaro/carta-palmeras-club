// Vendido por producto: suma las líneas de las ventas cobradas por producto y
// por categoría. Lo usan la sección "Vendido por producto" y los Excel.

export const SIN_CATEGORIA = "Sin categoría (producto borrado)";
export const CATEGORIA_CANCHA = "Alquiler de cancha";

const esAlquiler = (item) => !item.comida_id && /^alquiler de cancha/i.test(item.nombre ?? "");

// ventas: con venta_items(comida_id, nombre, cantidad, subtotal, regalo, precio_lista)
// Devuelve { productos, categorias, totales }. Solo cuentan las ventas cobradas.
export function resumenPorProducto(ventas, comidas = [], categorias = []) {
  const comidaPorId = new Map(comidas.map((c) => [c.id, c]));
  const categoriaPorId = new Map(categorias.map((c) => [c.id, c]));
  const productos = new Map();

  for (const v of ventas) {
    if (v.estado !== "cerrado") continue;
    for (const item of v.venta_items ?? []) {
      const comida = item.comida_id ? comidaPorId.get(item.comida_id) : null;
      const alquiler = esAlquiler(item);
      const clave = item.comida_id ?? (alquiler ? "cancha" : `nombre:${item.nombre}`);
      const categoria = comida ? (categoriaPorId.get(comida.categoria_id)?.nombre ?? SIN_CATEGORIA) : alquiler ? CATEGORIA_CANCHA : SIN_CATEGORIA;
      const fila = productos.get(clave) ?? {
        clave,
        nombre: comida?.nombre ?? (alquiler ? "Alquiler de cancha" : item.nombre),
        categoria,
        vendidas: 0,
        regaladas: 0,
        facturado: 0,
        valorRegalado: 0,
      };
      const unidades = Number(item.cantidad) || 0;
      if (item.regalo) {
        fila.regaladas += unidades;
        fila.valorRegalado += Number(item.precio_lista ?? 0) * unidades;
      } else {
        fila.vendidas += unidades;
        fila.facturado += Number(item.subtotal) || 0;
      }
      productos.set(clave, fila);
    }
  }

  const lista = [...productos.values()].map((p) => ({ ...p, precioPromedio: p.vendidas ? p.facturado / p.vendidas : 0 }));
  const totales = lista.reduce(
    (acc, p) => ({
      vendidas: acc.vendidas + p.vendidas,
      regaladas: acc.regaladas + p.regaladas,
      facturado: acc.facturado + p.facturado,
      valorRegalado: acc.valorRegalado + p.valorRegalado,
    }),
    { vendidas: 0, regaladas: 0, facturado: 0, valorRegalado: 0 }
  );

  const porCategoria = new Map();
  for (const p of lista) {
    const c = porCategoria.get(p.categoria) ?? { categoria: p.categoria, productos: 0, vendidas: 0, regaladas: 0, facturado: 0, valorRegalado: 0 };
    c.productos += 1;
    c.vendidas += p.vendidas;
    c.regaladas += p.regaladas;
    c.facturado += p.facturado;
    c.valorRegalado += p.valorRegalado;
    porCategoria.set(p.categoria, c);
  }
  const listaCategorias = [...porCategoria.values()]
    .map((c) => ({ ...c, parte: totales.facturado > 0 ? c.facturado / totales.facturado : 0 }))
    .sort((a, b) => b.facturado - a.facturado || b.vendidas - a.vendidas);

  return {
    productos: lista
      .map((p) => ({ ...p, parte: totales.facturado > 0 ? p.facturado / totales.facturado : 0 }))
      .sort((a, b) => b.vendidas - a.vendidas || b.facturado - a.facturado || a.nombre.localeCompare(b.nombre, "es")),
    categorias: listaCategorias,
    totales,
  };
}
