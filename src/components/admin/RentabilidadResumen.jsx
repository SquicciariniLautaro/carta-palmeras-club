import { useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { cantidad, formatearFechaHora, formatearPorcentaje, formatearPrecio } from "../../lib/formato";
import { AREAS } from "../../lib/rentabilidad";
import { descargarExcel } from "../../lib/excel";
import { hojasSemana } from "../../lib/reporteSemana";
import { IconoAlerta, IconoCandado, IconoCheck, IconoExcel } from "../ui/Iconos";
import Confirmar from "../ui/Confirmar";
import Dato from "../ui/Dato";
import Modal from "../ui/Modal";
import { sumarDias } from "./canchaUtils";
import { diaCorto, textoSemana } from "./costosUtils";
import { hoyInput } from "./ventasUtils";

// Renglones del resultado: de las ventas a la ganancia
const RENGLONES = [
  { clave: "ventas", nombre: "Ventas cobradas", ayuda: "Noche, mediodía y cancha" },
  { clave: "costo", nombre: "Costo de lo vendido", resta: true, ayuda: "Ingredientes de cada plato y costo de cada bebida" },
  { clave: "faltantes", nombre: "Faltantes y desperdicio", resta: true, ayuda: "Lo que falta al contar el stock, además de lo vendido" },
  { clave: "variables", nombre: "Gastos de la semana", resta: true, ayuda: "Limpieza, arreglos, publicidad… (lo cargado en Gastos como variable)" },
  { clave: "personal", nombre: "Personal", resta: true, ayuda: "Cocineros, mozos, deliverys y tu propio sueldo" },
  { clave: "otrosFijos", nombre: "Demás costos fijos", resta: true, ayuda: "Alquiler, luz, gas, impuestos: la parte de estos 7 días" },
  { clave: "perdones", nombre: "Deudas perdonadas", resta: true, soloSiHay: true, ayuda: "Ventas fiadas que no se van a cobrar" },
  { clave: "resultado", nombre: "Ganancia de la semana", total: true },
];
const COLUMNAS = [{ id: "total", nombre: "Total" }, ...AREAS];

const conSigno = (monto, resta) => (resta && Math.abs(monto) >= 0.5 ? (monto > 0 ? `− ${formatearPrecio(monto)}` : `+ ${formatearPrecio(-monto)}`) : formatearPrecio(monto));

// Lo que hay que hacer cada semana, en orden, con lo que ya está hecho
function Pasos({ s, onIr, onCerrar }) {
  const fin = sumarDias(s.desde, 7);
  const termino = hoyInput() >= fin;
  const c = s.contados;
  const pasos = [
    { id: "inicial", texto: `Contar lo que hay el lunes ${diaCorto(s.desde)}`, detalle: c.total ? `Stock inicial: ${c.inicial} de ${c.total} productos contados` : "Primero cargá los insumos en Platos y precios", hecho: c.total > 0 && c.inicial === c.total, boton: "Contar", ir: "stock" },
    { id: "compras", texto: "Cargar todo lo que se compra", detalle: s.stockPlata.compras > 0 ? `${formatearPrecio(s.stockPlata.compras)} en compras${s.sinPrecio ? ` · ${cantidad(s.sinPrecio, "producto", "productos")} sin precio` : ""}` : "Todavía no hay compras esta semana", hecho: s.stockPlata.compras > 0 && s.sinPrecio === 0, boton: "Cargar", ir: "stock" },
    { id: "gastos", texto: "Cargar los gastos y el personal", detalle: s.fijosCargados === 0 ? "Falta cargar el personal, el alquiler y los servicios" : `${formatearPrecio(s.total.fijos + s.total.variables)} entre gastos, personal y costos fijos`, hecho: s.fijosCargados > 0, boton: "Cargar", ir: "gastos" },
    { id: "final", texto: `Contar lo que quedó el lunes ${diaCorto(fin)}`, detalle: termino || c.final > 0 ? `Stock final: ${c.final} de ${c.total} productos contados` : "Es también el stock inicial de la semana que viene", hecho: c.total > 0 && c.final === c.total, boton: "Contar", ir: "stock", espera: !termino && c.final === 0 },
  ];
  const listos = pasos.filter((p) => p.hecho).length;
  return (
    <section className="tarjeta p-4" aria-labelledby="pasos-semana">
      <h2 id="pasos-semana" className="text-sm font-semibold">
        Los pasos de la semana <span className="cifras font-normal text-tinta-suave">· {listos + (s.cierre ? 1 : 0)} de 5</span>
      </h2>
      <ol className="mt-1 divide-y divide-borde">
        {pasos.map((p) => (
          <li key={p.id} className="flex items-center gap-3 py-2.5">
            <span className={`grid size-7 shrink-0 place-items-center rounded-full border-2 ${p.hecho ? "border-emerald-700 bg-emerald-700 text-white" : "border-borde text-transparent"}`}>
              <IconoCheck className="size-4" />
              <span className="sr-only">{p.hecho ? "Hecho" : "Falta"}</span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{p.texto}</span>
              <span className="cifras block text-xs text-tinta-suave">{p.detalle}</span>
            </span>
            {!s.cierre && !p.espera && (
              <button type="button" className={`${p.hecho ? "boton-secundario" : "boton-primario"} min-h-10 shrink-0 px-3 text-xs`} onClick={() => onIr(p.ir)}>
                {p.hecho ? "Revisar" : p.boton}
              </button>
            )}
          </li>
        ))}
        <li className="flex items-center gap-3 py-2.5">
          <span className={`grid size-7 shrink-0 place-items-center rounded-full border-2 ${s.cierre ? "border-emerald-700 bg-emerald-700 text-white" : "border-borde text-tinta-suave"}`}>
            <IconoCandado className="size-3.5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">Revisar y cerrar la semana</span>
            <span className="cifras block text-xs text-tinta-suave">
              {s.cierre
                ? `Cerrada el ${formatearFechaHora(s.cierre.created_at)}: estos números ya no cambian${s.cierre.nota ? ` · ${s.cierre.nota}` : ""}`
                : termino
                  ? "Guarda los números tal como están, aunque después cambien los precios"
                  : `Se puede cerrar desde el lunes ${diaCorto(fin)}`}
            </span>
          </span>
          {(s.cierre || termino) && (
            <button type="button" className={`${s.cierre ? "boton-secundario" : "boton-primario"} min-h-10 shrink-0 px-3 text-xs`} onClick={onCerrar}>
              {s.cierre ? "Reabrir" : "Cerrar semana"}
            </button>
          )}
        </li>
      </ol>
    </section>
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
        <button type="button" className="min-h-10 rounded-lg bg-amber-900 px-3 text-xs font-bold text-white" onClick={onClick}>
          {boton}
        </button>
      )}
    </li>
  );
}

// El resultado de la semana: cuánto se ganó, de qué parte del negocio, y qué falta cargar
export default function RentabilidadResumen({ semana: s, semanas, onIr, onSemana, onCambio }) {
  const [cerrando, setCerrando] = useState(false);
  const [nota, setNota] = useState("");
  const [procesando, setProcesando] = useState(false);
  const [columna, setColumna] = useState("total");
  const t = s.total;
  const provisoria = !s.cierre && (t.sinCosto > 0 || s.fijosCargados === 0);
  const anterior = semanas.length > 1 ? semanas[semanas.length - 2] : null;
  const cubriendo = t.resultado < 0 && !s.cierre && hoyInput() < sumarDias(s.desde, 7); // la semana recién arranca: todavía no es una pérdida
  const primera = semanas.findIndex((x) => x.total.ventas > 0 || x.desde === s.desde);
  const renglones = RENGLONES.filter((f) => !f.soloSiHay || t[f.clave] > 0);
  const deColumna = (id) => (id === "total" ? t : s.areas[id]);
  const comprasSinUso = s.stock.filter((l) => l.cocina && !l.completo && Number(l.salida) === 0).reduce((acc, l) => acc + l.comprasPlata, 0);

  async function cerrarOReabrir() {
    setProcesando(true);
    const { error } = s.cierre ? await supabase.rpc("reabrir_semana", { desde: s.desde }) : await supabase.rpc("cerrar_semana", { desde: s.desde, nota: nota.trim() || null });
    setProcesando(false);
    if (error) return toast.error(mensajeDeError(error, "No se pudo guardar."));
    toast.success(s.cierre ? "Semana reabierta: ya se puede corregir" : "Semana cerrada");
    setCerrando(false);
    setNota("");
    onCambio();
  }

  async function exportar() {
    try {
      await descargarExcel(`rentabilidad_semana_${s.desde}`, hojasSemana(s, renglones));
      toast.success("Excel de la semana descargado");
    } catch (error) {
      console.error(error);
      toast.error("No se pudo generar el Excel.");
    }
  }

  return (
    <section className="space-y-5">
      <div className="grid gap-3 lg:grid-cols-[1.3fr_1fr]">
        <div className={`rounded-2xl border-2 p-5 ${t.resultado >= 0 ? "border-emerald-600 bg-emerald-50" : "border-rojo bg-rojo/5"}`}>
          <p className="text-sm font-semibold text-tinta-suave">
            {t.resultado >= 0 ? "Ganancia de la semana" : cubriendo ? "Falta cubrir de la semana" : "Pérdida de la semana"}
            {provisoria && " (falta cargar datos)"}
          </p>
          <p className={`cifras mt-1 text-4xl font-bold ${t.resultado >= 0 ? "text-emerald-800" : "text-rojo"}`}>{formatearPrecio(Math.abs(t.resultado))}</p>
          <p className="cifras mt-1 text-sm">
            {cubriendo ? "Ya están restados el personal y los costos fijos de los 7 días: se van cubriendo con las ventas." : t.margen == null ? "Sin ventas cobradas en esta semana." : t.margen >= 0 ? `De cada $ 100 que se venden quedan $ ${Math.round(t.margen * 100)}.` : `Por cada $ 100 que se venden se pierden $ ${Math.round(-t.margen * 100)}.`}
          </p>
          {anterior && anterior.total.ventas > 0 && (
            <p className="cifras mt-2 text-xs text-tinta-suave">
              La semana anterior: {formatearPrecio(anterior.total.resultado)} con {formatearPrecio(anterior.total.ventas)} de ventas.
            </p>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Dato titulo="Caja de ingreso" valor={formatearPrecio(s.ingreso.total)} tono="text-emerald-800" detalle="Plata que entró" />
          <Dato titulo="Caja de egreso" valor={formatearPrecio(s.egreso.total)} tono="text-rojo" detalle="Compras y gastos pagados" />
          <Dato titulo="Mercadería usada" valor={formatearPrecio(t.costo + t.faltantes)} detalle={t.ventas > 0 ? `${formatearPorcentaje((t.costo + t.faltantes) / t.ventas)} de las ventas` : "Vendida, perdida o sin cargo"} />
          <Dato
            titulo="Para no perder"
            valor={s.equilibrio == null ? "—" : formatearPrecio(s.equilibrio)}
            detalle={s.equilibrio == null ? "Faltan costos cargados" : `por semana. Se vendió ${formatearPrecio(t.ventas)}`}
          />
        </div>
      </div>

      {(t.sinCosto > 0 || s.fijosCargados === 0 || comprasSinUso > 0) && !s.cierre && (
        <ul className="space-y-2">
          {t.sinCosto > 0 && (
            <Aviso boton="Cargar costos" onClick={() => onIr("platos")}>
              <strong>La ganancia está inflada:</strong> se vendieron {formatearPrecio(t.sinCosto)} ({formatearPorcentaje(t.sinCosto / t.ventas)}) de productos que no tienen su costo cargado.
            </Aviso>
          )}
          {s.fijosCargados === 0 && (
            <Aviso boton="Cargar personal y fijos" onClick={() => onIr("gastos")}>
              Falta cargar lo que se paga de personal, alquiler, luz, gas e impuestos.
            </Aviso>
          )}
          {comprasSinUso > 0 && (
            <Aviso boton="Contar stock" onClick={() => onIr("stock")}>
              Hay {formatearPrecio(comprasSinUso)} en insumos que no están en ninguna receta ni contados: hasta que los cuentes, no se restan de la ganancia.
            </Aviso>
          )}
        </ul>
      )}

      <Pasos s={s} onIr={onIr} onCerrar={() => setCerrando(true)} />

      <section className="tarjeta p-4" aria-labelledby="resultado-semana">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="resultado-semana" className="text-sm font-semibold">
            De las ventas a la ganancia
          </h2>
          <button type="button" className="boton-secundario px-3 py-2 text-xs" onClick={exportar}>
            <IconoExcel className="size-4" /> Excel de la semana
          </button>
        </div>
        <label className="mt-3 block lg:hidden">
          <span className="etiqueta">Ver</span>
          <select className="campo" value={columna} onChange={(e) => setColumna(e.target.value)}>
            {COLUMNAS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.id === "total" ? "Todo el negocio" : c.nombre}
              </option>
            ))}
          </select>
        </label>
        <table className="cifras mt-2 w-full text-sm">
          <thead className="text-xs text-tinta-suave max-lg:sr-only">
            <tr>
              <th scope="col" className="py-2 text-left font-medium">
                Concepto
              </th>
              {COLUMNAS.map((c) => (
                <th key={c.id} scope="col" className={`py-2 pl-3 text-right font-medium ${c.id === columna ? "" : "max-lg:hidden"}`}>
                  {c.nombre}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {renglones.map((f) => (
              <tr key={f.clave} className={`border-t border-borde ${f.total ? "text-base font-bold" : ""}`}>
                <th scope="row" className={`py-2.5 pr-2 text-left ${f.total ? "font-bold" : "font-normal"}`}>
                  {f.nombre}
                  {f.ayuda && <span className="block text-xs font-normal text-tinta-suave">{f.ayuda}</span>}
                </th>
                {COLUMNAS.map((c) => {
                  const valor = deColumna(c.id)[f.clave];
                  return (
                    <td key={c.id} className={`py-2.5 pl-3 text-right whitespace-nowrap ${c.id === columna ? "" : "max-lg:hidden"} ${f.total && valor < 0 ? "text-rojo" : ""}`}>
                      {conSigno(valor, f.resta)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-tinta-suave">
          {s.generales > 0 && `El total incluye ${formatearPrecio(s.generales)} de gastos de todo el negocio, que no son de una sola parte. `}
          La plata que sale de la caja no es lo mismo que el costo: lo que se compró y quedó en stock todavía es del negocio.
        </p>
      </section>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Dato titulo="Cancha, ganancia por hora" valor={s.cancha.gananciaHora == null ? "—" : formatearPrecio(s.cancha.gananciaHora)} detalle={s.cancha.horas ? `${s.cancha.horas.toLocaleString("es-AR")} h en ${cantidad(s.cancha.turnos, "turno", "turnos")}` : "Sin turnos cobrados"} />
        <Dato titulo="Dado sin cargo" valor={formatearPrecio(s.bonificado.cortesias)} detalle="A precio de carta" />
        <Dato titulo="Descontado en promos" valor={formatearPrecio(s.bonificado.promos)} detalle="Contra el precio de lista" />
        <Dato titulo="Fiado en la semana" valor={formatearPrecio(s.fiado)} detalle="Cuenta como venta, todavía no entró" />
      </div>

      <section className="tarjeta p-4" aria-labelledby="ultimas-semanas">
        <h2 id="ultimas-semanas" className="text-sm font-semibold">
          Últimas semanas
        </h2>
        <ul className="cifras mt-1 divide-y divide-borde text-sm">
          {semanas.slice(primera).reverse().map((x) => (
            <li key={x.desde}>
              <button type="button" className={`grid w-full grid-cols-[1fr_auto] gap-x-3 py-2.5 text-left hover:bg-borde/30 sm:grid-cols-[1fr_9rem_9rem_4rem] ${x.desde === s.desde ? "font-semibold" : ""}`} onClick={() => onSemana(x.desde)} aria-current={x.desde === s.desde}>
                <span>
                  {textoSemana(x.desde)}
                  {x.cierre && <span className="ml-1.5 text-xs font-normal text-tinta-suave">cerrada</span>}
                </span>
                <span className={`text-right sm:order-3 ${x.total.resultado < 0 ? "text-rojo" : "text-emerald-800"}`}>{formatearPrecio(x.total.resultado)}</span>
                <span className="text-xs font-normal text-tinta-suave sm:order-2 sm:text-right sm:text-sm">Ventas {formatearPrecio(x.total.ventas)}</span>
                <span className="text-right text-xs font-normal text-tinta-suave sm:order-4 sm:text-sm">{x.total.margen == null ? "—" : formatearPorcentaje(x.total.margen)}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <Modal abierto={cerrando && !s.cierre} onCerrar={() => setCerrando(false)} titulo={`Cerrar la semana · ${textoSemana(s.desde)}`} ancho="max-w-md">
        <div className="space-y-4 text-sm">
          <p>Se guardan los números de esta semana. Después no cambian aunque suban los precios, y no se pueden cargar compras ni conteos con esas fechas.</p>
          {(s.contados.final < s.contados.total || t.sinCosto > 0 || s.fijosCargados === 0) && (
            <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950">
              Todavía falta:{" "}
              {[
                s.contados.final < s.contados.total && `contar ${s.contados.total - s.contados.final} productos del stock final`,
                t.sinCosto > 0 && "cargar el costo de algunos productos",
                s.fijosCargados === 0 && "cargar el personal y los costos fijos",
              ]
                .filter(Boolean)
                .join(", ")}
              . Podés cerrarla igual y reabrirla si hace falta.
            </p>
          )}
          <label className="block">
            <span className="etiqueta">Nota para acordarte (opcional)</span>
            <input className="campo" maxLength={300} placeholder="Ej.: llovió jueves y viernes" value={nota} onChange={(e) => setNota(e.target.value)} />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" className="boton-secundario" onClick={() => setCerrando(false)} disabled={procesando}>
              Cancelar
            </button>
            <button type="button" className="boton-primario" onClick={cerrarOReabrir} disabled={procesando}>
              {procesando ? "Cerrando…" : "Cerrar semana"}
            </button>
          </div>
        </div>
      </Modal>
      <Confirmar
        abierto={cerrando && Boolean(s.cierre)}
        titulo="Reabrir la semana"
        mensaje="Los números se vuelven a calcular con los precios y costos de hoy. Sirve para corregir algo; después cerrala de nuevo."
        textoConfirmar="Reabrir"
        peligro={false}
        procesando={procesando}
        onConfirmar={cerrarOReabrir}
        onCancelar={() => setCerrando(false)}
      />
    </section>
  );
}
