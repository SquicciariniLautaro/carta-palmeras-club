import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError, traerTodo } from "../../lib/supabase";
import { cantidad, fechaInput, formatearFecha, formatearPesos, formatearPorcentaje, formatearPrecio } from "../../lib/formato";
import { descargarExcel } from "../../lib/excel";
import { hojaGastos } from "../../lib/reportes";
import { AREAS } from "../../lib/rentabilidad";
import { useCaja } from "../../hooks/useCaja";
import { usePeriodo } from "../../hooks/usePeriodo";
import { IconoAlerta, IconoBasura, IconoCheck, IconoEditar, IconoExcel, IconoMas } from "../ui/Iconos";
import Cargando from "../ui/Cargando";
import Confirmar from "../ui/Confirmar";
import Dato from "../ui/Dato";
import Modal from "../ui/Modal";
import SelectorFechas from "../ui/SelectorFechas";
import TablaPaginada from "../ui/TablaPaginada";
import { RANGOS_TODOS, hoyInput, sufijoArchivo, textoPeriodo } from "./ventasUtils";

// Categorías contables de gastos de un local gastronómico (con su tipo habitual
// y de qué parte del negocio son; sin área = general). Las tres primeras son
// mercadería: en Rentabilidad no se restan, porque se resta lo que se vendió
// (la base usa estos mismos nombres en datos_rentabilidad).
const CATEGORIAS = [
  { nombre: "Mercadería e insumos", tipo: "variable", area: "cocina" },
  { nombre: "Bebidas", tipo: "variable", area: "kiosco" },
  { nombre: "Descartables y packaging", tipo: "variable", area: "cocina" },
  { nombre: "Limpieza", tipo: "variable" },
  { nombre: "Sueldos y cargas sociales", tipo: "fijo" },
  { nombre: "Alquiler", tipo: "fijo" },
  { nombre: "Servicios (luz, gas, agua, internet)", tipo: "fijo" },
  { nombre: "Impuestos y tasas", tipo: "fijo" },
  { nombre: "Honorarios (contador, otros)", tipo: "fijo" },
  { nombre: "Delivery y transporte", tipo: "variable", area: "cocina" },
  { nombre: "Elementos de la cancha (pelotas, red, caucho)", tipo: "variable", area: "cancha" },
  { nombre: "Elementos de cocina", tipo: "variable", area: "cocina" },
  { nombre: "Mantenimiento y reparaciones", tipo: "variable" },
  { nombre: "Equipamiento", tipo: "variable" },
  { nombre: "Publicidad", tipo: "variable" },
  { nombre: "Comisiones bancarias", tipo: "variable" },
  { nombre: "Otros", tipo: "variable" },
];

const AREAS_GASTO = [...AREAS, { id: "general", nombre: "General (de todo el negocio)" }];

const CATEGORIAS_MERCADERIA = CATEGORIAS.slice(0, 3).map((c) => c.nombre);
const INICIAL = CATEGORIAS.find((c) => c.nombre.startsWith("Sueldos"));

const METODOS_GASTO = { efectivo: "Efectivo", transferencia: "Transferencia", tarjeta: "Tarjeta" };

function FormGasto({ gasto, onCerrar, onGuardado }) {
  const { caja } = useCaja();
  const [v, setV] = useState(() => ({
    fecha: gasto?.fecha ?? hoyInput(),
    categoria: gasto?.categoria ?? INICIAL.nombre,
    tipo: gasto?.tipo ?? INICIAL.tipo,
    area: gasto?.area ?? "general",
    descripcion: gasto?.descripcion ?? "",
    proveedor: gasto?.proveedor ?? "",
    comprobante: gasto?.comprobante ?? "",
    monto: gasto ? String(Number(gasto.monto)) : "",
    estado: gasto?.estado ?? "pagado",
    metodo: gasto?.metodo ?? "efectivo",
    vencimiento: gasto?.vencimiento ?? "",
    deCaja: gasto ? Boolean(gasto.caja_id) : Boolean(caja),
  }));
  const [guardando, setGuardando] = useState(false);
  const cambiar = (campo) => (e) => setV((x) => ({ ...x, [campo]: e.target.value }));
  const categoriasConActual = CATEGORIAS.some((c) => c.nombre === v.categoria) ? CATEGORIAS : [...CATEGORIAS, { nombre: v.categoria, tipo: v.tipo, area: v.area }];
  const puedeCaja = v.estado === "pagado" && v.metodo === "efectivo" && (caja || gasto?.caja_id);

  async function guardar(e) {
    e.preventDefault();
    if (!v.descripcion.trim()) return toast.error("Escribí una descripción (por ejemplo: compra de carne).");
    if (!(Number(v.monto) > 0)) return toast.error("El monto tiene que ser mayor a 0.");
    if (!v.fecha) return toast.error("Poné la fecha del gasto.");
    const fila = {
      fecha: v.fecha,
      categoria: v.categoria,
      tipo: v.tipo,
      area: v.area,
      descripcion: v.descripcion.trim(),
      proveedor: v.proveedor.trim() || null,
      comprobante: v.comprobante.trim() || null,
      monto: Number(v.monto),
      estado: v.estado,
      metodo: v.estado === "pagado" ? v.metodo : null,
      vencimiento: v.estado === "pendiente" && v.vencimiento ? v.vencimiento : null,
      caja_id: puedeCaja && v.deCaja ? (gasto?.caja_id ?? caja?.id ?? null) : null,
    };
    setGuardando(true);
    const { error } = gasto ? await supabase.from("gastos").update(fila).eq("id", gasto.id) : await supabase.from("gastos").insert(fila);
    setGuardando(false);
    if (error) return toast.error(mensajeDeError(error, "No se pudo guardar el gasto."));
    toast.success(gasto ? "Gasto actualizado" : "Gasto registrado");
    onGuardado();
  }

  return (
    <form onSubmit={guardar} className="space-y-3" noValidate>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="etiqueta">Fecha *</span>
          <input type="date" className="campo" value={v.fecha} onChange={cambiar("fecha")} />
        </label>
        <label className="block">
          <span className="etiqueta">Monto *</span>
          <input type="number" min="0" step="0.01" inputMode="decimal" className="campo cifras" value={v.monto} onChange={cambiar("monto")} />
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
        <label className="block">
          <span className="etiqueta">Categoría *</span>
          <select
            className="campo"
            value={v.categoria}
            onChange={(e) => {
              const c = categoriasConActual.find((x) => x.nombre === e.target.value);
              setV((x) => ({ ...x, categoria: e.target.value, tipo: c?.tipo ?? x.tipo, area: c?.area ?? "general" }));
            }}
          >
            {categoriasConActual.map((c) => (
              <option key={c.nombre} value={c.nombre}>
                {c.nombre}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="etiqueta">Tipo de costo</span>
          <select className="campo" value={v.tipo} onChange={cambiar("tipo")}>
            <option value="variable">Variable</option>
            <option value="fijo">Fijo (todos los meses)</option>
          </select>
        </label>
      </div>
      {!gasto && CATEGORIAS_MERCADERIA.includes(v.categoria) && (
        <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          Si es mercadería, conviene cargarla en "Stock y compras": suma al stock, actualiza el costo y anota este gasto solo.
        </p>
      )}
      <label className="block">
        <span className="etiqueta">De qué parte del negocio es</span>
        <select className="campo" value={v.area} onChange={cambiar("area")}>
          {AREAS_GASTO.map((a) => (
            <option key={a.id} value={a.id}>
              {a.nombre}
            </option>
          ))}
        </select>
        {v.tipo === "fijo" && <span className="mt-1 block text-xs text-tinta-suave">Anota la plata que salió. Para la ganancia se usa la lista de "Personal y costos fijos".</span>}
      </label>
      <label className="block">
        <span className="etiqueta">Descripción *</span>
        <input className="campo" maxLength={200} placeholder="Ej.: sueldo de la semana del cocinero" value={v.descripcion} onChange={cambiar("descripcion")} />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="etiqueta">Proveedor</span>
          <input className="campo" maxLength={120} value={v.proveedor} onChange={cambiar("proveedor")} />
        </label>
        <label className="block">
          <span className="etiqueta">N° de factura / comprobante</span>
          <input className="campo" maxLength={60} placeholder="Ej.: B 0001-00012345" value={v.comprobante} onChange={cambiar("comprobante")} />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2 rounded-xl bg-fondo p-1" role="radiogroup" aria-label="Estado del pago">
        {[
          ["pagado", "Ya está pagado"],
          ["pendiente", "Falta pagar"],
        ].map(([id, texto]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={v.estado === id}
            onClick={() => setV((x) => ({ ...x, estado: id }))}
            className={`rounded-lg px-3 py-2 text-sm font-semibold ${v.estado === id ? "bg-papel text-tinta shadow-sm" : "text-tinta-suave"}`}
          >
            {texto}
          </button>
        ))}
      </div>

      {v.estado === "pagado" ? (
        <div className="space-y-2">
          <label className="block">
            <span className="etiqueta">Forma de pago</span>
            <select className="campo" value={v.metodo} onChange={cambiar("metodo")}>
              {Object.entries(METODOS_GASTO).map(([id, nombre]) => (
                <option key={id} value={id}>
                  {nombre}
                </option>
              ))}
            </select>
          </label>
          {puedeCaja && (
            <label className="flex items-start gap-2 rounded-xl border border-borde p-3 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 accent-palmera" checked={v.deCaja} onChange={(e) => setV((x) => ({ ...x, deCaja: e.target.checked }))} />
              <span>
                Lo pagué con la plata de la caja
                <span className="block text-xs text-tinta-suave">Se descuenta del efectivo del arqueo abierto. Destildalo si lo pagó el dueño de su bolsillo.</span>
              </span>
            </label>
          )}
        </div>
      ) : (
        <label className="block">
          <span className="etiqueta">Vencimiento (opcional)</span>
          <input type="date" className="campo" value={v.vencimiento} onChange={cambiar("vencimiento")} />
        </label>
      )}

      <div className="flex justify-end gap-2 border-t border-borde pt-3">
        <button type="button" className="boton-secundario" onClick={onCerrar} disabled={guardando}>
          Cancelar
        </button>
        <button type="submit" className="boton-primario" disabled={guardando}>
          {guardando ? "Guardando…" : gasto ? "Guardar cambios" : "Registrar gasto"}
        </button>
      </div>
    </form>
  );
}

function MarcarPagado({ gasto, onCerrar, onGuardado }) {
  const { caja } = useCaja();
  const [metodo, setMetodo] = useState("transferencia");
  const [deCaja, setDeCaja] = useState(false);
  const [guardando, setGuardando] = useState(false);

  async function guardar() {
    setGuardando(true);
    const { error } = await supabase
      .from("gastos")
      .update({ estado: "pagado", metodo, vencimiento: null, caja_id: metodo === "efectivo" && deCaja && caja ? caja.id : null })
      .eq("id", gasto.id);
    setGuardando(false);
    if (error) return toast.error(mensajeDeError(error, "No se pudo marcar como pagado."));
    toast.success("Gasto marcado como pagado");
    onGuardado();
  }

  return (
    <div className="space-y-3 text-sm">
      <p>
        {gasto.descripcion} · <strong className="cifras">{formatearPesos(gasto.monto)}</strong>
      </p>
      <label className="block">
        <span className="etiqueta">¿Cómo se pagó?</span>
        <select className="campo" value={metodo} onChange={(e) => setMetodo(e.target.value)}>
          {Object.entries(METODOS_GASTO).map(([id, nombre]) => (
            <option key={id} value={id}>
              {nombre}
            </option>
          ))}
        </select>
      </label>
      {metodo === "efectivo" && caja && (
        <label className="flex items-center gap-2">
          <input type="checkbox" className="size-4 accent-palmera" checked={deCaja} onChange={(e) => setDeCaja(e.target.checked)} />
          Con la plata de la caja abierta
        </label>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className="boton-secundario" onClick={onCerrar} disabled={guardando}>
          Volver
        </button>
        <button type="button" className="boton-primario" onClick={guardar} disabled={guardando}>
          <IconoCheck className="size-4" /> Marcar pagado
        </button>
      </div>
    </div>
  );
}

// Todo lo que se paga: sueldos, alquiler, servicios, compras…
export default function Gastos({ onCambio }) {
  const fechas = usePeriodo("semana");
  const { periodo } = fechas;
  const [categoria, setCategoria] = useState("");
  const [estado, setEstado] = useState("todos");
  const [resultado, setResultado] = useState({ clave: null, gastos: [], pendientes: [], error: null });
  const [vuelta, setVuelta] = useState(0);
  const [editando, setEditando] = useState(null); // null | "nuevo" | gasto
  const [aPagar, setAPagar] = useState(null);
  const [aBorrar, setABorrar] = useState(null);
  const [borrando, setBorrando] = useState(false);

  const clave = periodo ? `${periodo.desde.getTime()}-${periodo.hasta.getTime()}-${vuelta}` : null;

  useEffect(() => {
    if (!periodo) return;
    let activo = true;
    Promise.all([
      traerTodo(() =>
        supabase
          .from("gastos")
          .select("*")
          .gte("fecha", fechaInput(periodo.desde))
          .lt("fecha", fechaInput(periodo.hasta))
          .order("fecha", { ascending: false })
          .order("created_at", { ascending: false })
          .order("id")
      ),
      traerTodo(() => supabase.from("gastos").select("id, monto, vencimiento, descripcion").eq("estado", "pendiente").order("id")),
    ])
      .then(([gastos, pendientes]) => activo && setResultado({ clave, gastos, pendientes, error: null }))
      .catch((error) => activo && setResultado({ clave, gastos: [], pendientes: [], error }));
    return () => {
      activo = false;
    };
  }, [periodo, clave]);

  const gastos = resultado.gastos;
  const filtrados = useMemo(
    () => gastos.filter((g) => (!categoria || g.categoria === categoria) && (estado === "todos" || g.estado === estado)),
    [gastos, categoria, estado]
  );

  const totales = useMemo(() => {
    const t = { total: 0, pagado: 0, pendiente: 0, fijo: 0, variable: 0, porCategoria: new Map() };
    for (const g of gastos) {
      const m = Number(g.monto);
      t.total += m;
      t[g.estado] += m;
      t[g.tipo] += m;
      t.porCategoria.set(g.categoria, (t.porCategoria.get(g.categoria) ?? 0) + m);
    }
    t.categorias = [...t.porCategoria.entries()].sort((a, b) => b[1] - a[1]);
    return t;
  }, [gastos]);

  const hoy = hoyInput();
  const totalPorPagar = resultado.pendientes.reduce((acc, g) => acc + Number(g.monto), 0);
  const vencidos = resultado.pendientes.filter((g) => g.vencimiento && g.vencimiento < hoy);
  const recargar = () => {
    setVuelta((n) => n + 1);
    onCambio();
  };

  const columnas = [
    {
      titulo: "Descripción",
      enTarjeta: "titulo",
      celda: (g) => (
        <>
          <span className="font-semibold">{g.descripcion}</span>
          {(g.proveedor || g.comprobante) && (
            <span className="block text-xs font-normal text-tinta-suave">{[g.proveedor, g.comprobante && `Comp. ${g.comprobante}`].filter(Boolean).join(" · ")}</span>
          )}
        </>
      ),
    },
    { titulo: "Fecha", clase: "whitespace-nowrap", celda: (g) => formatearFecha(g.fecha) },
    { titulo: "Categoría", celda: (g) => `${g.categoria}${g.es_compra ? "" : g.tipo === "fijo" ? " · fijo" : ""}` },
    {
      titulo: "Estado",
      celda: (g) => {
        if (g.estado === "pagado") {
          return (
            <span className="text-xs">
              <span className="font-semibold text-emerald-700">Pagado</span> · {METODOS_GASTO[g.metodo]}
              {g.caja_id && " de la caja"}
            </span>
          );
        }
        const vencido = g.vencimiento && g.vencimiento < hoy;
        return (
          <span className={`text-xs font-semibold ${vencido ? "text-rojo" : "text-brasa"}`}>
            {vencido ? "Vencido" : "Pendiente"}
            {g.vencimiento && <span className="font-normal"> · vence {formatearFecha(g.vencimiento)}</span>}
          </span>
        );
      },
    },
    { titulo: "Monto", derecha: true, enTarjeta: "valor", celda: (g) => <strong>{formatearPesos(g.monto)}</strong> },
  ];

  async function borrar() {
    setBorrando(true);
    const { error } = await supabase.from("gastos").delete().eq("id", aBorrar.id);
    setBorrando(false);
    setABorrar(null);
    if (error) return toast.error(mensajeDeError(error, "No se pudo borrar el gasto."));
    toast.success("Gasto borrado");
    recargar();
  }

  async function exportar() {
    if (filtrados.length === 0) return toast.error("No hay gastos para exportar con estos filtros.");
    try {
      await descargarExcel(`gastos_${sufijoArchivo(periodo)}`, [hojaGastos(filtrados, textoPeriodo(periodo))]);
      toast.success("Excel de gastos descargado");
    } catch (error) {
      console.error(error);
      toast.error("No se pudo generar el Excel.");
    }
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-sm text-tinta-suave">Cada pago que sale del negocio. Las compras de mercadería aparecen solas cuando las cargás en "Stock y compras".</p>
        <button type="button" className="boton-primario" onClick={() => setEditando("nuevo")}>
          <IconoMas className="size-4" /> Registrar gasto
        </button>
      </div>

      {vencidos.length > 0 && (
        <p className="flex items-center gap-2 rounded-xl border border-rojo/30 bg-rojo/10 p-3 text-sm font-medium text-rojo">
          <IconoAlerta className="size-4 shrink-0" />
          {vencidos.length === 1 ? "Hay 1 factura vencida sin pagar" : `Hay ${vencidos.length} facturas vencidas sin pagar`} por{" "}
          {formatearPesos(vencidos.reduce((acc, g) => acc + Number(g.monto), 0))}.
        </p>
      )}

      <SelectorFechas valor={fechas} rangos={RANGOS_TODOS}>
        <label className="min-w-0 flex-1 basis-40 sm:max-w-64">
          <span className="etiqueta">Categoría</span>
          <select className="campo" value={categoria} onChange={(e) => setCategoria(e.target.value)}>
            <option value="">Todas las categorías</option>
            {[...new Set([...CATEGORIAS.map((c) => c.nombre), ...gastos.map((g) => g.categoria)])].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0 flex-1 basis-36 sm:max-w-52">
          <span className="etiqueta">Estado</span>
          <select className="campo" value={estado} onChange={(e) => setEstado(e.target.value)}>
            <option value="todos">Pagados y pendientes</option>
            <option value="pagado">Solo pagados</option>
            <option value="pendiente">Solo pendientes</option>
          </select>
        </label>
      </SelectorFechas>

      {!periodo ? (
        <p className="tarjeta p-6 text-center text-sm text-tinta-suave">Elegí un rango de fechas válido.</p>
      ) : resultado.clave !== clave ? (
        <Cargando texto="Cargando gastos…" />
      ) : resultado.error ? (
        <p className="tarjeta p-6 text-center text-sm text-brasa">{mensajeDeError(resultado.error, "No se pudieron cargar los gastos.")}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Dato titulo="Gastos del período" valor={formatearPrecio(totales.total)} destacado />
            <Dato titulo="Pagado en el período" valor={formatearPrecio(totales.pagado)} tono="text-emerald-700" />
            <Dato titulo="Fijos y variables" valor={formatearPrecio(totales.fijo)} detalle={`fijos · ${formatearPrecio(totales.variable)} variables`} />
            <Dato titulo="Por pagar (todas las fechas)" valor={formatearPrecio(totalPorPagar)} tono="text-brasa" detalle={cantidad(resultado.pendientes.length, "factura pendiente", "facturas pendientes")} />
          </div>

          {totales.categorias.length > 0 && (
            <div className="tarjeta p-4">
              <h2 className="mb-3 text-sm font-semibold">En qué se va la plata</h2>
              <ul className="space-y-2.5">
                {totales.categorias.map(([nombre, monto]) => (
                  <li key={nombre}>
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="truncate">{nombre}</span>
                      <span className="cifras shrink-0">
                        <strong>{formatearPesos(monto)}</strong>
                        <span className="ml-2 text-xs text-tinta-suave">{formatearPorcentaje(monto / totales.total)}</span>
                      </span>
                    </div>
                    <div className="mt-1 h-2 rounded-full bg-borde">
                      <div className="h-2 rounded-full bg-tinta" style={{ width: `${(monto / totales.categorias[0][1]) * 100}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Uno por uno</h2>
            <button type="button" className="boton-secundario min-h-11" onClick={exportar}>
              <IconoExcel className="size-4" /> Excel
            </button>
          </div>
          <TablaPaginada
            columnas={columnas}
            filas={filtrados}
            porPagina={10}
            reinicio={`${clave}-${categoria}-${estado}`}
            nombre="gastos"
            vacio="No hay gastos en este período con ese filtro."
            acciones={(g) => (
              <>
                {g.estado === "pendiente" && (
                  <button type="button" className="boton-secundario min-h-10 px-3 text-xs" onClick={() => setAPagar(g)}>
                    <IconoCheck className="size-4" /> Pagar
                  </button>
                )}
                <button type="button" className="boton-secundario size-10 p-0" onClick={() => setEditando(g)} aria-label={`Editar ${g.descripcion}`}>
                  <IconoEditar className="size-4" />
                </button>
                <button type="button" className="boton-secundario size-10 p-0 hover:text-rojo" onClick={() => setABorrar(g)} aria-label={`Borrar ${g.descripcion}`}>
                  <IconoBasura className="size-4" />
                </button>
              </>
            )}
          />
        </>
      )}

      <Modal abierto={Boolean(editando)} onCerrar={() => setEditando(null)} titulo={editando === "nuevo" ? "Registrar gasto" : "Editar gasto"} ancho="max-w-xl">
        {editando && (
          <FormGasto
            key={editando === "nuevo" ? "nuevo" : editando.id}
            gasto={editando === "nuevo" ? null : editando}
            onCerrar={() => setEditando(null)}
            onGuardado={() => {
              setEditando(null);
              recargar();
            }}
          />
        )}
      </Modal>

      <Modal abierto={Boolean(aPagar)} onCerrar={() => setAPagar(null)} titulo="Marcar gasto como pagado" ancho="max-w-md">
        {aPagar && (
          <MarcarPagado
            key={aPagar.id}
            gasto={aPagar}
            onCerrar={() => setAPagar(null)}
            onGuardado={() => {
              setAPagar(null);
              recargar();
            }}
          />
        )}
      </Modal>

      <Confirmar
        abierto={Boolean(aBorrar)}
        titulo="Borrar gasto"
        mensaje={`¿Borrar "${aBorrar?.descripcion ?? ""}" por ${formatearPesos(aBorrar?.monto)}? Si se pagó con una caja ya cerrada, no se puede borrar.`}
        textoConfirmar="Borrar"
        procesando={borrando}
        onConfirmar={borrar}
        onCancelar={() => setABorrar(null)}
      />
    </section>
  );
}
