import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { formatearFecha, formatearPrecio } from "../../lib/formato";
import { nombreUsuario } from "../../hooks/useRol";
import { IconoBasura, IconoEditar } from "../ui/Iconos";
import Cargando from "../ui/Cargando";
import Confirmar from "../ui/Confirmar";
import Modal from "../ui/Modal";
import TablaPaginada from "../ui/TablaPaginada";
import { UNIDADES, cantidadConUnidad } from "./costosUtils";

const COLUMNAS = [
  { titulo: "Producto", enTarjeta: "titulo", celda: (c) => <span className="font-semibold">{c.nombre}</span> },
  { titulo: "Día", celda: (c) => formatearFecha(c.fecha) },
  { titulo: "Entró", derecha: true, celda: (c) => cantidadConUnidad(c.cantidad, c.unidad) },
  {
    titulo: "Pagado",
    derecha: true,
    enTarjeta: "valor",
    celda: (c) => (c.total == null ? <span className="text-xs font-semibold text-brasa">Falta el precio</span> : formatearPrecio(c.total)),
  },
  { titulo: "Costo de cada uno", derecha: true, celda: (c) => (c.total == null ? "—" : `${formatearPrecio(c.total / c.cantidad)} ${UNIDADES[c.unidad].cada}`) },
  { titulo: "Cargó", celda: (c) => [c.usuario && nombreUsuario(c.usuario), c.nota].filter(Boolean).join(" · ") || "—" },
];

function PonerPrecio({ compra, onCerrar, onGuardado }) {
  const [total, setTotal] = useState(compra.total == null ? "" : String(Number(compra.total)));
  const [guardando, setGuardando] = useState(false);
  async function guardar(e) {
    e.preventDefault();
    if (!(Number(total) > 0)) return toast.error("Poné cuánto se pagó en total.");
    setGuardando(true);
    const { error } = await supabase.rpc("costear_compra", { clase: compra.clase, compra: compra.id, total: Number(total) });
    setGuardando(false);
    if (error) return toast.error(mensajeDeError(error, "No se pudo guardar el precio."));
    toast.success("Precio guardado: ya se actualizó el costo");
    onGuardado();
  }
  return (
    <form onSubmit={guardar} className="space-y-4" noValidate>
      <p className="cifras text-sm">
        Entraron {cantidadConUnidad(compra.cantidad, compra.unidad)} el {formatearFecha(compra.fecha)}.
      </p>
      <label className="block">
        <span className="etiqueta">Cuánto se pagó en total ($)</span>
        <input type="number" min="0" step="any" inputMode="decimal" className="campo cifras" value={total} onChange={(e) => setTotal(e.target.value)} autoFocus />
      </label>
      {Number(total) > 0 && (
        <p className="cifras text-sm text-tinta-suave">
          Sale {formatearPrecio(Number(total) / compra.cantidad)} {UNIDADES[compra.unidad].cada}
        </p>
      )}
      <p className="text-xs text-tinta-suave">Acá solo se corrige el costo. Si también hay que anotar que se pagó, cargalo en Gastos.</p>
      <div className="flex justify-end gap-2">
        <button type="button" className="boton-secundario" onClick={onCerrar} disabled={guardando}>
          Cancelar
        </button>
        <button type="submit" className="boton-primario" disabled={guardando}>
          {guardando ? "Guardando…" : "Guardar precio"}
        </button>
      </div>
    </form>
  );
}

// Lo que entró en la semana, con lo que se pagó
export default function ComprasSemana({ desde, hasta, cerrada, vuelta, onCambio }) {
  const [resultado, setResultado] = useState({ clave: null, compras: [], error: null });
  const [recarga, setRecarga] = useState(0);
  const [aCostear, setACostear] = useState(null);
  const [aBorrar, setABorrar] = useState(null);
  const [borrando, setBorrando] = useState(false);
  const clave = `${desde}-${vuelta}-${recarga}`;

  useEffect(() => {
    let activo = true;
    supabase.rpc("compras_periodo", { desde, hasta }).then(({ data, error }) => activo && setResultado({ clave, compras: data ?? [], error }));
    return () => {
      activo = false;
    };
  }, [desde, hasta, clave]);

  const listo = () => {
    setACostear(null);
    setABorrar(null);
    setRecarga((x) => x + 1);
    onCambio();
  };

  async function borrar() {
    setBorrando(true);
    const { error } = await supabase.rpc("borrar_compra", { clase: aBorrar.clase, compra: aBorrar.id });
    setBorrando(false);
    if (error) {
      setABorrar(null);
      return toast.error(mensajeDeError(error, "No se pudo borrar la compra."));
    }
    toast.success("Compra borrada");
    listo();
  }

  return (
    <div className="space-y-3">
      <h2 className="text-sm font-semibold">Compras de la semana</h2>
      {resultado.clave === null ? (
        <Cargando texto="Cargando compras…" />
      ) : resultado.error ? (
        <p className="tarjeta p-6 text-center text-sm text-brasa">{mensajeDeError(resultado.error, "No se pudieron cargar las compras.")}</p>
      ) : (
        <TablaPaginada
          columnas={COLUMNAS}
          filas={resultado.compras}
          porPagina={10}
          reinicio={desde}
          nombre="compras"
          clave={(c) => `${c.clase}-${c.id}`}
          vacio="No hay compras cargadas en esta semana."
          acciones={
            cerrada
              ? undefined
              : (c) => (
                  <>
                    <button type="button" className={`${c.total == null ? "boton-primario" : "boton-secundario"} px-2.5 py-2 text-xs`} onClick={() => setACostear(c)} aria-label={`Poner el precio de ${c.nombre}`}>
                      <IconoEditar className="size-4" /> {c.total == null && "Poner precio"}
                    </button>
                    <button type="button" className="boton-secundario px-2.5 py-2 hover:text-rojo" onClick={() => setABorrar(c)} aria-label={`Borrar la compra de ${c.nombre}`}>
                      <IconoBasura className="size-4" />
                    </button>
                  </>
                )
          }
        />
      )}
      <Modal abierto={Boolean(aCostear)} onCerrar={() => setACostear(null)} titulo={aCostear?.nombre ?? ""} ancho="max-w-md">
        {aCostear && <PonerPrecio key={`${aCostear.clase}-${aCostear.id}`} compra={aCostear} onCerrar={() => setACostear(null)} onGuardado={listo} />}
      </Modal>
      <Confirmar
        abierto={Boolean(aBorrar)}
        titulo="Borrar la compra"
        mensaje={`¿Borrar la compra de ${aBorrar?.nombre ?? ""} (${aBorrar ? cantidadConUnidad(aBorrar.cantidad, aBorrar.unidad) : ""})? Sale del stock. Si la habías anotado como pagada, borrá también ese gasto en Gastos.`}
        textoConfirmar="Borrar"
        procesando={borrando}
        onConfirmar={borrar}
        onCancelar={() => setABorrar(null)}
      />
    </div>
  );
}
