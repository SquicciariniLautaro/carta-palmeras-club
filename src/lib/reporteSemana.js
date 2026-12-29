// Excel de una semana de rentabilidad: resultado, caja, stock y productos
import { AREAS } from "./rentabilidad";
import { cantidadConUnidad, nombreGrupo, textoSemana } from "../components/admin/costosUtils";

const AREA_PRODUCTO = { noche: "Cocina noche", mediodia: "Cocina mediodía", kiosco: "Bebidas y kiosco", cancha: "Cancha" };
const n = (x) => Number(x) || 0;

// s: lo que devuelve calcularSemana · renglones: [{ clave, nombre, resta }]
export function hojasSemana(s, renglones) {
  const subtitulo = `${textoSemana(s.desde)}${s.cierre ? " · semana cerrada" : " · sin cerrar"}`;
  const productos = s.productos.map((p) => {
    const sabido = n(p.sin_costo) === 0;
    return { ...p, sabido, ganancia: sabido ? n(p.ventas) - n(p.costo) : null, margen: sabido && n(p.ventas) > 0 ? (n(p.ventas) - n(p.costo)) / n(p.ventas) : null };
  });
  return [
    {
      nombre: "Resultado",
      titulo: "Resultado de la semana",
      subtitulo,
      columnas: [
        { titulo: "Concepto", clave: "nombre", ancho: 30 },
        ...[{ id: "total", nombre: "Total" }, ...AREAS].map((c) => ({
          titulo: c.nombre,
          tipo: "moneda",
          ancho: 18,
          valor: (f) => (f.resta ? -1 : 1) * (c.id === "total" ? s.total : s.areas[c.id])[f.clave],
        })),
      ],
      filas: renglones,
      notas: [
        "Costo de lo vendido: ingredientes de cada plato y costo de compra de cada bebida. No es lo que se compró en la semana.",
        "Faltantes y desperdicio: lo que falta al contar el stock, además de lo vendido.",
        s.generales > 0 ? "El total incluye gastos de todo el negocio que no son de una sola parte." : "",
        s.total.sinCosto > 0 ? "Atención: hay ventas de productos sin costo cargado. La ganancia real es menor." : "",
      ].filter(Boolean),
    },
    {
      nombre: "Caja por día",
      titulo: "Facturación, ingresos y egresos por día",
      subtitulo,
      columnas: [
        { titulo: "Día", clave: "fecha", tipo: "fecha", ancho: 12 },
        { titulo: "Ventas", clave: "ventas", tipo: "entero", ancho: 9 },
        ...[
          ["Mediodía", "mediodia"],
          ["Noche", "noche"],
          ["Cancha", "cancha"],
          ["Entró en efectivo", "efectivo"],
          ["Entró por transferencia", "transferencia"],
          ["Otros ingresos", "ingresos"],
          ["Fiado", "fiado"],
          ["Compras pagadas", "compras"],
          ["Gastos pagados", "gastos"],
          ["Retiros", "retiros"],
        ].map(([titulo, clave]) => ({ titulo, clave, tipo: "moneda", ancho: 15 })),
      ],
      filas: s.dias,
      totales: ["ventas", "mediodia", "noche", "cancha", "efectivo", "transferencia", "ingresos", "fiado", "compras", "gastos", "retiros"],
    },
    {
      nombre: "Stock",
      titulo: "Stock inicial, compras y stock final",
      subtitulo,
      columnas: [
        { titulo: "Producto", clave: "nombre", ancho: 32 },
        { titulo: "Grupo", valor: (l) => nombreGrupo(l.grupo), ancho: 20 },
        { titulo: "Unidad", valor: (l) => (l.unidad === "un" ? "unidad" : l.unidad), ancho: 9 },
        { titulo: "Inicial", clave: "inicial", tipo: "numero", ancho: 10 },
        { titulo: "Compras", clave: "compras", tipo: "numero", ancho: 10 },
        { titulo: "Vendido o usado", clave: "salida", tipo: "numero", ancho: 12 },
        { titulo: "Tendría que haber", clave: "teorico", tipo: "numero", ancho: 12 },
        { titulo: "Final contado", tipo: "numero", ancho: 12, valor: (l) => (l.contado ? l.final : null) },
        { titulo: "Diferencia", ancho: 16, valor: (l) => (l.diferencia == null ? "" : l.diferencia === 0 ? "Justo" : `${l.diferencia > 0 ? "Faltan" : "Sobran"} ${cantidadConUnidad(Math.abs(l.diferencia), l.unidad)}`) },
        { titulo: "Stock inicial en $", clave: "inicialPlata", tipo: "moneda", ancho: 16 },
        { titulo: "Compras en $", clave: "comprasPlata", tipo: "moneda", ancho: 16 },
        { titulo: "Stock final en $", clave: "finalPlata", tipo: "moneda", ancho: 16 },
        { titulo: "Usado en $", clave: "usadoPlata", tipo: "moneda", ancho: 16 },
      ],
      filas: s.stock,
      totales: ["inicialPlata", "comprasPlata", "finalPlata", "usadoPlata"],
      notas: ["Usado = inicial + compras − final. Donde no se contó el final, se toma lo que tendría que haber según las ventas."],
    },
    {
      nombre: "Productos",
      titulo: "Lo vendido y lo que dejó cada producto",
      subtitulo,
      columnas: [
        { titulo: "Producto", valor: (p) => (p.variante ? `${p.nombre} · ${p.variante}` : p.nombre), ancho: 36 },
        { titulo: "Parte del negocio", valor: (p) => AREA_PRODUCTO[p.area], ancho: 18 },
        { titulo: "Unidades", clave: "unidades", tipo: "entero", ancho: 10 },
        { titulo: "Sin cargo", clave: "sin_cargo", tipo: "entero", ancho: 10 },
        { titulo: "Ventas", clave: "ventas", tipo: "moneda", ancho: 16 },
        { titulo: "Costo", clave: "costo", tipo: "moneda", ancho: 16, valor: (p) => (p.sabido ? p.costo : null) },
        { titulo: "Dejó", clave: "ganancia", tipo: "moneda", ancho: 16 },
        { titulo: "Margen", clave: "margen", tipo: "porcentaje", ancho: 10 },
      ],
      filas: productos,
      totales: ["unidades", "sin_cargo", "ventas", "costo", "ganancia"],
      notas: ["Lo que dejó es antes de pagar el personal, los gastos y los costos fijos."],
    },
  ];
}
