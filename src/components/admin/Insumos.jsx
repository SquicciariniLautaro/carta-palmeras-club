import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { formatearFecha, formatearPesos } from "../../lib/formato";
import { IconoBasura, IconoEditar, IconoMas } from "../ui/Iconos";
import Cargando from "../ui/Cargando";
import Confirmar from "../ui/Confirmar";
import Modal from "../ui/Modal";
import { UNIDADES } from "./costosUtils";

function FormInsumo({ insumo, onCerrar, onGuardado }) {
  const [v, setV] = useState({ nombre: insumo?.nombre ?? "", unidad: insumo?.unidad ?? "kg", cantidad: "1", pagado: insumo?.costo != null ? String(Number(insumo.costo)) : "" });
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
    const fila = { nombre: v.nombre.trim(), unidad: v.unidad, costo: costo == null ? null : Math.round(costo * 100) / 100, updated_at: new Date().toISOString() };
    const { error } = insumo ? await supabase.from("insumos").update(fila).eq("id", insumo.id) : await supabase.from("insumos").insert(fila);
    setGuardando(false);
    if (error) return toast.error(error.code === "23505" ? "Ya tenés un insumo con ese nombre." : mensajeDeError(error, "No se pudo guardar el insumo."));
    toast.success(insumo ? "Precio actualizado en todas las recetas" : "Insumo agregado");
    onGuardado();
  }

  return (
    <form onSubmit={guardar} className="space-y-4" noValidate>
      <label className="block">
        <span className="etiqueta">Insumo *</span>
        <input className="campo" maxLength={80} placeholder="Ej.: carne picada, pan de burguer, caja de pizza" value={v.nombre} onChange={cambiar("nombre")} />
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
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="etiqueta">Compré ({u.plural})</span>
          <input type="number" min="0" step="any" inputMode="decimal" className="campo cifras" value={v.cantidad} onChange={cambiar("cantidad")} />
        </label>
        <label className="block">
          <span className="etiqueta">Y pagué en total</span>
          <input type="number" min="0" step="any" inputMode="decimal" className="campo cifras" placeholder="$" value={v.pagado} onChange={cambiar("pagado")} />
        </label>
      </div>
      {costo != null && (
        <p className="cifras text-sm">
          Te sale <strong>{formatearPesos(costo)}</strong> {u.por}
        </p>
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

// Lista de precios de lo que se usa para cocinar. Al cambiar uno, se
// actualiza el costo de todos los platos que lo llevan.
export default function Insumos() {
  const [estado, setEstado] = useState({ filas: null, error: null });
  const [editando, setEditando] = useState(null); // null | "nuevo" | insumo
  const [aBorrar, setABorrar] = useState(null);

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
    if (error) return toast.error(error.code === "23503" ? "Está en la receta de un plato: primero sacalo de ahí." : mensajeDeError(error, "No se pudo borrar."));
    toast.success("Insumo borrado");
    recargar();
  }

  if (!estado.filas) return <Cargando texto="Cargando insumos…" />;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-sm text-tinta-suave">
          Lo que comprás para cocinar y armar los pedidos, incluidas las cajas y bolsas. Cuando cambia un precio, cambialo acá y se actualiza el costo de todos los platos que lo llevan.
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
        <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {estado.filas.map((i) => (
            <li key={i.id} className="tarjeta flex items-center justify-between gap-3 p-3">
              <div className="min-w-0">
                <p className="truncate font-semibold">{i.nombre}</p>
                <p className="text-xs text-tinta-suave">Actualizado el {formatearFecha(i.updated_at)}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {i.costo == null ? (
                  <span className="text-xs font-semibold text-brasa">Sin precio</span>
                ) : (
                  <span className="cifras text-right text-sm">
                    <strong>{formatearPesos(i.costo)}</strong>
                    <span className="block text-xs text-tinta-suave">{UNIDADES[i.unidad].por}</span>
                  </span>
                )}
                <button type="button" className="boton-secundario px-2.5 py-1.5" onClick={() => setEditando(i)} aria-label={`Cambiar el precio de ${i.nombre}`}>
                  <IconoEditar className="size-4" />
                </button>
                <button type="button" className="boton-secundario px-2.5 py-1.5 hover:text-rojo" onClick={() => setABorrar(i)} aria-label={`Borrar ${i.nombre}`}>
                  <IconoBasura className="size-4" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Modal abierto={Boolean(editando)} onCerrar={() => setEditando(null)} titulo={editando === "nuevo" ? "Agregar insumo" : "Cambiar precio"} ancho="max-w-md">
        {editando && (
          <FormInsumo
            key={editando === "nuevo" ? "nuevo" : editando.id}
            insumo={editando === "nuevo" ? null : editando}
            onCerrar={() => setEditando(null)}
            onGuardado={() => {
              setEditando(null);
              recargar();
            }}
          />
        )}
      </Modal>
      <Confirmar abierto={Boolean(aBorrar)} titulo="Borrar insumo" mensaje={`¿Borrar "${aBorrar?.nombre ?? ""}"?`} textoConfirmar="Borrar" onConfirmar={borrar} onCancelar={() => setABorrar(null)} />
    </section>
  );
}
