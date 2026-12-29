import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { formatearPesos, formatearPrecio } from "../../lib/formato";
import { AREAS, costoSemanal } from "../../lib/rentabilidad";
import { IconoBasura, IconoEditar, IconoMas } from "../ui/Iconos";
import Cargando from "../ui/Cargando";
import Confirmar from "../ui/Confirmar";
import Dato from "../ui/Dato";
import Modal from "../ui/Modal";
import TablaPaginada from "../ui/TablaPaginada";

const MODOS = {
  turno: { nombre: "Por turno o por noche", monto: "Cuánto cobra por turno", cantidad: "Turnos por semana", personal: true },
  semanal: { nombre: "Por semana", monto: "Cuánto por semana", personal: true },
  horas: { nombre: "Por hora", monto: "Cuánto cobra la hora", cantidad: "Horas por semana", personal: true },
  mensual: { nombre: "Por mes", monto: "Cuánto por mes", personal: true },
  duracion: { nombre: "Se compra cada tantos meses", monto: "Cuánto sale", cantidad: "Cada cuántos meses" },
};
const RUBROS = {
  personal: { nombre: "Personal", ejemplos: ["Cocinero", "Ayudante de cocina", "Mozo", "Delivery", "Cajero", "Limpieza", "Sueldo del dueño"], area: "cocina" },
  servicios: { nombre: "Servicios", ejemplos: ["Luz", "Gas", "Agua", "Internet"], area: "varias" },
  local: { nombre: "Local", ejemplos: ["Alquiler", "Seguro", "Matafuegos", "Alarma"], area: "varias" },
  cancha: { nombre: "Cancha", ejemplos: ["Mantenimiento del césped", "Pelotas", "Red de los arcos", "Pecheras", "Focos de la cancha"], area: "cancha" },
  impuestos: { nombre: "Impuestos y contador", ejemplos: ["Contador", "Monotributo", "Ingresos brutos", "Tasa municipal"], area: "varias" },
  otros: { nombre: "Otros", ejemplos: ["Publicidad", "Utensilios de cocina"], area: "varias" },
};

// "cocina" si va todo a un área; "varias" si se reparte
const areaDe = (f) => AREAS.find((a) => Number(f[`pct_${a.id}`]) === 100)?.id ?? "varias";

function textoReparto(f) {
  const area = AREAS.find((a) => a.id === areaDe(f));
  if (area) return area.nombre;
  return AREAS.filter((a) => Number(f[`pct_${a.id}`]) > 0)
    .map((a) => `${a.nombre} ${Number(f[`pct_${a.id}`])} %`)
    .join(" · ");
}

function detalleModo(f) {
  const c = Number(f.cantidad);
  if (f.modo === "turno") return `${formatearPrecio(f.monto)} por turno, ${c} por semana`;
  if (f.modo === "horas") return `${formatearPrecio(f.monto)} la hora, ${c} h por semana`;
  if (f.modo === "semanal") return `${formatearPrecio(f.monto)} por semana`;
  if (f.modo === "duracion") return `${formatearPrecio(f.monto)} cada ${c} meses`;
  return `${formatearPrecio(f.monto)} por mes`;
}

function FormFijo({ fijo, rubroInicial, onCerrar, onGuardado }) {
  const [v, setV] = useState(() => ({
    nombre: fijo?.nombre ?? "",
    rubro: fijo?.rubro ?? rubroInicial,
    modo: fijo?.modo ?? (rubroInicial === "personal" ? "turno" : "mensual"),
    monto: fijo ? String(Number(fijo.monto)) : "",
    cantidad: fijo && MODOS[fijo.modo].cantidad ? String(Number(fijo.cantidad)) : "",
    area: fijo ? areaDe(fijo) : RUBROS[rubroInicial].area,
  }));
  const [pct, setPct] = useState(() => Object.fromEntries(AREAS.map((a) => [a.id, fijo && areaDe(fijo) === "varias" ? String(Number(fijo[`pct_${a.id}`])) : ""])));
  const [guardando, setGuardando] = useState(false);
  const cambiar = (campo) => (e) => setV((x) => ({ ...x, [campo]: e.target.value }));
  const personal = v.rubro === "personal";
  const modo = MODOS[v.modo];
  const sumaPct = AREAS.reduce((acc, a) => acc + Number(pct[a.id] || 0), 0);
  const listo = Number(v.monto) > 0 && (!modo.cantidad || Number(v.cantidad) > 0);
  const semana = listo ? costoSemanal({ modo: v.modo, monto: Number(v.monto), cantidad: Number(v.cantidad) }) : null;

  async function guardar(e) {
    e.preventDefault();
    if (!v.nombre.trim()) return toast.error(personal ? "Poné quién es o qué hace." : "Poné de qué es el costo.");
    if (!listo) return toast.error("Completá los números (más de 0).");
    if (v.area === "varias" && Math.abs(sumaPct - 100) > 0.001) return toast.error(`El reparto tiene que sumar 100 % (suma ${sumaPct} %).`);
    const fila = { nombre: v.nombre.trim(), rubro: v.rubro, modo: v.modo, monto: Number(v.monto), cantidad: modo.cantidad ? Number(v.cantidad) : 1 };
    for (const a of AREAS) fila[`pct_${a.id}`] = v.area === "varias" ? Number(pct[a.id] || 0) : a.id === v.area ? 100 : 0;
    setGuardando(true);
    const { error } = fijo ? await supabase.from("costos_fijos").update(fila).eq("id", fijo.id) : await supabase.from("costos_fijos").insert(fila);
    setGuardando(false);
    if (error) return toast.error(mensajeDeError(error, "No se pudo guardar el costo."));
    toast.success("Guardado");
    onGuardado();
  }

  return (
    <form onSubmit={guardar} className="space-y-4" noValidate>
      <label className="block">
        <span className="etiqueta">Qué es</span>
        <select
          className="campo"
          value={v.rubro}
          onChange={(e) => {
            const rubro = e.target.value;
            setV((x) => ({ ...x, rubro, modo: rubro === "personal" ? "turno" : x.modo === "turno" || x.modo === "horas" ? "mensual" : x.modo, area: fijo ? x.area : RUBROS[rubro].area }));
          }}
        >
          {Object.entries(RUBROS).map(([id, r]) => (
            <option key={id} value={id}>
              {r.nombre}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="etiqueta">{personal ? "Quién es o qué hace *" : "Nombre *"}</span>
        <input className="campo" list="costos-ejemplos" maxLength={80} placeholder={`Ej.: ${RUBROS[v.rubro].ejemplos.slice(0, 3).join(", ").toLowerCase()}`} value={v.nombre} onChange={cambiar("nombre")} />
        <datalist id="costos-ejemplos">
          {RUBROS[v.rubro].ejemplos.map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
      </label>
      <label className="block">
        <span className="etiqueta">{personal ? "Cómo cobra" : "Cómo se paga"}</span>
        <select className="campo" value={v.modo} onChange={cambiar("modo")}>
          {Object.entries(MODOS)
            .filter(([id, m]) => (personal ? m.personal : id !== "turno" && id !== "horas"))
            .map(([id, m]) => (
              <option key={id} value={id}>
                {m.nombre}
              </option>
            ))}
        </select>
      </label>
      <div className="grid grid-cols-2 items-end gap-3">
        <label className="block">
          <span className="etiqueta">{modo.monto} ($) *</span>
          <input type="number" min="0" step="any" inputMode="decimal" className="campo cifras" value={v.monto} onChange={cambiar("monto")} />
        </label>
        {modo.cantidad && (
          <label className="block">
            <span className="etiqueta">{modo.cantidad} *</span>
            <input type="number" min="0" step="any" inputMode="decimal" className="campo cifras" value={v.cantidad} onChange={cambiar("cantidad")} />
          </label>
        )}
      </div>
      {semana != null && v.modo !== "semanal" && (
        <p className="cifras rounded-xl bg-fondo p-3 text-sm">
          Son <strong>{formatearPesos(semana)}</strong> por semana
        </p>
      )}
      <label className="block">
        <span className="etiqueta">Para qué parte del negocio</span>
        <select className="campo" value={v.area} onChange={cambiar("area")}>
          {AREAS.map((a) => (
            <option key={a.id} value={a.id}>
              {a.nombre}
            </option>
          ))}
          <option value="varias">Para varias: lo reparto</option>
        </select>
        <span className="mt-1 block text-xs text-tinta-suave">Lo de Cocina se divide entre los platos, y lo de Bebidas y kiosco, entre las bebidas.</span>
      </label>
      {v.area === "varias" && (
        <div>
          <div className="grid grid-cols-3 gap-3">
            {AREAS.map((a) => (
              <label key={a.id} className="flex flex-col justify-end">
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
          {guardando ? "Guardando…" : "Guardar"}
        </button>
      </div>
    </form>
  );
}

const COLUMNAS = [
  { titulo: "Nombre", enTarjeta: "titulo", celda: (f) => <span className="font-semibold">{f.nombre}</span> },
  { titulo: "Cómo se paga", celda: detalleModo },
  { titulo: "Parte del negocio", celda: textoReparto },
  { titulo: "Por semana", derecha: true, enTarjeta: "valor", celda: (f) => <strong>{formatearPrecio(costoSemanal(f))}</strong> },
  { titulo: "Por mes", derecha: true, celda: (f) => formatearPrecio(f.mensual) },
];

// Lo que se paga se venda o no: el personal, el alquiler, los servicios…
export default function CostosFijos({ onCambio }) {
  const [estado, setEstado] = useState({ filas: null, error: null });
  const [editando, setEditando] = useState(null); // null | "personal" | "servicios" (nuevo) | fijo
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
    onCambio();
  }

  const { filas } = estado;
  if (!filas) return <Cargando texto="Cargando costos…" />;
  if (estado.error) return <p className="tarjeta p-6 text-center text-sm text-brasa">{mensajeDeError(estado.error, "No se pudieron cargar los costos fijos.")}</p>;

  const sumar = (lista) => lista.reduce((acc, f) => acc + costoSemanal(f), 0);
  const personal = filas.filter((f) => f.rubro === "personal");
  const demas = filas.filter((f) => f.rubro !== "personal");
  const secciones = [
    { id: "personal", titulo: "Personal", texto: "Cocineros, mozos, deliverys, cajeros y el sueldo del dueño. Se reparte entre los platos que se venden.", boton: "Agregar persona", filas: personal, vacio: "Todavía no hay nadie cargado. Empezá por los cocineros." },
    { id: "servicios", titulo: "Demás costos fijos", texto: "Lo que se paga se venda o no se venda: alquiler, luz, gas, impuestos, mantenimiento.", boton: "Agregar costo", filas: demas, vacio: "Todavía no hay costos fijos. Empezá por el alquiler, la luz y el gas." },
  ];
  const nuevo = typeof editando === "string";

  return (
    <section className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Dato titulo="Personal por semana" valor={formatearPrecio(sumar(personal))} />
        <Dato titulo="Demás costos por semana" valor={formatearPrecio(sumar(demas))} />
        <Dato titulo="Total por semana" valor={formatearPrecio(sumar(filas))} detalle={`${formatearPrecio(filas.reduce((acc, f) => acc + Number(f.mensual), 0))} por mes`} destacado className="max-lg:col-span-2" />
      </div>
      {secciones.map((s) => (
        <div key={s.id} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="max-w-xl">
              <h2 className="font-semibold">{s.titulo}</h2>
              <p className="text-sm text-tinta-suave">{s.texto}</p>
            </div>
            <button type="button" className="boton-primario" onClick={() => setEditando(s.id)}>
              <IconoMas className="size-4" /> {s.boton}
            </button>
          </div>
          <TablaPaginada
            columnas={COLUMNAS}
            filas={s.filas}
            porPagina={10}
            nombre="costos"
            vacio={s.vacio}
            acciones={(f) => (
              <>
                <button type="button" className="boton-secundario size-10 p-0" onClick={() => setEditando(f)} aria-label={`Editar ${f.nombre}`}>
                  <IconoEditar className="size-4" />
                </button>
                <button type="button" className="boton-secundario size-10 p-0 hover:text-rojo" onClick={() => setABorrar(f)} aria-label={`Borrar ${f.nombre}`}>
                  <IconoBasura className="size-4" />
                </button>
              </>
            )}
          />
        </div>
      ))}
      <p className="text-xs text-tinta-suave">
        Esta lista dice cuánto cuesta cada semana y se usa para la ganancia y los precios. Cuando pagues un sueldo o una boleta, anotalo también en "Gastos y pagos": ahí se ve la plata que salió. No se resta dos veces.
      </p>
      <Modal abierto={Boolean(editando)} onCerrar={() => setEditando(null)} titulo={editando === "personal" ? "Agregar personal" : nuevo ? "Agregar costo fijo" : `Editar ${editando?.nombre ?? ""}`} ancho="max-w-lg">
        {editando && (
          <FormFijo
            key={nuevo ? editando : editando.id}
            fijo={nuevo ? null : editando}
            rubroInicial={nuevo ? editando : editando.rubro}
            onCerrar={() => setEditando(null)}
            onGuardado={() => {
              setEditando(null);
              recargar();
              onCambio();
            }}
          />
        )}
      </Modal>
      <Confirmar
        abierto={Boolean(aBorrar)}
        titulo="Borrar costo"
        mensaje={`¿Borrar "${aBorrar?.nombre ?? ""}"? Deja de restarse también en las semanas que todavía no cerraste. Las cerradas no cambian.`}
        textoConfirmar="Borrar"
        onConfirmar={borrar}
        onCancelar={() => setABorrar(null)}
      />
    </section>
  );
}
