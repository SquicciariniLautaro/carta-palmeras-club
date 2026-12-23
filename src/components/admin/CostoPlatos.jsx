import { useCallback, useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { formatearPesos, formatearPorcentaje, formatearPrecio, normalizarTexto, precioFinal } from "../../lib/formato";
import { opcionesDe } from "../../lib/opciones";
import { MARGEN_OBJETIVO, costoLinea, costoPlato, costoReceta } from "../../lib/rentabilidad";
import { descargarExcel } from "../../lib/excel";
import { IconoBasura, IconoEditar, IconoExcel, IconoMas } from "../ui/Iconos";
import Cargando from "../ui/Cargando";
import Modal from "../ui/Modal";
import { UNIDADES, claveCosto } from "./costosUtils";
import { TURNOS, hoyInput, idsDeKiosco } from "./ventasUtils";

const AJUSTES = [
  { clave: "hora_cocina", nombre: "Hora de cocina", ayuda: "Lo que le pagás por hora a quien cocina" },
  { clave: "gas_hora", nombre: "Gas por hora", ayuda: "Gas del mes ÷ horas de cocina del mes" },
  { clave: "delivery_mediodia", nombre: "Delivery de día", ayuda: "Lo que le pagás al cadete por envío" },
  { clave: "delivery_noche", nombre: "Delivery de noche", ayuda: "Si le pagás por turno: pago ÷ envíos" },
  { clave: "margen_objetivo", nombre: "Margen buscado (%)", ayuda: `Sobre los ingredientes. Sin poner nada: ${MARGEN_OBJETIVO} %` },
];

// Una fila por plato, o una por variante (Simple, Doble…)
function filasDePlatos(comidas) {
  return [...comidas]
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"))
    .flatMap((c) => {
      const { variantes } = opcionesDe(c);
      const base = { comida: c, turno: c.turno ?? "noche" };
      if (variantes.length === 0) return [{ ...base, clave: claveCosto(c.id, ""), variante: "", nombre: c.nombre, precio: c.precio == null ? null : precioFinal(c) }];
      return variantes.map((v) => ({ ...base, clave: claveCosto(c.id, v.nombre), variante: v.nombre, nombre: `${c.nombre} · ${v.nombre}`, precio: v.precio }));
    });
}

function FormAjustes({ ajustes, onGuardado }) {
  const [v, setV] = useState(() => Object.fromEntries(AJUSTES.map((a) => [a.clave, ajustes[a.clave] ?? ""])));
  const [guardando, setGuardando] = useState(false);

  async function guardar(e) {
    e.preventDefault();
    const filas = AJUSTES.filter((a) => v[a.clave] !== "").map((a) => ({ clave: a.clave, valor: Number(v[a.clave]) }));
    if (filas.some((f) => !(f.valor >= 0))) return toast.error("Los valores no pueden ser negativos.");
    if (Number(v.margen_objetivo) > 95) return toast.error("El margen buscado puede ser hasta 95 %.");
    if (filas.length === 0) return toast.error("Completá al menos un valor.");
    setGuardando(true);
    const { error } = await supabase.from("costos_ajustes").upsert(filas);
    setGuardando(false);
    if (error) return toast.error(mensajeDeError(error, "No se pudieron guardar los valores."));
    toast.success("Valores guardados");
    onGuardado();
  }

  return (
    <form onSubmit={guardar} className="tarjeta p-4" noValidate>
      <h2 className="text-sm font-semibold">Valores para la cuenta</h2>
      <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
        {AJUSTES.map((a) => (
          <label key={a.clave} className="block">
            <span className="etiqueta">{a.nombre}</span>
            <input type="number" min="0" step="any" inputMode="decimal" className="campo cifras" value={v[a.clave]} onChange={(e) => setV((x) => ({ ...x, [a.clave]: e.target.value }))} />
            <span className="mt-1 block text-xs text-tinta-suave">{a.ayuda}</span>
          </label>
        ))}
      </div>
      <div className="mt-3 flex justify-end">
        <button type="submit" className="boton-secundario px-3 py-2 text-xs" disabled={guardando}>
          {guardando ? "Guardando…" : "Guardar valores"}
        </button>
      </div>
    </form>
  );
}

function Renglon({ nombre, valor, fuerte, tono = "" }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 py-1 ${fuerte ? "border-t border-borde pt-2 font-semibold" : ""}`}>
      <dt>{nombre}</dt>
      <dd className={`cifras whitespace-nowrap ${tono}`}>{valor}</dd>
    </div>
  );
}

function FormCosto({ fila, filas, insumos, recetas, costos, ajustes, onCerrar, onGuardado, onIr }) {
  const guardado = costos.get(fila.clave);
  const [lineas, setLineas] = useState(() => (recetas.get(fila.clave) ?? []).map((l) => ({ insumo_id: l.insumo_id, cantidad: String(Number(l.cantidad)) })));
  const [aMano, setAMano] = useState(guardado?.costo != null ? String(Number(guardado.costo)) : "");
  const [minutos, setMinutos] = useState(Number(guardado?.minutos) ? String(Number(guardado.minutos)) : "");
  const [guardando, setGuardando] = useState(false);
  const setLinea = (i, cambios) => setLineas((prev) => prev.map((l, j) => (j === i ? { ...l, ...cambios } : l)));

  const completas = lineas.filter((l) => l.insumo_id && Number(l.cantidad) > 0);
  const conReceta = completas.length > 0;
  const directo = conReceta ? costoReceta(completas, insumos) : aMano === "" ? null : Number(aMano);
  const c = costoPlato({ directo, minutos, precio: fila.precio, turno: fila.turno, ajustes });
  const conRecetaCargada = filas.filter((f) => f.clave !== fila.clave && recetas.has(f.clave));

  async function guardar(e) {
    e.preventDefault();
    const usadas = lineas.filter((l) => l.insumo_id || l.cantidad !== "");
    if (usadas.length !== completas.length) return toast.error("Elegí el insumo y la cantidad en cada línea.");
    if (new Set(completas.map((l) => l.insumo_id)).size !== completas.length) return toast.error("Hay un insumo repetido: juntalo en una sola línea.");
    if (!conReceta && aMano !== "" && !(Number(aMano) >= 0)) return toast.error("El costo no puede ser negativo.");
    if (!(Number(minutos || 0) >= 0)) return toast.error("Revisá los minutos.");
    setGuardando(true);
    const { error } = await supabase.rpc("guardar_costo_plato", {
      comida: fila.comida.id,
      variante: fila.variante,
      costo: aMano === "" ? null : Number(aMano),
      minutos: Number(minutos || 0),
      receta: completas.map((l) => ({ insumo_id: l.insumo_id, cantidad: Number(l.cantidad) })),
    });
    setGuardando(false);
    if (error) return toast.error(mensajeDeError(error, "No se pudo guardar el costo."));
    toast.success("Costo guardado");
    onGuardado();
  }

  return (
    <form onSubmit={guardar} className="grid gap-5 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]" noValidate>
      <div className="min-w-0 space-y-4">
        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Qué lleva</h3>
            {conRecetaCargada.length > 0 && (
              <select
                className="campo w-auto max-w-56 py-1.5 text-xs"
                value=""
                aria-label="Copiar la receta de otro plato"
                onChange={(e) => setLineas(recetas.get(e.target.value).map((l) => ({ insumo_id: l.insumo_id, cantidad: String(Number(l.cantidad)) })))}
              >
                <option value="">Copiar la receta de…</option>
                {conRecetaCargada.map((f) => (
                  <option key={f.clave} value={f.clave}>
                    {f.nombre}
                  </option>
                ))}
              </select>
            )}
          </div>
          {insumos.size === 0 ? (
            <p className="rounded-xl bg-fondo p-3 text-sm text-tinta-suave">
              Para armar la receta primero cargá los insumos con su precio.{" "}
              <button type="button" className="font-semibold text-brasa underline" onClick={() => onIr("insumos")}>
                Ir a Precios de insumos
              </button>
            </p>
          ) : (
            <>
              <ul className="space-y-2">
                {lineas.map((l, i) => {
                  const insumo = insumos.get(l.insumo_id);
                  return (
                    <li key={i} className="grid grid-cols-[minmax(0,1fr)_6.5rem_auto] items-center gap-2">
                      <div>
                        <select className="campo" value={l.insumo_id} onChange={(e) => setLinea(i, { insumo_id: e.target.value })} aria-label="Insumo">
                          <option value="">Elegí el insumo…</option>
                          {[...insumos.values()].map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.nombre}
                            </option>
                          ))}
                        </select>
                      </div>
                      <label className="relative block">
                        <span className="sr-only">Cantidad</span>
                        <input type="number" min="0" step="any" inputMode="decimal" className="campo cifras pr-9" value={l.cantidad} onChange={(e) => setLinea(i, { cantidad: e.target.value })} />
                        <span className="pointer-events-none absolute inset-y-0 right-3 grid place-items-center text-xs text-tinta-suave">{insumo ? UNIDADES[insumo.unidad].receta : ""}</span>
                      </label>
                      <button type="button" className="rounded p-2 text-tinta-suave hover:bg-borde hover:text-rojo" onClick={() => setLineas((prev) => prev.filter((_, j) => j !== i))} aria-label="Quitar insumo">
                        <IconoBasura className="size-4" />
                      </button>
                      {insumo && Number(l.cantidad) > 0 && (
                        <p className={`cifras col-span-3 -mt-1 pl-3 text-xs ${insumo.costo == null ? "font-semibold text-brasa" : "text-tinta-suave"}`}>
                          {insumo.costo == null ? "A este insumo le falta el precio" : `Sale ${formatearPesos(costoLinea(l, insumo))}`}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
              <button type="button" className="boton-secundario mt-2 px-3 py-2 text-xs" onClick={() => setLineas((prev) => [...prev, { insumo_id: "", cantidad: "" }])}>
                <IconoMas className="size-4" /> {lineas.length === 0 ? "Armar la receta" : "Otro insumo"}
              </button>
            </>
          )}
        </div>
        {lineas.length === 0 && (
          <label className="block">
            <span className="etiqueta">O poné el costo a ojo (hasta tener la receta)</span>
            <input type="number" min="0" step="any" inputMode="decimal" className="campo cifras sm:w-48" placeholder="$" value={aMano} onChange={(e) => setAMano(e.target.value)} />
          </label>
        )}
        <label className="block">
          <span className="etiqueta">Minutos de trabajo por porción</span>
          <input type="number" min="0" step="any" inputMode="decimal" className="campo cifras sm:w-48" value={minutos} onChange={(e) => setMinutos(e.target.value)} />
          <span className="mt-1 block text-xs text-tinta-suave">Si hacés una olla para 10, son los minutos de la olla dividido 10.</span>
        </label>
      </div>

      <div className="h-fit rounded-xl bg-fondo p-4 text-sm">
        <h3 className="font-semibold">Cuánto sale y cuánto deja</h3>
        {c.directo == null ? (
          <p className="mt-2 text-tinta-suave">{conReceta ? "Falta el precio de algún insumo de la receta." : "Cargá la receta o un costo a ojo para ver la cuenta."}</p>
        ) : (
          <dl className="mt-2">
            <Renglon nombre={conReceta ? "Ingredientes" : "Costo a ojo"} valor={formatearPesos(c.directo)} />
            <Renglon nombre="Mano de obra" valor={formatearPesos(c.trabajo)} />
            <Renglon nombre="Gas" valor={formatearPesos(c.gas)} />
            <Renglon nombre="Sale en el local" valor={formatearPesos(c.local)} fuerte />
            <Renglon nombre={`Delivery de ${fila.turno === "noche" ? "noche" : "día"}`} valor={formatearPesos(c.delivery)} />
            <Renglon nombre="Sale con delivery" valor={formatearPesos(c.conDelivery)} fuerte />
            {fila.precio != null && (
              <>
                <Renglon nombre="Lo vendés a" valor={formatearPesos(fila.precio)} fuerte />
                <Renglon nombre="Te deja en el local" valor={formatearPesos(c.gananciaLocal)} tono={c.gananciaLocal < 0 ? "text-rojo" : "text-emerald-800"} />
                <Renglon nombre="Te deja con delivery" valor={formatearPesos(c.gananciaDelivery)} tono={c.gananciaDelivery < 0 ? "text-rojo" : "text-emerald-800"} />
              </>
            )}
            <Renglon nombre={`Precio para un margen de ${formatearPorcentaje(c.objetivo)}`} valor={formatearPrecio(c.sugerido)} fuerte />
          </dl>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-borde pt-4 md:col-span-2">
        <button type="button" className="boton-secundario" onClick={onCerrar} disabled={guardando}>
          Cancelar
        </button>
        <button type="submit" className="boton-primario" disabled={guardando}>
          {guardando ? "Guardando…" : "Guardar costo"}
        </button>
      </div>
    </form>
  );
}

async function obtenerCostos() {
  const [insumos, recetas, costos, ajustes] = await Promise.all([
    supabase.from("insumos").select("*").order("nombre"),
    supabase.from("recetas").select("*").order("cantidad", { ascending: false }),
    supabase.from("comida_costos").select("*"),
    supabase.from("costos_ajustes").select("*"),
  ]);
  const error = [insumos, recetas, costos, ajustes].find((r) => r.error)?.error;
  if (error) throw error;
  const porPlato = new Map();
  for (const l of recetas.data) {
    const k = claveCosto(l.comida_id, l.variante);
    porPlato.set(k, [...(porPlato.get(k) ?? []), l]);
  }
  return {
    insumos: new Map(insumos.data.map((i) => [i.id, i])),
    recetas: porPlato,
    costos: new Map(costos.data.map((c) => [claveCosto(c.comida_id, c.variante), c])),
    ajustes: Object.fromEntries(ajustes.data.map((a) => [a.clave, Number(a.valor)])),
  };
}

// Cuánto sale hacer cada plato, en el local y con delivery, y cuánto deja
export default function CostoPlatos({ comidas, categorias, onIr }) {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState(null);
  const [vuelta, setVuelta] = useState(0);
  const [turno, setTurno] = useState("noche");
  const [busqueda, setBusqueda] = useState("");
  const [soloFaltan, setSoloFaltan] = useState(false);
  const [editando, setEditando] = useState(null);

  const recargar = useCallback(
    () =>
      obtenerCostos()
        .then((d) => {
          setDatos(d);
          setVuelta((n) => n + 1);
        })
        .catch(setError),
    []
  );
  useEffect(() => {
    recargar();
  }, [recargar]);

  const filas = useMemo(() => {
    if (!datos) return [];
    const kiosco = idsDeKiosco(categorias, comidas);
    return filasDePlatos(comidas.filter((c) => !kiosco.has(c.id))).map((f) => {
      const receta = datos.recetas.get(f.clave);
      const guardado = datos.costos.get(f.clave);
      const directo = receta ? costoReceta(receta, datos.insumos) : guardado?.costo == null ? null : Number(guardado.costo);
      return { ...f, conReceta: Boolean(receta), costo: costoPlato({ directo, minutos: guardado?.minutos, precio: f.precio, turno: f.turno, ajustes: datos.ajustes }) };
    });
  }, [datos, comidas, categorias]);

  const delTurno = filas.filter((f) => f.turno === turno);
  const faltan = delTurno.filter((f) => f.costo.directo == null).length;
  const buscado = normalizarTexto(busqueda);
  const visibles = delTurno.filter((f) => (!soloFaltan || f.costo.directo == null) && normalizarTexto(f.nombre).includes(buscado));

  function exportar() {
    descargarExcel(`costo-de-platos_${hoyInput()}`, [
      {
        nombre: "Costo de platos",
        titulo: "Costo y ganancia por plato",
        subtitulo: "Con los precios de insumos de hoy",
        columnas: [
          { titulo: "Plato", clave: "nombre", ancho: 36 },
          { titulo: "Turno", valor: (f) => TURNOS[f.turno].corto, ancho: 11 },
          { titulo: "Precio", clave: "precio", tipo: "moneda", ancho: 14 },
          { titulo: "Ingredientes", tipo: "moneda", ancho: 14, valor: (f) => f.costo.directo },
          { titulo: "Mano de obra", tipo: "moneda", ancho: 14, valor: (f) => (f.costo.directo == null ? null : f.costo.trabajo) },
          { titulo: "Gas", tipo: "moneda", ancho: 12, valor: (f) => (f.costo.directo == null ? null : f.costo.gas) },
          { titulo: "Costo en el local", tipo: "moneda", ancho: 16, valor: (f) => f.costo.local },
          { titulo: "Delivery", tipo: "moneda", ancho: 12, valor: (f) => (f.costo.directo == null ? null : f.costo.delivery) },
          { titulo: "Costo con delivery", tipo: "moneda", ancho: 16, valor: (f) => f.costo.conDelivery },
          { titulo: "Ganancia en el local", tipo: "moneda", ancho: 16, valor: (f) => f.costo.gananciaLocal },
          { titulo: "Ganancia con delivery", tipo: "moneda", ancho: 16, valor: (f) => f.costo.gananciaDelivery },
          { titulo: "Margen sobre ingredientes", tipo: "porcentaje", ancho: 14, valor: (f) => f.costo.margen },
        ],
        filas,
      },
    ]).catch(() => toast.error("No se pudo armar el Excel."));
  }

  if (error) return <p className="tarjeta p-6 text-center text-sm text-brasa">{mensajeDeError(error, "No se pudieron cargar los costos. Falta correr la actualización de la base o no hay conexión.")}</p>;
  if (!datos) return <Cargando texto="Cargando costos…" />;
  const plata = (v) => (v == null ? "—" : formatearPrecio(v));

  return (
    <section className="space-y-4">
      <FormAjustes key={vuelta} ajustes={datos.ajustes} onGuardado={recargar} />

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1 rounded-xl bg-borde/50 p-1" role="group" aria-label="Turno">
          {["noche", "mediodia"].map((t) => (
            <button key={t} type="button" aria-pressed={turno === t} onClick={() => setTurno(t)} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${turno === t ? "bg-papel text-tinta shadow-sm" : "text-tinta-suave"}`}>
              {TURNOS[t].corto}
            </button>
          ))}
        </div>
        <input type="search" className="campo w-auto flex-1 basis-40 py-2 sm:max-w-64" placeholder="Buscar plato" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} aria-label="Buscar plato" />
        {faltan > 0 && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-palmera" checked={soloFaltan} onChange={(e) => setSoloFaltan(e.target.checked)} />
            Solo los que faltan ({faltan} de {delTurno.length})
          </label>
        )}
        <button type="button" className="boton-secundario ml-auto px-3 py-2 text-xs" onClick={exportar}>
          <IconoExcel className="size-4" /> Excel
        </button>
      </div>

      {visibles.length === 0 ? (
        <p className="tarjeta p-8 text-center text-sm text-tinta-suave">No hay platos para mostrar.</p>
      ) : (
        <div className="tarjeta relative overflow-x-auto">
          <table className="cifras w-full min-w-[820px] text-sm">
            <thead className="text-xs text-tinta-suave">
              <tr className="border-b border-borde">
                <th className="px-3 py-2.5 text-left font-medium">Plato</th>
                <th className="px-3 py-2.5 text-right font-medium">Precio</th>
                <th className="px-3 py-2.5 text-right font-medium">Ingredientes</th>
                <th className="px-3 py-2.5 text-right font-medium">Sale en el local</th>
                <th className="px-3 py-2.5 text-right font-medium">Sale con delivery</th>
                <th className="px-3 py-2.5 text-right font-medium">Te deja (local)</th>
                <th className="px-3 py-2.5 text-right font-medium">Te deja (delivery)</th>
                <th className="px-3 py-2.5 text-right font-medium">Margen</th>
                <th className="px-3 py-2.5">
                  <span className="sr-only">Editar</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((f) => (
                <tr key={f.clave} className="border-b border-borde/60 last:border-0 hover:bg-borde/30">
                  <td className="px-3 py-2.5 font-medium">
                    {f.nombre}
                    {f.costo.directo != null && !f.conReceta && <span className="block text-xs font-normal text-tinta-suave">Costo a ojo</span>}
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">{f.precio == null ? <span className="text-xs text-brasa">Sin precio</span> : formatearPrecio(f.precio)}</td>
                  {f.costo.directo == null ? (
                    <td colSpan={6} className="px-3 py-2.5 text-xs font-semibold text-brasa">
                      {f.conReceta ? "A un insumo de la receta le falta el precio" : "Falta cargar el costo"}
                    </td>
                  ) : (
                    <>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">{plata(f.costo.directo)}</td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">{plata(f.costo.local)}</td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">{plata(f.costo.conDelivery)}</td>
                      <td className={`px-3 py-2.5 text-right font-semibold whitespace-nowrap ${f.costo.gananciaLocal < 0 ? "text-rojo" : ""}`}>{plata(f.costo.gananciaLocal)}</td>
                      <td className={`px-3 py-2.5 text-right font-semibold whitespace-nowrap ${f.costo.gananciaDelivery < 0 ? "text-rojo" : ""}`}>{plata(f.costo.gananciaDelivery)}</td>
                      <td className="px-3 py-2.5 text-right">
                        {f.costo.margen == null ? "—" : formatearPorcentaje(f.costo.margen)}
                        {f.costo.margen != null && f.costo.margen < f.costo.objetivo && <span className="block text-xs font-semibold whitespace-nowrap text-brasa">sugerido {formatearPrecio(f.costo.sugerido)}</span>}
                      </td>
                    </>
                  )}
                  <td className="px-3 py-2.5 text-right">
                    <button type="button" className="boton-secundario px-2.5 py-1.5" onClick={() => setEditando(f)} aria-label={`Costo de ${f.nombre}`}>
                      <IconoEditar className="size-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-tinta-suave">
        El margen es lo que queda del precio después de pagar los ingredientes. La mano de obra y el gas de esta tabla sirven para poner precios: en "Cuánto gano" se descuentan una sola vez, desde Costos fijos. Los extras (huevo, bacon…) no suman costo.
      </p>

      <Modal abierto={Boolean(editando)} onCerrar={() => setEditando(null)} titulo={editando?.nombre ?? ""} ancho="max-w-3xl">
        {editando && (
          <FormCosto
            key={editando.clave}
            fila={editando}
            filas={filas}
            {...datos}
            onIr={onIr}
            onCerrar={() => setEditando(null)}
            onGuardado={() => {
              setEditando(null);
              recargar();
            }}
          />
        )}
      </Modal>
    </section>
  );
}
