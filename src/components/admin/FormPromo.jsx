import { useMemo, useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { formatearPrecio, normalizarTexto } from "../../lib/formato";
import { opcionesDe } from "../../lib/opciones";
import { TIPOS_PROMO, precioListaDe } from "../../lib/promos";
import { IconoBasura, IconoBuscar } from "../ui/Iconos";
import Modal from "../ui/Modal";
import { hoyInput, lunesDe } from "./ventasUtils";
import { sumarDias } from "./canchaUtils";

const DIAS = [
  [1, "Lun"],
  [2, "Mar"],
  [3, "Mié"],
  [4, "Jue"],
  [5, "Vie"],
  [6, "Sáb"],
  [0, "Dom"],
];

const claveItem = (i) => `${i.comida_id}|${i.variante}`;

function inicial(promo) {
  const hoy = hoyInput();
  if (!promo) return { tipo: "precio", nombre: "", descripcion: "", precio: "", porcentaje: "", lleva: "2", paga: "1", desde: hoy, hasta: hoy, sinFin: false, dias: [], en_carta: true, activa: true, items: [] };
  return {
    ...promo,
    descripcion: promo.descripcion ?? "",
    precio: promo.precio == null ? "" : String(Number(promo.precio)),
    porcentaje: promo.porcentaje == null ? "" : String(Number(promo.porcentaje)),
    lleva: String(promo.lleva ?? 2),
    paga: String(promo.paga ?? 1),
    hasta: promo.hasta ?? promo.desde,
    sinFin: !promo.hasta,
    dias: promo.dias ?? [],
    items: promo.promo_items.map((i) => ({ comida_id: i.comida_id, variante: i.variante ?? "", cantidad: i.cantidad })),
  };
}

function Opcion({ activa, onClick, children, rol = "radio" }) {
  return (
    <button
      type="button"
      role={rol}
      aria-checked={activa}
      onClick={onClick}
      className={`min-h-11 rounded-xl border px-3 py-2 text-sm font-semibold ${activa ? "border-palmera bg-palmera/10 text-tinta" : "border-borde bg-papel text-tinta-suave hover:text-tinta"}`}
    >
      {children}
    </button>
  );
}

function Contenido({ promo, comidas, onCerrar, onGuardada }) {
  const [v, setV] = useState(() => inicial(promo));
  const [busqueda, setBusqueda] = useState("");
  const [guardando, setGuardando] = useState(false);
  const poner = (cambios) => setV((prev) => ({ ...prev, ...cambios }));
  const porId = useMemo(() => new Map(comidas.map((c) => [c.id, c])), [comidas]);
  const hoy = hoyInput();
  const domingo = sumarDias(lunesDe(hoy), 6);

  const elegidas = new Set(v.items.map((i) => i.comida_id));
  const texto = normalizarTexto(busqueda);
  const opciones = texto
    ? comidas.filter((c) => (v.tipo === "combo" || !elegidas.has(c.id)) && precioListaDe(c) != null && normalizarTexto(c.nombre).includes(texto)).slice(0, 12)
    : [];

  function agregar(comida) {
    // En un combo hay que saber qué tamaño lleva; en el resto vale para todos
    const { variantes } = opcionesDe(comida);
    const variante = v.tipo === "combo" ? (variantes[0]?.nombre ?? "") : "";
    const nuevo = { comida_id: comida.id, variante, cantidad: 1 };
    if (v.items.some((i) => claveItem(i) === claveItem(nuevo))) toast("Ese producto ya está: subile la cantidad.");
    else poner({ items: [...v.items, nuevo] });
    setBusqueda("");
  }
  const cambiarItem = (n, cambios) => poner({ items: v.items.map((i, x) => (x === n ? { ...i, ...cambios } : i)) });

  function cambiarTipo(tipo) {
    // El combo necesita la variante de cada producto; los demás arrancan con "todas"
    const items = v.items.map((i) => ({
      ...i,
      cantidad: 1,
      variante: tipo === "combo" ? i.variante || (opcionesDe(porId.get(i.comida_id)).variantes[0]?.nombre ?? "") : i.variante,
    }));
    poner({ tipo, items });
  }

  const deLista = v.items.map((i) => ({ ...i, comida: porId.get(i.comida_id), lista: precioListaDe(porId.get(i.comida_id) ?? {}, i.variante || null) ?? 0 }));
  const porSeparado = deLista.reduce((acc, i) => acc + i.lista * Number(i.cantidad), 0);

  // Cómo queda cada producto, para verlo antes de guardar
  function resultado(i) {
    if (v.tipo === "precio" && Number(v.precio) > 0) return Number(v.precio);
    if (v.tipo === "porcentaje" && Number(v.porcentaje) > 0) return Math.round(i.lista * (1 - Number(v.porcentaje) / 100));
    return null;
  }

  function revisar() {
    if (!v.nombre.trim()) return "Poné un nombre a la promo.";
    if (v.items.length === 0) return "Elegí al menos un producto.";
    if (v.tipo === "combo" && deLista.reduce((acc, i) => acc + Number(i.cantidad), 0) < 2) return "Un combo lleva al menos dos productos.";
    if ((v.tipo === "precio" || v.tipo === "combo") && !(Number(v.precio) > 0)) return "Poné el precio de la promo.";
    if (v.tipo === "combo" && Number(v.precio) >= porSeparado) return `El combo tiene que salir menos que por separado (${formatearPrecio(porSeparado)}).`;
    if (v.tipo === "precio") {
      const mayor = deLista.find((i) => i.lista <= Number(v.precio));
      if (mayor) return `${mayor.comida?.nombre} ya sale ${formatearPrecio(mayor.lista)}: el precio de la promo tiene que ser menor.`;
    }
    if (v.tipo === "porcentaje" && !(Number(v.porcentaje) > 0 && Number(v.porcentaje) < 100)) return "El descuento va de 1 a 99 %.";
    if (v.tipo === "nxm" && !(Number.isInteger(Number(v.lleva)) && Number.isInteger(Number(v.paga)) && Number(v.paga) >= 1 && Number(v.lleva) > Number(v.paga))) return "Tienen que llevar más unidades de las que pagan (ej.: llevan 2 y pagan 1).";
    if (!v.desde || (!v.sinFin && !v.hasta)) return "Poné desde y hasta qué día dura.";
    if (!v.sinFin && v.hasta < v.desde) return "La fecha de fin es anterior a la de inicio.";
    return null;
  }

  async function guardar(e) {
    e.preventDefault();
    const problema = revisar();
    if (problema) return toast.error(problema);
    setGuardando(true);
    const { error } = await supabase.rpc("guardar_promo", {
      promo: {
        id: promo?.id ?? null,
        nombre: v.nombre.trim(),
        descripcion: v.descripcion.trim() || null,
        tipo: v.tipo,
        precio: v.tipo === "precio" || v.tipo === "combo" ? Number(v.precio) : null,
        porcentaje: v.tipo === "porcentaje" ? Number(v.porcentaje) : null,
        lleva: v.tipo === "nxm" ? Number(v.lleva) : null,
        paga: v.tipo === "nxm" ? Number(v.paga) : null,
        desde: v.desde,
        hasta: v.sinFin ? null : v.hasta,
        dias: v.dias.length && v.dias.length < 7 ? v.dias : null,
        en_carta: v.en_carta,
        activa: v.activa,
        items: v.items.map((i) => ({ comida_id: i.comida_id, variante: i.variante || "", cantidad: Number(i.cantidad) || 1 })),
      },
    });
    setGuardando(false);
    if (error) return toast.error(mensajeDeError(error, "No se pudo guardar la promo."));
    toast.success(promo ? "Promo actualizada" : `Promo "${v.nombre.trim()}" creada`);
    onGuardada();
  }

  return (
    <form onSubmit={guardar} className="space-y-5" noValidate>
      <fieldset>
        <legend className="etiqueta">Qué tipo de promo es</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup">
          {Object.entries(TIPOS_PROMO).map(([id, t]) => (
            <Opcion key={id} activa={v.tipo === id} onClick={() => cambiarTipo(id)}>
              {t.nombre}
            </Opcion>
          ))}
        </div>
        <p className="mt-1.5 text-xs text-tinta-suave">{TIPOS_PROMO[v.tipo].ayuda}</p>
      </fieldset>

      <label className="block">
        <span className="etiqueta">Nombre de la promo *</span>
        <input className="campo" maxLength={80} placeholder="Ej.: Jueves de burguer" value={v.nombre} onChange={(e) => poner({ nombre: e.target.value })} />
      </label>

      <div>
        <span className="etiqueta">Productos *</span>
        <label className="relative block">
          <span className="sr-only">Buscar producto para la promo</span>
          <IconoBuscar className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-tinta-suave" />
          <input type="search" className="campo pl-9" placeholder="Buscar y tocar para agregar…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
        </label>
        {texto && (
          <ul className="mt-1 max-h-48 divide-y divide-borde overflow-y-auto rounded-xl border border-borde">
            {opciones.map((c) => (
              <li key={c.id}>
                <button type="button" className="flex w-full justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-borde/50" onClick={() => agregar(c)}>
                  <span>{c.nombre}</span>
                  <span className="cifras text-tinta-suave">{formatearPrecio(precioListaDe(c))}</span>
                </button>
              </li>
            ))}
            {opciones.length === 0 && <li className="p-3 text-center text-sm text-tinta-suave">No hay productos con ese nombre.</li>}
          </ul>
        )}
        {deLista.length > 0 && (
          <ul className="mt-2 divide-y divide-borde rounded-xl bg-fondo px-3">
            {deLista.map((i, n) => {
              const variantes = i.comida ? opcionesDe(i.comida).variantes : [];
              const queda = resultado(i);
              return (
                <li key={`${claveItem(i)}-${n}`} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <span className="min-w-32 flex-1 font-medium">
                    {i.comida?.nombre ?? "Producto borrado"}
                    <span className="cifras block text-xs font-normal text-tinta-suave">
                      {queda == null ? formatearPrecio(i.lista) : (
                        <>
                          <s>{formatearPrecio(i.lista)}</s> <strong className="text-brasa">{formatearPrecio(queda)}</strong>
                        </>
                      )}
                    </span>
                  </span>
                  {variantes.length > 0 && (
                    <select className="campo w-auto py-2" value={i.variante} onChange={(e) => cambiarItem(n, { variante: e.target.value })} aria-label={`Tamaño de ${i.comida.nombre}`}>
                      {v.tipo !== "combo" && <option value="">Todos los tamaños</option>}
                      {variantes.map((x) => (
                        <option key={x.nombre} value={x.nombre}>
                          {x.nombre}
                        </option>
                      ))}
                    </select>
                  )}
                  {v.tipo === "combo" && (
                    <input type="number" min="1" max="20" inputMode="numeric" className="campo cifras w-20 py-2" value={i.cantidad} onChange={(e) => cambiarItem(n, { cantidad: e.target.value })} aria-label={`Cantidad de ${i.comida?.nombre}`} />
                  )}
                  <button type="button" className="rounded p-2 text-tinta-suave hover:bg-borde hover:text-rojo" onClick={() => poner({ items: v.items.filter((_, x) => x !== n) })} aria-label={`Quitar ${i.comida?.nombre}`}>
                    <IconoBasura className="size-4" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {(v.tipo === "precio" || v.tipo === "combo") && (
        <label className="block sm:w-64">
          <span className="etiqueta">{v.tipo === "combo" ? "Precio del combo ($) *" : "Precio en promo ($) *"}</span>
          <input type="number" min="1" step="any" inputMode="decimal" className="campo cifras" value={v.precio} onChange={(e) => poner({ precio: e.target.value })} />
          {v.tipo === "combo" && porSeparado > 0 && (
            <span className="cifras mt-1 block text-xs text-tinta-suave">
              Por separado sale {formatearPrecio(porSeparado)}
              {Number(v.precio) > 0 && Number(v.precio) < porSeparado && `: el cliente ahorra ${formatearPrecio(porSeparado - Number(v.precio))}`}
            </span>
          )}
        </label>
      )}
      {v.tipo === "porcentaje" && (
        <label className="block sm:w-64">
          <span className="etiqueta">Descuento (%) *</span>
          <input type="number" min="1" max="99" step="any" inputMode="decimal" className="campo cifras" value={v.porcentaje} onChange={(e) => poner({ porcentaje: e.target.value })} />
        </label>
      )}
      {v.tipo === "nxm" && (
        <div className="grid grid-cols-2 gap-3 sm:w-80">
          <label>
            <span className="etiqueta">Llevan *</span>
            <input type="number" min="2" inputMode="numeric" className="campo cifras" value={v.lleva} onChange={(e) => poner({ lleva: e.target.value })} />
          </label>
          <label>
            <span className="etiqueta">Pagan *</span>
            <input type="number" min="1" inputMode="numeric" className="campo cifras" value={v.paga} onChange={(e) => poner({ paga: e.target.value })} />
          </label>
        </div>
      )}

      <fieldset className="space-y-2">
        <legend className="etiqueta">Cuánto dura</legend>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Duración">
          <Opcion activa={!v.sinFin && v.desde === hoy && v.hasta === hoy} onClick={() => poner({ desde: hoy, hasta: hoy, sinFin: false })}>
            Solo hoy
          </Opcion>
          <Opcion activa={!v.sinFin && v.desde === hoy && v.hasta === domingo && hoy !== domingo} onClick={() => poner({ desde: hoy, hasta: domingo, sinFin: false })}>
            Hasta el domingo
          </Opcion>
          <Opcion activa={v.sinFin} onClick={() => poner({ sinFin: !v.sinFin })}>
            Sin fecha de fin
          </Opcion>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label>
            <span className="etiqueta">Desde</span>
            <input type="date" className="campo" value={v.desde} onChange={(e) => poner({ desde: e.target.value })} />
          </label>
          {!v.sinFin && (
            <label>
              <span className="etiqueta">Hasta (incluido)</span>
              <input type="date" className="campo" min={v.desde} value={v.hasta} onChange={(e) => poner({ hasta: e.target.value })} />
            </label>
          )}
        </div>
        <p className="etiqueta !mb-0">Días de la semana (si no marcás ninguno, vale todos)</p>
        <div className="flex flex-wrap gap-1.5">
          {DIAS.map(([d, nombre]) => (
            <Opcion key={d} rol="checkbox" activa={v.dias.includes(d)} onClick={() => poner({ dias: v.dias.includes(d) ? v.dias.filter((x) => x !== d) : [...v.dias, d] })}>
              {nombre}
            </Opcion>
          ))}
        </div>
        <p className="text-xs text-tinta-suave">El día va de 6 de la mañana a 6 de la mañana: la promo del viernes sigue a la madrugada.</p>
      </fieldset>

      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5 size-4 accent-palmera" checked={v.en_carta} onChange={(e) => poner({ en_carta: e.target.checked })} />
        <span>
          Mostrarla en la carta online
          <span className="block text-xs text-tinta-suave">Si no la marcás, vale solo para lo que se vende en caja.</span>
        </span>
      </label>
      {v.en_carta && (
        <label className="block">
          <span className="etiqueta">Descripción para los clientes (opcional)</span>
          <input className="campo" maxLength={200} value={v.descripcion} onChange={(e) => poner({ descripcion: e.target.value })} />
        </label>
      )}

      <div className="flex justify-end gap-2 border-t border-borde pt-4">
        <button type="button" className="boton-secundario" onClick={onCerrar} disabled={guardando}>
          Cancelar
        </button>
        <button type="submit" className="boton-primario" disabled={guardando}>
          {guardando ? "Guardando…" : promo ? "Guardar cambios" : "Crear promo"}
        </button>
      </div>
    </form>
  );
}

export default function FormPromo({ abierta, promo, comidas, onCerrar, onGuardada }) {
  return (
    <Modal abierto={abierta} onCerrar={onCerrar} titulo={promo ? "Editar promo" : "Nueva promo"} ancho="max-w-2xl">
      {abierta && <Contenido promo={promo} comidas={comidas} onCerrar={onCerrar} onGuardada={onGuardada} />}
    </Modal>
  );
}
