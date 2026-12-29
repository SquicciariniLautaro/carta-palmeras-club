import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { mensajeDeError } from "../../lib/supabase";
import { cantidad, formatearPrecio, normalizarTexto } from "../../lib/formato";
import { descargarExcel } from "../../lib/excel";
import { hojaProductos, hojaVentas } from "../../lib/reportes";
import { useAccionesVenta } from "../../hooks/useAccionesVenta";
import { usePeriodo } from "../../hooks/usePeriodo";
import { IconoBuscar, IconoExcel } from "../ui/Iconos";
import Cargando from "../ui/Cargando";
import Dato from "../ui/Dato";
import SelectorFechas from "../ui/SelectorFechas";
import ListaVentas from "./ListaVentas";
import ModalesVenta from "./ModalesVenta";
import { GraficoFacturacion } from "./GraficoVentas";
import { METODOS_PAGO, RANGOS_TODOS, TURNOS, facturacionPorDia, idsDeKiosco, sufijoArchivo, textoPeriodo } from "./ventasUtils";
import { resumenDeVentas, traerVentas } from "./ventasDatos";

// Todas las ventas de cualquier fecha, para buscar, corregir o exportar
export default function HistorialVentas({ comidas, categorias, actualizacion, onCambio }) {
  const fechas = usePeriodo("semana");
  const { periodo } = fechas;
  const [turno, setTurno] = useState("");
  const [metodo, setMetodo] = useState("");
  const [busqueda, setBusqueda] = useState("");
  const [recarga, setRecarga] = useState(0);
  const [exportando, setExportando] = useState(false);
  const [resultado, setResultado] = useState({ periodo: null, ventas: [], error: null });

  useEffect(() => {
    if (!periodo) return;
    let activo = true;
    traerVentas(periodo)
      .then((ventas) => activo && setResultado({ periodo, ventas, error: null }))
      .catch((error) => activo && setResultado({ periodo, ventas: [], error }));
    return () => {
      activo = false;
    };
  }, [periodo, recarga, actualizacion]);

  const kiosco = useMemo(() => idsDeKiosco(categorias, comidas), [categorias, comidas]);
  const a = useAccionesVenta({
    kiosco,
    onCambio: () => {
      setRecarga((n) => n + 1);
      onCambio();
    },
  });

  const texto = normalizarTexto(busqueda);
  const filtradas = useMemo(
    () =>
      resultado.ventas.filter(
        (v) =>
          (!turno || v.turno === turno) &&
          (!metodo || (v.pagos ?? []).some((p) => p.metodo === metodo)) &&
          (!texto || normalizarTexto(`#${v.numero} ${v.cliente_nombre ?? ""} ${(v.venta_items ?? []).map((i) => i.nombre).join(" ")}`).includes(texto))
      ),
    [resultado.ventas, turno, metodo, texto]
  );
  const r = useMemo(() => resumenDeVentas(filtradas), [filtradas]);
  const dias = useMemo(() => (periodo ? facturacionPorDia(filtradas, periodo.desde, periodo.hasta) : []), [filtradas, periodo]);

  async function exportar() {
    if (filtradas.length === 0) return toast.error("No hay ventas para exportar con estos filtros.");
    setExportando(true);
    try {
      const subtitulo = `${turno ? `${TURNOS[turno].nombre} · ` : ""}${textoPeriodo(periodo)}`;
      await descargarExcel(`ventas_${sufijoArchivo(periodo)}`, [hojaVentas(filtradas, subtitulo), hojaProductos(filtradas, subtitulo)]);
      toast.success(`Exportaste ${cantidad(filtradas.length, "venta", "ventas")} a Excel`);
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
        <label className="min-w-0 flex-1 basis-36 sm:flex-none">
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
        <label className="min-w-0 flex-1 basis-36 sm:flex-none">
          <span className="etiqueta">Forma de pago</span>
          <select className="campo" value={metodo} onChange={(e) => setMetodo(e.target.value)}>
            <option value="">Todas</option>
            {Object.entries(METODOS_PAGO).map(([id, m]) => (
              <option key={id} value={id}>
                {m.nombre}
              </option>
            ))}
          </select>
        </label>
      </SelectorFechas>

      {!periodo ? (
        <p className="tarjeta p-6 text-center text-sm text-tinta-suave">Elegí un rango de fechas válido.</p>
      ) : resultado.periodo !== periodo ? (
        <Cargando texto="Cargando ventas…" />
      ) : resultado.error ? (
        <p className="tarjeta p-6 text-center text-sm text-brasa">{mensajeDeError(resultado.error, "No se pudieron cargar las ventas.")}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Dato titulo="Facturado" valor={formatearPrecio(r.facturado)} detalle={cantidad(r.cobradas, "venta cobrada", "ventas cobradas")} destacado />
            <Dato titulo="Promedio por venta" valor={formatearPrecio(r.ticket)} />
            <Dato titulo="Efectivo" valor={formatearPrecio(r.porMetodo.efectivo)} />
            <Dato titulo="Transferencia" valor={formatearPrecio(r.porMetodo.transferencia)} detalle={r.porMetodo.cuenta_corriente > 0 ? `Fiado: ${formatearPrecio(r.porMetodo.cuenta_corriente)}` : null} />
          </div>
          {dias.length > 1 && <GraficoFacturacion dias={dias} />}
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative w-full sm:w-80">
              <span className="sr-only">Buscar venta</span>
              <IconoBuscar className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-tinta-suave" />
              <input type="search" className="campo pl-9" placeholder="Número, cliente o producto" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
            </label>
            <button type="button" className="boton-secundario ml-auto min-h-11" onClick={exportar} disabled={exportando}>
              <IconoExcel className="size-4" /> {exportando ? "Generando…" : "Excel"}
            </button>
          </div>
          <ListaVentas ventas={filtradas} a={a} reinicio={`${periodo.desde.getTime()}-${turno}-${metodo}-${texto}`} vacio="No hay ventas con esos filtros." />
        </>
      )}
      <ModalesVenta a={a} ventas={resultado.ventas} comidas={comidas} />
    </section>
  );
}
