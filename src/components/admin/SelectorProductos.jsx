import { useMemo, useState } from "react";
import { formatearPrecio, normalizarTexto } from "../../lib/formato";
import { claveLinea } from "../../hooks/useLineasVenta";
import { IconoBasura, IconoBuscar, IconoEtiqueta } from "../ui/Iconos";
import ControlCantidad from "../catalogo/ControlCantidad";
import { stockDe } from "./ventasUtils";

const MAX_BOTONES = 60;

function Precio({ entrada }) {
  return (
    <span className="cifras text-xs text-tinta-suave">
      {entrada.precioLista != null && <s className="mr-1 opacity-70">{formatearPrecio(entrada.precioLista)}</s>}
      <span className={entrada.promo ? "font-semibold text-brasa" : ""}>{formatearPrecio(entrada.precio)}</span>
    </span>
  );
}

// Para elegir qué se vende: categorías con botones, buscador y la lista de lo elegido.
// v: lo que devuelve useLineasVenta
export default function SelectorProductos({ v, permiteSinCargo = false, soloSinCargo = false }) {
  const { entradas, kiosco, menuHoy, categorias, sinCargo, sumar } = v;
  const [busqueda, setBusqueda] = useState("");
  const [elegido, setElegido] = useState(null);

  // Grupos de botones: promos, menú de hoy, y las categorías (primero la heladera)
  const grupos = useMemo(() => {
    const lista = [];
    const agregar = (id, nombre, filtro) => {
      const items = entradas.filter(filtro);
      if (items.length) lista.push({ id, nombre, items });
    };
    if (!soloSinCargo) agregar("promos", "Promos", (e) => e.promo);
    agregar("menu", "Menú de hoy", (e) => !e.grupo && menuHoy.includes(e.comida.id));
    const orden = [...categorias].sort((a, b) => Number(b.controla_stock) - Number(a.controla_stock) || a.orden - b.orden);
    for (const c of orden) agregar(c.id, c.nombre, (e) => !e.grupo && e.comida.categoria_id === c.id && e.comida.activo);
    return lista;
  }, [entradas, menuHoy, categorias, soloSinCargo]);
  const grupo = grupos.find((g) => g.id === elegido) ?? grupos[0];

  const encontradas = useMemo(() => {
    const texto = normalizarTexto(busqueda);
    return texto ? entradas.filter((e) => !(soloSinCargo && e.grupo) && normalizarTexto(e.nombre).includes(texto)) : null;
  }, [entradas, busqueda, soloSinCargo]);
  const botones = (encontradas ?? grupo?.items ?? []).slice(0, MAX_BOTONES);

  return (
    <div className="space-y-3">
      <label className="relative block">
        <span className="sr-only">Buscar producto</span>
        <IconoBuscar className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-tinta-suave" />
        <input type="search" className="campo pl-9" placeholder="Buscar comida, bebida o promo…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
      </label>

      {!encontradas && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Categorías">
          {grupos.map((g) => (
            <button
              key={g.id}
              type="button"
              aria-pressed={grupo?.id === g.id}
              onClick={() => setElegido(g.id)}
              className={`rounded-full px-3 py-2 text-xs font-semibold ${grupo?.id === g.id ? "bg-tinta text-fondo" : "bg-fondo text-tinta-suave hover:text-tinta"}`}
            >
              {g.nombre}
            </button>
          ))}
        </div>
      )}

      {permiteSinCargo && (
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-fondo p-1" role="radiogroup" aria-label="Lo que tocás entra">
          {[
            [false, "Se cobra"],
            [true, "Sin cargo"],
          ].map(([valor, texto]) => (
            <button
              key={texto}
              type="button"
              role="radio"
              aria-checked={sinCargo === valor}
              onClick={() => v.setSinCargo(valor)}
              className={`rounded-lg px-3 py-2 text-xs font-semibold ${sinCargo !== valor ? "text-tinta-suave" : valor ? "bg-sincargo text-white shadow-sm" : "bg-papel text-tinta shadow-sm"}`}
            >
              {texto}
            </button>
          ))}
        </div>
      )}

      {botones.length > 0 ? (
        <div className="grid max-h-64 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
          {botones.map((e) => {
            const stock = e.comida ? stockDe(e.comida, kiosco) : null;
            return (
              <button
                key={e.valor}
                type="button"
                onClick={() => sumar(e.valor)}
                className={`rounded-xl border bg-papel px-3 py-2.5 text-left text-sm ${sinCargo && !e.grupo ? "border-sincargo/30 hover:bg-sincargo-suave" : "border-borde hover:border-palmera hover:bg-palmera/5"}`}
              >
                <span className="block font-semibold leading-tight">{e.nombre}</span>
                {e.grupo && <span className="block text-xs text-tinta-suave">{e.detalle}</span>}
                <Precio entrada={e} />
                {stock != null && <span className={`cifras text-xs ${stock > 0 ? "text-tinta-suave" : "font-semibold text-brasa"}`}> · quedan {stock}</span>}
                {e.comida && !e.comida.activo && <span className="text-xs text-brasa"> · no disponible</span>}
              </button>
            );
          })}
        </div>
      ) : (
        <p className="rounded-xl bg-fondo p-4 text-center text-sm text-tinta-suave">{encontradas ? "No hay productos con ese nombre." : "Todavía no hay productos cargados."}</p>
      )}

      {v.lineas.length === 0 ? (
        <p className="rounded-xl bg-fondo p-4 text-center text-sm text-tinta-suave">Tocá un producto para agregarlo.</p>
      ) : (
        <ul className="divide-y divide-borde rounded-xl bg-fondo px-3" aria-label="Lo elegido">
          {v.lineas.map((l) => (
            <li key={claveLinea(l)} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span className="min-w-40 flex-1">
                {l.entrada.nombre}
                {l.regalo && <span className="ml-1.5 rounded-full bg-sincargo-suave px-1.5 py-0.5 text-xs font-semibold text-sincargo">Sin cargo</span>}
                {l.entrada.promo && !l.regalo && (
                  <span className="ml-1.5 inline-flex items-center gap-1 rounded-full bg-brasa/10 px-1.5 py-0.5 text-xs font-semibold text-brasa">
                    <IconoEtiqueta className="size-3" /> {l.entrada.grupo ? "Promo" : l.entrada.promo.nombre}
                  </span>
                )}
                {l.entrada.grupo && <span className="block text-xs text-tinta-suave">{l.entrada.detalle}</span>}
                <span className="cifras block text-xs text-tinta-suave">
                  {l.regalo ? `Vale ${formatearPrecio(l.entrada.precioLista ?? l.entrada.precio)} · no se cobra` : `${formatearPrecio(l.entrada.precio)} c/u`}
                </span>
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-28">
                  <ControlCantidad cantidad={l.cantidad} onSumar={() => sumar(l.valor, l.regalo)} onRestar={() => sumar(l.valor, l.regalo, -1)} nombre={l.entrada.nombre} chico />
                </span>
                <span className="cifras w-20 text-right font-semibold">{formatearPrecio(l.regalo ? 0 : l.entrada.precio * l.cantidad)}</span>
                {permiteSinCargo && !l.entrada.grupo && (
                  <button
                    type="button"
                    className={`rounded-lg border px-2 py-1.5 text-xs font-semibold ${l.regalo ? "border-sincargo text-sincargo" : "border-borde text-tinta-suave hover:text-tinta"}`}
                    onClick={() => v.alternarSinCargo(l)}
                    aria-label={l.regalo ? `Cobrar ${l.entrada.nombre}` : `Dejar ${l.entrada.nombre} sin cargo`}
                  >
                    {l.regalo ? "Cobrar" : "Sin cargo"}
                  </button>
                )}
                <button type="button" className="rounded p-2 text-tinta-suave hover:bg-borde hover:text-rojo" onClick={() => v.quitar(l)} aria-label={`Quitar ${l.entrada.nombre}`}>
                  <IconoBasura className="size-4" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      {v.sinStock.length > 0 && (
        <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          Según el sistema no alcanza el stock de {v.sinStock.map(({ comida }) => `${comida.nombre} (quedan ${stockDe(comida, kiosco)})`).join(", ")}. Se anota
          igual y queda en negativo: si llegó mercadería, cargala en Ventas.
        </p>
      )}
    </div>
  );
}
