import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { supabase, mensajeDeError } from "../../lib/supabase";
import { cantidad, fechaInput, formatearFecha, formatearHora, formatearPesos, normalizarTexto } from "../../lib/formato";
import { imprimirCuenta } from "../../lib/impresion";
import { IconoActualizar, IconoBasura, IconoBuscar, IconoCheck, IconoEditar, IconoEtiqueta, IconoImpresora, IconoMas, IconoPelota, IconoReloj, IconoVaso } from "../ui/Iconos";
import Cargando from "../ui/Cargando";
import Confirmar from "../ui/Confirmar";
import Modal from "../ui/Modal";
import Paginas from "../ui/Paginas";
import { usePaginas } from "../../hooks/usePaginas";
import SumarACuenta from "./SumarACuenta";
import CobrarVenta from "./CobrarVenta";
import CobrarTurno from "./CobrarTurno";
import EditarVenta from "./EditarVenta";
import { ESTADOS_ABIERTOS, TURNOS, calcularRango, desdeInput, pagadoDeVenta, tiempoDesde, valorSinCargo } from "./ventasUtils";
import { COLUMNAS_TURNO, aMinutos, estaCobrado, horario, imprimirCuentaTurno, pagadoDe, sumarDias, totalTurnoDe } from "./canchaUtils";

const COLUMNAS_VENTA = "*, venta_items(*), pagos(id, metodo, monto, cliente_id, usuario, clientes(nombre))";
// Turnos de cancha sin cobrar de los últimos días (los de más atrás se ven en Cancha)
const DIAS_CANCHA = 7;
// Un turno de hoy aparece desde un rato antes de empezar
const ANTES_DEL_TURNO_MIN = 30;

async function obtenerCuentas() {
  const hoy = fechaInput(new Date());
  // Mañana también: un turno de las 00:00 tiene que aparecer un rato antes de la medianoche
  const manana = sumarDias(hoy, 1);
  const desde = fechaInput(Date.now() - (DIAS_CANCHA - 1) * 864e5);
  // Los turnos fijos se anotan solos (como en la grilla de Cancha)
  await Promise.all([supabase.rpc("preparar_turnos_fijos", { fecha: hoy }), supabase.rpc("preparar_turnos_fijos", { fecha: manana })]);
  const [ventas, turnos, sinCargo] = await Promise.all([
    supabase.from("ventas").select(COLUMNAS_VENTA).eq("es_cuenta", true).in("estado", ESTADOS_ABIERTOS).order("created_at").limit(300),
    supabase.from("cancha_turnos").select(COLUMNAS_TURNO).gte("fecha", desde).lte("fecha", manana).order("fecha").order("desde"),
    supabase
      .from("venta_items")
      .select("id, nombre, detalle, cantidad, precio_lista, ventas!inner(id, numero, cliente_nombre, created_at, turno, estado)")
      .eq("regalo", true)
      .gte("ventas.created_at", calcularRango("hoy").desde.toISOString())
      .limit(500),
  ]);
  const error = [ventas, turnos].find((r) => r.error)?.error;
  if (error) throw error;
  return { ventas: ventas.data, turnos: turnos.data, sinCargo: sinCargo.data ?? [] };
}

// Turno de cancha que ya es una cuenta para cobrar: si ya empezó o está por empezar
// (también los de días anteriores), o si ya tiene consumos o seña anotados
function turnoPendiente(t, ahora) {
  if (estaCobrado(t)) return false;
  if (t.venta_id) return true;
  const inicio = desdeInput(t.fecha);
  inicio.setMinutes(aMinutos(t.desde) - ANTES_DEL_TURNO_MIN);
  return inicio.getTime() <= ahora;
}

// Mesas, barra y cancha en una sola lista con la misma forma
function armarCuentas(datos, ahora) {
  const mesas = datos.ventas.map((v) => ({
    clave: `v-${v.id}`,
    tipo: "mesa",
    nombre: v.cliente_nombre || `Cuenta #${v.numero}`,
    etiqueta: `${TURNOS[v.turno]?.corto ?? ""} · #${v.numero}`,
    desde: v.created_at,
    items: v.venta_items ?? [],
    total: Number(v.total),
    pagado: pagadoDeVenta(v),
    venta: v,
  }));
  const cancha = datos.turnos
    .filter((t) => turnoPendiente(t, ahora))
    .map((t) => ({
      clave: `t-${t.id}`,
      tipo: "cancha",
      nombre: t.cliente_nombre,
      etiqueta: `${t.fecha === fechaInput(new Date(ahora)) ? "Hoy" : formatearFecha(t.fecha)} · ${horario(t)}`,
      desde: null,
      items: t.ventas?.venta_items ?? [{ id: "alquiler", nombre: "Alquiler de cancha", cantidad: 1, subtotal: t.precio, comida_id: null }],
      total: totalTurnoDe(t),
      pagado: pagadoDe(t),
      turno: t,
      venta: t.ventas,
    }));
  return [...cancha, ...mesas].map((c) => ({ ...c, falta: Math.round((c.total - c.pagado) * 100) / 100 }));
}

function Resumen({ titulo, valor, detalle, tono = "", className = "" }) {
  return (
    <div className={`tarjeta p-4 ${className}`}>
      <p className="text-xs text-tinta-suave">{titulo}</p>
      <p className={`cifras mt-1 text-xl font-bold sm:text-2xl ${tono}`}>{valor}</p>
      {detalle && <p className="text-xs text-tinta-suave">{detalle}</p>}
    </div>
  );
}

const ITEMS_A_LA_VISTA = 4;

function TarjetaCuenta({ cuenta, ahora, onSumar, onCobrar, onImprimir, onEditar, onBorrar }) {
  const [verTodo, setVerTodo] = useState(false);
  const esCancha = cuenta.tipo === "cancha";
  const sinCargo = valorSinCargo(cuenta.items);
  // Los últimos anotados son los que interesan: se ven esos y el resto se despliega
  const ocultos = verTodo ? 0 : Math.max(0, cuenta.items.length - ITEMS_A_LA_VISTA);
  return (
    <li className={`tarjeta animate-entrar flex min-w-0 flex-col gap-3 border-t-4 p-4 ${esCancha ? "border-t-cancha" : "border-t-cuenta"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-lg font-bold leading-tight">{cuenta.nombre}</p>
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-tinta-suave">
            <span className={`inline-flex items-center gap-1 font-semibold ${esCancha ? "text-cancha" : "text-cuenta"}`}>
              {esCancha ? <IconoPelota className="size-3.5" /> : <IconoVaso className="size-3.5" />}
              {esCancha ? "Cancha" : "Mesa / barra"}
            </span>
            <span>{cuenta.etiqueta}</span>
            {cuenta.desde && (
              <span className="inline-flex items-center gap-1" title={`Abierta a las ${formatearHora(cuenta.desde)}`}>
                <IconoReloj className="size-3.5" /> {tiempoDesde(cuenta.desde, ahora)}
              </span>
            )}
          </p>
        </div>
        <p className="shrink-0 text-right">
          <span className="cifras block text-xl font-bold leading-tight">{formatearPesos(cuenta.falta)}</span>
          <span className="text-xs text-tinta-suave">falta cobrar</span>
        </p>
      </div>

      {cuenta.items.length === 0 ? (
        <p className="text-sm text-tinta-suave">Sin consumos todavía.</p>
      ) : (
        <div className="text-sm">
          {cuenta.items.length > ITEMS_A_LA_VISTA && (
            <button type="button" className="mb-1 py-1 text-xs font-semibold text-tinta-suave underline-offset-2 hover:underline" onClick={() => setVerTodo((x) => !x)} aria-expanded={verTodo}>
              {verTodo ? "Ver menos" : `Ver ${ocultos} más`}
            </button>
          )}
          <ul className="space-y-1">
            {cuenta.items.slice(ocultos).map((i) => (
              <li key={i.id} className="flex justify-between gap-3">
                <span className="min-w-0">
                  <strong>{i.cantidad}x</strong> {i.nombre}
                  {i.regalo && <span className="ml-1.5 rounded-full bg-sincargo-suave px-1.5 py-0.5 text-xs font-semibold text-sincargo">Sin cargo</span>}
                  {i.promo_nombre && <span className="ml-1.5 text-xs font-semibold text-brasa">{i.promo_nombre}</span>}
                  {!i.regalo && i.detalle && <span className="block pl-5 text-xs text-tinta-suave">{i.detalle}</span>}
                </span>
                <span className="cifras shrink-0">{formatearPesos(i.regalo ? 0 : i.subtotal)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(cuenta.pagado > 0 || sinCargo > 0) && (
        <dl className="cifras space-y-0.5 border-t border-borde pt-2 text-xs text-tinta-suave">
          {cuenta.pagado > 0 && (
            <>
              <div className="flex justify-between gap-2">
                <dt>Total de la cuenta</dt>
                <dd>{formatearPesos(cuenta.total)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Ya pagó (seña)</dt>
                <dd>− {formatearPesos(cuenta.pagado)}</dd>
              </div>
            </>
          )}
          {sinCargo > 0 && (
            <div className="flex justify-between gap-2 font-semibold text-sincargo">
              <dt>Sin cargo, a precio de carta</dt>
              <dd>{formatearPesos(sinCargo)}</dd>
            </div>
          )}
        </dl>
      )}

      <div className="mt-auto grid grid-cols-2 gap-2 pt-1">
        <button type="button" className="boton-secundario min-h-11 px-2" onClick={onSumar}>
          <IconoMas className="size-4" /> Sumar
        </button>
        <button
          type="button"
          className="boton-secundario min-h-11 px-2"
          onClick={onImprimir}
          title="Imprimir la cuenta para llevarle al cliente, sin cobrarla (sigue abierta y se puede seguir sumando)"
        >
          <IconoImpresora className="size-4" /> Imprimir
        </button>
        <button type="button" className="boton col-span-2 min-h-12 bg-emerald-700 text-base text-white hover:bg-emerald-800" onClick={onCobrar}>
          <IconoCheck className="size-5" /> Cobrar y cerrar
        </button>
        <div className="col-span-2 flex justify-end gap-1 empty:hidden">
          {cuenta.venta && (
            <button type="button" className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-xs font-medium text-tinta-suave hover:bg-borde hover:text-tinta" onClick={onEditar}>
              <IconoEditar className="size-4" /> Corregir
            </button>
          )}
          {!esCancha && cuenta.pagado === 0 && (
            <button type="button" className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-xs font-medium text-tinta-suave hover:bg-borde hover:text-rojo" onClick={onBorrar}>
              <IconoBasura className="size-4" /> Cancelar
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

// Cuentas que pagan al final: mesas y barra (se van sumando cosas y se cobra todo
// junto) y los turnos de cancha que todavía no se cobraron, con lo que consumieron.
// Aparte del tablero de pedidos (delivery y carta online).
export default function CuentasAbiertas({ comidas, categorias, actualizacion = 0, onCambio }) {
  const [recarga, setRecarga] = useState(0);
  const [resultado, setResultado] = useState({ vuelta: null, datos: null, error: null });
  const [ahora, setAhora] = useState(() => Date.now());
  const [busqueda, setBusqueda] = useState("");
  const [aSumar, setASumar] = useState(null);
  const [aCobrar, setACobrar] = useState(null); // cuenta
  const [aEditar, setAEditar] = useState(null); // venta
  const [aBorrar, setABorrar] = useState(null); // cuenta
  const [borrando, setBorrando] = useState(false);

  const vuelta = `${recarga}-${actualizacion}`;
  useEffect(() => {
    let activo = true;
    obtenerCuentas()
      .then((datos) => activo && setResultado({ vuelta, datos, error: null }))
      .catch((error) => activo && setResultado({ vuelta, datos: null, error }));
    return () => {
      activo = false;
    };
  }, [vuelta]);

  // Reloj para el "hace X" y para que los turnos de cancha aparezcan cuando empiezan
  useEffect(() => {
    const id = setInterval(() => setAhora(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const recargar = () => {
    setRecarga((n) => n + 1);
    setAhora(() => Date.now());
    onCambio?.();
  };
  const listo = (setter) => () => {
    setter(null);
    recargar();
  };

  const cuentas = useMemo(() => (resultado.datos ? armarCuentas(resultado.datos, ahora) : []), [resultado.datos, ahora]);
  const encontradas = useMemo(() => {
    const texto = normalizarTexto(busqueda);
    return texto ? cuentas.filter((c) => normalizarTexto(c.nombre).includes(texto)) : cuentas;
  }, [cuentas, busqueda]);
  const sinCargoHoy = useMemo(
    () =>
      (resultado.datos?.sinCargo ?? [])
        .map((r) => ({ ...r, valor: Number(r.precio_lista ?? 0) * r.cantidad }))
        .sort((a, b) => b.ventas.created_at.localeCompare(a.ventas.created_at)),
    [resultado.datos]
  );
  const paginaSinCargo = usePaginas(sinCargoHoy, 10);
  const totalSinCargo = sinCargoHoy.reduce((acc, r) => acc + r.valor, 0);
  const unidadesSinCargo = sinCargoHoy.reduce((acc, r) => acc + r.cantidad, 0);
  const { visibles, paginador } = usePaginas(encontradas, 10, busqueda);
  const falta = cuentas.reduce((acc, c) => acc + c.falta, 0);

  // La cuenta impresa para llevarle al cliente: no cobra ni cierra nada
  function imprimirLaCuenta(cuenta) {
    if (cuenta.turno) imprimirCuentaTurno(cuenta.turno);
    else imprimirCuenta(cuenta.venta, cuenta.venta.pagos ?? []);
  }

  async function borrar() {
    setBorrando(true);
    const { error } = await supabase.from("ventas").delete().eq("id", aBorrar.venta.id);
    setBorrando(false);
    if (error) return toast.error(mensajeDeError(error, "No se pudo cancelar la cuenta."));
    toast.success(`Cancelaste la cuenta ${aBorrar.nombre}. Lo que tenía vuelve al stock.`);
    setABorrar(null);
    recargar();
  }

  const cargando = resultado.vuelta !== vuelta && !resultado.datos;

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-cuenta px-4 py-3 text-white">
        <div className="flex items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/10">
            <IconoVaso className="size-6" />
          </span>
          <div>
            <h1 className="text-lg font-bold">Cuentas abiertas</h1>
            <p className="text-xs text-white/75">Mesas, barra y cancha: van sumando lo que piden y pagan al final. Aparte de los pedidos de delivery.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="rounded-xl border border-white/40 px-3 py-2 text-sm font-semibold text-white hover:bg-white/10" onClick={recargar} aria-label="Actualizar">
            <IconoActualizar className="size-4" />
          </button>
          <button
            type="button"
            className="rounded-xl border border-white/40 px-4 py-2 text-sm font-semibold text-white hover:bg-white/10"
            onClick={() => setASumar({ tipo: "sin_cargo" })}
          >
            <span className="flex items-center gap-1.5">
              <IconoEtiqueta className="size-4" /> Producto sin cargo
            </span>
          </button>
          <button type="button" className="rounded-xl bg-white px-4 py-2 text-sm font-bold text-cuenta hover:bg-cuenta-suave" onClick={() => setASumar({ tipo: "nueva" })}>
            <span className="flex items-center gap-1.5">
              <IconoMas className="size-4" /> Nueva cuenta
            </span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Resumen
          titulo="Cuentas abiertas"
          valor={cuentas.length}
          detalle={`${cuentas.filter((c) => c.tipo === "mesa").length} de mesa o barra · ${cuentas.filter((c) => c.tipo === "cancha").length} de cancha`}
        />
        <Resumen titulo="Falta cobrar" valor={formatearPesos(falta)} detalle="Suma de todas las cuentas abiertas" />
        <Resumen
          titulo="Sin cargo hoy"
          valor={formatearPesos(totalSinCargo)}
          tono="text-sincargo"
          className="col-span-2 lg:col-span-1"
          detalle={unidadesSinCargo ? `${cantidad(unidadesSinCargo, "unidad", "unidades")} · a precio de carta` : "Nada por ahora"}
        />
      </div>

      {cuentas.length > 6 && (
        <label className="relative block sm:max-w-sm">
          <span className="sr-only">Buscar cuenta</span>
          <IconoBuscar className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-tinta-suave" />
          <input type="search" className="campo pl-9" placeholder="Buscar mesa o nombre…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
        </label>
      )}

      {cargando ? (
        <Cargando texto="Cargando cuentas…" />
      ) : resultado.error ? (
        <div className="tarjeta p-6 text-center text-sm">
          <p className="font-semibold">No pudimos cargar las cuentas.</p>
          <p className="text-tinta-suave">{mensajeDeError(resultado.error, "Revisá la conexión. Si recién se actualizó el sistema, falta correr el SQL nuevo.")}</p>
          <button type="button" className="boton-primario mt-3" onClick={recargar}>
            Reintentar
          </button>
        </div>
      ) : cuentas.length === 0 ? (
        <div className="tarjeta p-8 text-center">
          <p className="font-semibold">No hay cuentas abiertas.</p>
          <p className="mt-1 text-sm text-tinta-suave">
            Cuando una mesa o alguien en la barra pide y paga al final, tocá "Nueva cuenta". Los turnos de cancha sin cobrar aparecen solos.
          </p>
        </div>
      ) : visibles.length === 0 ? (
        <p className="tarjeta p-6 text-center text-sm text-tinta-suave">No hay cuentas con ese nombre.</p>
      ) : (
        <>
        <ul className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visibles.map((c) => (
            <TarjetaCuenta
              key={c.clave}
              cuenta={c}
              ahora={ahora}
              onSumar={() => setASumar(c.tipo === "cancha" ? { tipo: "turno", turno: c.turno } : { tipo: "venta", venta: c.venta })}
              onCobrar={() => setACobrar(c)}
              onImprimir={() => imprimirLaCuenta(c)}
              onEditar={() => setAEditar(c.venta)}
              onBorrar={() => setABorrar(c)}
            />
          ))}
        </ul>
        <Paginas paginador={paginador} nombre="cuentas" />
        </>
      )}

      {sinCargoHoy.length > 0 && (
        <details className="tarjeta p-4">
          <summary className="cursor-pointer text-sm font-semibold">
            Productos sin cargo de hoy <span className="cifras font-normal text-tinta-suave">· {unidadesSinCargo} u. · {formatearPesos(totalSinCargo)} a precio de carta</span>
          </summary>
          <ul className="mt-2 divide-y divide-borde text-sm">
            {paginaSinCargo.visibles.map((r) => (
              <li key={r.id} className="flex justify-between gap-3 py-2">
                <span className="min-w-0">
                  <strong>{r.cantidad}x</strong> {r.nombre}
                  <span className="block text-xs text-tinta-suave">
                    {[r.ventas.cliente_nombre || `#${r.ventas.numero}`, (r.detalle ?? "").replace(/^(Sin cargo|Regalo)( · )?/, "")].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="cifras shrink-0 text-sincargo">{formatearPesos(r.valor)}</span>
              </li>
            ))}
          </ul>
          <Paginas paginador={paginaSinCargo.paginador} nombre="productos" />
          <p className="mt-2 text-xs text-tinta-suave">Descuentan el stock. El dueño ve quién anotó cada uno en Actividad.</p>
        </details>
      )}

      <SumarACuenta destino={aSumar} comidas={comidas} categorias={categorias} onCerrar={() => setASumar(null)} onListo={listo(setASumar)} />

      <CobrarVenta venta={aCobrar?.tipo === "mesa" ? aCobrar.venta : null} onCerrar={() => setACobrar(null)} onCobrada={listo(setACobrar)} />

      <Modal abierto={aCobrar?.tipo === "cancha"} onCerrar={() => setACobrar(null)} titulo="Cobrar turno de cancha" ancho="max-w-lg">
        {aCobrar?.tipo === "cancha" && (
          <CobrarTurno key={aCobrar.turno.id} turno={aCobrar.turno} onCerrar={() => setACobrar(null)} onCobrado={listo(setACobrar)} />
        )}
      </Modal>

      <EditarVenta venta={aEditar} comidas={comidas} onCerrar={() => setAEditar(null)} onGuardada={listo(setAEditar)} />

      <Confirmar
        abierto={Boolean(aBorrar)}
        titulo={`Cancelar la cuenta ${aBorrar?.nombre ?? ""}`}
        mensaje="Se borra la cuenta con todo lo anotado (no queda en el historial) y lo que tenía de bebidas o golosinas vuelve al stock. Si ya pagaron, cobrala en vez de cancelarla."
        textoConfirmar="Cancelar cuenta"
        procesando={borrando}
        onConfirmar={borrar}
        onCancelar={() => setABorrar(null)}
      />
    </section>
  );
}

