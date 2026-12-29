import { useMemo, useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { cantidad, normalizarTexto } from "../../lib/formato";
import { IconoBuscar } from "../ui/Iconos";
import { UNIDADES, cantidadConUnidad, diaCorto, nombreGrupo } from "./costosUtils";

const vacios = (lineas, campo) => Object.fromEntries(lineas.map((l) => [l.clave, l[campo] == null ? "" : String(Number(l[campo]))]));

// Planilla para contar: se escribe lo que hay de cada cosa. Se puede guardar por
// partes; lo que queda vacío sigue sin contar.
//   fecha: lunes del conteo · momento: "inicial" | "final"
export default function ContarStock({ fecha, momento, lineas, onCerrar, onGuardado }) {
  const campo = momento === "inicial" ? "contado_inicial" : "contado_final";
  const originales = useMemo(() => vacios(lineas, campo), [lineas, campo]);
  const [valores, setValores] = useState(originales);
  const [busqueda, setBusqueda] = useState("");
  const [soloFaltan, setSoloFaltan] = useState(false);
  const [guardando, setGuardando] = useState(false);

  const cambiadas = lineas.filter((l) => valores[l.clave] !== originales[l.clave]);
  const contadas = lineas.filter((l) => valores[l.clave] !== "").length;
  const grupos = useMemo(() => {
    const texto = normalizarTexto(busqueda);
    const mapa = new Map();
    for (const l of lineas) {
      if (texto && !normalizarTexto(l.nombre).includes(texto)) continue;
      if (soloFaltan && originales[l.clave] !== "") continue;
      mapa.set(l.grupo, [...(mapa.get(l.grupo) ?? []), l]);
    }
    return [...mapa.entries()];
  }, [lineas, busqueda, soloFaltan, originales]);

  async function guardar(e) {
    e.preventDefault();
    for (const l of cambiadas) {
      const v = valores[l.clave];
      if (v !== "" && (!(Number(v) >= 0) || (l.clase === "producto" && !Number.isInteger(Number(v))))) return toast.error(`Revisá la cantidad de ${l.nombre}.`);
    }
    setGuardando(true);
    const { error } = await supabase.rpc("guardar_conteo", {
      fecha,
      items: cambiadas.map((l) => ({ [l.clase === "producto" ? "comida_id" : "insumo_id"]: l.id, contado: valores[l.clave] === "" ? null : Number(valores[l.clave]) })),
    });
    setGuardando(false);
    if (error) return toast.error(mensajeDeError(error, "No se pudo guardar el conteo."));
    toast.success(`Conteo guardado: ${cantidad(cambiadas.length, "producto", "productos")}`);
    onGuardado();
  }

  return (
    <form onSubmit={guardar} className="space-y-4" noValidate>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-prose">
          <h2 className="text-lg font-semibold">
            Contar stock {momento} · lunes {diaCorto(fecha)}
          </h2>
          <p className="text-sm text-tinta-suave">
            Escribí lo que hay de cada cosa antes de empezar a vender ese día. Si no queda nada, poné 0. Podés guardar por partes y seguir después.
          </p>
        </div>
        <button type="button" className="boton-secundario" onClick={onCerrar} disabled={guardando}>
          Volver
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <label className="relative w-full sm:w-72">
          <span className="sr-only">Buscar</span>
          <IconoBuscar className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-tinta-suave" />
          <input type="search" className="campo pl-9" placeholder="Buscar…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-palmera" checked={soloFaltan} onChange={(e) => setSoloFaltan(e.target.checked)} />
          Solo lo que falta contar
        </label>
      </div>

      {grupos.length === 0 ? (
        <p className="tarjeta p-6 text-center text-sm text-tinta-suave">{lineas.length === 0 ? "Todavía no hay productos con stock ni insumos cargados." : "No queda nada para contar con ese filtro."}</p>
      ) : (
        grupos.map(([grupo, items]) => (
          <fieldset key={grupo} className="tarjeta px-4 pb-2 pt-3">
            <legend className="float-left mb-1 w-full text-sm font-semibold">{nombreGrupo(grupo)}</legend>
            <ul className="clear-both grid sm:grid-cols-2 sm:gap-x-8">
              {items.map((l) => {
                const esperado = momento === "inicial" ? l.inicial : l.teorico;
                return (
                  <li key={l.clave} className="border-t border-borde">
                    <label className="flex items-center gap-3 py-2">
                      <span className="min-w-0 flex-1 text-sm font-medium">
                        {l.nombre}
                        {esperado != null && !(momento === "inicial" && l.inicial_contado) && (
                          <span className="cifras block text-xs font-normal text-tinta-suave">Tendría que haber {cantidadConUnidad(esperado, l.unidad)}</span>
                        )}
                      </span>
                      <span className="relative w-28 shrink-0">
                        <input
                          type="number"
                          min="0"
                          step={l.clase === "producto" ? "1" : "any"}
                          inputMode={l.clase === "producto" ? "numeric" : "decimal"}
                          className="campo cifras pr-9 text-right"
                          value={valores[l.clave]}
                          onChange={(e) => setValores((v) => ({ ...v, [l.clave]: e.target.value }))}
                          aria-label={`Cantidad de ${l.nombre} en ${UNIDADES[l.unidad].plural}`}
                        />
                        <span className="pointer-events-none absolute inset-y-0 right-3 grid place-items-center text-xs text-tinta-suave">{l.unidad === "un" ? "u." : l.unidad}</span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        ))
      )}

      <div className="sticky bottom-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-borde bg-papel p-3 shadow-lg">
        <p className="cifras text-sm">
          <strong>{contadas}</strong> de {lineas.length} contados
        </p>
        <button type="submit" className="boton-primario min-h-11" disabled={guardando || cambiadas.length === 0}>
          {guardando ? "Guardando…" : cambiadas.length ? `Guardar (${cambiadas.length})` : "Guardar"}
        </button>
      </div>
    </form>
  );
}
