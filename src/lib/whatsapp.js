import { NEGOCIO } from "../config";
import { formatearPrecio } from "./formato";

export function linkWhatsApp(mensaje) {
  return `https://wa.me/${NEGOCIO.whatsapp}?text=${encodeURIComponent(mensaje)}`;
}

// Mensaje del pedido. Los ítems y el total vienen de la base (crear_pedido),
// así el dueño recibe exactamente lo que quedó registrado.
export const ENTREGA = { retiro: "retiro", envio: "envio" };

export const DIRECCION_VACIA = { calle: "", numero: "", barrio: "", indicaciones: "" };

function textoDireccion({ calle, numero, barrio }) {
  return `${calle} ${numero}, ${barrio}`;
}

// La entrega se guarda dentro de la nota de la venta para que el dueño la vea
// también en el panel, sin tocar la base de datos. Largos máximos de los campos
// (ver Carrito.jsx) para que el total entre en los 300 caracteres de la nota.
export function notaParaRegistro({ nota, entrega, direccion }) {
  if (entrega !== ENTREGA.envio) return ["Retira en el local", nota].filter(Boolean).join(". ");
  const envio = `Envío a domicilio: ${textoDireccion(direccion)}`;
  const indicaciones = direccion.indicaciones && `Indicaciones: ${direccion.indicaciones}`;
  return [envio, indicaciones, nota].filter(Boolean).join(". ");
}

export function armarMensajePedido({ numero, items, total, cliente, nota, entrega, direccion }) {
  // Los productos de un combo o 2x1 van juntos, debajo del nombre de la promo
  const lineas = [];
  let grupo = null;
  for (const i of items) {
    const detalle = i.detalle ? ` (${i.detalle})` : "";
    if (!i.grupo) {
      lineas.push(`*${i.cantidad}x* ${i.nombre}${detalle}${i.promo ? ` [${i.promo}]` : ""} - ${formatearPrecio(i.subtotal)}`);
      continue;
    }
    if (i.grupo !== grupo) {
      grupo = i.grupo;
      const suma = items.filter((x) => x.grupo === grupo).reduce((acc, x) => acc + Number(x.subtotal), 0);
      lineas.push(`*Promo ${i.promo}* - ${formatearPrecio(suma)}`);
    }
    lineas.push(`   ${i.cantidad}x ${i.nombre}${detalle}`);
  }

  const partes = [`¡Hola ${NEGOCIO.nombre}! Quiero hacer este pedido:`, ""];
  partes.push(`*Pedido #${numero}*`);
  if (cliente) partes.push(`*A nombre de:* ${cliente}`);
  if (entrega === ENTREGA.envio) {
    partes.push("*Entrega:* Envío a domicilio", `*Dirección:* ${textoDireccion(direccion)}`);
    if (direccion.indicaciones) partes.push(`*Indicaciones:* ${direccion.indicaciones}`);
  } else {
    partes.push("*Entrega:* Retiro en el local");
  }
  partes.push("", ...lineas, "", `*Total a pagar: ${formatearPrecio(total)}*`);
  if (nota) partes.push("", `*Nota:* ${nota}`);
  partes.push("", "¿Me confirmás el tiempo de demora y cómo te lo pago?");

  return partes.join("\n");
}

export function mensajeConsulta(comida) {
  return comida
    ? `¡Hola ${NEGOCIO.nombre}! Quería consultar por "${comida.nombre}".`
    : `¡Hola ${NEGOCIO.nombre}! Quería hacerles una consulta.`;
}
