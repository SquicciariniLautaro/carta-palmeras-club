import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError, traerTodo } from "../../lib/supabase";
import { cantidad, normalizarTexto, formatearFecha, formatearFechaHora, formatearHora, formatearPesos, jornadaDe } from "../../lib/formato";
import { descargarExcel } from "../../lib/excel";
import { nombreUsuario } from "../../hooks/useRol";
import { usePaginas } from "../../hooks/usePaginas";
import { usePeriodo } from "../../hooks/usePeriodo";
import { IconoBuscar, IconoExcel } from "../ui/Iconos";
import Cargando from "../ui/Cargando";
import Paginas from "../ui/Paginas";
import SelectorFechas from "../ui/SelectorFechas";
import { RANGOS_TODOS, sufijoArchivo, textoPeriodo } from "./ventasUtils";

const TIPOS = {
  venta: "Ventas",
  cobro: "Cobros",
  caja: "Caja",
  cancha: "Cancha",
  stock: "Stock",
  catalogo: "Productos y precios",
  cliente: "Cuentas corrientes",
  gasto: "Gastos",
};

// Acciones que conviene mirar con atención (plata que sale o se borra)
const DELICADAS = /Anuló|Borró|Canceló|Retiro|Ajustó|Cambió el precio|no vino|Liberó|regalo|sin cargo|Sacó|Perdonó|Reabrió/;

const POR_PAGINA = 20;

// Registro de actividad: quién hizo cada cosa en el panel (solo el dueño)
export default function Actividad() {
  const fechas = usePeriodo("hoy");
  const { periodo } = fechas;
  const [busqueda, setBusqueda] = useState("");
  const [usuario, setUsuario] = useState("");
  const [tipo, setTipo] = useState("");
  const [soloDelicadas, setSoloDelicadas] = useState(false);
  const [resultado, setResultado] = useState({ clave: null, filas: [], error: null });

  const clave = periodo ? `${periodo.desde.getTime()}-${periodo.hasta.getTime()}` : null;

  useEffect(() => {
    if (!periodo) return;
    let activo = true;
    traerTodo(() =>
      supabase
        .from("actividad")
        .select("*")
        .gte("created_at", periodo.desde.toISOString())
        .lt("created_at", periodo.hasta.toISOString())
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
    )
      .then((filas) => activo && setResultado({ clave, filas, error: null }))
      .catch((error) => activo && setResultado({ clave, filas: [], error }));
    return () => {
      activo = false;
    };
  }, [periodo, clave]);

  const usuarios = useMemo(() => [...new Set(resultado.filas.map((f) => f.usuario ?? ""))].sort(), [resultado.filas]);
  const texto = normalizarTexto(busqueda);
  const filas = useMemo(
    () =>
      resultado.filas.filter(
        (f) =>
          (!usuario || (f.usuario ?? "") === usuario) &&
          (!tipo || f.tipo === tipo) &&
          (!soloDelicadas || DELICADAS.test(f.accion)) &&
          (!texto || normalizarTexto(`${f.accion} ${f.detalle ?? ""}`).includes(texto))
      ),
    [resultado.filas, usuario, tipo, soloDelicadas, texto]
  );
  const { visibles, paginador } = usePaginas(filas, POR_PAGINA, `${clave}-${usuario}-${tipo}-${soloDelicadas}-${texto}`);

  // Agrupado por jornada
  const dias = useMemo(() => {
    const mapa = new Map();
    for (const f of visibles) {
      const dia = jornadaDe(f.created_at);
      if (!mapa.has(dia)) mapa.set(dia, []);
      mapa.get(dia).push(f);
    }
    return [...mapa.entries()];
  }, [visibles]);

  function exportar() {
    descargarExcel(`actividad_${sufijoArchivo(periodo)}`, [
      {
        nombre: "Actividad",
        titulo: "Registro de actividad",
        subtitulo: textoPeriodo(periodo),
        columnas: [
          { titulo: "Fecha y hora", clave: "created_at", tipo: "fechaHora", ancho: 17 },
          { titulo: "Usuario", ancho: 16, valor: (f) => nombreUsuario(f.usuario) },
          { titulo: "Rol", ancho: 10, valor: (f) => (f.rol === "dueno" ? "Dueño" : f.rol === "empleado" ? "Empleado" : "") },
          { titulo: "Área", ancho: 18, valor: (f) => TIPOS[f.tipo] ?? f.tipo },
          { titulo: "Acción", clave: "accion", ancho: 30 },
          { titulo: "Detalle", clave: "detalle", ancho: 48, ajustar: true },
          { titulo: "Importe", clave: "monto", tipo: "moneda", ancho: 15 },
        ],
        filas,
      },
    ]).catch(() => toast.error("No se pudo armar el Excel."));
  }

  const cargando = periodo && resultado.clave !== clave;

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Actividad</h1>
          <p className="text-sm text-tinta-suave">
            Quién hizo cada cosa en el panel: ventas, cobros, caja, cancha, stock y cambios de precios. No se puede borrar ni modificar.
          </p>
        </div>
        <button type="button" className="boton-secundario" onClick={exportar} disabled={!periodo || filas.length === 0}>
          <IconoExcel className="size-4" /> Excel
        </button>
      </div>

      <SelectorFechas valor={fechas} rangos={RANGOS_TODOS}>
        <label className="min-w-0 flex-1 basis-32 sm:max-w-48">
          <span className="etiqueta">Usuario</span>
          <select className="campo" value={usuario} onChange={(e) => setUsuario(e.target.value)}>
            <option value="">Todos</option>
            {usuarios.map((u) => (
              <option key={u} value={u}>
                {nombreUsuario(u || null)}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0 flex-1 basis-32 sm:max-w-48">
          <span className="etiqueta">Área</span>
          <select className="campo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
            <option value="">Todas</option>
            {Object.entries(TIPOS).map(([id, nombre]) => (
              <option key={id} value={id}>
                {nombre}
              </option>
            ))}
          </select>
        </label>
      </SelectorFechas>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="relative w-full sm:w-72">
          <span className="sr-only">Buscar</span>
          <IconoBuscar className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-tinta-suave" />
          <input type="search" className="campo pl-9" placeholder="Buscar (ej.: venta 588, Quilmes)" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-palmera" checked={soloDelicadas} onChange={(e) => setSoloDelicadas(e.target.checked)} />
          Solo anulaciones, borrados y retiros
        </label>
      </div>

      {!periodo ? (
        <p className="tarjeta p-6 text-center text-sm text-tinta-suave">Elegí un período válido.</p>
      ) : cargando ? (
        <Cargando texto="Cargando actividad…" />
      ) : resultado.error ? (
        <p className="tarjeta p-6 text-center text-sm">{mensajeDeError(resultado.error, "No se pudo cargar la actividad.")}</p>
      ) : filas.length === 0 ? (
        <p className="tarjeta p-8 text-center text-sm text-tinta-suave">No hay actividad con esos filtros.</p>
      ) : (
        <div className="space-y-4">
          {dias.map(([dia, lista]) => (
            <div key={dia}>
              <p className="etiqueta">{formatearFecha(dia)}</p>
              <ul className="tarjeta divide-y divide-borde px-3">
                {lista.map((f) => (
                  <li key={f.id} className="grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-start gap-3 py-2.5 text-sm">
                    <time className="cifras pt-0.5 text-xs text-tinta-suave" dateTime={f.created_at} title={formatearFechaHora(f.created_at)}>
                      {formatearHora(f.created_at)}
                    </time>
                    <span className="min-w-0">
                      <span className={`font-medium ${DELICADAS.test(f.accion) ? "text-brasa" : ""}`}>{f.accion}</span>
                      {f.detalle && <span className="block break-words text-xs text-tinta-suave">{f.detalle}</span>}
                    </span>
                    <span className="max-w-28 text-right sm:max-w-none">
                      <span className="block truncate text-xs font-semibold">{nombreUsuario(f.usuario)}</span>
                      {f.monto != null && <span className="cifras text-xs text-tinta-suave">{formatearPesos(f.monto)}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <Paginas paginador={paginador} nombre="acciones" />
          {filas.length <= POR_PAGINA && <p className="text-xs text-tinta-suave">{cantidad(filas.length, "acción", "acciones")}</p>}
        </div>
      )}
    </section>
  );
}
