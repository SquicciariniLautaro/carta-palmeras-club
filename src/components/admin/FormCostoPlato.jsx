import { useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { formatearPesos, formatearPorcentaje, formatearPrecio, tienePromo } from "../../lib/formato";
import { analizarPrecio, costoLinea, costoReceta } from "../../lib/rentabilidad";
import { IconoBasura, IconoMas } from "../ui/Iconos";
import Consejo from "./Consejo";
import { cambiarPrecio } from "./costosDatos";
import { UNIDADES } from "./costosUtils";

function Renglon({ nombre, detalle, valor, fuerte, tono = "" }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 py-1.5 ${fuerte ? "border-t border-borde font-semibold" : ""}`}>
      <dt>
        {nombre}
        {detalle && <span className="block text-xs font-normal text-tinta-suave">{detalle}</span>}
      </dt>
      <dd className={`cifras whitespace-nowrap ${tono}`}>{valor}</dd>
    </div>
  );
}

// Lo que lleva un plato (en gramos, ml o unidades), lo que cuesta y su precio
export default function FormCostoPlato({ fila, filas, insumos, recetas, costos, reparto, objetivo, onCerrar, onGuardado, onInsumos }) {
  const guardado = costos.get(fila.clave);
  const kiosco = fila.grupo === "kiosco";
  const [lineas, setLineas] = useState(() => (recetas.get(fila.clave) ?? []).map((l) => ({ insumo_id: l.insumo_id, cantidad: String(Number(l.cantidad)) })));
  const [aMano, setAMano] = useState(guardado?.costo != null ? String(Number(guardado.costo)) : "");
  const [precio, setPrecio] = useState(fila.precio == null ? "" : String(fila.precio));
  const [guardando, setGuardando] = useState(false);
  const setLinea = (i, cambios) => setLineas((prev) => prev.map((l, j) => (j === i ? { ...l, ...cambios } : l)));

  const completas = lineas.filter((l) => l.insumo_id && Number(l.cantidad) > 0);
  const conReceta = completas.length > 0;
  const directo = conReceta ? costoReceta(completas, insumos) : aMano === "" ? null : Number(aMano);
  const c = analizarPrecio({ directo, reparto, precio: precio === "" ? null : Number(precio), objetivo });
  const otrasRecetas = filas.filter((f) => f.clave !== fila.clave && recetas.has(f.clave));
  const elegibles = [...insumos.values()].filter((x) => x.activo || lineas.some((l) => l.insumo_id === x.id));
  // El precio rebajado a mano (de la carta) se cambia en Ventas
  const conRebaja = !fila.variante && tienePromo(fila.comida);
  const cambiaPrecio = !conRebaja && precio !== "" && Number(precio) !== fila.precio;

  async function guardar(e) {
    e.preventDefault();
    const usadas = lineas.filter((l) => l.insumo_id || l.cantidad !== "");
    if (usadas.length !== completas.length) return toast.error("Elegí el insumo y la cantidad en cada línea.");
    if (new Set(completas.map((l) => l.insumo_id)).size !== completas.length) return toast.error("Hay un insumo repetido: juntalo en una sola línea.");
    if (!conReceta && aMano !== "" && !(Number(aMano) >= 0)) return toast.error("El costo no puede ser negativo.");
    if (precio !== "" && !(Number(precio) > 0)) return toast.error("El precio tiene que ser mayor a 0.");
    setGuardando(true);
    let { error } = await supabase.rpc("guardar_costo_plato", {
      comida: fila.comida.id,
      variante: fila.variante,
      costo: aMano === "" ? null : Number(aMano),
      minutos: Number(guardado?.minutos ?? 0),
      receta: completas.map((l) => ({ insumo_id: l.insumo_id, cantidad: Number(l.cantidad) })),
    });
    if (!error && cambiaPrecio) ({ error } = await cambiarPrecio(fila, Number(precio)));
    setGuardando(false);
    if (error) return toast.error(mensajeDeError(error, "No se pudo guardar."));
    toast.success(cambiaPrecio ? `Costo guardado. ${fila.nombre} pasa a ${formatearPrecio(Number(precio))}` : "Costo guardado");
    onGuardado(cambiaPrecio);
  }

  return (
    <form onSubmit={guardar} className="grid gap-5 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]" noValidate>
      <div className="min-w-0 space-y-4">
        {kiosco ? (
          <label className="block">
            <span className="etiqueta">Cuánto cuesta cada uno ($)</span>
            <input type="number" min="0" step="any" inputMode="decimal" className="campo cifras" value={aMano} onChange={(e) => setAMano(e.target.value)} />
            <span className="mt-1 block text-xs text-tinta-suave">Se actualiza solo cada vez que cargás una compra con su precio.</span>
          </label>
        ) : (
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Qué lleva cada porción</h3>
              {otrasRecetas.length > 0 && insumos.size > 0 && (
                <select
                  className="campo w-auto max-w-56 text-xs"
                  value=""
                  aria-label="Copiar la receta de otro plato"
                  onChange={(e) => setLineas(recetas.get(e.target.value).map((l) => ({ insumo_id: l.insumo_id, cantidad: String(Number(l.cantidad)) })))}
                >
                  <option value="">Copiar la receta de…</option>
                  {otrasRecetas.map((f) => (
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
                <button type="button" className="font-semibold text-brasa underline" onClick={onInsumos}>
                  Ir a Insumos
                </button>
              </p>
            ) : (
              <>
                <ul className="space-y-2">
                  {lineas.map((l, i) => {
                    const insumo = insumos.get(l.insumo_id);
                    return (
                      <li key={i} className="grid grid-cols-[minmax(0,1fr)_6.5rem_auto] items-center gap-2">
                        <select className="campo" value={l.insumo_id} onChange={(e) => setLinea(i, { insumo_id: e.target.value })} aria-label="Insumo">
                          <option value="">Elegí el insumo…</option>
                          {elegibles.map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.nombre}
                            </option>
                          ))}
                        </select>
                        <label className="relative block">
                          <span className="sr-only">Cantidad{insumo && ` de ${insumo.nombre}`}</span>
                          <input type="number" min="0" step="any" inputMode="decimal" className="campo cifras pr-9" value={l.cantidad} onChange={(e) => setLinea(i, { cantidad: e.target.value })} />
                          <span className="pointer-events-none absolute inset-y-0 right-3 grid place-items-center text-xs text-tinta-suave">{insumo ? UNIDADES[insumo.unidad].receta : ""}</span>
                        </label>
                        <button type="button" className="grid size-11 place-items-center rounded-lg text-tinta-suave hover:bg-borde hover:text-rojo" onClick={() => setLineas((prev) => prev.filter((_, j) => j !== i))} aria-label="Quitar insumo">
                          <IconoBasura className="size-4" />
                        </button>
                        {insumo && Number(l.cantidad) > 0 && (
                          <p className={`cifras col-span-3 -mt-1 pl-3 text-xs ${insumo.costo == null ? "font-semibold text-brasa" : "text-tinta-suave"}`}>
                            {insumo.costo == null ? "A este insumo le falta el precio" : `Cuesta ${formatearPesos(costoLinea(l, insumo))}`}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <button type="button" className="boton-secundario mt-2 min-h-11 px-3 text-xs" onClick={() => setLineas((prev) => [...prev, { insumo_id: "", cantidad: "" }])}>
                  <IconoMas className="size-4" /> {lineas.length === 0 ? "Armar la receta" : "Otro insumo"}
                </button>
                <p className="mt-2 text-xs text-tinta-suave">Incluí también la caja, la bolsa y las servilletas.</p>
              </>
            )}
          </div>
        )}
        {!kiosco && lineas.length === 0 && (
          <label className="block">
            <span className="etiqueta">O poné un costo aproximado, hasta tener la receta ($)</span>
            <input type="number" min="0" step="any" inputMode="decimal" className="campo cifras sm:w-48" value={aMano} onChange={(e) => setAMano(e.target.value)} />
          </label>
        )}
        <div className="border-t border-borde pt-4">
          <label className="block">
            <span className="etiqueta">Precio de venta ($)</span>
            <span className="flex flex-wrap gap-2">
              <input type="number" min="0" step="any" inputMode="decimal" className="campo cifras w-40" value={precio} onChange={(e) => setPrecio(e.target.value)} disabled={conRebaja} />
              {!conRebaja && c.directo != null && c.sugerido !== Number(precio) && (
                <button type="button" className="boton-secundario min-h-11 px-3 text-xs" onClick={() => setPrecio(String(c.sugerido))}>
                  Usar el sugerido: {formatearPrecio(c.sugerido)}
                </button>
              )}
            </span>
          </label>
          <p className="mt-1 text-xs text-tinta-suave">
            {conRebaja ? "Tiene un precio rebajado en la carta: cambialo desde Ventas, en Comidas de la carta." : cambiaPrecio ? `Al guardar cambia en la caja y en la carta. Hoy está a ${fila.precio == null ? "sin precio" : formatearPrecio(fila.precio)}.` : "Si lo cambiás acá, cambia en la caja y en la carta."}
          </p>
        </div>
      </div>

      <div className="h-fit rounded-xl bg-fondo p-4 text-sm">
        <h3 className="font-semibold">La cuenta de cada uno</h3>
        {c.directo == null ? (
          <p className="mt-2 text-tinta-suave">{conReceta ? "Falta el precio de algún insumo de la receta." : "Cargá lo que cuesta para ver la cuenta."}</p>
        ) : (
          <>
            <dl className="mt-1">
              <Renglon nombre={kiosco ? "Costo de compra" : conReceta ? "Ingredientes" : "Costo aproximado"} valor={formatearPesos(c.directo)} />
              <Renglon nombre="Personal" detalle="Lo que se paga por semana ÷ lo que se vende" valor={formatearPesos(c.personal)} />
              <Renglon nombre="Alquiler, servicios y demás" detalle="Repartido igual que el personal" valor={formatearPesos(c.otros)} />
              <Renglon nombre="Cuesta en total" valor={formatearPesos(c.total)} fuerte />
              {c.ganancia != null && (
                <>
                  <Renglon nombre="Se vende a" valor={formatearPesos(Number(precio))} />
                  <Renglon
                    nombre={c.pierde ? "Se pierde" : "Queda limpio"}
                    detalle={`${formatearPorcentaje(Math.abs(c.margen))} del precio`}
                    valor={formatearPesos(Math.abs(c.ganancia))}
                    fuerte
                    tono={c.pierde ? "text-rojo" : "text-emerald-800"}
                  />
                </>
              )}
              <Renglon nombre="Precio sugerido" detalle={`Para que quede limpio el ${objetivo} %`} valor={formatearPrecio(c.sugerido)} fuerte />
            </dl>
            <div className="mt-3">
              <Consejo analisis={c} />
            </div>
          </>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-borde pt-4 md:col-span-2">
        <button type="button" className="boton-secundario" onClick={onCerrar} disabled={guardando}>
          Cancelar
        </button>
        <button type="submit" className="boton-primario" disabled={guardando}>
          {guardando ? "Guardando…" : cambiaPrecio ? "Guardar costo y precio" : "Guardar"}
        </button>
      </div>
    </form>
  );
}
