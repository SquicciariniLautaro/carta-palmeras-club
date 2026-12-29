import { useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { formatearPesos } from "../../lib/formato";
import { imprimirComanda } from "../../lib/impresion";
import { claveLinea, useLineasVenta } from "../../hooks/useLineasVenta";
import Modal from "../ui/Modal";
import SelectorProductos from "./SelectorProductos";
import { turnoPorHora } from "./ventasUtils";

const CORTESIA = "Cortesía de la casa";

// Para qué se abre:
//   { tipo: "nueva" }          → abrir una cuenta (mesa, barra) con lo primero que piden
//   { tipo: "venta", venta }   → sumar a una cuenta abierta
//   { tipo: "turno", turno }   → sumar a la cuenta de un turno de cancha
//   { tipo: "sin_cargo" }      → productos sin cargo sueltos, sin cuenta (queda cerrado en $ 0)
function Contenido({ destino, comidas, categorias, onCerrar, onListo }) {
  const suelto = destino.tipo === "sin_cargo";
  const nueva = destino.tipo === "nueva";
  const v = useLineasVenta({ comidas, categorias, sinCargo: suelto });
  const [nombre, setNombre] = useState("");
  const [motivo, setMotivo] = useState("");
  const [comandaElegida, setComandaElegida] = useState(null);
  const [guardando, setGuardando] = useState(false);

  const vacia = v.lineas.length === 0;
  const conComanda = comandaElegida ?? v.paraCocina;
  const nombreCuenta = destino.venta?.cliente_nombre ?? (destino.turno ? `Cancha · ${destino.turno.cliente_nombre}` : nombre.trim() || CORTESIA);

  async function guardar() {
    if (vacia) return toast.error("Agregá al menos un producto.");
    if (nueva && !nombre.trim()) return toast.error("Poné la mesa o el nombre de la cuenta (ej.: Mesa 4, Barra · Juan).");
    const aclaracion = motivo.trim() || undefined;
    const items = v.paraBase(aclaracion);
    const turno = turnoPorHora();

    setGuardando(true);
    const { data, error } =
      destino.tipo === "venta"
        ? await supabase.rpc("sumar_a_cuenta", { venta_id: destino.venta.id, items })
        : destino.tipo === "turno"
          ? await supabase.rpc("sumar_a_turno_cancha", { turno_id: destino.turno.id, items })
          : await supabase.rpc("registrar_venta_local", {
              items,
              turno,
              cliente_nombre: nombreCuenta,
              nota: null,
              pagos: suelto ? [] : null, // suelto: se cierra en $ 0; cuenta nueva: queda abierta
            });
    setGuardando(false);
    if (error) return toast.error(mensajeDeError(error, "No se pudo anotar."));

    // Comanda solo de lo que se sumó ahora
    if (conComanda) {
      imprimirComanda({
        numero: data.numero,
        turno: destino.tipo === "turno" ? "cancha" : (destino.venta?.turno ?? turno),
        origen: "manual",
        created_at: new Date().toISOString(),
        cliente_nombre: nombreCuenta,
        nota: destino.venta || destino.turno ? "Se suma a la cuenta" : null,
        venta_items: v.lineas.map((l) => ({
          id: claveLinea(l),
          cantidad: l.cantidad,
          nombre: l.entrada.nombre,
          detalle: l.entrada.grupo ? l.entrada.detalle : l.regalo ? ["Sin cargo", aclaracion].filter(Boolean).join(" · ") : null,
        })),
      });
    }

    toast.success(
      suelto
        ? `Anotado sin cargo (${formatearPesos(v.bonificado)} a precio de carta)`
        : nueva
          ? `Cuenta "${nombre.trim()}" abierta: ${formatearPesos(data.total)}`
          : `Anotado. Total de la cuenta: ${formatearPesos(data.total)}`
    );
    onListo();
  }

  return (
    <div className="space-y-4">
      {(nueva || suelto) && (
        <label className="block">
          <span className="etiqueta">{suelto ? "Para quién (opcional)" : "Mesa o nombre *"}</span>
          <input
            className="campo"
            maxLength={80}
            placeholder={suelto ? "Ej.: equipo de los jueves" : "Ej.: Mesa 4 · Barra Juan"}
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            autoFocus
          />
        </label>
      )}

      <SelectorProductos v={v} permiteSinCargo={!suelto} soloSinCargo={suelto} />

      {v.haySinCargo && (
        <label className="block">
          <span className="etiqueta">Por qué va sin cargo (opcional)</span>
          <input className="campo" maxLength={80} list="motivos-sin-cargo" placeholder="Ej.: incluido con la cancha" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          <datalist id="motivos-sin-cargo">
            <option value={CORTESIA} />
            <option value="Incluido con la cancha" />
            <option value="Consumo del personal" />
            <option value="Reposición" />
          </datalist>
        </label>
      )}

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-palmera" checked={conComanda} onChange={(e) => setComandaElegida(e.target.checked)} />
        Imprimir comanda de lo que se suma
      </label>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-borde pt-4">
        <div className="cifras">
          {!suelto && (
            <p className="text-xl font-bold">
              {nueva ? "Total" : "Suma"}: {formatearPesos(v.aCobrar)}
            </p>
          )}
          {v.haySinCargo && <p className="text-xs font-semibold text-sincargo">Sin cargo: {formatearPesos(v.bonificado)} a precio de carta</p>}
        </div>
        <div className="flex gap-2">
          <button type="button" className="boton-secundario" onClick={onCerrar} disabled={guardando}>
            Cancelar
          </button>
          <button type="button" className="boton-primario" disabled={guardando || vacia} onClick={guardar}>
            {guardando ? "Anotando…" : suelto ? "Anotar sin cargo" : nueva ? "Abrir cuenta" : "Sumar a la cuenta"}
          </button>
        </div>
      </div>
      {v.haySinCargo && <p className="text-xs text-tinta-suave">Lo que va sin cargo descuenta el stock y queda anotado con lo que vale en la carta.</p>}
    </div>
  );
}

function titulo(destino) {
  if (!destino) return "";
  if (destino.tipo === "nueva") return "Nueva cuenta (paga al final)";
  if (destino.tipo === "sin_cargo") return "Productos sin cargo";
  return `Sumar a la cuenta · ${destino.turno ? `cancha · ${destino.turno.cliente_nombre}` : (destino.venta.cliente_nombre ?? `#${destino.venta.numero}`)}`;
}

export default function SumarACuenta({ destino, comidas, categorias, onCerrar, onListo }) {
  return (
    <Modal abierto={Boolean(destino)} onCerrar={onCerrar} titulo={titulo(destino)} ancho="max-w-2xl">
      {destino && (
        <Contenido key={`${destino.tipo}-${destino.venta?.id ?? destino.turno?.id ?? ""}`} destino={destino} comidas={comidas} categorias={categorias} onCerrar={onCerrar} onListo={onListo} />
      )}
    </Modal>
  );
}
