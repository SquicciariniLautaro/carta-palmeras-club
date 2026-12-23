import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { fechaInput, formatearPesos, formatearPorcentaje, normalizarTexto } from "../../lib/formato";
import { descargarExcel } from "../../lib/excel";
import { hojaVendidoCategorias, hojaVendidoProductos } from "../../lib/reportes";
import { IconoBuscar, IconoExcel, IconoRegalo } from "../ui/Iconos";
import Cargando from "../ui/Cargando";
import { TURNOS, calcularRango, hoyInput, sufijoArchivo, textoPeriodo } from "./ventasUtils";
import { resumenPorProducto } from "./productosUtils";

const RANGOS = [
  { id: "hoy", nombre: "Hoy" },
  { id: "mes", nombre: "Este mes" },
  { id: "mes_anterior", nombre: "Mes anterior" },
  { id: "30", nombre: "Últimos 30 días" },
  { id: "anio", nombre: "Este año" },
  { id: "personalizado", nombre: "Personalizado" },
];

const FILTRO_TURNO = [{ id: "todos", nombre: "Todos" }, ...Object.entries(TURNOS).map(([id, t]) => ({ id, nombre: t.corto }))];

const ORDENES = [
  { id: "vendidas", nombre: "Más unidades" },
  { id: "facturado", nombre: "Más plata" },
  { id: "nombre", nombre: "Nombre" },
];

async function obtenerVentas({ desde, hasta }) {
  const { data, error } = await supabase
    .from("ventas")
    .select("id, estado, turno, created_at, venta_items(comida_id, nombre, cantidad, subtotal, regalo, precio_lista)")
    .eq("estado", "cerrado")
    .gte("created_at", desde.toISOString())
    .lt("created_at", hasta.toISOString())
    .limit(10000);
  if (error) throw error;
  return data;
}

function Chips({ opciones, valor, onCambio, etiqueta }) {
  return (
    <div className="sin-scrollbar flex gap-1 overflow-x-auto" role="group" aria-label={etiqueta}>
      {opciones.map((x) => (
        <button
          key={x.id}
          type="button"
          aria-pressed={valor === x.id}
          onClick={() => onCambio(x.id)}
          className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium ${valor === x.id ? "bg-tinta text-fondo" : "bg-fondo text-tinta-suave hover:text-tinta"}`}
        >
          {x.nombre}
        </button>
      ))}
    </div>
  );
}

// Cuántas unidades salieron de cada producto (cervezas, gaseosas, platos…) y cuánta plata dejaron
export default function VendidoPorProducto({ comidas = [], categorias = [] }) {
  const [rango, setRango] = useState("mes");
  const [desdeTexto, setDesdeTexto] = useState(() => fechaInput(new Date(new Date().getFullYear(), new Date().getMonth(), 1)));
  const [hastaTexto, setHastaTexto] = useState(hoyInput);
  const [turno, setTurno] = useState("todos");
  const [categoria, setCategoria] = useState("");
  const [busqueda, setBusqueda] = useState("");
  const [orden, setOrden] = useState("vendidas");
  const [resultado, setResultado] = useState({ clave: null, ventas: [], error: null });
  const [exportando, setExportando] = useState(false);

  const periodo = useMemo(() => calcularRango(rango, desdeTexto, hastaTexto), [rango, desdeTexto, hastaTexto]);
  const clave = periodo ? `${periodo.desde.getTime()}-${periodo.hasta.getTime()}` : null;

  useEffect(() => {
    if (!periodo) return;
    let activo = true;
    obtenerVentas(periodo)
      .then((ventas) => activo && setResultado({ clave, ventas, error: null }))
      .catch((error) => activo && setResultado({ clave, ventas: [], error }));
    return () => {
      activo = false;
    };
  }, [periodo, clave]);

  const cargando = periodo && resultado.clave !== clave;
  const ventasTurno = useMemo(
    () => (turno === "todos" ? resultado.ventas : resultado.ventas.filter((v) => v.turno === turno)),
    [resultado.ventas, turno]
  );
  const resumen = useMemo(() => resumenPorProducto(ventasTurno, comidas, categorias), [ventasTurno, comidas, categorias]);

  const productos = useMemo(() => {
    const texto = normalizarTexto(busqueda);
    const lista = resumen.productos.filter(
      (p) => (!categoria || p.categoria === categoria) && (!texto || normalizarTexto(`${p.nombre} ${p.categoria}`).includes(texto))
    );
    if (orden === "facturado") return [...lista].sort((a, b) => b.facturado - a.facturado || b.vendidas - a.vendidas);
    if (orden === "nombre") return [...lista].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
    return lista;
  }, [resumen.productos, categoria, busqueda, orden]);

  const sub = productos.reduce(
    (acc, p) => ({ vendidas: acc.vendidas + p.vendidas, regaladas: acc.regaladas + p.regaladas, facturado: acc.facturado + p.facturado }),
    { vendidas: 0, regaladas: 0, facturado: 0 }
  );

  async function exportar() {
    setExportando(true);
    try {
      const texto = `${textoPeriodo(periodo)}${turno === "todos" ? "" : ` · ${TURNOS[turno].nombre}`}`;
      await descargarExcel(`vendido-por-producto_${sufijoArchivo(periodo)}${turno === "todos" ? "" : `_${turno}`}`, [
        hojaVendidoProductos(resumen, texto),
        hojaVendidoCategorias(resumen, texto),
      ]);
      toast.success("Excel descargado");
    } catch (error) {
      console.error(error);
      toast.error("No se pudo generar el Excel.");
    } finally {
      setExportando(false);
    }
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Vendido por producto</h1>
          <p className="text-sm text-tinta-suave">Cuántas unidades salieron de cada producto y cuánta plata dejaron. Solo ventas cobradas.</p>
        </div>
        <button type="button" className="boton-primario" onClick={exportar} disabled={cargando || exportando || resumen.productos.length === 0}>
          <IconoExcel className="size-4" /> {exportando ? "Generando…" : "Descargar Excel"}
        </button>
      </div>

      <div className="tarjeta space-y-3 p-3">
        <div className="flex flex-wrap items-end gap-3">
          <Chips opciones={RANGOS} valor={rango} onCambio={setRango} etiqueta="Período" />
          {rango === "personalizado" && (
            <div className="flex gap-2">
              <label>
                <span className="etiqueta">Desde</span>
                <input type="date" className="campo py-1.5" value={desdeTexto} max={hastaTexto} onChange={(e) => setDesdeTexto(e.target.value)} />
              </label>
              <label>
                <span className="etiqueta">Hasta</span>
                <input type="date" className="campo py-1.5" value={hastaTexto} min={desdeTexto} onChange={(e) => setHastaTexto(e.target.value)} />
              </label>
            </div>
          )}
          {periodo && <p className="ml-auto text-xs text-tinta-suave">{textoPeriodo(periodo)}</p>}
        </div>
        <Chips opciones={FILTRO_TURNO} valor={turno} onCambio={setTurno} etiqueta="Turno" />
      </div>

      {!periodo ? (
        <p className="tarjeta p-6 text-center text-sm text-tinta-suave">Elegí un rango de fechas válido.</p>
      ) : resultado.error && !cargando ? (
        <p className="tarjeta p-6 text-center text-sm text-brasa">{mensajeDeError(resultado.error, "No se pudieron cargar las ventas.")}</p>
      ) : cargando ? (
        <Cargando texto="Sumando productos…" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <div className="tarjeta border-2 border-palmera p-4">
              <p className="text-xs text-tinta-suave">Facturado</p>
              <p className="cifras mt-1 text-2xl font-bold text-palmera">{formatearPesos(resumen.totales.facturado)}</p>
              <p className="text-xs text-tinta-suave">Igual a las ventas cobradas de Finanzas en el mismo período</p>
            </div>
            <div className="tarjeta p-4">
              <p className="text-xs text-tinta-suave">Unidades vendidas</p>
              <p className="cifras mt-1 text-2xl font-bold">{resumen.totales.vendidas.toLocaleString("es-AR")}</p>
              <p className="text-xs text-tinta-suave">{resumen.productos.length} productos distintos</p>
            </div>
            <div className="tarjeta col-span-2 p-4 lg:col-span-1">
              <p className="flex items-center gap-1.5 text-xs text-tinta-suave">
                <IconoRegalo className="size-3.5 text-regalo" /> Unidades regaladas
              </p>
              <p className="cifras mt-1 text-2xl font-bold text-regalo">{resumen.totales.regaladas.toLocaleString("es-AR")}</p>
              <p className="text-xs text-tinta-suave">{formatearPesos(resumen.totales.valorRegalado)} a precio de carta</p>
            </div>
          </div>

          {resumen.productos.length === 0 ? (
            <p className="tarjeta p-8 text-center text-sm text-tinta-suave">No hay ventas cobradas en este período.</p>
          ) : (
            <>
              <div className="tarjeta overflow-x-auto">
                <h2 className="px-3 pt-3 text-sm font-semibold">Por categoría</h2>
                <p className="px-3 text-xs text-tinta-suave">Tocá una categoría para ver solo sus productos abajo.</p>
                <table className="cifras mt-2 w-full text-left text-sm">
                  <thead className="text-xs text-tinta-suave">
                    <tr className="border-b border-borde">
                      <th className="px-2 py-2 sm:px-3 font-medium">Categoría</th>
                      <th className="px-2 py-2 sm:px-3 text-right font-medium">Vendidas</th>
                      <th className="hidden px-2 py-2 sm:px-3 text-right font-medium sm:table-cell">Regaladas</th>
                      <th className="px-2 py-2 sm:px-3 text-right font-medium">Facturado</th>
                      <th className="hidden px-2 py-2 sm:px-3 text-right font-medium sm:table-cell">% del total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resumen.categorias.map((c) => (
                      <tr
                        key={c.categoria}
                        className={`cursor-pointer border-b border-borde/60 last:border-0 hover:bg-borde/30 ${categoria === c.categoria ? "bg-palmera/10" : ""}`}
                        onClick={() => setCategoria(categoria === c.categoria ? "" : c.categoria)}
                      >
                        <td className="px-2 py-2 sm:px-3 font-semibold">{c.categoria}</td>
                        <td className="px-2 py-2 sm:px-3 text-right">{c.vendidas.toLocaleString("es-AR")}</td>
                        <td className="hidden px-2 py-2 sm:px-3 text-right text-regalo sm:table-cell">{c.regaladas ? c.regaladas.toLocaleString("es-AR") : ""}</td>
                        <td className="px-2 py-2 sm:px-3 text-right">{formatearPesos(c.facturado)}</td>
                        <td className="hidden px-2 py-2 sm:px-3 text-right text-tinta-suave sm:table-cell">{formatearPorcentaje(c.parte)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="tarjeta overflow-x-auto">
                <div className="flex flex-wrap items-center gap-2 p-3">
                  <h2 className="mr-auto text-sm font-semibold">Por producto</h2>
                  <label className="relative">
                    <span className="sr-only">Buscar producto</span>
                    <IconoBuscar className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-tinta-suave" />
                    <input type="search" className="campo py-1.5 pl-9" placeholder="Buscar (ej.: cerveza)" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
                  </label>
                  <select className="campo w-auto py-1.5" value={categoria} onChange={(e) => setCategoria(e.target.value)} aria-label="Categoría">
                    <option value="">Todas las categorías</option>
                    {resumen.categorias.map((c) => (
                      <option key={c.categoria} value={c.categoria}>
                        {c.categoria}
                      </option>
                    ))}
                  </select>
                  <select className="campo w-auto py-1.5" value={orden} onChange={(e) => setOrden(e.target.value)} aria-label="Ordenar">
                    {ORDENES.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.nombre}
                      </option>
                    ))}
                  </select>
                </div>
                <table className="cifras w-full text-left text-sm">
                  <thead className="text-xs text-tinta-suave">
                    <tr className="border-b border-borde">
                      <th className="px-2 py-2 sm:px-3 font-medium">Producto</th>
                      <th className="hidden px-2 py-2 sm:px-3 font-medium sm:table-cell">Categoría</th>
                      <th className="px-2 py-2 sm:px-3 text-right font-medium">Vendidas</th>
                      <th className="px-2 py-2 sm:px-3 text-right font-medium">Regalo</th>
                      <th className="px-2 py-2 sm:px-3 text-right font-medium">Facturado</th>
                      <th className="hidden px-2 py-2 sm:px-3 text-right font-medium sm:table-cell">Precio prom.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {productos.map((p) => (
                      <tr key={p.clave} className="border-b border-borde/60 last:border-0">
                        <td className="px-2 py-2 sm:px-3">
                          <span className="font-semibold">{p.nombre}</span>
                          <span className="block text-xs text-tinta-suave sm:hidden">{p.categoria}</span>
                        </td>
                        <td className="hidden px-2 py-2 sm:px-3 text-tinta-suave sm:table-cell">{p.categoria}</td>
                        <td className="px-2 py-2 sm:px-3 text-right font-bold">{p.vendidas.toLocaleString("es-AR")}</td>
                        <td className="px-2 py-2 sm:px-3 text-right text-regalo">{p.regaladas ? p.regaladas.toLocaleString("es-AR") : ""}</td>
                        <td className="px-2 py-2 sm:px-3 text-right">{formatearPesos(p.facturado)}</td>
                        <td className="hidden px-2 py-2 sm:px-3 text-right text-tinta-suave sm:table-cell">{p.vendidas ? formatearPesos(p.precioPromedio) : "—"}</td>
                      </tr>
                    ))}
                    {productos.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-3 py-6 text-center text-tinta-suave">
                          Ningún producto coincide con la búsqueda.
                        </td>
                      </tr>
                    )}
                  </tbody>
                  {productos.length > 0 && (
                    <tfoot>
                      <tr className="border-t-2 border-borde font-bold">
                        <td className="px-2 py-2 sm:px-3">Total{categoria || busqueda ? " de lo filtrado" : ""}</td>
                        <td className="hidden sm:table-cell" />
                        <td className="px-2 py-2 sm:px-3 text-right">{sub.vendidas.toLocaleString("es-AR")}</td>
                        <td className="px-2 py-2 sm:px-3 text-right text-regalo">{sub.regaladas ? sub.regaladas.toLocaleString("es-AR") : ""}</td>
                        <td className="px-2 py-2 sm:px-3 text-right">{formatearPesos(sub.facturado)}</td>
                        <td className="hidden sm:table-cell" />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
              <p className="text-xs text-tinta-suave">
                Cuenta por la fecha del pedido, como Finanzas. Los regalos no suman al facturado. Las variantes (simple, doble, litro…) se suman en
                su producto.
              </p>
            </>
          )}
        </>
      )}
    </section>
  );
}
