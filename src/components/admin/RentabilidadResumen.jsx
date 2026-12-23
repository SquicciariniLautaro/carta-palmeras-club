import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { cantidad, fechaInput, formatearPorcentaje, formatearPrecio } from "../../lib/formato";
import { descargarExcel } from "../../lib/excel";
import { AREAS, calcularRentabilidad } from "../../lib/rentabilidad";
import { IconoAlerta, IconoExcel } from "../ui/Iconos";
import Cargando from "../ui/Cargando";
import SelectorPeriodo from "./SelectorPeriodo";
import { usePeriodo } from "../../hooks/usePeriodo";
import { sufijoArchivo, textoPeriodo } from "./ventasUtils";

const COLUMNAS = [...AREAS, { id: "total", nombre: "Total" }];

// Renglones del resultado: signo − en los que restan
const RENGLONES = [
  { clave: "ventas", nombre: "Ventas cobradas" },
  { clave: "costo", nombre: "Costo de lo vendido", resta: true, ayuda: "Ingredientes de cada plato y costo de cada bebida" },
  { clave: "faltantes", nombre: "Faltantes de stock", resta: true, ayuda: "Lo que faltó al contar las bebidas" },
  { clave: "variables", nombre: "Gastos variables", resta: true, ayuda: "Delivery, limpieza, arreglos… (de Gastos y costos)" },
  { clave: "aporte", nombre: "Lo que deja antes de los fijos", fuerte: true },
  { clave: "fijos", nombre: "Costos fijos", resta: true, ayuda: "Personal, luz, gas, alquiler… la parte de estos días" },
  { clave: "perdones", nombre: "Deudas perdonadas", resta: true, soloSiHay: true, ayuda: "Ventas fiadas que no se van a cobrar" },
  { clave: "resultado", nombre: "Ganancia real", total: true },
];

const nombreProducto = (p) => (p.variante ? `${p.nombre} · ${p.variante}` : p.nombre);
const AREA_PRODUCTO = { noche: "Cocina noche", mediodia: "Cocina mediodía", kiosco: "Bebidas y kiosco" };

function Tarjeta({ titulo, valor, detalle, tono = "" }) {
  return (
    <div className="tarjeta p-4">
      <p className="text-xs text-tinta-suave">{titulo}</p>
      <p className={`cifras mt-1 text-xl font-bold ${tono}`}>{valor}</p>
      <p className="mt-1 text-xs text-tinta-suave">{detalle}</p>
    </div>
  );
}

function Aviso({ children, boton, onClick }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
      <span className="flex min-w-0 flex-1 basis-64 items-start gap-2">
        <IconoAlerta className="mt-0.5 size-4 shrink-0 text-amber-700" />
        <span>{children}</span>
      </span>
      {boton && (
        <button type="button" className="rounded-lg bg-amber-900 px-3 py-1.5 text-xs font-bold text-white" onClick={onClick}>
          {boton}
        </button>
      )}
    </li>
  );
}

export default function RentabilidadResumen({ onIr }) {
  const seleccion = usePeriodo("semana");
  const { periodo } = seleccion;
  const [resultado, setResultado] = useState({ clave: null });
  const [area, setArea] = useState("todas");
  const clave = periodo ? `${periodo.desde.getTime()}-${periodo.hasta.getTime()}` : null;

  useEffect(() => {
    if (!periodo) return;
    let activo = true;
    Promise.all([
      supabase.rpc("datos_rentabilidad", { desde: fechaInput(periodo.desde), hasta: fechaInput(periodo.hasta) }),
      supabase.from("costos_fijos").select("*"),
    ]).then(([d, f]) => activo && setResultado({ clave, datos: d.data, fijos: f.data, error: d.error || f.error }));
    return () => {
      activo = false;
    };
  }, [periodo, clave]);

  const listo = resultado.clave === clave && !resultado.error && resultado.datos;
  const r = useMemo(() => (listo ? calcularRentabilidad(resultado.datos, resultado.fijos, periodo) : null), [listo, resultado, periodo]);
  const renglones = RENGLONES.filter((f) => !f.soloSiHay || r?.total[f.clave] > 0);
  const productos = useMemo(
    () =>
      listo
        ? resultado.datos.productos
            .filter((p) => p.area !== "cancha" && (area === "todas" || p.area === area))
            .map((p) => {
              const sabido = Number(p.sin_costo) === 0;
              const ganancia = Number(p.ventas) - Number(p.costo);
              return { ...p, sabido, ganancia: sabido ? ganancia : null, margen: sabido && Number(p.ventas) > 0 ? ganancia / Number(p.ventas) : null };
            })
            .sort((a, b) => (b.ganancia ?? -Infinity) - (a.ganancia ?? -Infinity) || b.ventas - a.ventas)
        : [],
    [listo, resultado, area]
  );

  async function exportar() {
    const sub = `Período: ${textoPeriodo(periodo)}`;
    try {
      await descargarExcel(`rentabilidad_${sufijoArchivo(periodo)}`, [
        {
          nombre: "Rentabilidad",
          titulo: "Rentabilidad por área",
          subtitulo: sub,
          columnas: [
            { titulo: "Concepto", clave: "nombre", ancho: 34 },
            ...COLUMNAS.map((c) => ({ titulo: c.nombre, tipo: "moneda", ancho: 18, valor: (f) => (f.resta ? -1 : 1) * (c.id === "total" ? r.total : r.areas[c.id])[f.clave] })),
          ],
          filas: renglones,
          notas: [
            "Costo de lo vendido: ingredientes de cada plato y costo de compra de cada bebida al momento de la venta. No es lo que se compró en el período.",
            "Costos fijos: la parte de los costos fijos predeterminados que corresponde a los días del período.",
            r.generales > 0 ? `El total incluye ${formatearPrecio(r.generales)} de gastos variables generales que no son de un área.` : "",
            r.total.sinCosto > 0 ? `Atención: hay ${formatearPrecio(r.total.sinCosto)} de ventas de productos sin costo cargado. La ganancia real es menor.` : "",
          ].filter(Boolean),
        },
        {
          nombre: "Por producto",
          titulo: "Ganancia por producto (antes de gastos y costos fijos)",
          subtitulo: sub,
          columnas: [
            { titulo: "Producto", valor: nombreProducto, ancho: 36 },
            { titulo: "Área", valor: (p) => AREA_PRODUCTO[p.area], ancho: 18 },
            { titulo: "Vendidos", clave: "unidades", tipo: "entero", ancho: 10 },
            { titulo: "Ventas", clave: "ventas", tipo: "moneda", ancho: 16 },
            { titulo: "Costo", clave: "costo", tipo: "moneda", ancho: 16, valor: (p) => (p.sabido ? p.costo : null) },
            { titulo: "Ganancia", clave: "ganancia", tipo: "moneda", ancho: 16 },
            { titulo: "Margen", clave: "margen", tipo: "porcentaje", ancho: 10 },
          ],
          filas: productos,
          totales: ["unidades", "ventas", "costo", "ganancia"],
        },
      ]);
    } catch (error) {
      console.error(error);
      toast.error("No se pudo generar el Excel.");
    }
  }

  const sinCostos = r && r.total.sinCosto > 0;
  return (
    <section className="space-y-5">
      <SelectorPeriodo valor={seleccion} />
      {!periodo ? null : resultado.clave !== clave ? (
        <Cargando texto="Calculando…" />
      ) : resultado.error ? (
        <p className="tarjeta p-6 text-center text-sm text-brasa">
          {mensajeDeError(resultado.error, "No se pudo calcular la rentabilidad. Falta correr la actualización de la base o no hay conexión.")}
        </p>
      ) : (
        <>
          {(sinCostos || resultado.fijos.length === 0 || r.gastosFijosCargados > resultado.fijos.reduce((a, f) => a + Number(f.mensual), 0) * 1.1 || (r.envios > 0 && r.delivery === 0)) && (
            <ul className="space-y-2">
              {sinCostos && (
                <Aviso boton="Cargar costos" onClick={() => onIr("platos")}>
                  <strong>La ganancia todavía está inflada:</strong> vendiste {formatearPrecio(r.total.sinCosto)} ({formatearPorcentaje(r.total.sinCosto / r.total.ventas)}) de
                  productos que no tienen el costo cargado.
                </Aviso>
              )}
              {resultado.fijos.length === 0 ? (
                <Aviso boton="Cargar costos fijos" onClick={() => onIr("fijos")}>
                  Faltan los costos fijos: personal, luz, gas, alquiler y las cosas de la cancha.
                </Aviso>
              ) : (
                r.gastosFijosCargados > resultado.fijos.reduce((a, f) => a + Number(f.mensual), 0) * 1.1 && (
                  <Aviso boton="Revisar" onClick={() => onIr("fijos")}>
                    En Gastos hay {formatearPrecio(r.gastosFijosCargados)} de costos fijos en este período, más que los{" "}
                    {formatearPrecio(resultado.fijos.reduce((a, f) => a + Number(f.mensual), 0))} por mes que tenés predeterminados. Puede que falte alguno o haya aumentado.
                  </Aviso>
                )
              )}
              {r.envios > 0 && r.delivery === 0 && (
                <Aviso>
                  Hubo {cantidad(r.envios, "envío a domicilio", "envíos a domicilio")} y no hay ningún gasto de delivery cargado. Anotá en Gastos lo que le pagaste al cadete.
                </Aviso>
              )}
            </ul>
          )}

          <div className="grid gap-3 lg:grid-cols-[1.4fr_1fr_1fr]">
            <div className={`rounded-2xl border-2 p-5 ${r.total.resultado >= 0 ? "border-emerald-500 bg-emerald-50" : "border-rojo bg-rojo/5"}`}>
              <p className="text-sm font-semibold text-tinta-suave">Ganancia real{sinCostos && " (provisoria)"}</p>
              <p className={`cifras mt-1 text-4xl font-bold ${r.total.resultado >= 0 ? "text-emerald-800" : "text-rojo"}`}>{formatearPrecio(r.total.resultado)}</p>
              <p className="mt-1 text-sm text-tinta-suave">
                {r.total.margen == null ? "Sin ventas cobradas en este período." : `De cada $ 100 que vendés, ${r.total.margen >= 0 ? "te quedan" : "perdés"} $ ${Math.abs(r.total.margen * 100).toFixed(0)}`}
              </p>
            </div>
            <Tarjeta
              titulo="Para no perder plata"
              valor={r.equilibrio == null ? "—" : `${formatearPrecio(r.equilibrioPorDia)} por día`}
              tono={r.equilibrio != null && r.total.ventas < r.equilibrio ? "text-brasa" : ""}
              detalle={
                r.equilibrio == null
                  ? "Hace falta tener ventas, costos y costos fijos cargados."
                  : `Hay que vender eso para cubrir los fijos. Estás vendiendo ${formatearPrecio(r.total.ventas / r.dias)} por día.`
              }
            />
            <Tarjeta
              titulo="Cancha: ganancia por hora alquilada"
              valor={r.cancha.gananciaHora == null ? "—" : formatearPrecio(r.cancha.gananciaHora)}
              tono={r.cancha.gananciaHora < 0 ? "text-rojo" : ""}
              detalle={
                r.cancha.gananciaHora == null
                  ? "No hay turnos cobrados en este período."
                  : `${r.cancha.horas.toLocaleString("es-AR")} h en ${cantidad(r.cancha.turnos, "turno", "turnos")}. Entra ${formatearPrecio(r.cancha.ingresoHora)} y cuesta ${formatearPrecio(r.cancha.costoHora)} por hora.`
              }
            />
          </div>

          <div className="tarjeta">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
              <h2 className="text-sm font-semibold">Resultado de cada parte del negocio</h2>
              <button type="button" className="boton-secundario px-3 py-2 text-xs" onClick={exportar}>
                <IconoExcel className="size-4" /> Excel
              </button>
            </div>
            <div className="relative overflow-x-auto p-4">
              <table className="cifras w-full min-w-[640px] text-sm">
                <thead className="text-xs text-tinta-suave">
                  <tr className="border-b border-borde">
                    <th className="py-2 text-left font-medium">
                      <span className="sr-only">Concepto</span>
                    </th>
                    {COLUMNAS.map((c) => (
                      <th key={c.id} className="py-2 pl-3 text-right font-medium">
                        {c.nombre}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {renglones.map((f) => (
                    <tr key={f.clave} className={`border-b border-borde/60 last:border-0 ${f.total ? "bg-borde/40 text-base font-bold" : f.fuerte ? "font-semibold" : ""}`}>
                      <th scope="row" className={`py-2 text-left ${f.total ? "pl-2 font-bold" : f.fuerte ? "font-semibold" : "font-normal"}`}>
                        {f.nombre}
                        {f.ayuda && <span className="block text-xs font-normal text-tinta-suave">{f.ayuda}</span>}
                      </th>
                      {COLUMNAS.map((c) => {
                        const v = (c.id === "total" ? r.total : r.areas[c.id])[f.clave];
                        const vacio = Math.round(v) === 0;
                        return (
                          <td key={c.id} className={`py-2 pl-3 text-right whitespace-nowrap ${f.total ? "pr-2" : ""} ${!f.resta && v < 0 ? "text-rojo" : ""} ${vacio && !f.total ? "text-tinta-suave" : ""}`}>
                            {vacio && f.resta ? "—" : formatearPrecio(f.resta ? -v : v)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-3 text-xs text-tinta-suave">
                {r.generales > 0 && `El total incluye ${formatearPrecio(r.generales)} de gastos variables generales, que no son de un área. `}
                {r.comprasCocina > 0 &&
                  `En el período compraste ${formatearPrecio(r.comprasCocina)} de mercadería de cocina y según las recetas usaste ${formatearPrecio(r.areas.cocina.costo)}: si mes a mes comprás bastante más de lo que usás, hay desperdicio o una receta mal cargada.`}
              </p>
            </div>
          </div>

          <div className="tarjeta p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">Qué productos te dejan más</h2>
                <p className="text-xs text-tinta-suave">Ventas menos su costo, antes de gastos y costos fijos.</p>
              </div>
              <select className="campo w-auto py-1.5" value={area} onChange={(e) => setArea(e.target.value)} aria-label="Filtrar productos">
                <option value="todas">Todos</option>
                {Object.entries(AREA_PRODUCTO).map(([id, nombre]) => (
                  <option key={id} value={id}>
                    {nombre}
                  </option>
                ))}
              </select>
            </div>
            {productos.length === 0 ? (
              <p className="py-6 text-center text-sm text-tinta-suave">No hay ventas cobradas para mostrar.</p>
            ) : (
              <div className="max-h-[32rem] overflow-auto">
                <table className="cifras w-full min-w-[560px] text-sm">
                  <thead className="sticky top-0 bg-papel text-xs text-tinta-suave">
                    <tr className="border-b border-borde">
                      <th className="py-2 text-left font-medium">Producto</th>
                      <th className="py-2 pl-3 text-right font-medium">Vendidos</th>
                      <th className="py-2 pl-3 text-right font-medium">Ventas</th>
                      <th className="py-2 pl-3 text-right font-medium">Costo</th>
                      <th className="py-2 pl-3 text-right font-medium">Te deja</th>
                      <th className="py-2 pl-3 text-right font-medium">Margen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {productos.map((p) => (
                      <tr key={`${p.area}-${p.nombre}-${p.variante}`} className="border-b border-borde/60 last:border-0">
                        <td className="py-2">{nombreProducto(p)}</td>
                        <td className="py-2 pl-3 text-right">{p.unidades}</td>
                        <td className="py-2 pl-3 text-right whitespace-nowrap">{formatearPrecio(p.ventas)}</td>
                        {p.sabido ? (
                          <>
                            <td className="py-2 pl-3 text-right whitespace-nowrap">{formatearPrecio(p.costo)}</td>
                            <td className={`py-2 pl-3 text-right font-semibold whitespace-nowrap ${p.ganancia < 0 ? "text-rojo" : ""}`}>{formatearPrecio(p.ganancia)}</td>
                            <td className="py-2 pl-3 text-right">{p.margen == null ? "—" : formatearPorcentaje(p.margen)}</td>
                          </>
                        ) : (
                          <td colSpan={3} className="py-2 pl-3 text-right text-xs font-semibold text-brasa">
                            Falta cargar el costo
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="tarjeta space-y-2 p-4 text-sm">
            <h2 className="font-semibold">Por qué no da igual que la caja</h2>
            <p>
              <strong>La caja</strong> dice cuánta plata entró y salió. <strong>La rentabilidad</strong> dice cuánto ganaste de verdad. Si comprás 100 gaseosas y vendés 40, de la caja
              salió la plata de las 100, pero lo que costó tu venta son 40: las otras 60 siguen siendo tuyas.
            </p>
            <p>
              Por eso las compras de mercadería no se restan acá (se resta lo que se vendió), y los sueldos o el alquiler se reparten por día en vez de caer todos juntos el día que se
              pagan. La plata que entró y salió está en Finanzas.
            </p>
          </div>
        </>
      )}
    </section>
  );
}
