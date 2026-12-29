import { useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../lib/supabase";
import { imprimirComanda, imprimirCuenta, imprimirTicket, leerConfigImpresora } from "../lib/impresion";
import { estaAbierto, necesitaCocina, nombreEstado } from "../components/admin/ventasUtils";
import { IconoWhatsApp } from "../components/ui/Iconos";

// Todo lo que se puede hacer con una venta: avanzarla, cobrarla, editarla,
// anularla, imprimirla o avisarle al cliente. Lo usan Ventas y el historial de
// Rentabilidad junto con <ModalesVenta />.
//   kiosco: ids de bebidas y golosinas (para saber si hace falta comanda)
//   onCambio: algo cambió, hay que recargar
export function useAccionesVenta({ kiosco, onCambio }) {
  const [detalleId, setDetalleId] = useState(null);
  const [editando, setEditando] = useState(null);
  const [aCobrar, setACobrar] = useState(null);
  const [aCancelar, setACancelar] = useState(null);
  const [aAnular, setAAnular] = useState(null);
  const [aviso, setAviso] = useState(null); // { venta, plantilla }
  const [procesando, setProcesando] = useState(false);

  async function guardarEstado(venta, estado) {
    setProcesando(true);
    const { error } = await supabase.from("ventas").update({ estado }).eq("id", venta.id);
    setProcesando(false);
    if (error) {
      toast.error(mensajeDeError(error, "No se pudo cambiar el estado del pedido."));
      return false;
    }
    onCambio();
    return true;
  }

  // Botón principal de cada tarjeta: avanza al siguiente estado
  async function avanzar(venta, estado) {
    if (estado === "cerrado") return setACobrar(venta);
    if (!(await guardarEstado(venta, estado))) return;
    const actualizada = { ...venta, estado };
    toast.success(`Pedido #${venta.numero}: ${nombreEstado(actualizada)}`);
    const config = leerConfigImpresora();
    // Un pedido solo de bebidas o golosinas no va a la cocina (salvo que se pida en Ticketera)
    const paraCocina = config.comandaKiosco || necesitaCocina(venta.venta_items ?? [], kiosco);
    if (estado === "en_preparacion" && config.comandaAlConfirmar && paraCocina) imprimirComanda(venta);
    // Al confirmar un pedido web se abre el mensaje para avisarle al cliente
    if (venta.origen === "web" && estado === "en_preparacion") setAviso({ venta: actualizada, plantilla: "confirmado" });
    if (venta.origen === "web" && estado === "enviado") {
      toast(
        (t) => (
          <span className="flex items-center gap-3">
            <span className="text-sm">
              ¿Le avisás al cliente que el pedido #{venta.numero} {nombreEstado(actualizada).toLowerCase()}?
            </span>
            <button
              type="button"
              className="boton-whatsapp px-3 py-1.5 text-xs"
              onClick={() => {
                setAviso({ venta: actualizada, plantilla: "en_camino" });
                toast.dismiss(t.id);
              }}
            >
              <IconoWhatsApp className="size-4" /> Avisar
            </button>
          </span>
        ),
        { duration: 10_000 }
      );
    }
  }

  // Corrección desde el detalle (menú de estados)
  function cambiarEstado(venta, estado) {
    if (estado !== venta.estado) guardarEstado(venta, estado).then((ok) => ok && toast.success(`Pedido #${venta.numero} actualizado`));
  }

  // Cancelar = eliminar: los pedidos cancelados no quedan guardados
  async function cancelar() {
    const venta = aCancelar;
    setProcesando(true);
    const { error } = await supabase.from("ventas").delete().eq("id", venta.id);
    setProcesando(false);
    setACancelar(null);
    if (error) return toast.error(mensajeDeError(error, "No se pudo eliminar el pedido."));
    toast.success(venta.estado === "cerrado" ? `Borraste la venta #${venta.numero}` : `Pedido #${venta.numero} cancelado y eliminado`);
    setDetalleId(null);
    onCambio();
  }

  async function anularCobro() {
    const venta = aAnular;
    setProcesando(true);
    const { error } = await supabase.rpc("anular_cobro", { venta_id: venta.id });
    setProcesando(false);
    setAAnular(null);
    if (error) return toast.error(mensajeDeError(error, "No se pudo anular el cobro."));
    toast.success(`Anulaste el cobro de la venta #${venta.numero}. Volvió a Ventas como entregada.`);
    onCambio();
  }

  function imprimir(venta, tipo) {
    if (tipo === "comanda") imprimirComanda(venta);
    // Sin cobrar: sale la cuenta (lo que falta pagar); cobrada: el ticket con la forma de pago
    else if (estaAbierto(venta)) imprimirCuenta(venta, venta.pagos ?? []);
    else imprimirTicket(venta, venta.pagos ?? []);
  }

  function editar(venta) {
    setDetalleId(null);
    setEditando(venta);
  }

  function terminar() {
    setEditando(null);
    setACobrar(null);
    setDetalleId(null);
    onCambio();
  }

  return {
    detalleId,
    editando,
    aCobrar,
    aCancelar,
    aAnular,
    aviso,
    procesando,
    ver: (venta) => setDetalleId(venta.id),
    editar,
    cobrar: setACobrar,
    pedirCancelar: setACancelar,
    pedirAnular: setAAnular,
    avisar: (venta, plantilla) => setAviso({ venta, plantilla }),
    avanzar,
    cambiarEstado,
    cancelar,
    anularCobro,
    imprimir,
    terminar,
    cerrar: { detalle: () => setDetalleId(null), editar: () => setEditando(null), cobrar: () => setACobrar(null), cancelar: () => setACancelar(null), anular: () => setAAnular(null), aviso: () => setAviso(null) },
  };
}
