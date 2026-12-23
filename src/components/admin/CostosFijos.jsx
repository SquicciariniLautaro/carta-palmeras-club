import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { formatearPesos, formatearPrecio } from "../../lib/formato";
import { AREAS, costoMensual } from "../../lib/rentabilidad";
import { IconoBasura, IconoEditar, IconoMas } from "../ui/Iconos";
import Cargando from "../ui/Cargando";
import Confirmar from "../ui/Confirmar";
import Modal from "../ui/Modal";

const MODOS = {
  mensual: { nombre: "Se paga por mes", monto: "Cuánto por mes" },
  horas: { nombre: "Personal, por hora", monto: "Valor de la hora", cantidad: "Horas por semana" },
  duracion: { nombre: "Dura varios meses", monto: "Cuánto sale", cantidad: "Cuántos meses dura" },
};
const EJEMPLOS = [
  "Cocinero", "Ayudante de cocina", "Cajero", "Tu sueldo", "Alquiler", "Luz", "Gas", "Agua", "Internet", "Contador", "Impuestos", "Limpieza",
  "Pelotas", "Red de los arcos", "Red perimetral", "Caucho del césped", "Mantenimiento del césped", "Pecheras", "Focos de la cancha", "Utensilios de cocina", "Matafuegos", "Seguro",
];
const vacio = { cocina: "", kiosco: "", cancha: "" };

// "cocina" si va todo a un área; "varias" si se reparte
function areaDe(f) {
  return AREAS.find((a) => Number(f[`pct_${a.id}`]) === 100)?.id ?? "varias";
}

function textoReparto(f) {
  const area = AREAS.find((a) => a.id === areaDe(f));
  if (area) return area.nombre;
  return AREAS.filter((a) => Number(f[`pct_${a.id}`]) > 0).map((a) => `${a.nombre} ${Number(f[`pct_${a.id}`])} %`).join(" · ");
}

function FormFijo({ fijo, onCerrar, onGuardado }) {
  const [v, setV] = useState({
    nombre: fijo?.nombre ?? "",
    modo: fijo?.modo ?? "mensual",
    monto: fijo ? String(Number(fijo.monto)) : "",
    cantidad: fijo && fijo.modo !== "mensual" ? String(Number(fijo.cantidad)) : "",
    area: fijo ? areaDe(fijo) : "cocina",
  });
  const [pct, setPct] = useState(() => (fijo && areaDe(fijo) === "varias" ? Object.fromEntries(AREAS.map((a) => [a.id, String(Number(fijo[`pct_${a.id}`]))])) : vacio));
  const [guardando, setGuardando] = useState(false);
  const cambiar = (campo) => (e) => setV((x) => ({ ...x, [campo]: e.target.value }));
  const modo = MODOS[v.modo];
  const sumaPct = AREAS.reduce((acc, a) => acc + Number(pct[a.id] || 0), 0);
  const listo = Number(v.monto) > 0 && (!modo.cantidad || Number(v.cantidad) > 0);

  async function guardar(e) {
    e.preventDefault();
    if (!v.nombre.trim()) return toast.error("Poné de qué es el costo.");
    if (!listo) return toast.error("Completá los números (más de 0).");
    if (v.area === "varias" && Math.abs(sumaPct - 100) > 0.001) return toast.error(`El reparto tiene que sumar 100 % (suma ${sumaPct} %).`);
    const fila = { nombre: v.nombre.trim(), modo: v.modo, monto: Number(v.monto), cantidad: modo.cantidad ? Number(v.cantidad) : 1 };
    for (const a of AREAS) fila[`pct_${a.id}`] = v.area === "varias" ? Number(pct[a.id] || 0) : a.id === v.area ? 100 : 0;
    setGuardando(true);
    const { error } = fijo ? await supabase.from("costos_fijos").update(fila).eq("id", fijo.id) : await supabase.from("costos_fijos").insert(fila);
    setGuardando(false);
    if (error) return toast.error(mensajeDeError(error, "No se pudo guardar el costo."));
    toast.success("Costo fijo guardado");
    onGuardado();
  }

  return (
    <form onSubmit={guardar} className="space-y-4" noValidate>
      <label className="block">
        <span className="etiqueta">De qué es *</span>
        <input className="campo" list="costos-ejemplos" maxLength={80} placeholder="Ej.: luz, cocinero, red de los arcos" value={v.nombre} onChange={cambiar("nombre")} />
        <datalist id="costos-ejemplos">
          {EJEMPLOS.map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
      </label>
      <label className="block">
        <span className="etiqueta">Cómo se calcula</span>
        <select className="campo" value={v.modo} onChange={cambiar("modo")}>
          {Object.entries(MODOS).map(([id, m]) => (
            <option key={id} value={id}>
              {m.nombre}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="etiqueta">{modo.monto} *</span>
          <input type="number" min="0" step="any" inputMode="decimal" className="campo cifras" placeholder="$" value={v.monto} onChange={cambiar("monto")} />
        </label>
        {modo.cantidad && (
          <label className="block">
            <span className="etiqueta">{modo.cantidad} *</span>
            <input type="number" min="0" step="any" inputMode="decimal" className="campo cifras" value={v.cantidad} onChange={cambiar("cantidad")} />
          </label>
        )}
      </div>
      {listo && modo.cantidad && (
        <p className="cifras text-sm">
          Son <strong>{formatearPesos(costoMensual(v))}</strong> por mes
        </p>
      )}
      <label className="block">
        <span className="etiqueta">De qué parte del negocio es</span>
        <select className="campo" value={v.area} onChange={cambiar("area")}>
          {AREAS.map((a) => (
            <option key={a.id} value={a.id}>
              {a.nombre}
            </option>
          ))}
          <option value="varias">De varias: lo reparto</option>
        </select>
      </label>
      {v.area === "varias" && (
        <div>
          <div className="grid grid-cols-3 gap-3">
            {AREAS.map((a) => (
              <label key={a.id} className="block">
                <span className="etiqueta">{a.nombre} (%)</span>
                <input type="number" min="0" max="100" step="any" inputMode="decimal" className="campo cifras" value={pct[a.id]} onChange={(e) => setPct((x) => ({ ...x, [a.id]: e.target.value }))} />
              </label>
            ))}
          </div>
          <p className={`mt-1 text-xs ${sumaPct === 100 ? "text-tinta-suave" : "font-semibold text-brasa"}`}>Suma {sumaPct} % (tiene que dar 100 %)</p>
        </div>
      )}
      <div className="flex justify-end gap-2 border-t border-borde pt-4">
        <button type="button" className="boton-secundario" onClick={onCerrar} disabled={guardando}>
          Cancelar
        </button>
        <button type="submit" className="boton-primario" disabled={guardando}>
          {guardando ? "Guardando…" : "Guardar costo"}
        </button>
      </div>
    </form>
  );
}

const detalleModo = (f) =>
  f.modo === "horas" ? `${formatearPrecio(f.monto)} la hora, ${Number(f.cantidad)} h por semana` : f.modo === "duracion" ? `${formatearPrecio(f.monto)} cada ${Number(f.cantidad)} meses` : "Por mes";

// Costos predeterminados: lo que se paga aunque no se venda nada
export default function CostosFijos() {
  const [estado, setEstado] = useState({ filas: null, error: null });
  const [editando, setEditando] = useState(null); // null | "nuevo" | fijo
  const [aBorrar, setABorrar] = useState(null);

  const recargar = useCallback(
    () => supabase.from("costos_fijos").select("*").order("mensual", { ascending: false }).then(({ data, error }) => setEstado({ filas: data ?? [], error })),
    []
  );
  useEffect(() => {
    recargar();
  }, [recargar]);

  async function borrar() {
    const { error } = await supabase.from("costos_fijos").delete().eq("id", aBorrar.id);
    setABorrar(null);
    if (error) return toast.error(mensajeDeError(error, "No se pudo borrar."));
    toast.success("Costo borrado");
    recargar();
  }

  const { filas } = estado;
  if (!filas) return <Cargando texto="Cargando costos fijos…" />;
  const total = filas.reduce((acc, f) => acc + Number(f.mensual), 0);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-sm text-tinta-suave">
          Lo que pagás se venda o no se venda. Se carga una vez y se cambia cuando aumenta. Incluí tu propio sueldo: si no, parece que ganás más de lo que ganás.
        </p>
        <button type="button" className="boton-primario" onClick={() => setEditando("nuevo")}>
          <IconoMas className="size-4" /> Agregar costo fijo
        </button>
      </div>
      {estado.error ? (
        <p className="tarjeta p-6 text-center text-sm text-brasa">{mensajeDeError(estado.error, "No se pudieron cargar los costos fijos. Falta correr la actualización de la base o no hay conexión.")}</p>
      ) : filas.length === 0 ? (
        <p className="tarjeta p-8 text-center text-sm text-tinta-suave">Todavía no hay costos fijos. Empezá por el personal, el alquiler, la luz y el gas.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="tarjeta border-2 border-tinta p-4">
              <p className="text-xs text-tinta-suave">Costos fijos por mes</p>
              <p className="cifras mt-1 text-xl font-bold">{formatearPrecio(total)}</p>
            </div>
            {AREAS.map((a) => (
              <div key={a.id} className="tarjeta p-4">
                <p className="text-xs text-tinta-suave">{a.nombre}</p>
                <p className="cifras mt-1 text-xl font-bold">{formatearPrecio(filas.reduce((acc, f) => acc + (Number(f.mensual) * Number(f[`pct_${a.id}`])) / 100, 0))}</p>
              </div>
            ))}
          </div>
          <ul className="tarjeta divide-y divide-borde px-3">
            {filas.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{f.nombre}</p>
                  <p className="text-xs text-tinta-suave">
                    {detalleModo(f)} · {textoReparto(f)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="cifras text-right text-sm font-bold">{formatearPrecio(f.mensual)}</span>
                  <button type="button" className="boton-secundario px-2.5 py-1.5" onClick={() => setEditando(f)} aria-label={`Editar ${f.nombre}`}>
                    <IconoEditar className="size-4" />
                  </button>
                  <button type="button" className="boton-secundario px-2.5 py-1.5 hover:text-rojo" onClick={() => setABorrar(f)} aria-label={`Borrar ${f.nombre}`}>
                    <IconoBasura className="size-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="text-xs text-tinta-suave">
        Cuando pagues una de estas cuentas, cargala igual en Gastos y costos como "Fijo": ahí se ve la plata que salió. En "Cuánto gano" se usa solo esta lista, así no se resta dos veces.
      </p>
      <Modal abierto={Boolean(editando)} onCerrar={() => setEditando(null)} titulo={editando === "nuevo" ? "Agregar costo fijo" : "Editar costo fijo"} ancho="max-w-lg">
        {editando && (
          <FormFijo
            key={editando === "nuevo" ? "nuevo" : editando.id}
            fijo={editando === "nuevo" ? null : editando}
            onCerrar={() => setEditando(null)}
            onGuardado={() => {
              setEditando(null);
              recargar();
            }}
          />
        )}
      </Modal>
      <Confirmar abierto={Boolean(aBorrar)} titulo="Borrar costo fijo" mensaje={`¿Borrar "${aBorrar?.nombre ?? ""}"? Deja de restarse también en los períodos anteriores.`} textoConfirmar="Borrar" onConfirmar={borrar} onCancelar={() => setABorrar(null)} />
    </section>
  );
}
