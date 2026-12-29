import { useMemo, useState } from "react";
import { cantidad, formatearPrecio, normalizarTexto } from "../../lib/formato";
import { IconoBuscar, IconoCajon, IconoCheck } from "../ui/Iconos";
import TablaPaginada from "../ui/TablaPaginada";
import CargarMercaderia from "./CargarMercaderia";
import ComprasSemana from "./ComprasSemana";
import ContarStock from "./ContarStock";
import { sumarDias } from "./canchaUtils";
import { cantidadConUnidad, diaCorto, nombreGrupo } from "./costosUtils";
import { hoyInput } from "./ventasUtils";

function Diferencia({ l }) {
  if (l.diferencia == null) return <span className="text-tinta-suave">{l.inicial == null ? "Falta contar" : "—"}</span>;
  if (Math.abs(l.diferencia) < 0.005) return <span className="font-semibold text-emerald-700">Justo</span>;
  const falta = l.diferencia > 0;
  return (
    <span className={`font-semibold ${falta ? "text-rojo" : "text-sky-800"}`}>
      {falta ? "Faltan" : "Sobran"} {cantidadConUnidad(Math.abs(l.diferencia), l.unidad)}
      {!l.sinCosto && <span className="block text-xs font-normal">{formatearPrecio(Math.abs(l.diferenciaPlata))}</span>}
    </span>
  );
}

const COLUMNAS = [
  {
    titulo: "Producto",
    enTarjeta: "titulo",
    celda: (l) => (
      <>
        <span className="font-semibold">{l.nombre}</span>
        <span className="block text-xs font-normal text-tinta-suave">
          {nombreGrupo(l.grupo)}
          {l.sinCosto && <span className="font-semibold text-brasa"> · sin costo cargado</span>}
        </span>
      </>
    ),
  },
  { titulo: "Inicial", derecha: true, celda: (l) => <span className={l.inicial_contado ? "" : "text-tinta-suave"}>{l.inicial == null ? "sin contar" : cantidadConUnidad(l.inicial, l.unidad)}</span> },
  { titulo: "Compras", derecha: true, celda: (l) => (Number(l.compras) ? `+ ${cantidadConUnidad(l.compras, l.unidad)}` : "—") },
  { titulo: "Vendido o usado", derecha: true, celda: (l) => (Number(l.salida) ? `− ${cantidadConUnidad(l.salida, l.unidad)}` : "—") },
  { titulo: "Tendría que haber", derecha: true, celda: (l) => cantidadConUnidad(l.teorico, l.unidad) },
  { titulo: "Final contado", derecha: true, celda: (l) => (l.contado ? <strong>{cantidadConUnidad(l.final, l.unidad)}</strong> : "—") },
  { titulo: "Diferencia", derecha: true, enTarjeta: "valor", celda: (l) => <Diferencia l={l} /> },
];

const FILTROS = [
  ["todos", "Todo"],
  ["producto", "Bebidas y kiosco"],
  ["insumo", "Insumos de cocina y otros"],
  ["diferencias", "Solo diferencias"],
  ["sin_contar", "Falta contar"],
];

function Parte({ titulo, valor, signo, fuerte }) {
  return (
    <div className={`flex items-baseline justify-between gap-2 sm:block ${fuerte ? "border-t border-borde pt-2 sm:border-0 sm:pt-0" : ""}`}>
      <p className="text-xs text-tinta-suave">
        {signo && <span className="mr-1 font-bold text-tinta">{signo}</span>}
        {titulo}
      </p>
      <p className={`cifras ${fuerte ? "text-xl font-bold" : "text-lg font-semibold"}`}>{formatearPrecio(valor)}</p>
    </div>
  );
}

// Stock inicial + compras − stock final = lo que se usó en la semana
export default function RentabilidadStock({ semana: s, onCambio }) {
  const fin = sumarDias(s.desde, 7);
  const [contando, setContando] = useState(null); // null | "inicial" | "final"
  const [cargar, setCargar] = useState(false);
  const [filtro, setFiltro] = useState("todos");
  const [busqueda, setBusqueda] = useState("");
  const texto = normalizarTexto(busqueda);

  const lineas = useMemo(
    () =>
      s.stock.filter((l) => {
        if (texto && !normalizarTexto(l.nombre).includes(texto)) return false;
        if (filtro === "diferencias") return l.diferencia != null && Math.abs(l.diferencia) >= 0.005;
        if (filtro === "sin_contar") return !l.contado;
        return filtro === "todos" || l.clase === filtro;
      }),
    [s.stock, filtro, texto]
  );

  if (contando) {
    return (
      <ContarStock
        fecha={contando === "inicial" ? s.desde : fin}
        momento={contando}
        lineas={s.stock}
        onCerrar={() => setContando(null)}
        onGuardado={() => {
          setContando(null);
          onCambio();
        }}
      />
    );
  }

  const p = s.stockPlata;
  const c = s.contados;
  // El domingo a la noche ya se puede contar el final
  const puedeFinal = hoyInput() >= sumarDias(fin, -1);
  return (
    <section className="space-y-5">
      <div className="tarjeta p-4">
        <h2 className="text-sm font-semibold">Lo que se usó en la semana, en plata</h2>
        <div className="mt-3 grid gap-2 sm:grid-cols-4 sm:gap-4">
          <Parte titulo="Stock inicial" valor={p.inicial} />
          <Parte titulo="Compras" signo="+" valor={p.compras} />
          <Parte titulo="Stock final" signo="−" valor={p.final} />
          <Parte titulo="Mercadería usada" signo="=" valor={p.usado} fuerte />
        </div>
        <p className="mt-3 text-xs text-tinta-suave">
          El stock final se resta: lo que quedó no se gastó.
          {c.final < c.total && ` Faltan contar ${c.total - c.final} productos: para esos se toma lo que tendría que haber según las ventas.`}
          {p.faltantes > 0 && ` En lo contado falta mercadería por ${formatearPrecio(p.faltantes)}.`}
        </p>
      </div>

      {s.cierre ? (
        <p className="rounded-xl bg-borde/50 p-3 text-sm">La semana está cerrada. Para corregir un conteo o una compra, reabrila desde "La semana".</p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-3">
          <button type="button" className="boton-secundario min-h-14 flex-col gap-0 py-2" onClick={() => setContando("inicial")}>
            <span className="flex items-center gap-1.5 font-semibold">
              {c.inicial === c.total && <IconoCheck className="size-4" />} Contar stock inicial
            </span>
            <span className="cifras text-xs font-normal text-tinta-suave">
              Lunes {diaCorto(s.desde)} · {c.inicial} de {c.total}
            </span>
          </button>
          <button type="button" className="boton-primario min-h-14" onClick={() => setCargar(true)}>
            <IconoCajon className="size-4" /> Cargar una compra
          </button>
          <button type="button" className="boton-secundario min-h-14 flex-col gap-0 py-2" onClick={() => setContando("final")} disabled={!puedeFinal}>
            <span className="flex items-center gap-1.5 font-semibold">
              {c.final === c.total && <IconoCheck className="size-4" />} Contar stock final
            </span>
            <span className="cifras text-xs font-normal text-tinta-suave">
              {puedeFinal ? `Lunes ${diaCorto(fin)} · ${c.final} de ${c.total}` : `Desde el domingo ${diaCorto(sumarDias(fin, -1))}`}
            </span>
          </button>
        </div>
      )}

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-sm font-semibold">Producto por producto</h2>
          <label className="relative w-full sm:w-56">
            <span className="sr-only">Buscar producto o insumo</span>
            <IconoBuscar className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-tinta-suave" />
            <input type="search" className="campo pl-9" placeholder="Buscar…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
          </label>
          <select className="campo w-full sm:w-56" value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Qué mostrar">
            {FILTROS.map(([id, nombre]) => (
              <option key={id} value={id}>
                {nombre}
              </option>
            ))}
          </select>
        </div>
        <TablaPaginada columnas={COLUMNAS} filas={lineas} porPagina={15} reinicio={`${filtro}-${texto}`} nombre="productos" clave={(l) => l.clave} desde="lg" vacio={s.stock.length === 0 ? "Todavía no hay productos con stock ni insumos cargados." : "No hay productos con ese filtro."} />
        <p className="text-xs text-tinta-suave">{cantidad(c.total, "producto", "productos")} en total. En gris, el inicial que no se contó: sale del conteo anterior y las ventas.</p>
      </div>

      <ComprasSemana desde={s.desde} hasta={fin} cerrada={Boolean(s.cierre)} onCambio={onCambio} vuelta={p.compras} />

      <CargarMercaderia
        abierto={cargar}
        onCerrar={() => setCargar(false)}
        onCargada={() => {
          setCargar(false);
          onCambio();
        }}
      />
    </section>
  );
}
