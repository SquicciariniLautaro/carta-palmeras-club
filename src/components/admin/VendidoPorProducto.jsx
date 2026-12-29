import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { mensajeDeError } from "../../lib/supabase";
import { formatearPorcentaje, formatearPrecio, normalizarTexto } from "../../lib/formato";
import { descargarExcel } from "../../lib/excel";
import { hojaVendidoCategorias, hojaVendidoProductos } from "../../lib/reportes";
import { usePeriodo } from "../../hooks/usePeriodo";
import { IconoBuscar, IconoExcel } from "../ui/Iconos";
import Cargando from "../ui/Cargando";
import Dato from "../ui/Dato";
import SelectorFechas from "../ui/SelectorFechas";
import TablaPaginada from "../ui/TablaPaginada";
import { RANGOS_TODOS, TURNOS, sufijoArchivo, textoPeriodo } from "./ventasUtils";
import { traerVentas } from "./ventasDatos";
import { resumenPorProducto } from "./productosUtils";

const ORDENES = [
  { id: "vendidas", nombre: "Más unidades" },
  { id: "facturado", nombre: "Más plata" },
  { id: "nombre", nombre: "Nombre" },
];

const numero = (n) => n.toLocaleString("es-AR");
const COLUMNAS = [
  { titulo: "Producto", enTarjeta: "titulo", celda: (p) => <span className="font-semibold">{p.nombre}</span> },
  { titulo: "Categoría", celda: (p) => <span className="text-tinta-suave">{p.categoria}</span> },
  { titulo: "Vendidas", derecha: true, celda: (p) => <strong>{numero(p.vendidas)}</strong> },
  { titulo: "Sin cargo", derecha: true, celda: (p) => (p.regaladas ? <span className="text-sincargo">{numero(p.regaladas)}</span> : "—") },
  { titulo: "Precio promedio", derecha: true, celda: (p) => (p.vendidas ? formatearPrecio(p.precioPromedio) : "—") },
  { titulo: "% del total", derecha: true, celda: (p) => formatearPorcentaje(p.parte) },
  { titulo: "Facturado", derecha: true, enTarjeta: "valor", celda: (p) => formatearPrecio(p.facturado) },
];

// Cuántas unidades salieron de cada producto (cervezas, gaseosas, platos…) y cuánta plata dejaron
export default function VendidoPorProducto({ comidas = [], categorias = [] }) {
  const fechas = usePeriodo("semana");
  const { periodo } = fechas;
  const [turno, setTurno] = useState("");
  const [categoria, setCategoria] = useState("");
  const [busqueda, setBusqueda] = useState("");
  const [orden, setOrden] = useState("vendidas");
  const [resultado, setResultado] = useState({ periodo: null, ventas: [], error: null });
  const [exportando, setExportando] = useState(false);

  useEffect(() => {
    if (!periodo) return;
    let activo = true;
    traerVentas(periodo)
      .then((ventas) => activo && setResultado({ periodo, ventas, error: null }))
      .catch((error) => activo && setResultado({ periodo, ventas: [], error }));
    return () => {
      activo = false;
    };
  }, [periodo]);

  const cargando = periodo && resultado.periodo !== periodo;
  const resumen = useMemo(
    () => resumenPorProducto(turno ? resultado.ventas.filter((v) => v.turno === turno) : resultado.ventas, comidas, categorias),
    [resultado.ventas, turno, comidas, categorias]
  );
  const texto = normalizarTexto(busqueda);
  const productos = useMemo(() => {
    const lista = resumen.productos.filter(
      (p) => (!categoria || p.categoria === categoria) && (!texto || normalizarTexto(`${p.nombre} ${p.categoria}`).includes(texto))
    );
    if (orden === "facturado") return [...lista].sort((a, b) => b.facturado - a.facturado || b.vendidas - a.vendidas);
    if (orden === "nombre") return [...lista].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
    return lista;
  }, [resumen.productos, categoria, texto, orden]);

  async function exportar() {
    setExportando(true);
    try {
      const subtitulo = `${textoPeriodo(periodo)}${turno ? ` · ${TURNOS[turno].nombre}` : ""}`;
      await descargarExcel(`vendido-por-producto_${sufijoArchivo(periodo)}${turno ? `_${turno}` : ""}`, [hojaVendidoProductos(resumen, subtitulo), hojaVendidoCategorias(resumen, subtitulo)]);
      toast.success("Excel descargado");
    } catch (error) {
      console.error(error);
      toast.error("No se pudo generar el Excel.");
    } finally {
      setExportando(false);
    }
  }

  return (
    <section className="space-y-4">
      <SelectorFechas valor={fechas} rangos={RANGOS_TODOS}>
        <label className="w-full sm:w-44">
          <span className="etiqueta">Turno</span>
          <select className="campo" value={turno} onChange={(e) => setTurno(e.target.value)}>
            <option value="">Todos</option>
            {Object.entries(TURNOS).map(([id, t]) => (
              <option key={id} value={id}>
                {t.nombre}
              </option>
            ))}
          </select>
        </label>
      </SelectorFechas>

      {!periodo ? (
        <p className="tarjeta p-6 text-center text-sm text-tinta-suave">Elegí un rango de fechas válido.</p>
      ) : cargando ? (
        <Cargando texto="Sumando productos…" />
      ) : resultado.error ? (
        <p className="tarjeta p-6 text-center text-sm text-brasa">{mensajeDeError(resultado.error, "No se pudieron cargar las ventas.")}</p>
      ) : resumen.productos.length === 0 ? (
        <p className="tarjeta p-8 text-center text-sm text-tinta-suave">No hay ventas cobradas en este período.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Dato titulo="Facturado" valor={formatearPrecio(resumen.totales.facturado)} detalle="Solo ventas cobradas" destacado />
            <Dato titulo="Unidades vendidas" valor={numero(resumen.totales.vendidas)} detalle={`${resumen.productos.length} productos distintos`} />
            <Dato titulo="Unidades sin cargo" valor={numero(resumen.totales.regaladas)} detalle={`${formatearPrecio(resumen.totales.valorRegalado)} a precio de carta`} className="max-lg:col-span-2" />
          </div>

          <div className="tarjeta p-4">
            <h2 className="text-sm font-semibold">Por categoría</h2>
            <p className="text-xs text-tinta-suave">Tocá una para ver solo sus productos.</p>
            <ul className="mt-2 grid gap-x-6 sm:grid-cols-2">
              {resumen.categorias.map((c) => (
                <li key={c.categoria} className="border-t border-borde">
                  <button
                    type="button"
                    aria-pressed={categoria === c.categoria}
                    className={`cifras flex w-full items-baseline justify-between gap-3 px-2 py-2.5 text-left text-sm hover:bg-borde/30 ${categoria === c.categoria ? "bg-palmera/10" : ""}`}
                    onClick={() => setCategoria(categoria === c.categoria ? "" : c.categoria)}
                  >
                    <span className="min-w-0">
                      <span className="font-semibold">{c.categoria}</span>
                      <span className="block text-xs text-tinta-suave">{numero(c.vendidas)} unidades</span>
                    </span>
                    <span className="shrink-0 text-right">
                      {formatearPrecio(c.facturado)}
                      <span className="block text-xs text-tinta-suave">{formatearPorcentaje(c.parte)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="relative w-full sm:w-64">
              <span className="sr-only">Buscar producto</span>
              <IconoBuscar className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-tinta-suave" />
              <input type="search" className="campo pl-9" placeholder="Buscar (ej.: cerveza)" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
            </label>
            <select className="campo min-w-0 flex-1 sm:w-56 sm:flex-none" value={categoria} onChange={(e) => setCategoria(e.target.value)} aria-label="Categoría">
              <option value="">Todas las categorías</option>
              {resumen.categorias.map((c) => (
                <option key={c.categoria} value={c.categoria}>
                  {c.categoria}
                </option>
              ))}
            </select>
            <select className="campo min-w-0 flex-1 sm:w-44 sm:flex-none" value={orden} onChange={(e) => setOrden(e.target.value)} aria-label="Ordenar">
              {ORDENES.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.nombre}
                </option>
              ))}
            </select>
            <button type="button" className="boton-secundario min-h-11 max-sm:w-full sm:ml-auto" onClick={exportar} disabled={exportando}>
              <IconoExcel className="size-4" /> {exportando ? "Generando…" : "Excel"}
            </button>
          </div>
          <TablaPaginada columnas={COLUMNAS} filas={productos} porPagina={15} reinicio={`${periodo.desde.getTime()}-${turno}-${categoria}-${orden}-${texto}`} nombre="productos" clave={(p) => p.clave} vacio="Ningún producto coincide con la búsqueda." />
          <p className="text-xs text-tinta-suave">Las variantes (simple, doble, litro…) se suman en su producto. Los productos sin cargo no suman a lo facturado.</p>
        </>
      )}
    </section>
  );
}
