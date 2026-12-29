import { useEffect, useMemo, useState } from "react";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { formatearPrecio } from "../../lib/formato";
import { useAccionesVenta } from "../../hooks/useAccionesVenta";
import { IconoActualizar, IconoCajon, IconoMas } from "../ui/Iconos";
import Cargando from "../ui/Cargando";
import CargarMercaderia from "./CargarMercaderia";
import ListaVentas from "./ListaVentas";
import ModalesVenta from "./ModalesVenta";
import TableroPedidos from "./TableroPedidos";
import VentaLocal from "./VentaLocal";
import { RankingComidas } from "./GraficoVentas";
import { ESTADOS_ABIERTOS, METODOS_PAGO, TURNOS, calcularRango, idsDeKiosco, masVendidas } from "./ventasUtils";
import { COLUMNAS_VENTA, resumenDeVentas, traerVentas } from "./ventasDatos";

const FILTROS_ESTADO = [
  { id: "todos", nombre: "Todas" },
  { id: "cerrado", nombre: "Cobradas" },
  { id: "abiertas", nombre: "Sin cobrar" },
];

// Pedidos sin cobrar de cualquier fecha (así no se pierde ninguno de días
// anteriores). Las mesas y la barra van en Cuentas abiertas; la cancha, en Cancha.
async function obtenerAbiertos() {
  const { data, error } = await supabase
    .from("ventas")
    .select(COLUMNAS_VENTA)
    .neq("turno", "cancha")
    .in("estado", ESTADOS_ABIERTOS)
    .eq("es_cuenta", false)
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) throw error;
  return data;
}

function Pastillas({ opciones, valor, onCambio, etiqueta }) {
  return (
    <div className="flex gap-1" role="group" aria-label={etiqueta}>
      {opciones.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={valor === o.id}
          onClick={() => onCambio(o.id)}
          className={`rounded-full px-3 py-2 text-xs font-medium ${valor === o.id ? "bg-tinta text-fondo" : "bg-papel text-tinta-suave hover:text-tinta"}`}
        >
          {o.nombre}
        </button>
      ))}
    </div>
  );
}

function Desglose({ titulo, filas }) {
  return (
    <div className="tarjeta col-span-2 p-4 sm:col-span-1">
      <p className="text-xs text-tinta-suave">{titulo}</p>
      <ul className="cifras mt-1 space-y-0.5 text-sm">
        {filas.map(([nombre, monto]) => (
          <li key={nombre} className="flex flex-wrap justify-between gap-x-2">
            <span className="text-tinta-suave">{nombre}</span>
            <strong>{formatearPrecio(monto)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Los pedidos en curso y todo lo vendido en el día (noche, mediodía y cancha juntos)
export default function PedidosYVentas({ comidas, categorias, actualizacion = 0, onCambio }) {
  const [dia, setDia] = useState("hoy");
  const [estado, setEstado] = useState("todos");
  const [resultado, setResultado] = useState({ clave: null, ventas: [], error: null });
  const [abiertos, setAbiertos] = useState({ vuelta: null, ventas: [], error: null });
  const [recarga, setRecarga] = useState(0);
  const [ahora, setAhora] = useState(() => Date.now());
  const [ventaAbierta, setVentaAbierta] = useState(false);
  const [cargarAbierto, setCargarAbierto] = useState(false);

  const kiosco = useMemo(() => idsDeKiosco(categorias, comidas), [categorias, comidas]);
  const vuelta = `${recarga}-${actualizacion}`;
  const clave = `${dia}-${vuelta}`;

  useEffect(() => {
    let activo = true;
    traerVentas(calcularRango(dia))
      .then((ventas) => activo && setResultado({ clave, ventas, error: null }))
      .catch((error) => activo && setResultado({ clave, ventas: [], error }));
    return () => {
      activo = false;
    };
  }, [dia, clave]);

  useEffect(() => {
    let activo = true;
    obtenerAbiertos()
      .then((ventas) => activo && setAbiertos({ vuelta, ventas, error: null }))
      .catch((error) => activo && setAbiertos({ vuelta, ventas: [], error }));
    return () => {
      activo = false;
    };
  }, [vuelta]);

  // Reloj para el "hace X min" y las alertas de demora
  useEffect(() => {
    const id = setInterval(() => setAhora(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const recargar = () => {
    setRecarga((n) => n + 1);
    setAhora(Date.now());
    onCambio?.();
  };
  const a = useAccionesVenta({ kiosco, onCambio: recargar });

  // Al recargar se siguen viendo los datos anteriores del mismo día
  const cargando = resultado.clave?.split("-")[0] !== dia;
  const ventas = resultado.ventas;
  const filtradas = useMemo(
    () => (estado === "todos" ? ventas : ventas.filter((v) => (v.estado === "cerrado") === (estado === "cerrado"))),
    [ventas, estado]
  );
  const r = useMemo(() => resumenDeVentas(ventas), [ventas]);
  const ranking = useMemo(() => masVendidas(ventas), [ventas]);

  return (
    <section className="space-y-6">
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <button type="button" className="boton-primario col-span-2 py-3 text-base" onClick={() => setVentaAbierta(true)}>
          <IconoMas className="size-5" /> Nueva venta
        </button>
        <button type="button" className="boton-secundario" onClick={() => setCargarAbierto(true)}>
          <IconoCajon className="size-4" /> Cargar mercadería
        </button>
        <button type="button" className="boton-secundario" onClick={recargar}>
          <IconoActualizar className="size-4" /> Actualizar
        </button>
      </div>

      <TableroPedidos
        pedidos={abiertos.ventas}
        cargando={abiertos.vuelta !== vuelta && abiertos.ventas.length === 0}
        error={abiertos.error}
        ahora={ahora}
        procesando={a.procesando}
        onAvanzar={a.avanzar}
        onCobrar={a.cobrar}
        onVer={a.ver}
        onEditar={a.editar}
        onCancelar={a.pedirCancelar}
        onAvisar={a.avisar}
        onImprimir={a.imprimir}
      />

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Ventas del día</h2>
            <p className="text-xs text-tinta-suave">Mediodía, noche y cancha juntos, de 6 de la mañana a 6 de la mañana.</p>
          </div>
          <Pastillas
            etiqueta="Día"
            valor={dia}
            onCambio={setDia}
            opciones={[
              { id: "hoy", nombre: "Hoy" },
              { id: "ayer", nombre: "Ayer" },
            ]}
          />
        </div>

        {cargando ? (
          <Cargando texto="Cargando ventas…" />
        ) : resultado.error ? (
          <div className="tarjeta p-6 text-center">
            <p className="font-semibold">No pudimos cargar las ventas.</p>
            <p className="text-sm text-tinta-suave">{mensajeDeError(resultado.error)}</p>
            <button type="button" className="boton-primario mt-4" onClick={recargar}>
              Reintentar
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="tarjeta border-2 border-palmera p-4">
                <p className="text-xs text-tinta-suave">Total cobrado</p>
                <p className="cifras mt-1 text-xl font-bold text-palmera sm:text-2xl">{formatearPrecio(r.facturado)}</p>
              </div>
              <div className="tarjeta p-4">
                <p className="text-xs text-tinta-suave">Ventas cobradas</p>
                <p className="cifras mt-1 text-xl font-bold sm:text-2xl">{r.cobradas}</p>
                <p className="cifras text-xs text-tinta-suave">{formatearPrecio(r.ticket)} promedio</p>
              </div>
              <Desglose titulo="Por turno" filas={["mediodia", "noche", "cancha"].map((t) => [TURNOS[t].corto, r.porTurno[t]])} />
              <Desglose titulo="Por forma de pago" filas={Object.entries(r.porMetodo).map(([m, monto]) => [METODOS_PAGO[m].nombre, monto])} />
            </div>

            <div className="grid items-start gap-3 lg:grid-cols-[1fr_2fr]">
              <RankingComidas ranking={ranking} />
              <div className="min-w-0 space-y-3">
                <Pastillas etiqueta="Estado" opciones={FILTROS_ESTADO} valor={estado} onCambio={setEstado} />
                <ListaVentas ventas={filtradas} a={a} reinicio={`${dia}-${estado}`} soloHora vacio="Todavía no hay ventas para mostrar." />
              </div>
            </div>
          </>
        )}
      </div>

      <ModalesVenta a={a} ventas={[...abiertos.ventas, ...ventas]} comidas={comidas} />
      <VentaLocal
        abierto={ventaAbierta}
        comidas={comidas}
        categorias={categorias}
        onCerrar={() => setVentaAbierta(false)}
        onRegistrada={() => {
          setVentaAbierta(false);
          recargar();
        }}
      />
      <CargarMercaderia
        abierto={cargarAbierto}
        onCerrar={() => setCargarAbierto(false)}
        onCargada={() => {
          setCargarAbierto(false);
          recargar();
        }}
      />
    </section>
  );
}
