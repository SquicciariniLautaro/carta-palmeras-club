import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { formatearPrecio } from "../../lib/formato";
import { prepararSonido, sonarAviso } from "../../lib/sonido";
import { EVENTO_MODO, imprimirComanda, leerConfigImpresora, leerModoImpresion } from "../../lib/impresion";
import { usePedidosEnVivo } from "../../hooks/usePedidosEnVivo";
import { useCaja } from "../../hooks/useCaja";
import { PromosContext } from "../../hooks/usePromos";
import { RolContext } from "../../hooks/useRol";
import { COLUMNAS_PROMO } from "../../lib/promos";
import Logo from "../ui/Logo";
import Modal from "../ui/Modal";
import {
  IconoAlerta,
  IconoCaja,
  IconoCampana,
  IconoFlechaAbajo,
  IconoFlechaArriba,
  IconoBolsa,
  IconoGrafico,
  IconoImpresora,
  IconoLibreta,
  IconoReloj,
  IconoRentabilidad,
  IconoVaso,
} from "../ui/Iconos";
import CajaProvider from "./CajaProvider";
import Ventas from "./Ventas";
import Caja from "./Caja";
import CargarMercaderia from "./CargarMercaderia";
import CuentasCorrientes from "./CuentasCorrientes";
import Finanzas from "./Finanzas";
import Rentabilidad from "./Rentabilidad";
import ConfigImpresora from "./ConfigImpresora";
import CuentasAbiertas from "./CuentasAbiertas";
import Actividad from "./Actividad";
import { conStockBajo, idsDeKiosco, necesitaCocina } from "./ventasUtils";

// La caja va primera: sin caja abierta no se puede cobrar.
// soloDueno: los empleados no la ven (la base tampoco les deja leer esos datos)
const SECCIONES = [
  { id: "caja", nombre: "Caja", Icono: IconoCaja },
  { id: "ventas", nombre: "Ventas", Icono: IconoBolsa },
  { id: "cuentas_abiertas", nombre: "Cuentas abiertas", Icono: IconoVaso },
  { id: "cuentas", nombre: "Cuentas corrientes", Icono: IconoLibreta },
  { id: "rentabilidad", nombre: "Rentabilidad", Icono: IconoRentabilidad, soloDueno: true },
  { id: "finanzas", nombre: "Finanzas", Icono: IconoGrafico, soloDueno: true },
  { id: "actividad", nombre: "Actividad", Icono: IconoReloj, soloDueno: true },
];

const ROLES = { dueno: "Dueño", empleado: "Empleado" };

const TITULO = "Panel · Las Palmeras Club";

async function obtenerDatos() {
  const [cats, comidas, horarios, promos] = await Promise.all([
    supabase.from("categorias").select("*").order("orden").order("nombre"),
    supabase.from("comidas").select("*").order("nombre"),
    supabase.from("horarios").select("*").order("dia"),
    supabase.from("promos").select(COLUMNAS_PROMO).order("created_at", { ascending: false }),
  ]);
  if (cats.error) throw cats.error;
  if (comidas.error) throw comidas.error;
  if (horarios.error) console.warn("No se pudo leer el horario (¿falta correr el SQL?)", horarios.error);
  if (promos.error) console.warn("No se pudieron leer las promos (¿falta correr el SQL?)", promos.error);
  return { categorias: cats.data, comidas: comidas.data, horarios: horarios.data ?? [], promos: promos.data ?? [] };
}

const avisosDisponibles = () => typeof window !== "undefined" && "Notification" in window;

function EstadoCaja({ onIr }) {
  const { caja, cargando } = useCaja();
  if (cargando) return null;
  return (
    <button
      type="button"
      onClick={onIr}
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold ${
        caja ? "bg-emerald-100 text-emerald-900" : "bg-amber-100 text-amber-900"
      }`}
      title={caja ? "Ir a la caja" : "La caja está cerrada: abrila para cobrar"}
    >
      <span className={`size-2 rounded-full ${caja ? "bg-emerald-600" : "animate-respirar bg-amber-600"}`} />
      {caja ? `Caja abierta · N° ${caja.numero}` : "Caja cerrada"}
    </button>
  );
}

function PanelContenido({ sesion, rol }) {
  const [seccion, setSeccion] = useState("caja");
  const [pestana, setPestana] = useState("ventas"); // la de adentro de Ventas
  const [verTodas, setVerTodas] = useState(false); // en el celular, la barra desplegada
  const barraRef = useRef(null);
  const [datos, setDatos] = useState({ categorias: [], comidas: [], horarios: [], promos: [] });
  const [estado, setEstado] = useState("cargando");
  const [permisoAvisos, setPermisoAvisos] = useState(() => (avisosDisponibles() ? Notification.permission : "denied"));
  const [impresoraAbierta, setImpresoraAbierta] = useState(false);
  const [stockAbierto, setStockAbierto] = useState(false);
  const [cargarAbierto, setCargarAbierto] = useState(false);
  const [modoImpresion, setModoImpresion] = useState(leerModoImpresion);
  const [avisoImpresionOculto, setAvisoImpresionOculto] = useState(false);
  const datosRef = useRef(datos);
  useEffect(() => {
    datosRef.current = datos;
  });

  // Cada impresión cuenta si salió directo o con el cuadro de Chrome
  useEffect(() => {
    const alCambiar = (e) => setModoImpresion(e.detail);
    window.addEventListener(EVENTO_MODO, alCambiar);
    return () => window.removeEventListener(EVENTO_MODO, alCambiar);
  }, []);

  // Recarga categorías, comidas y horarios (se usa después de cada cambio)
  const recargar = useCallback(() => {
    return obtenerDatos()
      .then((nuevos) => {
        setDatos(nuevos);
        setEstado("listo");
      })
      .catch((error) => {
        setEstado((anterior) => (anterior === "listo" ? "listo" : "error"));
        toast.error(mensajeDeError(error, "No pudimos cargar los datos."));
      });
  }, []);

  useEffect(() => {
    recargar();
  }, [recargar]);

  // Pedido nuevo: sonido, cartel en el panel, comanda (si está configurado) y
  // notificación si la pestaña no está a la vista
  const avisarNuevos = useCallback((pedidos) => {
    sonarAviso();
    const config = leerConfigImpresora();
    for (const p of pedidos) {
      const texto = `${p.cliente_nombre || "Sin nombre"} · ${formatearPrecio(p.total)}`;
      toast(
        (t) => (
          <span className="flex items-center gap-3">
            <span>
              <strong className="block">Nuevo pedido #{p.numero}</strong>
              <span className="text-xs">{texto}</span>
            </span>
            <button
              type="button"
              className="boton-primario px-3 py-1.5 text-xs"
              onClick={() => {
                setSeccion("ventas");
                setPestana("ventas");
                toast.dismiss(t.id);
              }}
            >
              Ver
            </button>
          </span>
        ),
        { id: `pedido-${p.id}`, icon: <IconoCampana className="size-5 text-brasa" />, duration: 20_000 }
      );
      if (config.comandaAlLlegar) {
        supabase
          .from("ventas")
          .select("*, venta_items(*)")
          .eq("id", p.id)
          .single()
          .then(({ data }) => {
            if (!data) return;
            // Un pedido solo de bebidas o golosinas no necesita comanda de cocina
            const { categorias, comidas } = datosRef.current;
            if (config.comandaKiosco || necesitaCocina(data.venta_items ?? [], idsDeKiosco(categorias, comidas))) imprimirComanda(data);
          });
      }
      if (document.hidden && avisosDisponibles() && Notification.permission === "granted") {
        new Notification(`Nuevo pedido #${p.numero}`, { body: texto, icon: `${import.meta.env.BASE_URL}favicon.png`, tag: p.id });
      }
    }
  }, []);

  const { abiertos, version, revisar } = usePedidosEnVivo(avisarNuevos);

  // Cada venta mueve el stock de bebidas y golosinas: recargamos las comidas
  useEffect(() => {
    if (version > 0) recargar();
  }, [version, recargar]);
  // Pedidos del tablero (las cuentas de mesa o barra van aparte, en Cuentas abiertas)
  const enCurso = abiertos.filter((p) => p.turno !== "cancha" && !p.es_cuenta).length;
  const cuentasAbiertas = abiertos.filter((p) => p.es_cuenta).length;
  const nuevosSinConfirmar = abiertos.filter((p) => p.estado === "pendiente" && p.origen === "web").length;

  // El navegador solo deja sonar después de un toque: lo preparamos con el primero
  useEffect(() => {
    const alTocar = () => prepararSonido();
    document.addEventListener("pointerdown", alTocar, { once: true });
    return () => document.removeEventListener("pointerdown", alTocar);
  }, []);

  // "(3) Panel · …" en la pestaña del navegador
  useEffect(() => {
    document.title = abiertos.length > 0 ? `(${abiertos.length}) ${TITULO}` : TITULO;
  }, [abiertos.length]);
  useEffect(() => () => (document.title = "Las Palmeras Club"), []);

  async function activarAvisos() {
    prepararSonido();
    const permiso = await Notification.requestPermission();
    setPermisoAvisos(permiso);
    if (permiso === "granted") toast.success("Listo: te avisamos cuando entre un pedido, aunque estés en otra pestaña.");
    else toast.error("El navegador bloqueó los avisos. Igual vas a escuchar el sonido con el panel abierto.");
  }

  async function cerrarSesion() {
    await supabase.auth.signOut();
    toast.success("Cerraste sesión");
  }

  const esDueno = rol === "dueno";
  const secciones = SECCIONES.filter((s) => esDueno || !s.soloDueno);
  const stockBajo = conStockBajo(datos.categorias, datos.comidas);

  function irA(id) {
    setSeccion(id);
    if (id === "ventas") setPestana("ventas");
    setVerTodas(false);
  }

  // Cada venta mueve los pedidos en curso y el stock de bebidas y golosinas
  function alCambiarVentas() {
    revisar();
    recargar();
  }

  // En el celular la barra se desliza: la sección abierta siempre queda a la vista
  useEffect(() => {
    const barra = barraRef.current;
    const activa = barra?.querySelector('[aria-selected="true"]');
    if (activa) barra.scrollTo({ left: activa.offsetLeft - barra.offsetLeft - (barra.clientWidth - activa.offsetWidth) / 2 });
  }, [seccion, verTodas]);

  return (
    <PromosContext.Provider value={datos.promos}>
    <div className="min-h-dvh">
      <header className="z-30 border-b border-borde bg-fondo/95 backdrop-blur sm:sticky sm:top-0">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <Logo className="h-10 w-auto" />
            <span className="hidden rounded-full bg-borde px-2 py-0.5 text-xs text-tinta-suave sm:inline">{ROLES[rol] ?? "Administración"}</span>
            <EstadoCaja onIr={() => irA("caja")} />
            {stockBajo.length > 0 && (
              <button
                type="button"
                onClick={() => setStockAbierto(true)}
                className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1.5 text-xs font-semibold text-amber-900"
                title={stockBajo.map((c) => `${c.nombre}: ${c.stock}`).join("\n")}
              >
                <IconoAlerta className="size-3.5" />
                {stockBajo.length === 1 ? "1 producto con poco stock" : `${stockBajo.length} con poco stock`}
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden max-w-48 truncate text-xs text-tinta-suave lg:inline">{sesion.user.email}</span>
            {avisosDisponibles() && permisoAvisos === "default" && (
              <button type="button" className="boton-primario px-3 py-2 text-xs" onClick={activarAvisos}>
                <IconoCampana className="size-4" /> Activar avisos
              </button>
            )}
            <button type="button" className="boton-secundario px-3 py-2 text-xs" onClick={() => setImpresoraAbierta(true)}>
              <IconoImpresora className="size-4" /> Ticketera
            </button>
            <a href={import.meta.env.BASE_URL} target="_blank" rel="noopener noreferrer" className="boton-secundario px-3 py-2 text-xs">
              Ver carta
            </a>
            <button type="button" className="boton-secundario px-3 py-2 text-xs" onClick={cerrarSesion}>
              Cerrar sesión
            </button>
          </div>
        </div>
        {/* En la PC se ven todas las secciones, en los renglones que hagan falta.
            En el celular va en un renglón que se desliza, con un botón que las muestra todas. */}
        <div className="mx-auto flex max-w-7xl items-start px-4">
          <nav
            id="secciones-panel"
            ref={barraRef}
            className={`sin-scrollbar flex min-w-0 flex-1 gap-x-1 md:flex-wrap ${verTodas ? "flex-wrap" : "overflow-x-auto"}`}
            role="tablist"
            aria-label="Secciones del panel"
          >
            {secciones.map(({ id, nombre, Icono }) => {
              const cantidad = id === "ventas" ? enCurso : id === "cuentas_abiertas" ? cuentasAbiertas : 0;
              const alerta = id === "ventas" && nuevosSinConfirmar > 0;
              return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={seccion === id}
                    onClick={() => irA(id)}
                    className={`flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium transition ${
                      seccion === id ? "border-palmera text-tinta" : "border-transparent text-tinta-suave hover:text-tinta"
                    }`}
                  >
                    <Icono className="size-4" />
                    {nombre}
                    {cantidad > 0 && (
                      <span
                        className={`grid min-w-6 place-items-center rounded-full px-1.5 py-0.5 text-xs font-bold text-white ${
                          alerta ? "animate-respirar bg-brasa" : id === "ventas" ? "bg-noche" : "bg-cuenta"
                        }`}
                        aria-label={id === "cuentas_abiertas" ? `${cantidad} cuentas de mesa o barra abiertas` : `${cantidad} pedidos en curso`}
                        title={id === "cuentas_abiertas" ? `${cantidad} cuentas de mesa o barra abiertas` : `${cantidad} pedidos en curso`}
                      >
                        {cantidad}
                      </span>
                    )}
                  </button>
              );
            })}
          </nav>
          <button
            type="button"
            className="ml-2 flex shrink-0 items-center gap-1 border-l border-borde py-2.5 pl-3 text-sm font-semibold text-tinta md:hidden"
            aria-expanded={verTodas}
            aria-controls="secciones-panel"
            onClick={() => setVerTodas((v) => !v)}
          >
            {verTodas ? "Cerrar" : "Ver todas"}
            {verTodas ? <IconoFlechaArriba className="size-4" /> : <IconoFlechaAbajo className="size-4" />}
          </button>
        </div>
      </header>

      {nuevosSinConfirmar > 0 && (
        <div className="border-b border-brasa/30 bg-brasa text-white">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-2">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <IconoCampana className="animate-timbre size-5" />
              {nuevosSinConfirmar === 1 ? "Hay 1 pedido nuevo esperando confirmación" : `Hay ${nuevosSinConfirmar} pedidos nuevos esperando confirmación`}
            </p>
            {!(seccion === "ventas" && pestana === "ventas") && (
              <button type="button" className="rounded-lg bg-white px-3 py-1 text-xs font-bold text-brasa" onClick={() => irA("ventas")}>
                Ver pedidos
              </button>
            )}
          </div>
        </div>
      )}

      {modoImpresion === "dialogo" && !avisoImpresionOculto && (
        <div className="border-b border-amber-300 bg-amber-50 text-amber-950">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-2">
            <p className="flex items-center gap-2 text-sm">
              <IconoAlerta className="size-5 shrink-0 text-amber-700" />
              <span>
                <strong>La comanda no sale sola:</strong> Chrome está mostrando el cuadro de impresión. Abrí el panel desde el acceso
                directo "Panel Palmeras" para que imprima directo.
              </span>
            </p>
            <div className="flex gap-2">
              <button type="button" className="rounded-lg bg-amber-900 px-3 py-1 text-xs font-bold text-white" onClick={() => setImpresoraAbierta(true)}>
                Cómo hacerlo
              </button>
              <button type="button" className="rounded-lg px-3 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100" onClick={() => setAvisoImpresionOculto(true)}>
                Ocultar
              </button>
            </div>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-7xl px-4 py-6">
        {estado === "error" && seccion !== "caja" ? (
          <div className="tarjeta mx-auto max-w-md p-6 text-center">
            <p className="font-semibold">No pudimos cargar los datos.</p>
            <button type="button" className="boton-primario mt-4" onClick={recargar}>
              Reintentar
            </button>
          </div>
        ) : seccion === "ventas" ? (
          <Ventas
            pestana={pestana}
            onPestana={setPestana}
            datos={datos}
            cargando={estado === "cargando"}
            enCurso={enCurso}
            actualizacion={version}
            onRecargarDatos={recargar}
            onCambioVentas={alCambiarVentas}
          />
        ) : seccion === "cuentas_abiertas" ? (
          <CuentasAbiertas
            comidas={datos.comidas}
            categorias={datos.categorias}
            actualizacion={version}
            onCambio={alCambiarVentas}
          />
        ) : seccion === "caja" ? (
          <Caja actualizacion={version} />
        ) : seccion === "cuentas" ? (
          <CuentasCorrientes />
        ) : seccion === "finanzas" && esDueno ? (
          <Finanzas comidas={datos.comidas} categorias={datos.categorias} />
        ) : seccion === "rentabilidad" && esDueno ? (
          <Rentabilidad comidas={datos.comidas} categorias={datos.categorias} actualizacion={version} onCambio={alCambiarVentas} />
        ) : seccion === "actividad" && esDueno ? (
          <Actividad />
        ) : null}
      </main>

      <ConfigImpresora abierto={impresoraAbierta} onCerrar={() => setImpresoraAbierta(false)} />
      <Modal abierto={stockAbierto} onCerrar={() => setStockAbierto(false)} titulo="Productos con poco stock">
        <ul className="cifras divide-y divide-borde text-sm">
          {stockBajo.map((c) => (
            <li key={c.id} className="flex justify-between gap-3 py-2">
              <span>{c.nombre}</span>
              <strong className={c.stock <= 0 ? "text-rojo" : "text-amber-800"}>{c.stock <= 0 ? `Sin stock (${c.stock})` : `Quedan ${c.stock}`}</strong>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="boton-primario mt-4 w-full"
          onClick={() => {
            setStockAbierto(false);
            setCargarAbierto(true);
          }}
        >
          Cargar mercadería
        </button>
      </Modal>
      <CargarMercaderia
        abierto={cargarAbierto}
        onCerrar={() => setCargarAbierto(false)}
        onCargada={() => {
          setCargarAbierto(false);
          recargar();
        }}
      />
    </div>
    </PromosContext.Provider>
  );
}

export default function Panel({ sesion, rol }) {
  return (
    <RolContext.Provider value={rol ?? "empleado"}>
      <CajaProvider>
        <PanelContenido sesion={sesion} rol={rol} />
      </CajaProvider>
    </RolContext.Provider>
  );
}
