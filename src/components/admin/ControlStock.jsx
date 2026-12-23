import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { cantidad, fechaInput, formatearFechaHora, formatearPrecio } from "../../lib/formato";
import { descargarExcel } from "../../lib/excel";
import { nombreUsuario } from "../../hooks/useRol";
import { IconoCheck, IconoExcel } from "../ui/Iconos";
import Cargando from "../ui/Cargando";
import SelectorPeriodo from "./SelectorPeriodo";
import { usePeriodo } from "../../hooks/usePeriodo";
import { TURNOS, sufijoArchivo, textoPeriodo } from "./ventasUtils";

// Entrada que cargó un empleado: el dueño le pone lo que se pagó
function PonerPrecio({ entrada, onListo }) {
  const [total, setTotal] = useState("");
  const [guardando, setGuardando] = useState(false);

  async function guardar(e) {
    e.preventDefault();
    if (!(Number(total) > 0)) return toast.error("Poné cuánto pagaste en total.");
    setGuardando(true);
    const { error } = await supabase.rpc("costear_ingreso", { movimiento: entrada.id, total: Number(total) });
    setGuardando(false);
    if (error) return toast.error(mensajeDeError(error, "No se pudo guardar."));
    toast.success(`${entrada.nombre}: ${formatearPrecio(Number(total) / entrada.cantidad)} cada uno`);
    onListo();
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
      <span>
        <strong>
          {entrada.cantidad} {entrada.nombre}
        </strong>
        <span className="block text-xs text-tinta-suave">
          {formatearFechaHora(entrada.created_at)} · {nombreUsuario(entrada.usuario)}
          {entrada.nota && ` · ${entrada.nota}`}
        </span>
      </span>
      <form onSubmit={guardar} className="flex gap-2" noValidate>
        <input type="number" min="0" step="any" inputMode="decimal" className="campo cifras w-36 py-1.5" placeholder="$ en total" value={total} onChange={(e) => setTotal(e.target.value)} aria-label={`Cuánto se pagó por ${entrada.nombre}`} />
        <button type="submit" className="boton-secundario px-3 py-1.5 text-xs" disabled={guardando}>
          Guardar
        </button>
      </form>
    </li>
  );
}

// Stock de bebidas y golosinas del período:
//   había + compré − vendí ± diferencia al contar = queda
export default function ControlStock({ onCambio }) {
  const seleccion = usePeriodo("semana");
  const { periodo } = seleccion;
  const [resultado, setResultado] = useState({ clave: null });
  const [vuelta, setVuelta] = useState(0);
  const [conteo, setConteo] = useState(null); // null = no se está contando · { id: "18" }
  const [guardando, setGuardando] = useState(false);
  const clave = periodo ? `${periodo.desde.getTime()}-${periodo.hasta.getTime()}-${vuelta}` : null;

  useEffect(() => {
    if (!periodo) return;
    let activo = true;
    supabase
      .rpc("control_stock", { desde: fechaInput(periodo.desde), hasta: fechaInput(periodo.hasta) })
      .then(({ data, error }) => activo && setResultado({ clave, datos: data, error }));
    return () => {
      activo = false;
    };
  }, [periodo, clave]);

  const productos = useMemo(() => {
    const todos = resultado.datos?.productos ?? [];
    const repetidos = new Set(todos.map((p) => p.nombre).filter((n, i, l) => l.indexOf(n) !== i));
    return todos.map((p) => ({ ...p, repetido: repetidos.has(p.nombre) }));
  }, [resultado]);
  const totales = useMemo(() => {
    const plata = (campo) => productos.reduce((acc, p) => acc + p[campo] * Number(p.costo ?? 0), 0);
    return {
      inicial: plata("inicial"),
      compras: productos.reduce((acc, p) => acc + Number(p.compras_monto), 0),
      final: plata("final"),
      vendido: plata("vendido"),
      falta: -plata("ajustes"),
      sinCosto: productos.filter((p) => p.costo == null && (p.final !== 0 || p.vendido !== 0)).length,
    };
  }, [productos]);

  // Para contar hace falta ver el stock de este momento
  const hastaHoy = periodo && periodo.hasta > new Date();
  const listo = () => {
    setVuelta((n) => n + 1);
    onCambio?.();
  };

  async function guardarConteo() {
    const items = Object.entries(conteo).filter(([, v]) => v !== "").map(([id, v]) => ({ comida_id: id, stock_real: Number(v) }));
    if (items.length === 0) return toast.error("Anotá al menos un producto.");
    if (items.some((i) => !Number.isInteger(i.stock_real) || i.stock_real < 0)) return toast.error("Las cantidades tienen que ser números enteros (0 o más).");
    setGuardando(true);
    const { error } = await supabase.rpc("contar_stock", { items, nota: "Conteo semanal" });
    setGuardando(false);
    if (error) return toast.error(mensajeDeError(error, "No se pudo guardar el conteo."));
    toast.success(`Conteo guardado: ${cantidad(items.length, "producto", "productos")}`);
    setConteo(null);
    listo();
  }

  function exportar() {
    descargarExcel(`control-de-stock_${sufijoArchivo(periodo)}`, [
      {
        nombre: "Control de stock",
        titulo: "Control de stock de bebidas y golosinas",
        subtitulo: `Período: ${textoPeriodo(periodo)}`,
        columnas: [
          { titulo: "Producto", clave: "nombre", ancho: 30 },
          { titulo: "Turno", valor: (p) => TURNOS[p.turno].corto, ancho: 11 },
          { titulo: "Stock inicial", clave: "inicial", tipo: "entero", ancho: 10 },
          { titulo: "Compras", clave: "compras", tipo: "entero", ancho: 10 },
          { titulo: "Vendido", clave: "vendido", tipo: "entero", ancho: 10 },
          { titulo: "Diferencia al contar", clave: "ajustes", tipo: "entero", ancho: 12 },
          { titulo: "Stock final", clave: "final", tipo: "entero", ancho: 10 },
          { titulo: "Pagado en compras", clave: "compras_monto", tipo: "moneda", ancho: 16 },
          { titulo: "Costo por unidad", clave: "costo", tipo: "moneda", ancho: 15 },
          { titulo: "Precio de venta", clave: "precio", tipo: "moneda", ancho: 15 },
          { titulo: "Valor del stock final", clave: "valor", tipo: "moneda", ancho: 16, valor: (p) => (p.costo == null ? null : p.final * p.costo) },
        ],
        filas: productos,
        totales: ["compras_monto", "valor"],
        notas: ["Stock inicial + compras − vendido ± diferencia al contar = stock final. Una diferencia negativa es mercadería que faltó."],
      },
    ]).catch(() => toast.error("No se pudo armar el Excel."));
  }

  const sinPrecio = resultado.datos?.sin_precio ?? [];
  return (
    <section className="space-y-4">
      <SelectorPeriodo valor={seleccion} />
      {!periodo ? null : resultado.clave !== clave && !resultado.datos ? (
        <Cargando texto="Cargando stock…" />
      ) : resultado.error ? (
        <p className="tarjeta p-6 text-center text-sm text-brasa">{mensajeDeError(resultado.error, "No se pudo cargar el control de stock. Falta correr la actualización de la base o no hay conexión.")}</p>
      ) : productos.length === 0 ? (
        <p className="tarjeta p-8 text-center text-sm text-tinta-suave">No hay productos con stock. Lo llevan las categorías marcadas como Kiosco (bebidas y golosinas).</p>
      ) : (
        <>
          {sinPrecio.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950">
              <p className="text-sm font-semibold">{sinPrecio.length === 1 ? "Entró mercadería y falta poner cuánto se pagó" : `Hay ${sinPrecio.length} entradas de mercadería sin lo que se pagó`}</p>
              <ul className="mt-1 max-h-60 divide-y divide-amber-200 overflow-y-auto text-tinta">
                {sinPrecio.map((e) => (
                  <PonerPrecio key={e.id} entrada={e} onListo={listo} />
                ))}
              </ul>
            </div>
          )}

          <div className="tarjeta p-4">
            <h2 className="text-sm font-semibold">La cuenta en plata</h2>
            <dl className="cifras mt-3 grid grid-cols-2 gap-3 text-sm md:grid-cols-5">
              {[
                ["Stock inicial", totales.inicial],
                ["Compras del período", totales.compras],
                ["Costo de lo vendido", totales.vendido],
                [totales.falta < 0 ? "Sobró al contar" : "Faltó al contar", Math.abs(totales.falta), totales.falta > 0 ? "text-rojo" : ""],
                ["Stock final", totales.final],
              ].map(([nombre, valor, tono = ""]) => (
                <div key={nombre}>
                  <dt className="text-xs text-tinta-suave">{nombre}</dt>
                  <dd className={`mt-0.5 text-lg font-bold ${tono}`}>{formatearPrecio(valor)}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-xs text-tinta-suave">
              El stock se valúa con el costo de la última compra: si aumentó en el medio, la suma en plata puede no cerrar justo. En unidades cierra siempre.
              {productos.some((p) => p.compras_sin_precio > 0) && " Las entradas sin precio todavía no suman en Compras."}
              {totales.sinCosto > 0 && ` Falta el costo de ${cantidad(totales.sinCosto, "producto", "productos")}: se completa al cargar una compra con precio.`}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-tinta-suave">{conteo ? "Anotá lo que hay de verdad en la heladera. Lo que dejes vacío no cambia." : "Contá una vez por semana, siempre el mismo día."}</p>
            <div className="flex flex-wrap gap-2">
              {conteo ? (
                <>
                  <button type="button" className="boton-secundario" onClick={() => setConteo(null)} disabled={guardando}>
                    Cancelar
                  </button>
                  <button type="button" className="boton-primario" onClick={guardarConteo} disabled={guardando}>
                    <IconoCheck className="size-4" /> {guardando ? "Guardando…" : "Guardar conteo"}
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="boton-secundario" onClick={exportar}>
                    <IconoExcel className="size-4" /> Excel
                  </button>
                  {hastaHoy && (
                    <button type="button" className="boton-primario" onClick={() => setConteo({})}>
                      Contar stock
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="tarjeta relative overflow-x-auto">
            <table className="cifras w-full min-w-[760px] text-sm">
              <thead className="text-xs text-tinta-suave">
                <tr className="border-b border-borde">
                  <th className="px-3 py-2.5 text-left font-medium">Producto</th>
                  {conteo && <th className="px-3 py-2.5 text-right font-medium">Hay de verdad</th>}
                  <th className="px-3 py-2.5 text-right font-medium">Había</th>
                  <th className="px-3 py-2.5 text-right font-medium">Compré</th>
                  <th className="px-3 py-2.5 text-right font-medium">Vendí</th>
                  <th className="px-3 py-2.5 text-right font-medium">Al contar</th>
                  <th className="px-3 py-2.5 text-right font-medium">Queda</th>
                  <th className="px-3 py-2.5 text-right font-medium">Costo</th>
                  <th className="px-3 py-2.5 text-right font-medium">Deja por unidad</th>
                </tr>
              </thead>
              <tbody>
                {productos.map((p) => {
                  const contado = conteo?.[p.comida_id] ?? "";
                  const dif = contado === "" ? 0 : Number(contado) - p.final;
                  return (
                    <tr key={p.comida_id} className="border-b border-borde/60 last:border-0">
                      <td className="px-3 py-2.5 font-medium">
                        {p.nombre}
                        {p.repetido && <span className="block text-xs font-normal text-tinta-suave">{TURNOS[p.turno].nombre}</span>}
                      </td>
                      {conteo && (
                        <td className="px-3 py-2 text-right">
                          <input
                            type="number"
                            min="0"
                            step="1"
                            inputMode="numeric"
                            className="campo cifras ml-auto w-24 py-1.5 text-right"
                            value={contado}
                            onChange={(e) => setConteo((x) => ({ ...x, [p.comida_id]: e.target.value }))}
                            aria-label={`Cuántas ${p.nombre} hay`}
                          />
                          {dif !== 0 && <span className={`block text-xs font-semibold ${dif < 0 ? "text-rojo" : "text-emerald-800"}`}>{dif < 0 ? `Faltan ${-dif}` : `Sobran ${dif}`}</span>}
                        </td>
                      )}
                      <td className="px-3 py-2.5 text-right">{p.inicial}</td>
                      <td className="px-3 py-2.5 text-right">{p.compras || "—"}</td>
                      <td className="px-3 py-2.5 text-right">{p.vendido || "—"}</td>
                      <td className={`px-3 py-2.5 text-right ${p.ajustes < 0 ? "font-semibold text-rojo" : ""}`}>{p.ajustes === 0 ? "—" : p.ajustes < 0 ? `Faltó ${-p.ajustes}` : `Sobró ${p.ajustes}`}</td>
                      <td className="px-3 py-2.5 text-right font-bold">{p.final}</td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">{p.costo == null ? <span className="text-xs font-semibold text-brasa">Sin costo</span> : formatearPrecio(p.costo)}</td>
                      <td className={`px-3 py-2.5 text-right font-semibold whitespace-nowrap ${p.costo != null && p.precio < p.costo ? "text-rojo" : ""}`}>
                        {p.costo == null || p.precio == null ? "—" : formatearPrecio(p.precio - p.costo)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-tinta-suave">Las compras se cargan en Venta noche o Venta mediodía → Stock → Cargar mercadería: es el mismo stock.</p>
        </>
      )}
    </section>
  );
}
