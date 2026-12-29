import { cantidad, formatearPrecio } from "../../lib/formato";
import Dato from "../ui/Dato";
import TablaPaginada from "../ui/TablaPaginada";
import { GraficoFacturacion } from "./GraficoVentas";
import { desdeInput } from "./ventasUtils";

const nombreDia = (fecha) => desdeInput(fecha).toLocaleDateString("es-AR", { weekday: "long", day: "2-digit", month: "2-digit" });
const n = (x) => Number(x) || 0;
const facturado = (d) => n(d.noche) + n(d.mediodia) + n(d.cancha);
const entro = (d) => n(d.efectivo) + n(d.transferencia) + n(d.ingresos);
const salio = (d) => n(d.compras) + n(d.gastos);

const COLUMNAS = [
  { titulo: "Día", enTarjeta: "titulo", celda: (d) => <span className="font-semibold capitalize">{nombreDia(d.fecha)}</span> },
  { titulo: "Mediodía", derecha: true, celda: (d) => formatearPrecio(n(d.mediodia)) },
  { titulo: "Noche", derecha: true, celda: (d) => formatearPrecio(n(d.noche)) },
  { titulo: "Cancha", derecha: true, celda: (d) => formatearPrecio(n(d.cancha)) },
  { titulo: "Facturado", derecha: true, enTarjeta: "valor", celda: (d) => <strong>{formatearPrecio(facturado(d))}</strong> },
  { titulo: "Entró", derecha: true, celda: (d) => <span className="text-emerald-800">{formatearPrecio(entro(d))}</span> },
  { titulo: "Salió", derecha: true, celda: (d) => <span className={salio(d) > 0 ? "text-rojo" : ""}>{formatearPrecio(salio(d))}</span> },
];

function Renglon({ nombre, valor, fuerte }) {
  return (
    <div className={`flex justify-between gap-3 py-1.5 ${fuerte ? "mt-1 border-t border-borde pt-2.5 text-base font-bold" : ""}`}>
      <dt>{nombre}</dt>
      <dd className="whitespace-nowrap">{formatearPrecio(valor)}</dd>
    </div>
  );
}

// Caja de ingreso, caja de egreso y facturación de cada día de la semana
export default function RentabilidadCaja({ semana: s }) {
  const ventas = s.dias.reduce((acc, d) => acc + n(d.ventas), 0);
  const mejor = [...s.dias].sort((a, b) => facturado(b) - facturado(a))[0];
  return (
    <section className="space-y-5">
      <div className="grid gap-3 lg:grid-cols-3">
        <div className="tarjeta border-t-4 border-t-emerald-600 p-4">
          <h2 className="font-semibold">Caja de ingreso</h2>
          <dl className="cifras mt-2 text-sm">
            <Renglon nombre="Efectivo" valor={s.ingreso.efectivo} />
            <Renglon nombre="Transferencias" valor={s.ingreso.transferencia} />
            <Renglon nombre="Otros ingresos a la caja" valor={s.ingreso.otros} />
            <Renglon nombre="Entró en la semana" valor={s.ingreso.total} fuerte />
          </dl>
        </div>
        <div className="tarjeta border-t-4 border-t-rojo p-4">
          <h2 className="font-semibold">Caja de egreso</h2>
          <dl className="cifras mt-2 text-sm">
            <Renglon nombre="Compras de mercadería" valor={s.egreso.compras} />
            <Renglon nombre="Gastos, sueldos y servicios" valor={s.egreso.gastos} />
            <Renglon nombre="Salió en la semana" valor={s.egreso.total} fuerte />
          </dl>
          <p className="mt-2 text-xs text-tinta-suave">Lo que se pagó en la semana, cargado en compras y en Gastos.</p>
        </div>
        <div className={`rounded-2xl border-2 p-4 ${s.saldo >= 0 ? "border-emerald-600 bg-emerald-50" : "border-rojo bg-rojo/5"}`}>
          <h2 className="font-semibold">Diferencia</h2>
          <p className={`cifras mt-1 text-3xl font-bold ${s.saldo >= 0 ? "text-emerald-800" : "text-rojo"}`}>{formatearPrecio(s.saldo)}</p>
          <p className="mt-2 text-xs text-tinta-suave">Es la plata que quedó, no la ganancia: si comprás para dos semanas, esta sale más baja y la próxima más alta.</p>
          {s.retiros > 0 && <p className="cifras mt-2 text-xs">Además hubo {formatearPrecio(s.retiros)} en retiros de la caja: no son un gasto del negocio.</p>}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Dato titulo="Facturado en la semana" valor={formatearPrecio(s.total.ventas)} detalle={cantidad(ventas, "venta cobrada", "ventas cobradas")} destacado />
        <Dato titulo="Promedio por venta" valor={ventas ? formatearPrecio(s.total.ventas / ventas) : "—"} />
        <Dato titulo="Mejor día" valor={facturado(mejor) > 0 ? <span className="capitalize">{nombreDia(mejor.fecha)}</span> : "—"} detalle={facturado(mejor) > 0 ? formatearPrecio(facturado(mejor)) : null} />
        <Dato titulo="Fiado" valor={formatearPrecio(s.fiado)} detalle="Facturado que todavía no se cobró" />
      </div>

      <GraficoFacturacion dias={s.dias.map((d) => ({ clave: d.fecha, fecha: desdeInput(d.fecha), total: facturado(d) }))} />

      <div className="space-y-2">
        <h2 className="text-sm font-semibold">Día por día</h2>
        <TablaPaginada columnas={COLUMNAS} filas={s.dias} porPagina={7} nombre="días" clave={(d) => d.fecha} />
      </div>
    </section>
  );
}
