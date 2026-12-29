import { formatearFechaHora, formatearHora, formatearPrecio } from "../../lib/formato";
import { useRol } from "../../hooks/useRol";
import { IconoBasura, IconoOjo } from "../ui/Iconos";
import TablaPaginada from "../ui/TablaPaginada";
import { InsigniaEstado } from "./EstadoPedido";
import { METODOS_PAGO, TURNOS, unidadesDeVenta } from "./ventasUtils";

// Lista de ventas en páginas de 10. a: acciones de useAccionesVenta
export default function ListaVentas({ ventas, a, reinicio, soloHora = false, vacio }) {
  const { esDueno } = useRol();
  const columnas = [
    {
      titulo: "Venta",
      enTarjeta: "titulo",
      celda: (v) => (
        <button type="button" className="text-left font-semibold underline-offset-2 hover:underline" onClick={() => a.ver(v)}>
          #{v.numero} · {v.cliente_nombre || "Sin nombre"}
        </button>
      ),
    },
    { titulo: soloHora ? "Hora" : "Fecha y hora", celda: (v) => (soloHora ? formatearHora(v.created_at) : formatearFechaHora(v.created_at)), clase: "whitespace-nowrap" },
    { titulo: "Turno", celda: (v) => `${TURNOS[v.turno]?.corto ?? ""}${v.origen === "web" ? " · Web" : ""}` },
    { titulo: "Unidades", derecha: true, celda: (v) => unidadesDeVenta(v) },
    { titulo: "Forma de pago", celda: (v) => (v.pagos ?? []).map((p) => METODOS_PAGO[p.metodo]?.nombre).join(" + ") || "—" },
    { titulo: "Estado", celda: (v) => <InsigniaEstado venta={v} /> },
    { titulo: "Total", derecha: true, enTarjeta: "valor", celda: (v) => <strong>{formatearPrecio(v.total)}</strong> },
  ];
  return (
    <TablaPaginada
      columnas={columnas}
      filas={ventas}
      porPagina={10}
      reinicio={reinicio}
      nombre="ventas"
      vacio={vacio}
      acciones={(v) => (
        <>
          <button type="button" className="boton-secundario px-2.5 py-2" onClick={() => a.ver(v)} aria-label={`Ver la venta #${v.numero}`}>
            <IconoOjo className="size-4" /> <span className="md:hidden">Ver</span>
          </button>
          {/* Una venta cobrada la borra solo el dueño; la de la cancha se maneja desde Cancha */}
          {v.turno !== "cancha" && (v.estado !== "cerrado" || esDueno) && (
            <button type="button" className="boton-secundario px-2.5 py-2 hover:text-rojo" onClick={() => a.pedirCancelar(v)} aria-label={`Borrar la venta #${v.numero}`} disabled={a.procesando}>
              <IconoBasura className="size-4" />
            </button>
          )}
        </>
      )}
    />
  );
}
