import { useMemo, useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { usePromos } from "../../hooks/usePromos";
import { usePaginas } from "../../hooks/usePaginas";
import { useRol } from "../../hooks/useRol";
import { estadoPromo, textoOferta, textoVigencia } from "../../lib/promos";
import { IconoBasura, IconoEditar, IconoMas } from "../ui/Iconos";
import Confirmar from "../ui/Confirmar";
import Paginas from "../ui/Paginas";
import FormPromo from "./FormPromo";

const ESTADOS = {
  vigente: { nombre: "Vigente ahora", clase: "bg-emerald-100 text-emerald-900", orden: 0 },
  otro_dia: { nombre: "Hoy no aplica", clase: "bg-sky-100 text-sky-900", orden: 1 },
  programada: { nombre: "Programada", clase: "bg-sky-100 text-sky-900", orden: 2 },
  apagada: { nombre: "Apagada", clase: "bg-borde text-tinta-suave", orden: 3 },
  vencida: { nombre: "Terminada", clase: "bg-borde text-tinta-suave", orden: 4 },
};

// Promos y ofertas: se crean con fecha de inicio y de fin, y se aplican solas
export default function Promos({ comidas, onCambio }) {
  const { esDueno } = useRol();
  const promos = usePromos();
  const [editando, setEditando] = useState(null); // null | "nueva" | promo
  const [aBorrar, setABorrar] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const nombres = useMemo(() => new Map(comidas.map((c) => [c.id, c.nombre])), [comidas]);
  const ordenadas = useMemo(
    () => promos.map((p) => ({ ...p, estado: estadoPromo(p) })).sort((a, b) => ESTADOS[a.estado].orden - ESTADOS[b.estado].orden || b.desde.localeCompare(a.desde)),
    [promos]
  );
  const { visibles, paginador } = usePaginas(ordenadas, 10);

  async function ejecutar(promesa, bien, mal) {
    setOcupado(true);
    const { error } = await promesa;
    setOcupado(false);
    setABorrar(null);
    if (error) return toast.error(mensajeDeError(error, mal));
    toast.success(bien);
    onCambio();
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-prose">
          <h2 className="text-lg font-semibold">Promos y ofertas</h2>
          <p className="text-sm text-tinta-suave">Se prenden y se apagan solas en la fecha que pongas. Los precios rebajados ya salen así al vender; los combos y 2x1 aparecen en "Promos" al cargar una venta.</p>
        </div>
        {esDueno && (
          <button type="button" className="boton-primario" onClick={() => setEditando("nueva")}>
            <IconoMas className="size-4" /> Nueva promo
          </button>
        )}
      </div>

      {ordenadas.length === 0 ? (
        <p className="tarjeta p-8 text-center text-sm text-tinta-suave">{esDueno ? "Todavía no hay promos. Tocá \"Nueva promo\" para crear la primera." : "Todavía no hay promos."}</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {visibles.map((p) => (
            <li key={p.id} className={`tarjeta flex flex-col gap-2 p-4 ${p.estado === "vencida" || p.estado === "apagada" ? "opacity-70" : ""}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold">{p.nombre}</p>
                  <p className="cifras text-sm font-semibold text-brasa">{textoOferta(p)}</p>
                </div>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${ESTADOS[p.estado].clase}`}>{ESTADOS[p.estado].nombre}</span>
              </div>
              <p className="text-sm">
                {p.promo_items.map((i) => `${i.cantidad > 1 ? `${i.cantidad} ` : ""}${nombres.get(i.comida_id) ?? "Producto borrado"}${i.variante ? ` ${i.variante}` : ""}`).join(p.tipo === "combo" ? " + " : ", ")}
              </p>
              <p className="text-xs text-tinta-suave">
                {textoVigencia(p)} · {p.en_carta ? "se ve en la carta online" : "solo en caja"}
              </p>
              {esDueno && (
                <div className="mt-auto flex flex-wrap justify-end gap-2 pt-1">
                  {p.estado !== "vencida" && (
                    <button
                      type="button"
                      className="boton-secundario px-3 py-2"
                      disabled={ocupado}
                      onClick={() => ejecutar(supabase.from("promos").update({ activa: !p.activa }).eq("id", p.id), p.activa ? "Promo apagada" : "Promo prendida", "No se pudo cambiar la promo.")}
                    >
                      {p.activa ? "Apagar" : "Prender"}
                    </button>
                  )}
                  <button type="button" className="boton-secundario px-3 py-2" onClick={() => setEditando(p)}>
                    <IconoEditar className="size-4" /> {p.estado === "vencida" ? "Repetir" : "Editar"}
                  </button>
                  <button type="button" className="boton-secundario px-3 py-2 hover:text-rojo" onClick={() => setABorrar(p)} aria-label={`Borrar la promo ${p.nombre}`}>
                    <IconoBasura className="size-4" />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <Paginas paginador={paginador} nombre="promos" />

      <FormPromo
        abierta={Boolean(editando)}
        promo={editando === "nueva" ? null : editando}
        comidas={comidas}
        onCerrar={() => setEditando(null)}
        onGuardada={() => {
          setEditando(null);
          onCambio();
        }}
      />
      <Confirmar
        abierto={Boolean(aBorrar)}
        titulo="Borrar la promo"
        mensaje={`¿Borrar "${aBorrar?.nombre ?? ""}"? Las ventas que ya se hicieron con la promo no cambian.`}
        textoConfirmar="Borrar"
        procesando={ocupado}
        onConfirmar={() => ejecutar(supabase.from("promos").delete().eq("id", aBorrar.id), "Promo borrada", "No se pudo borrar la promo.")}
        onCancelar={() => setABorrar(null)}
      />
    </section>
  );
}
