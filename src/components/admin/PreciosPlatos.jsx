import { useCallback, useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { formatearPorcentaje, formatearPrecio, normalizarTexto } from "../../lib/formato";
import { GANANCIA_OBJETIVO, analizarPrecio, costoReceta, repartoPorPlato } from "../../lib/rentabilidad";
import { descargarExcel } from "../../lib/excel";
import { IconoAlerta, IconoBuscar, IconoEditar, IconoExcel } from "../ui/Iconos";
import Cargando from "../ui/Cargando";
import Dato from "../ui/Dato";
import Modal from "../ui/Modal";
import Segmentos from "../ui/Segmentos";
import TablaPaginada from "../ui/TablaPaginada";
import Consejo from "./Consejo";
import FormCostoPlato from "./FormCostoPlato";
import Insumos from "./Insumos";
import { filasDePrecios, obtenerCostos } from "./costosDatos";
import { CONSEJOS } from "./costosUtils";
import { hoyInput } from "./ventasUtils";

const GRUPOS = [
  ["noche", "Noche"],
  ["mediodia", "Mediodía"],
  ["kiosco", "Bebidas y kiosco"],
];
const FILTROS = [
  ["todos", "Todos"],
  ["subir", "Para subir"],
  ["mantener", "Para mantener"],
  ["bajar", "Con margen para bajar"],
  ["sin_costo", "Falta el costo"],
];
const plata = (v) => (v == null ? "—" : formatearPrecio(v));

const COLUMNAS = [
  {
    titulo: "Producto",
    enTarjeta: "titulo",
    celda: (f) => (
      <>
        <span className="font-semibold">{f.nombre}</span>
        {f.a.directo != null && f.grupo !== "kiosco" && !f.conReceta && <span className="block text-xs font-normal text-tinta-suave">Costo aproximado, sin receta</span>}
        {f.a.directo == null && f.conReceta && <span className="block text-xs font-normal text-brasa">A un insumo de la receta le falta el precio</span>}
      </>
    ),
  },
  { titulo: "Se vende a", derecha: true, celda: (f) => plata(f.precio) },
  { titulo: "Ingredientes o compra", derecha: true, celda: (f) => plata(f.a.directo) },
  { titulo: "Personal", derecha: true, celda: (f) => plata(f.a.personal) },
  { titulo: "Demás costos", derecha: true, celda: (f) => plata(f.a.otros) },
  { titulo: "Cuesta en total", derecha: true, celda: (f) => <strong>{plata(f.a.total)}</strong> },
  {
    titulo: "Queda limpio",
    derecha: true,
    celda: (f) =>
      f.a.ganancia == null ? (
        "—"
      ) : (
        <span className={`font-semibold ${f.a.pierde ? "text-rojo" : "text-emerald-800"}`}>
          {plata(f.a.ganancia)} <span className="font-normal">({formatearPorcentaje(f.a.margen)})</span>
        </span>
      ),
  },
  { titulo: "Precio sugerido", derecha: true, celda: (f) => plata(f.a.sugerido) },
  { titulo: "Qué hacer", enTarjeta: "valor", celda: (f) => <Consejo analisis={f.a} /> },
];

function Objetivo({ valor, onGuardado }) {
  const [v, setV] = useState(String(valor));
  const [guardando, setGuardando] = useState(false);
  async function guardar(e) {
    e.preventDefault();
    if (v === "" || !(Number(v) >= 0 && Number(v) <= 90)) return toast.error("Poné un porcentaje entre 0 y 90.");
    setGuardando(true);
    const { error } = await supabase.from("costos_ajustes").upsert({ clave: "ganancia_objetivo", valor: Number(v) });
    setGuardando(false);
    if (error) return toast.error(mensajeDeError(error, "No se pudo guardar."));
    toast.success("Listo: se recalcularon los precios sugeridos");
    onGuardado();
  }
  return (
    <form onSubmit={guardar} className="tarjeta p-4" noValidate>
      <label>
        <span className="text-xs text-tinta-suave">Ganancia buscada</span>
        <span className="mt-1 flex items-center gap-2">
          <span className="relative w-20">
            <input type="number" min="0" max="90" step="any" inputMode="decimal" className="campo cifras pr-7 font-bold" value={v} onChange={(e) => setV(e.target.value)} />
            <span className="pointer-events-none absolute inset-y-0 right-3 grid place-items-center text-sm text-tinta-suave">%</span>
          </span>
          {Number(v) !== valor && (
            <button type="submit" className="boton-primario min-h-11 px-3 text-xs" disabled={guardando}>
              Aplicar
            </button>
          )}
        </span>
      </label>
      <p className="mt-1 text-xs text-tinta-suave">Del precio, limpio después de pagar todo</p>
    </form>
  );
}

function Precios({ comidas, categorias, onIr, onInsumos, onCambio }) {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState(null);
  const [grupo, setGrupo] = useState("noche");
  const [filtro, setFiltro] = useState("todos");
  const [busqueda, setBusqueda] = useState("");
  const [editando, setEditando] = useState(null);

  const recargar = useCallback(() => obtenerCostos().then(setDatos).catch(setError), []);
  useEffect(() => {
    recargar();
  }, [recargar]);

  const objetivo = datos?.ajustes.ganancia_objetivo ?? GANANCIA_OBJETIVO;
  const reparto = useMemo(() => (datos ? repartoPorPlato(datos.fijos, datos.promedio) : null), [datos]);
  const filas = useMemo(() => {
    if (!datos) return [];
    return filasDePrecios(comidas, categorias).map((f) => {
      const receta = datos.recetas.get(f.clave);
      const guardado = datos.costos.get(f.clave);
      const directo = receta ? costoReceta(receta, datos.insumos) : guardado?.costo == null ? null : Number(guardado.costo);
      return { ...f, conReceta: Boolean(receta), a: analizarPrecio({ directo, reparto: f.grupo === "kiosco" ? reparto.kiosco : reparto.cocina, precio: f.precio, objetivo }) };
    });
  }, [datos, comidas, categorias, reparto, objetivo]);

  if (error) return <p className="tarjeta p-6 text-center text-sm text-brasa">{mensajeDeError(error, "No se pudieron cargar los costos. Revisá la conexión.")}</p>;
  if (!datos) return <Cargando texto="Cargando costos…" />;

  const delGrupo = filas.filter((f) => f.grupo === grupo);
  const contar = (id) => delGrupo.filter((f) => id === "todos" || f.a.consejo === id).length;
  const texto = normalizarTexto(busqueda);
  const visibles = delGrupo.filter((f) => (filtro === "todos" || f.a.consejo === filtro) && (!texto || normalizarTexto(f.nombre).includes(texto)));
  const r = grupo === "kiosco" ? reparto.kiosco : reparto.cocina;
  const cosa = grupo === "kiosco" ? "producto" : "plato";

  function exportar() {
    descargarExcel(`costos-y-precios_${hoyInput()}`, [
      {
        nombre: "Costos y precios",
        titulo: "Costo, ganancia y precio sugerido de cada producto",
        subtitulo: `Con los costos de hoy · ganancia buscada ${objetivo} % del precio`,
        columnas: [
          { titulo: "Producto", clave: "nombre", ancho: 36 },
          { titulo: "Grupo", ancho: 18, valor: (f) => GRUPOS.find(([id]) => id === f.grupo)[1] },
          { titulo: "Precio", clave: "precio", tipo: "moneda", ancho: 14 },
          { titulo: "Ingredientes o compra", tipo: "moneda", ancho: 15, valor: (f) => f.a.directo },
          { titulo: "Personal", tipo: "moneda", ancho: 14, valor: (f) => f.a.personal },
          { titulo: "Demás costos fijos", tipo: "moneda", ancho: 14, valor: (f) => f.a.otros },
          { titulo: "Cuesta en total", tipo: "moneda", ancho: 15, valor: (f) => f.a.total },
          { titulo: "Queda limpio", tipo: "moneda", ancho: 15, valor: (f) => f.a.ganancia },
          { titulo: "% del precio", tipo: "porcentaje", ancho: 11, valor: (f) => f.a.margen },
          { titulo: "Precio sugerido", tipo: "moneda", ancho: 15, valor: (f) => f.a.sugerido },
          { titulo: "Qué hacer", ancho: 24, valor: (f) => CONSEJOS[f.a.pierde ? "perdida" : f.a.consejo].nombre },
        ],
        filas,
      },
    ]).catch(() => toast.error("No se pudo armar el Excel."));
  }

  return (
    <div className="space-y-4">
      <Segmentos
        etiqueta="Grupo de productos"
        valor={grupo}
        onCambio={(g) => {
          setGrupo(g);
          setFiltro("todos");
        }}
        opciones={GRUPOS}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Dato titulo={`Personal por ${cosa}`} valor={formatearPrecio(r.personal)} detalle={`${formatearPrecio(r.semanaPersonal)} por semana`} />
        <Dato titulo={`Demás costos por ${cosa}`} valor={formatearPrecio(r.otros)} detalle={`${formatearPrecio(r.semanaOtros)} por semana`} />
        <Dato
          titulo={grupo === "kiosco" ? "Se venden por semana" : "Platos por semana"}
          valor={Math.round(r.unidades).toLocaleString("es-AR")}
          detalle={datos.promedio.semanas ? `Promedio de ${datos.promedio.semanas === 1 ? "la última semana" : `las últimas ${datos.promedio.semanas} semanas`}` : "Lo que va de esta semana"}
        />
        <Objetivo key={objetivo} valor={objetivo} onGuardado={recargar} />
      </div>

      {datos.fijos.length === 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <span className="flex flex-1 basis-64 items-start gap-2">
            <IconoAlerta className="mt-0.5 size-4 shrink-0 text-amber-700" />
            Falta cargar el personal y los costos fijos: sin eso, los precios sugeridos salen más bajos de lo que tendrían que ser.
          </span>
          <button type="button" className="min-h-10 rounded-lg bg-amber-900 px-3 text-xs font-bold text-white" onClick={() => onIr("gastos")}>
            Cargar
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative w-full sm:w-64">
          <span className="sr-only">Buscar producto</span>
          <IconoBuscar className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-tinta-suave" />
          <input type="search" className="campo pl-9" placeholder="Buscar…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
        </label>
        <select className="campo w-auto flex-1 sm:flex-none" value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Qué mostrar">
          {FILTROS.map(([id, nombre]) => (
            <option key={id} value={id}>
              {nombre} ({contar(id)})
            </option>
          ))}
        </select>
        <button type="button" className="boton-secundario ml-auto min-h-11" onClick={exportar}>
          <IconoExcel className="size-4" /> Excel
        </button>
      </div>

      <TablaPaginada
        columnas={COLUMNAS}
        filas={visibles}
        porPagina={15}
        reinicio={`${grupo}-${filtro}-${texto}`}
        nombre="productos"
        clave={(f) => f.clave}
        desde="lg"
        vacio="No hay productos con ese filtro."
        acciones={(f) => (
          <button type="button" className={`${f.a.directo == null ? "boton-primario" : "boton-secundario"} min-h-10 px-3 text-xs`} onClick={() => setEditando(f)} aria-label={`Costo y precio de ${f.nombre}`}>
            <IconoEditar className="size-4" /> {f.a.directo == null ? "Cargar costo" : "Editar"}
          </button>
        )}
      />
      <p className="text-xs text-tinta-suave">
        Todos los {cosa}s cargan la misma parte del personal, sin importar el precio. Si se vende menos, cada uno carga más. Los extras (huevo, panceta…) no suman costo.
      </p>

      <Modal abierto={Boolean(editando)} onCerrar={() => setEditando(null)} titulo={editando?.nombre ?? ""} ancho="max-w-3xl">
        {editando && (
          <FormCostoPlato
            key={editando.clave}
            fila={editando}
            filas={filas}
            insumos={datos.insumos}
            recetas={datos.recetas}
            costos={datos.costos}
            reparto={editando.grupo === "kiosco" ? reparto.kiosco : reparto.cocina}
            objetivo={objetivo}
            onInsumos={onInsumos}
            onCerrar={() => setEditando(null)}
            onGuardado={() => {
              setEditando(null);
              recargar();
              onCambio();
            }}
          />
        )}
      </Modal>
    </div>
  );
}

// Cuánto cuesta cada cosa que se vende y qué hacer con su precio
export default function PreciosPlatos(props) {
  const [vista, setVista] = useState("precios");
  return (
    <div className="space-y-4">
      <Segmentos
        etiqueta="Platos o insumos"
        valor={vista}
        onCambio={setVista}
        opciones={[
          ["precios", "Costos y precios"],
          ["insumos", "Insumos"],
        ]}
      />
      {vista === "precios" ? <Precios {...props} onInsumos={() => setVista("insumos")} /> : <Insumos onCambio={props.onCambio} />}
    </div>
  );
}
