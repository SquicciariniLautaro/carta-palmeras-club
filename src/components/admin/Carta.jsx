import { useMemo, useState } from "react";
import { useRol } from "../../hooks/useRol";
import { IconoLuna, IconoSol } from "../ui/Iconos";
import Categorias from "./Categorias";
import Horarios from "./Horarios";
import ListaComidas from "./ListaComidas";
import MenuDia from "./MenuDia";

// Todo lo de la carta: comidas, categorías, horarios y el menú del mediodía.
// Solo el dueño ve más que las comidas (la base tampoco deja cambiar el resto).
export default function Carta({ datos, cargando, onCambio }) {
  const { esDueno } = useRol();
  const [turno, setTurno] = useState("noche");
  const [vista, setVista] = useState("comidas");

  const delTurno = (x) => (x.turno ?? "noche") === turno;
  const categorias = useMemo(() => datos.categorias.filter((c) => (c.turno ?? "noche") === turno), [datos.categorias, turno]);
  const comidas = useMemo(() => datos.comidas.filter((c) => (c.turno ?? "noche") === turno), [datos.comidas, turno]);
  const vistas = [
    ["comidas", turno === "noche" ? "Comidas" : "Platos"],
    ...(turno === "mediodia" ? [["menu", "Menú del día"]] : []),
    ["categorias", "Categorías"],
    ["horarios", "Horarios"],
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1 rounded-xl bg-borde/50 p-1" role="radiogroup" aria-label="Carta">
          {[
            ["noche", "Carta online", IconoLuna],
            ["mediodia", "Mediodía", IconoSol],
          ].map(([id, nombre, Icono]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={turno === id}
              onClick={() => {
                setTurno(id);
                setVista("comidas");
              }}
              className={`flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold ${turno === id ? "bg-papel text-tinta shadow-sm" : "text-tinta-suave hover:text-tinta"}`}
            >
              <Icono className="size-4" /> {nombre}
            </button>
          ))}
        </div>
        {esDueno && (
          <label className="flex-1 sm:flex-none">
            <span className="sr-only">Qué querés ver</span>
            <select className="campo min-h-11 py-2 sm:w-48" value={vista} onChange={(e) => setVista(e.target.value)}>
              {vistas.map(([id, nombre]) => (
                <option key={id} value={id}>
                  {nombre}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {vista === "categorias" ? (
        <Categorias turno={turno} categorias={categorias} comidas={comidas} onCambio={onCambio} />
      ) : vista === "horarios" ? (
        <Horarios key={turno} turno={turno} horarios={datos.horarios.filter(delTurno)} onCambio={onCambio} />
      ) : vista === "menu" ? (
        <MenuDia comidas={comidas} />
      ) : (
        <ListaComidas turno={turno} comidas={comidas} categorias={categorias} cargando={cargando} onCambio={onCambio} />
      )}
    </div>
  );
}
