import Confirmar from "../ui/Confirmar";
import AvisoCliente from "./AvisoCliente";
import CobrarVenta from "./CobrarVenta";
import DetalleVenta from "./DetalleVenta";
import EditarVenta from "./EditarVenta";

// Ventanas de las acciones de una venta. a: lo que devuelve useAccionesVenta
export default function ModalesVenta({ a, ventas, comidas }) {
  const detalle = a.detalleId ? (ventas.find((v) => v.id === a.detalleId) ?? null) : null;
  const cobrada = a.aCancelar?.estado === "cerrado";
  return (
    <>
      <DetalleVenta
        venta={detalle}
        onCerrarModal={a.cerrar.detalle}
        onEstado={a.cambiarEstado}
        onCobrar={a.cobrar}
        onAnularCobro={a.pedirAnular}
        onEditar={a.editar}
        onBorrar={a.pedirCancelar}
        onImprimir={a.imprimir}
        onAvisar={a.avisar}
        procesando={a.procesando}
      />
      <EditarVenta venta={a.editando} comidas={comidas} onCerrar={a.cerrar.editar} onGuardada={a.terminar} />
      <CobrarVenta venta={a.aCobrar} onCerrar={a.cerrar.cobrar} onCobrada={a.terminar} />
      <AvisoCliente aviso={a.aviso} onCerrar={a.cerrar.aviso} />
      <Confirmar
        abierto={Boolean(a.aCancelar)}
        titulo={cobrada ? `Borrar la venta #${a.aCancelar?.numero}` : `Cancelar el pedido #${a.aCancelar?.numero ?? ""}`}
        mensaje={
          cobrada
            ? "Se borra para siempre junto con su cobro, y deja de contar en la facturación y en la caja. Si el cobro ya está en un arqueo cerrado, no se puede borrar."
            : "El pedido cancelado se elimina: no queda en el historial ni cuenta en la facturación."
        }
        textoConfirmar={cobrada ? "Borrar venta" : "Cancelar y eliminar"}
        procesando={a.procesando}
        onConfirmar={a.cancelar}
        onCancelar={a.cerrar.cancelar}
      />
      <Confirmar
        abierto={Boolean(a.aAnular)}
        titulo={`Anular el cobro de la venta #${a.aAnular?.numero ?? ""}`}
        mensaje="Se borra el cobro registrado (sale de la caja y de la cuenta corriente, si se había fiado) y la venta vuelve a Ventas como entregada, para corregirla y cobrarla de nuevo."
        textoConfirmar="Anular cobro"
        procesando={a.procesando}
        onConfirmar={a.anularCobro}
        onCancelar={a.cerrar.anular}
      />
    </>
  );
}
