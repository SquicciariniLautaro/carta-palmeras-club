import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { cantidad, formatearPesos, formatearPrecio, normalizarTexto } from "../../lib/formato";
import { useCaja } from "../../hooks/useCaja";
import { useRol } from "../../hooks/useRol";
import { IconoBasura, IconoBuscar } from "../ui/Iconos";
import Cargando from "../ui/Cargando";
import Modal from "../ui/Modal";
import { hoyInput } from "./ventasUtils";
import { UNIDADES, cantidadConUnidad } from "./costosUtils";

const PAGOS = [
  ["caja", "Con la plata de la caja"],
  ["efectivo", "Efectivo (por fuera de la caja)"],
  ["transferencia", "Transferencia"],
  ["tarjeta", "Tarjeta"],
  ["pendiente", "Falta pagar"],
  ["", "No anotarlo en Gastos"],
];

const claveDe = (p) => `${p.clase}-${p.id}`;

function Contenido({ onCerrar, onCargada }) {
  const { esDueno } = useRol();
  const { caja, recargar: recargarCaja } = useCaja();
  const [productos, setProductos] = useState(null);
  const [error, setError] = useState(null);
  const [busqueda, setBusqueda] = useState("");
  const [lineas, setLineas] = useState([]); // [{ producto, cantidad, total }]
  const [fecha, setFecha] = useState(hoyInput);
  const [proveedor, setProveedor] = useState("");
  const [pago, setPago] = useState(caja ? "caja" : "transferencia");
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    let activo = true;
    supabase.rpc("mercaderia").then(({ data, error: e }) => {
      if (!activo) return;
      setProductos(data ?? []);
      setError(e);
    });
    return () => {
      activo = false;
    };
  }, []);

  if (error) return <p className="p-4 text-center text-sm text-brasa">{mensajeDeError(error, "No se pudo cargar la lista. Si recién se actualizó el sistema, falta correr el SQL nuevo.")}</p>;
  if (!productos) return <Cargando texto="Cargando productos…" />;

  const elegidos = new Set(lineas.map((l) => claveDe(l.producto)));
  const texto = normalizarTexto(busqueda);
  const opciones = productos.filter((p) => !elegidos.has(claveDe(p)) && (!texto || normalizarTexto(p.nombre).includes(texto)));
  const pagado = lineas.reduce((acc, l) => acc + (Number(l.total) || 0), 0);
  const cambiar = (p, cambios) => setLineas((prev) => prev.map((l) => (l.producto === p ? { ...l, ...cambios } : l)));

  async function guardar(e) {
    e.preventDefault();
    if (lineas.length === 0) return toast.error("Elegí al menos un producto.");
    for (const l of lineas) {
      const n = Number(l.cantidad);
      if (!(n > 0) || (l.producto.clase === "producto" && !Number.isInteger(n))) return toast.error(`Revisá la cantidad de ${l.producto.nombre}.`);
      if (l.total !== "" && !(Number(l.total) > 0)) return toast.error(`Revisá lo que pagaste por ${l.producto.nombre} (o dejalo vacío).`);
    }
    setGuardando(true);
    const { error: e2 } = await supabase.rpc("cargar_compra", {
      items: lineas.map((l) => ({
        [l.producto.clase === "producto" ? "comida_id" : "insumo_id"]: l.producto.id,
        cantidad: Number(l.cantidad),
        total: l.total === "" ? null : Number(l.total),
      })),
      fecha: esDueno ? fecha : null,
      proveedor: proveedor.trim() || null,
      pago: esDueno && pagado > 0 ? pago || null : null,
    });
    setGuardando(false);
    if (e2) return toast.error(mensajeDeError(e2, "No se pudo cargar la mercadería."));
    if (pagado > 0 && pago === "caja") recargarCaja();
    toast.success(`Mercadería cargada: ${cantidad(lineas.length, "producto", "productos")}`);
    onCargada();
  }

  return (
    <form onSubmit={guardar} className="space-y-4" noValidate>
      <p className="text-sm text-tinta-suave">
        {esDueno
          ? "Poné cuánto entró y lo que pagaste en total por cada cosa: de ahí sale el costo. Si todavía no sabés el precio, dejalo vacío y lo completás después."
          : "Buscá lo que llegó y poné la cantidad. El precio lo carga el dueño."}
      </p>

      <div>
        <label className="relative block">
          <span className="sr-only">Buscar producto o insumo</span>
          <IconoBuscar className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-tinta-suave" />
          <input type="search" className="campo pl-9" placeholder="Buscar bebida, golosina o insumo…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
        </label>
        <ul className="mt-2 max-h-48 divide-y divide-borde overflow-y-auto rounded-xl border border-borde">
          {opciones.map((p) => (
            <li key={claveDe(p)}>
              <button
                type="button"
                className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-borde/50"
                onClick={() => {
                  setLineas((prev) => [...prev, { producto: p, cantidad: "", total: "" }]);
                  setBusqueda("");
                }}
              >
                <span>{p.nombre}</span>
                <span className="cifras shrink-0 text-xs text-tinta-suave">{p.hay == null ? "sin contar" : `hay ${cantidadConUnidad(p.hay, p.unidad)}`}</span>
              </button>
            </li>
          ))}
          {opciones.length === 0 && <li className="p-3 text-center text-sm text-tinta-suave">{esDueno ? "No está en la lista. Los insumos nuevos se crean en Rentabilidad, Platos y precios." : "No está en la lista: avisale al dueño."}</li>}
        </ul>
      </div>

      {lineas.length > 0 && (
        <ul className="space-y-2">
          {lineas.map((l) => (
            <li key={claveDe(l.producto)} className="rounded-xl bg-fondo p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold">{l.producto.nombre}</p>
                <button type="button" className="rounded p-2 text-tinta-suave hover:bg-borde hover:text-rojo" onClick={() => setLineas((prev) => prev.filter((x) => x !== l))} aria-label={`Quitar ${l.producto.nombre}`}>
                  <IconoBasura className="size-4" />
                </button>
              </div>
              <div className={`grid gap-2 ${esDueno ? "grid-cols-2" : "grid-cols-1 sm:w-48"}`}>
                <label>
                  <span className="etiqueta">Cuánto entró ({UNIDADES[l.producto.unidad].plural})</span>
                  <input type="number" min="0" step={l.producto.clase === "producto" ? "1" : "any"} inputMode="decimal" className="campo cifras" value={l.cantidad} onChange={(e) => cambiar(l.producto, { cantidad: e.target.value })} autoFocus />
                </label>
                {esDueno && (
                  <label>
                    <span className="etiqueta">Pagaste en total ($)</span>
                    <input type="number" min="0" step="any" inputMode="decimal" className="campo cifras" value={l.total} onChange={(e) => cambiar(l.producto, { total: e.target.value })} />
                  </label>
                )}
              </div>
              {Number(l.total) > 0 && Number(l.cantidad) > 0 && (
                <p className="cifras mt-1 text-xs text-tinta-suave">
                  Te sale {formatearPrecio(Number(l.total) / Number(l.cantidad))} {UNIDADES[l.producto.unidad].cada}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className={`grid gap-3 ${esDueno ? "sm:grid-cols-2" : ""}`}>
        <label>
          <span className="etiqueta">Proveedor o remito (opcional)</span>
          <input className="campo" maxLength={120} value={proveedor} onChange={(e) => setProveedor(e.target.value)} />
        </label>
        {esDueno && (
          <label>
            <span className="etiqueta">Día de la compra</span>
            <input type="date" className="campo" value={fecha} max={hoyInput()} onChange={(e) => setFecha(e.target.value)} />
          </label>
        )}
      </div>
      {pagado > 0 && (
        <label className="block">
          <span className="etiqueta">Cómo se pagó (queda anotado solo en Gastos, no hace falta cargarlo de nuevo)</span>
          <select className="campo" value={pago} onChange={(e) => setPago(e.target.value)}>
            {PAGOS.filter(([id]) => id !== "caja" || caja).map(([id, nombre]) => (
              <option key={id} value={id}>
                {nombre}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-borde pt-4">
        <span className="cifras font-bold">{pagado > 0 ? `Total: ${formatearPesos(pagado)}` : ""}</span>
        <div className="flex gap-2">
          <button type="button" className="boton-secundario" onClick={onCerrar} disabled={guardando}>
            Cancelar
          </button>
          <button type="submit" className="boton-primario" disabled={guardando || lineas.length === 0}>
            {guardando ? "Cargando…" : "Cargar mercadería"}
          </button>
        </div>
      </div>
    </form>
  );
}

// Entra mercadería: bebidas, golosinas o insumos de la cocina. El empleado anota
// lo que llega; el dueño además le pone lo que se pagó.
export default function CargarMercaderia({ abierto, onCerrar, onCargada }) {
  return (
    <Modal abierto={abierto} onCerrar={onCerrar} titulo="Cargar mercadería" ancho="max-w-xl">
      {abierto && <Contenido onCerrar={onCerrar} onCargada={onCargada} />}
    </Modal>
  );
}
