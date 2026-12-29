import { supabase } from "../../lib/supabase";
import { precioFinal } from "../../lib/formato";
import { opcionesDe } from "../../lib/opciones";
import { claveCosto } from "./costosUtils";
import { idsDeKiosco } from "./ventasUtils";

// Todo lo que hace falta para saber cuánto cuesta cada plato
export async function obtenerCostos() {
  const respuestas = await Promise.all([
    supabase.from("insumos").select("*").order("nombre"),
    supabase.from("recetas").select("*").order("cantidad", { ascending: false }),
    supabase.from("comida_costos").select("*"),
    supabase.from("costos_ajustes").select("*"),
    supabase.from("costos_fijos").select("*"),
    supabase.rpc("promedio_ventas"),
  ]);
  const error = respuestas.find((r) => r.error)?.error;
  if (error) throw error;
  const [insumos, recetas, costos, ajustes, fijos, promedio] = respuestas.map((r) => r.data);
  const porPlato = new Map();
  for (const l of recetas) {
    const k = claveCosto(l.comida_id, l.variante);
    porPlato.set(k, [...(porPlato.get(k) ?? []), l]);
  }
  return {
    insumos: new Map(insumos.map((i) => [i.id, i])),
    recetas: porPlato,
    costos: new Map(costos.map((c) => [claveCosto(c.comida_id, c.variante), c])),
    ajustes: Object.fromEntries(ajustes.map((a) => [a.clave, Number(a.valor)])),
    fijos,
    promedio,
  };
}

// Una fila por producto, o una por variante (Simple, Doble…)
export function filasDePrecios(comidas, categorias) {
  const kiosco = idsDeKiosco(categorias, comidas);
  return [...comidas]
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"))
    .flatMap((c) => {
      const { variantes } = opcionesDe(c);
      const base = { comida: c, grupo: kiosco.has(c.id) ? "kiosco" : (c.turno ?? "noche") };
      if (variantes.length === 0) return [{ ...base, clave: claveCosto(c.id, ""), variante: "", nombre: c.nombre, precio: c.precio == null ? null : precioFinal(c) }];
      return variantes.map((v) => ({ ...base, clave: claveCosto(c.id, v.nombre), variante: v.nombre, nombre: `${c.nombre} · ${v.nombre}`, precio: v.precio }));
    });
}

// Cambia el precio de carta de un producto o de una de sus variantes
export function cambiarPrecio({ comida, variante }, precio) {
  let fila = { precio };
  if (variante) {
    const variantes = comida.opciones.variantes.map((v) => (v.nombre === variante ? { ...v, precio } : v));
    // El precio "desde" es siempre el de la primera variante
    fila = { opciones: { ...comida.opciones, variantes }, precio: Number(variantes[0].precio) };
  }
  return supabase.from("comidas").update(fila).eq("id", comida.id);
}
