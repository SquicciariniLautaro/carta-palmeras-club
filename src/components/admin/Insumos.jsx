import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { formatearFecha, formatearPesos, normalizarTexto } from "../../lib/formato";
import { IconoBasura, IconoBuscar, IconoEditar, IconoMas } from "../ui/Iconos";
import Cargando from "../ui/Cargando";
import Confirmar from "../ui/Confirmar";
import Modal from "../ui/Modal";
import TablaPaginada from "../ui/TablaPaginada";
import { GRUPOS, UNIDADES, nombreGrupo } from "./costosUtils";

function FormInsumo({ insumo, onCerrar, onGuardado }) {
  const [v, setV] = useState({ nombre: insumo?.nombre ?? "", unidad: insumo?.unidad ?? "kg", grupo: insumo?.grupo ?? "cocina", activo: insumo?.activo ?? true, cantidad: "1", pagado: insumo?.costo != null ? String(Number(insumo.costo)) : "" });
  const [guardando, setGuardando] = useState(false);
  const cambiar = (campo) => (e) => setV((x) => ({ ...x, [campo]: e.target.value }));
  const u = UNIDADES[v.unidad];
  const costo = v.pagado !== "" && Number(v.cantidad) > 0 ? Number(v.pagado) / Number(v.cantidad) : null;

  async function guardar(e) {
    e.preventDefault();
    if (!v.nombre.trim()) return toast.error("Poné el nombre del insumo.");
    if (v.pagado !== "" && !(Number(v.cantidad) > 0)) return toast.error("Poné cuánto compraste.");
    if (costo != null && costo < 0) return toast.error("El precio no puede ser negativo.");
    setGuardando(true);
    const fila = { nombre: v.nombre.trim(), unidad: v.unidad, grupo: v.grupo, activo: v.activo, costo: costo == null ? null : Math.round(costo * 100) / 100, updated_at: new Date().toISOString() };
    const { error } = insumo ? await supabase.from("insumos").update(fila).eq("id", insumo.id) : await supabase.from("insumos").insert(fila);
    setGuardando(false);
    if (error) return toast.error(error.code === "23505" ? "Ya tenés un insumo con ese nombre." : mensajeDeError(error, "No se pudo guardar el insumo."));
    toast.success(insumo ? "Insumo guardado: se actualizan todas sus recetas" : "Insumo agregado");
    onGuardado();
  }

  return (
    <form onSubmit={guardar} className="space-y-4" noValidate>
      <label className="block">
        <span className="etiqueta">Insumo *</span>
        <input className="campo" maxLength={80} placeholder="Ej.: carne picada, pan de burguer, caja de pizza" value={v.nombre} onChange={cambiar("nombre")} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="etiqueta">Para qué se usa</span>
          <select className="campo" value={v.grupo} onChange={cambiar("grupo")}>
            {Object.entries(GRUPOS).map(([id, nombre]) => (
              <option key={id} value={id}>
                {nombre}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="etiqueta">Se compra por</span>
          {/* Cambiar la unidad de un insumo en uso cambiaría todas sus recetas */}
          <select className="campo" value={v.unidad} onChange={cambiar("unidad")} disabled={Boolean(insumo)}>
            {Object.entries(UNIDADES).map(([id, x]) => (
              <option key={id} value={id}>
                {x.nombre}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="etiqueta">Se compraron ({u.plural})</span>
          <input type="number" min="0" step="any" inputMode="decimal" className="campo cifras" value={v.cantidad} onChange={cambiar("cantidad")} />
        </label>
        <label className="block">
          <span className="etiqueta">Y se pagó en total ($)</span>
          <input type="number" min="0" step="any" inputMode="decimal" className="campo cifras" value={v.pagado} onChange={cambiar("pagado")} />
        </label>
      </div>
      {costo != null && (
        <p className="cifras text-sm">
          Cuesta <strong>{formatearPesos(costo)}</strong> {u.por}
        </p>
      )}
      <p className="text-xs text-tinta-suave">Esto es solo el precio, no suma al stock. Para eso, usá "Cargar una compra" en Stock y compras.</p>
      {insumo && (
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-palmera" checked={v.activo} onChange={(e) => setV((x) => ({ ...x, activo: e.target.checked }))} />
          Se sigue usando (si no, deja de aparecer para contar y comprar)
        </label>
      )}
      <div className="flex justify-end gap-2 border-t border-borde pt-4">
        <button type="button" className="boton-secundario" onClick={onCerrar} disabled={guardando}>
          Cancelar
        </button>
        <button type="submit" className="boton-primario" disabled={guardando}>
          {guardando ? "Guardando…" : "Guardar insumo"}
        </button>
      </div>
    </form>
  );
}

const COLUMNAS = [
  {
    titulo: "Insumo",
    enTarjeta: "titulo",
    celda: (i) => (
      <>
        <span className="font-semibold">{i.nombre}</span>
        {!i.activo && <span className="block text-xs font-normal text-tinta-suave">Ya no se usa</span>}
      </>
    ),
  },
  { titulo: "Grupo", celda: (i) => nombreGrupo(i.grupo) },
  { titulo: "Actualizado", celda: (i) => formatearFecha(i.updated_at) },
  {
    titulo: "Cuesta",
    derecha: true,
    enTarjeta: "valor",
    celda: (i) =>
      i.costo == null ? (
        <span className="text-xs font-semibold text-brasa">Sin precio</span>
      ) : (
        <>
          <strong>{formatearPesos(i.costo)}</strong> <span className="text-xs font-normal text-tinta-suave">{UNIDADES[i.unidad].por}</span>
        </>
      ),
  },
];

// Lista de precios de lo que se usa para cocinar. Al cambiar uno, se
// actualiza el costo de todos los platos que lo llevan.
export default function Insumos({ onCambio }) {
  const [estado, setEstado] = useState({ filas: null, error: null });
  const [editando, setEditando] = useState(null); // null | "nuevo" | insumo
  const [aBorrar, setABorrar] = useState(null);
  const [busqueda, setBusqueda] = useState("");

  const recargar = useCallback(
    () => supabase.from("insumos").select("*").order("nombre").then(({ data, error }) => setEstado({ filas: data ?? [], error })),
    []
  );
  useEffect(() => {
    recargar();
  }, [recargar]);

  async function borrar() {
    const { error } = await supabase.from("insumos").delete().eq("id", aBorrar.id);
    setABorrar(null);
    if (error) return toast.error(error.code === "23503" ? "Ya tiene recetas, compras o conteos: en vez de borrarlo, editalo y destildá que se sigue usando." : mensajeDeError(error, "No se pudo borrar."));
    toast.success("Insumo borrado");
    recargar();
    onCambio();
  }

  if (!estado.filas) return <Cargando texto="Cargando insumos…" />;
  const texto = normalizarTexto(busqueda);
  const filas = estado.filas.filter((i) => !texto || normalizarTexto(`${i.nombre} ${nombreGrupo(i.grupo)}`).includes(texto));
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-sm text-tinta-suave">
          Todo lo que se compra para trabajar: carne, pan, cajas, bolsas, limpieza. El precio se actualiza solo con cada compra, y con él, el costo de los platos que lo llevan.
        </p>
        <button type="button" className="boton-primario" onClick={() => setEditando("nuevo")}>
          <IconoMas className="size-4" /> Agregar insumo
        </button>
      </div>
      {estado.error ? (
        <p className="tarjeta p-6 text-center text-sm text-brasa">{mensajeDeError(estado.error, "No se pudieron cargar los insumos.")}</p>
      ) : estado.filas.length === 0 ? (
        <p className="tarjeta p-8 text-center text-sm text-tinta-suave">Todavía no hay insumos. Empezá por los que más pesan: carne, pan, queso y papas.</p>
      ) : (
        <>
          <label className="relative block sm:w-72">
            <span className="sr-only">Buscar insumo</span>
            <IconoBuscar className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-tinta-suave" />
            <input type="search" className="campo pl-9" placeholder="Buscar insumo" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
          </label>
          <TablaPaginada
            columnas={COLUMNAS}
            filas={filas}
            porPagina={15}
            reinicio={texto}
            nombre="insumos"
            vacio="Ningún insumo coincide con la búsqueda."
            acciones={(i) => (
              <>
                <button type="button" className="boton-secundario size-10 p-0" onClick={() => setEditando(i)} aria-label={`Editar ${i.nombre}`}>
                  <IconoEditar className="size-4" />
                </button>
                <button type="button" className="boton-secundario size-10 p-0 hover:text-rojo" onClick={() => setABorrar(i)} aria-label={`Borrar ${i.nombre}`}>
                  <IconoBasura className="size-4" />
                </button>
              </>
            )}
          />
        </>
      )}
      <Modal abierto={Boolean(editando)} onCerrar={() => setEditando(null)} titulo={editando === "nuevo" ? "Agregar insumo" : "Editar insumo"} ancho="max-w-md">
        {editando && (
          <FormInsumo
            key={editando === "nuevo" ? "nuevo" : editando.id}
            insumo={editando === "nuevo" ? null : editando}
            onCerrar={() => setEditando(null)}
            onGuardado={() => {
              setEditando(null);
              recargar();
              onCambio();
            }}
          />
        )}
      </Modal>
      <Confirmar abierto={Boolean(aBorrar)} titulo="Borrar insumo" mensaje={`¿Borrar "${aBorrar?.nombre ?? ""}"?`} textoConfirmar="Borrar" onConfirmar={borrar} onCancelar={() => setABorrar(null)} />
    </section>
  );
}
