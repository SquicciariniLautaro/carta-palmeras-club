import { useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { formatearPesos } from "../../lib/formato";
import { imprimirComanda, imprimirTicket, leerConfigImpresora } from "../../lib/impresion";
import { useCaja, useClientes } from "../../hooks/useCaja";
import { useLineasVenta } from "../../hooks/useLineasVenta";
import Modal from "../ui/Modal";
import FormPagos from "./FormPagos";
import SelectorProductos from "./SelectorProductos";
import { PAGO_INICIAL, pagoUsaCaja, pagosConMontos, validarPago } from "./pagosUtils";
import { TURNOS, turnoPorHora } from "./ventasUtils";

function Contenido({ comidas, categorias, onCerrar, onRegistrada }) {
  const { caja } = useCaja();
  const { clientes, recargar: recargarClientes } = useClientes();
  const v = useLineasVenta({ comidas, categorias });
  const [turno, setTurno] = useState(() => turnoPorHora());
  const [cliente, setCliente] = useState("");
  const [nota, setNota] = useState("");
  const [modo, setModo] = useState("cobrar"); // cobrar | abierta
  const [pago, setPago] = useState(PAGO_INICIAL);
  const [comandaElegida, setComandaElegida] = useState(null); // null = según lo que se vende
  const [conTicket, setConTicket] = useState(() => leerConfigImpresora().ticketAlCobrar);
  const [guardando, setGuardando] = useState(false);

  const vacia = v.lineas.length === 0;
  const total = v.aCobrar;
  // Solo bebidas o golosinas: la comanda queda destildada (se puede tildar igual)
  const conComanda = comandaElegida ?? (vacia || v.paraCocina);

  async function registrar() {
    if (vacia) return toast.error("Agregá al menos un producto.");
    if (modo === "abierta" && !cliente.trim()) return toast.error("Poné la mesa o el nombre, así encontrás la cuenta en Cuentas abiertas.");
    let pagos = null;
    if (modo === "cobrar") {
      const validacion = validarPago(pago, total);
      if (validacion.error) return toast.error(validacion.error);
      if (pagoUsaCaja(pago) && !caja) return toast.error("Abrí la caja para cobrar en efectivo o por transferencia.");
      pagos = validacion.pagos;
    }
    setGuardando(true);
    const { data, error } = await supabase.rpc("registrar_venta_local", {
      items: v.paraBase(),
      turno,
      cliente_nombre: cliente.trim() || null,
      nota: nota.trim() || null,
      pagos,
    });
    if (error) {
      setGuardando(false);
      return toast.error(mensajeDeError(error, "No se pudo registrar la venta."));
    }
    // Traemos la venta completa para imprimir con los precios que guardó la base
    const { data: venta } = await supabase.from("ventas").select("*, venta_items(*)").eq("id", data.id).single();
    setGuardando(false);
    if (venta && conComanda) imprimirComanda(venta);
    if (venta && modo === "cobrar" && conTicket) setTimeout(() => imprimirTicket(venta, pagosConMontos(pagos, Number(venta.total))), 400);
    toast.success(
      modo === "cobrar"
        ? `Venta #${data.numero} cobrada: ${formatearPesos(data.total)}`
        : `Cuenta #${data.numero} abierta. Está en "Cuentas abiertas": ahí le sumás lo que pidan y la cobrás al final.`
    );
    onRegistrada();
  }

  return (
    <div className="space-y-4">
      <SelectorProductos v={v} />

      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          <span className="etiqueta">Cliente o mesa {modo === "abierta" ? "*" : "(opcional)"}</span>
          <input className="campo" maxLength={80} placeholder="Ej.: Mesa 4" value={cliente} onChange={(e) => setCliente(e.target.value)} />
        </label>
        <label>
          <span className="etiqueta">Nota para la cocina (opcional)</span>
          <input className="campo" maxLength={300} value={nota} onChange={(e) => setNota(e.target.value)} />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-1 rounded-xl bg-fondo p-1" role="radiogroup" aria-label="Cuándo se cobra">
        {[
          ["cobrar", "Cobrar ahora"],
          ["abierta", "Dejar cuenta abierta"],
        ].map(([id, texto]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={modo === id}
            onClick={() => setModo(id)}
            className={`rounded-lg px-3 py-2.5 text-sm font-semibold ${modo === id ? "bg-papel text-tinta shadow-sm" : "text-tinta-suave"}`}
          >
            {texto}
          </button>
        ))}
      </div>

      {modo === "cobrar" ? (
        <FormPagos total={total} valor={pago} onCambio={setPago} clientes={clientes} onClienteCreado={recargarClientes} />
      ) : (
        <p className="rounded-xl bg-fondo p-3 text-xs text-tinta-suave">
          Queda en "Cuentas abiertas": ahí le sumás lo que pidan y la cobrás cuando paguen.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" className="size-4 accent-palmera" checked={conComanda} onChange={(e) => setComandaElegida(e.target.checked)} />
          Imprimir comanda para la cocina
        </label>
        {modo === "cobrar" && (
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-4 accent-palmera" checked={conTicket} onChange={(e) => setConTicket(e.target.checked)} />
            Imprimir ticket del cliente
          </label>
        )}
        <label className="flex items-center gap-2">
          Turno
          <select className="campo w-auto py-1.5" value={turno} onChange={(e) => setTurno(e.target.value)}>
            <option value="mediodia">{TURNOS.mediodia.corto}</option>
            <option value="noche">{TURNOS.noche.corto}</option>
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-borde pt-4">
        <span className="cifras text-xl font-bold">Total: {formatearPesos(total)}</span>
        <div className="flex gap-2">
          <button type="button" className="boton-secundario" onClick={onCerrar} disabled={guardando}>
            Cancelar
          </button>
          <button type="button" className="boton-primario" disabled={guardando || vacia} onClick={registrar}>
            {guardando ? "Registrando…" : modo === "cobrar" ? "Cobrar venta" : "Abrir cuenta"}
          </button>
        </div>
      </div>
    </div>
  );
}

// Venta en caja (mostrador o mesa), de cualquier hora del día
export default function VentaLocal({ abierto, comidas, categorias, onCerrar, onRegistrada }) {
  return (
    <Modal abierto={abierto} onCerrar={onCerrar} titulo="Nueva venta" ancho="max-w-2xl">
      {abierto && <Contenido comidas={comidas} categorias={categorias} onCerrar={onCerrar} onRegistrada={onRegistrada} />}
    </Modal>
  );
}
