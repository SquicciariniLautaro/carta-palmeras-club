import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { calcularSemana } from "../../lib/rentabilidad";
import { IconoActualizar, IconoBilletera, IconoBolsa, IconoCajon, IconoCandado, IconoCocina, IconoFlechaDerecha, IconoGrafico, IconoLibreta, IconoRecibo } from "../ui/Iconos";
import Cargando from "../ui/Cargando";
import Pestanas from "../ui/Pestanas";
import RentabilidadResumen from "./RentabilidadResumen";
import RentabilidadCaja from "./RentabilidadCaja";
import RentabilidadStock from "./RentabilidadStock";
import PreciosPlatos from "./PreciosPlatos";
import GastosYPersonal from "./GastosYPersonal";
import VendidoPorProducto from "./VendidoPorProducto";
import HistorialVentas from "./HistorialVentas";
import { sumarDias } from "./canchaUtils";
import { textoSemana } from "./costosUtils";
import { hoyInput, lunesDe } from "./ventasUtils";

const SEMANAS = 6; // la elegida y las anteriores, para comparar

const PESTANAS = [
  { id: "resumen", nombre: "La semana", Icono: IconoGrafico },
  { id: "caja", nombre: "Caja y facturación", Icono: IconoBilletera },
  { id: "stock", nombre: "Stock y compras", Icono: IconoCajon },
  { id: "platos", nombre: "Platos y precios", Icono: IconoCocina },
  { id: "gastos", nombre: "Gastos y personal", Icono: IconoRecibo },
  { id: "vendido", nombre: "Vendido por producto", Icono: IconoBolsa },
  { id: "historial", nombre: "Historial de ventas", Icono: IconoLibreta },
];
// Las que muestran una semana puntual; las demás tienen sus propias fechas
const DE_LA_SEMANA = ["resumen", "caja", "stock"];

function SelectorSemana({ lunes, onCambio, semana, onActualizar }) {
  const actual = lunesDe(hoyInput());
  const estado = semana?.cierre
    ? { texto: "Cerrada", clase: "bg-emerald-100 text-emerald-900" }
    : lunes === actual
      ? { texto: "En curso", clase: "bg-sky-100 text-sky-900" }
      : { texto: "Sin cerrar", clase: "bg-amber-100 text-amber-900" };
  return (
    <div className="tarjeta flex flex-wrap items-center gap-2 p-2">
      <button type="button" className="boton-secundario size-11 p-0" onClick={() => onCambio(sumarDias(lunes, -7))} aria-label="Semana anterior">
        <IconoFlechaDerecha className="size-4 rotate-180" />
      </button>
      <div className="min-w-0 flex-1 basis-40 text-center sm:flex-none sm:basis-auto sm:px-3">
        <p className="cifras font-semibold leading-tight">{textoSemana(lunes)}</p>
        <p className="text-xs text-tinta-suave">De lunes a lunes, desde las 6 h</p>
      </div>
      <button type="button" className="boton-secundario size-11 p-0" onClick={() => onCambio(sumarDias(lunes, 7))} disabled={lunes >= actual} aria-label="Semana siguiente">
        <IconoFlechaDerecha className="size-4" />
      </button>
      <span className="h-0 basis-full sm:hidden" />
      <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold ${estado.clase}`}>
        {semana?.cierre && <IconoCandado className="size-3.5" />} {estado.texto}
      </span>
      <div className="ml-auto flex gap-2">
        {lunes !== actual && (
          <button type="button" className="boton-secundario min-h-11 px-3" onClick={() => onCambio(actual)}>
            Esta semana
          </button>
        )}
        <button type="button" className="boton-secundario size-11 p-0" onClick={onActualizar} aria-label="Actualizar los números">
          <IconoActualizar className="size-4" />
        </button>
      </div>
    </div>
  );
}

// Rentabilidad (solo dueño): la semana de lunes a lunes. Lo que entró, lo que
// salió, el stock, lo que cuesta cada plato y qué hacer con los precios.
export default function Rentabilidad({ comidas, categorias, actualizacion = 0, onCambio }) {
  const [pestana, setPestana] = useState("resumen");
  const [lunes, setLunes] = useState(() => lunesDe(hoyInput()));
  const [resultado, setResultado] = useState({ lunes: null, semanas: [], error: null });
  const [vuelta, setVuelta] = useState(0);

  useEffect(() => {
    let activo = true;
    supabase.rpc("rentabilidad_semanas", { desde: lunes, cuantas: SEMANAS }).then(({ data, error }) => {
      if (activo) setResultado({ lunes, semanas: data ?? [], error });
    });
    return () => {
      activo = false;
    };
  }, [lunes, vuelta]);

  const recargar = useCallback(() => {
    setVuelta((x) => x + 1);
    onCambio?.(); // el conteo y las compras cambian el stock que ven los demás
  }, [onCambio]);

  const semanas = useMemo(() => resultado.semanas.map(calcularSemana), [resultado.semanas]);
  const semana = resultado.lunes === lunes ? semanas[semanas.length - 1] : null;
  const comunes = { semana, semanas, lunes, onIr: setPestana, onSemana: setLunes, onCambio: recargar };

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold">Rentabilidad</h1>
      <Pestanas etiqueta="Secciones de Rentabilidad" opciones={PESTANAS} valor={pestana} onCambio={setPestana} />

      {DE_LA_SEMANA.includes(pestana) && <SelectorSemana lunes={lunes} onCambio={setLunes} semana={semana} onActualizar={recargar} />}

      {pestana === "platos" ? (
        <PreciosPlatos comidas={comidas} categorias={categorias} onIr={setPestana} onCambio={recargar} />
      ) : pestana === "gastos" ? (
        <GastosYPersonal onCambio={recargar} />
      ) : pestana === "vendido" ? (
        <VendidoPorProducto comidas={comidas} categorias={categorias} />
      ) : pestana === "historial" ? (
        <HistorialVentas comidas={comidas} categorias={categorias} actualizacion={actualizacion} onCambio={recargar} />
      ) : resultado.error && resultado.lunes === lunes ? (
        <div className="tarjeta p-6 text-center text-sm">
          <p className="font-semibold">No se pudo calcular la semana.</p>
          <p className="text-tinta-suave">{mensajeDeError(resultado.error, "Revisá la conexión. Si recién se actualizó el sistema, falta correr el SQL nuevo.")}</p>
          <button type="button" className="boton-primario mt-3" onClick={recargar}>
            Reintentar
          </button>
        </div>
      ) : !semana ? (
        <Cargando texto="Calculando la semana…" />
      ) : pestana === "caja" ? (
        <RentabilidadCaja {...comunes} />
      ) : pestana === "stock" ? (
        <RentabilidadStock key={lunes} {...comunes} />
      ) : (
        <RentabilidadResumen {...comunes} />
      )}
    </div>
  );
}
