// Tres semanas de trabajo inventadas, cargadas con las mismas funciones que usa
// el panel. Nombres y montos de fantasía.
import { DUENO, EMPLEADO, herramientas } from "../base/entorno.mjs";

const J = JSON.stringify;
const NOMBRES = "Mesa 1,Mesa 2,Mesa 3,Mesa 4,Mesa 5,Mesa 6,Barra,Julián P.,Carla M.,Los Pérez,Nico,Romina S.,Beto,Familia Ruiz,Agus,Tomás V.,Mesa 7,Mesa 8,Lucía,Quincho".split(",");
const CLIENTES = "Ariel Gómez,Beatriz Luna,Carlos Vera,Daniela Paz,Esteban Ríos,Fabiana Sosa,Gustavo Leiva,Hernán Cruz,Ivana Toledo,Javier Mamaní,Karina Flores,Leandro Quispe,Mariana Díaz,Néstor Aguirre,Olga Romero,Pablo Cardozo,Quimey Soto,Raúl Medina,Silvia Vargas,Tamara Ibarra,Ulises Rojas,Valeria Nieva".split(",");

// Azar repetible: siempre los mismos datos
let semilla = 7;
const azar = () => (semilla = (semilla * 16807) % 2147483647) / 2147483647;
const entre = (a, b) => Math.floor(a + azar() * (b - a + 1));
const uno = (l) => l[entre(0, l.length - 1)];

export async function cargarDatos(db) {
  const { q, uno: fila, como } = herramientas(db);
  await db.exec(`
    insert into auth.users values ('${DUENO.id}', '${DUENO.email}'), ('${EMPLEADO.id}', '${EMPLEADO.email}');
    insert into public.admins (user_id) values ('${DUENO.id}');
    insert into public.admins (user_id, rol) values ('${EMPLEADO.id}', 'empleado');
    delete from public.horarios;   -- la carta siempre abierta, para poder probar pedidos
  `);
  const hoy = (await fila("select public._jornada(now())::text as d")).d;
  const dia = (n) => new Date(Date.parse(hoy) + n * 864e5).toISOString().slice(0, 10);
  const lunes = -((new Date(hoy).getUTCDay() + 6) % 7); // días hasta el lunes de esta semana
  const productos = await q("select c.id, c.nombre, c.precio, c.opciones, k.controla_stock as kiosco from comidas c join categorias k on k.id = c.categoria_id where c.turno = 'noche' and c.activo");
  const cocina = productos.filter((p) => !p.kiosco);
  const kiosco = productos.filter((p) => p.kiosco);
  const buscar = (n) => productos.find((p) => p.nombre === n);

  // Mediodía
  await db.exec(`
    insert into public.categorias (nombre, orden, turno) select 'Platos del mediodía', 1, 'mediodia' where not exists (select 1 from public.categorias where turno = 'mediodia');
    insert into public.comidas (nombre, precio, turno, categoria_id)
    select x.n, x.p, 'mediodia', (select id from public.categorias where turno = 'mediodia' order by orden limit 1)
      from (values ('Milanesa con puré', 9000), ('Ravioles con tuco', 8500), ('Pollo al horno con papas', 9500)) x (n, p);
  `);
  const mediodia = await q("select id, nombre, precio, opciones from comidas where turno = 'mediodia'");

  // Insumos, recetas y costos
  const insumos = {};
  for (const [nombre, unidad, grupo, costo] of [
    ["Carne picada", "kg", "cocina", 9000], ["Pan de burguer", "un", "cocina", 450], ["Queso cheddar", "kg", "cocina", 11000], ["Muzzarella", "kg", "cocina", 8500],
    ["Papas", "kg", "cocina", 1200], ["Harina", "kg", "cocina", 900], ["Aceite", "l", "cocina", 2500], ["Huevos", "un", "cocina", 220], ["Lomito", "kg", "cocina", 14000],
    ["Caja de burguer", "un", "descartables", 260], ["Bolsa de delivery", "un", "descartables", 90], ["Lavandina", "l", "limpieza", 900], ["Detergente", "l", "limpieza", 1800],
  ]) insumos[nombre] = { ...(await como(DUENO, () => fila("insert into insumos (nombre, unidad, grupo) values ($1, $2, $3) returning id", [nombre, unidad, grupo]))), costo, grupo, unidad };
  const receta = (p, variante, lineas, costo = 0) =>
    como(DUENO, () => q("select guardar_costo_plato($1, $2, $3, 0, $4::jsonb)", [p.id, variante, costo, J(lineas.map(([n, cantidad]) => ({ insumo_id: insumos[n].id, cantidad: insumos[n].unidad === "un" ? cantidad : cantidad * 1000 })))])); // las recetas van en gramos o ml
  const variantes = (p) => (p.opciones?.variantes?.length ? p.opciones.variantes.map((v) => v.nombre) : [""]);
  for (const p of cocina) {
    if (["Papas americanas", "Pizza de choclo"].includes(p.nombre)) continue; // sin costo, para ver el aviso
    for (const [i, v] of variantes(p).entries()) {
      if (/^Pizza|Napolitana/.test(p.nombre)) await receta(p, v, [["Harina", 0.35], ["Muzzarella", 0.35], ["Caja de burguer", 1]], 400);
      else if (/^Papas/.test(p.nombre)) await receta(p, v, [["Papas", 0.6], ["Aceite", 0.12]], 200);
      else if (/^Sándwich/.test(p.nombre)) await receta(p, v, [["Lomito", 0.25], ["Papas", 0.3], ["Pan de burguer", 2]], 500);
      else await receta(p, v, [["Carne picada", 0.12 * (i + 1)], ["Pan de burguer", 1], ["Queso cheddar", 0.03 * (i + 1)], ["Caja de burguer", 1]], 300);
    }
  }
  for (const p of mediodia.slice(0, 2)) await receta(p, "", [["Papas", 0.3], ["Aceite", 0.05]], 2500);
  await como(DUENO, () => q(`insert into costos_fijos (nombre, modo, monto, cantidad, rubro, pct_cocina, pct_kiosco, pct_cancha) values
    ('Cocinero', 'turno', 28000, 6, 'personal', 100, 0, 0), ('Ayudante de cocina', 'turno', 20000, 5, 'personal', 100, 0, 0),
    ('Mozo', 'semanal', 95000, 1, 'personal', 70, 30, 0), ('Delivery', 'turno', 15000, 6, 'personal', 100, 0, 0),
    ('Alquiler', 'mensual', 400000, 1, 'local', 50, 20, 30), ('Luz', 'mensual', 180000, 1, 'servicios', 50, 20, 30)`));

  // Clientes de cuenta corriente
  const clientes = [];
  for (const [i, nombre] of CLIENTES.entries())
    clientes.push(await como(DUENO, () => fila("insert into clientes (nombre, telefono, limite_credito) values ($1, $2, $3) returning id", [nombre, `38840000${String(i).padStart(2, "0")}`, i % 4 === 0 ? 60000 : null])));

  // Las semanas arrancan contadas: la primera con un stock fijo, las demás con lo
  // que tendría que haber menos algún faltante
  const contar = async (n, primera) => {
    const hay = primera ? [] : await q("select id, cantidad from public._stock_al($1)", [dia(n)]);
    const contado = (x, unidad) => {
      if (primera) return unidad === "un" ? 120 : 20;
      const c = Number(hay.find((h) => h.id === x.id)?.cantidad ?? 0) * (azar() < 0.4 ? 0.93 : 1);
      return Math.max(0, unidad === "un" ? Math.floor(c) : Math.round(c * 100) / 100);
    };
    await como(DUENO, () => q("select guardar_conteo($1, $2::jsonb)", [dia(n), J([
      ...kiosco.map((p) => ({ comida_id: p.id, contado: contado(p, "un") })),
      ...Object.values(insumos).map((x) => ({ insumo_id: x.id, contado: contado(x, x.unidad) })),
    ])]));
  };
  const comprar = (n) =>
    como(DUENO, () => q("select cargar_compra($1::jsonb, $2, 'Mayorista', 'transferencia')", [J([
      ...kiosco.map((p) => ({ comida_id: p.id, cantidad: 48, total: 48 * Math.round(p.precio * 0.45) })),
      ...Object.values(insumos).map((x) => ({ insumo_id: x.id, cantidad: x.unidad === "un" ? 200 : x.grupo === "limpieza" ? 5 : 25, total: (x.unidad === "un" ? 200 : x.grupo === "limpieza" ? 5 : 25) * x.costo })),
    ]), dia(n)]));

  await contar(lunes - 14, true);
  const vender = (items, pagos, cliente = null, turno = "noche") =>
    como(EMPLEADO, () => fila("select registrar_venta_local($1::jsonb, $2, $3, null, $4::jsonb) as r", [J(items), turno, cliente, pagos && J(pagos)])).then((x) => x.r);
  const pedido = () => {
    const items = [];
    for (let i = entre(1, 2); i > 0; i--) {
      const p = uno(cocina);
      items.push({ comida_id: p.id, cantidad: entre(1, 2), variante: uno(variantes(p)) || null });
    }
    if (azar() < 0.6) items.push({ comida_id: uno(kiosco).id, cantidad: entre(1, 2) });
    return items;
  };

  for (let n = lunes - 14; n <= 0; n++) {
    if (n === lunes - 13 || n === lunes - 6) await comprar(n);
    if (n === lunes - 7) await contar(n);
    const caja = await como(EMPLEADO, () => fila("select abrir_caja(20000, 'noche') as c"));
    const cuantas = n === 0 ? 14 : entre(14, 26);
    for (let i = 0; i < cuantas; i++) {
      const r = azar();
      const mdia = i < 3;
      const items = mdia ? [{ comida_id: uno(mediodia).id, cantidad: entre(1, 3) }] : pedido();
      if (r > 0.95) items[0].regalo = items.length > 1;
      const metodo = r < 0.55 ? "efectivo" : r < 0.92 ? "transferencia" : "cuenta_corriente";
      await vender(items, [{ metodo, monto: null, ...(metodo === "cuenta_corriente" ? { cliente_id: uno(clientes).id } : {}) }], azar() < 0.5 ? uno(NOMBRES) : null, mdia ? "mediodia" : "noche");
    }
    // Cancha: dos turnos cobrados por día
    for (const [k, h] of ["19:00", "21:00"].entries()) {
      const t = await como(EMPLEADO, () => fila("insert into cancha_turnos (fecha, desde, minutos, cliente_nombre, precio) values ($1, $2, 60, $3, 40000) returning id", [dia(n), h, uno(CLIENTES)]));
      if (n < 0 || k === 0) await como(EMPLEADO, () => q("select cobrar_turno_cancha($1, $2::jsonb)", [t.id, J([{ metodo: "transferencia", monto: null }])]));
    }
    await como(EMPLEADO, () => q("insert into caja_movimientos (caja_id, tipo, concepto, monto) values ($1, 'retiro', 'Hielo', 3500)", [caja.c.id]));
    if (n % 3 === 0) await como(DUENO, () => q("insert into gastos (fecha, categoria, tipo, descripcion, monto, estado, metodo, area) values ($1, $2, 'variable', $3, $4, 'pagado', 'efectivo', 'general')", [dia(n), "Otros", uno(["Arreglo de la heladera", "Garrafa", "Publicidad en redes"]), entre(8, 30) * 1000]));
    if (n < 0) {
      const { r } = await como(EMPLEADO, () => fila("select resumen_caja($1) as r", [caja.c.id]));
      const esperado = Number(r.efectivo_esperado ?? r.esperado ?? 0);
      await como(EMPLEADO, () => q("select cerrar_caja($1, $2)", [caja.c.id, Math.max(0, esperado + uno([0, 0, 0, -500, 200]))]));
      // Pasa todo lo de recién a la noche de ese día (sin disparar los avisos de la base)
      const inicio = `(date '${dia(n)}' + time '21:00') at time zone 'America/Argentina/Buenos_Aires'`;
      await db.exec(`set session_replication_role = replica;
        with v as (select id, row_number() over (order by numero) as k from public.ventas where created_at > now() - interval '6 hours' and created_at > '${dia(0)}'::date - interval '1 day')
        update public.ventas x set created_at = ${inicio} + v.k * interval '13 minutes', cerrada_at = ${inicio} + v.k * interval '13 minutes' from v where v.id = x.id;
        update public.pagos p set created_at = v.created_at from public.ventas v where v.id = p.venta_id;
        update public.stock_movimientos m set created_at = v.created_at, fecha = '${dia(n)}' from public.ventas v where v.numero = m.venta_numero;
        update public.caja_movimientos set created_at = ${inicio} where caja_id = '${caja.c.id}';
        update public.cajas set abierta_at = ${inicio} - interval '2 hours', cerrada_at = ${inicio} + interval '6 hours' where id = '${caja.c.id}';
        set session_replication_role = origin;`);
    }
  }
  if (lunes === 0) await contar(0);

  // Cuentas abiertas, pedidos web, turnos fijos y promos
  for (let i = 0; i < 23; i++) await vender(pedido(), null, i < NOMBRES.length ? NOMBRES[i] : `Mesa ${i}`, i % 6 === 0 ? "mediodia" : "noche");
  await como(DUENO, () => q("insert into cancha_fijos (dia_semana, desde, minutos, cliente_nombre, precio) values (extract(dow from date '" + hoy + "')::int, '22:00', 60, 'Los del lunes', 38000), (3, '20:00', 90, 'Papi fútbol', 50000)"));
  const promo = (p) => como(DUENO, () => q("select guardar_promo($1::jsonb)", [J({ desde: hoy, hasta: dia(6), en_carta: true, activa: true, ...p })]));
  const coca = buscar("Coca-Cola 500 ml");
  await promo({ nombre: "Combo de la noche", tipo: "combo", precio: 18000, items: [{ comida_id: buscar("Papas simples").id, cantidad: 1 }, { comida_id: buscar("Pizza muzzarella clásica").id, cantidad: 1 }, { comida_id: coca.id, cantidad: 2 }] });
  await promo({ nombre: "2x1 en burguers", tipo: "nxm", lleva: 2, paga: 1, items: [{ comida_id: buscar("Burguer Cheese").id }] });
  await promo({ nombre: "Pizza americana rebajada", tipo: "precio", precio: 8000, items: [{ comida_id: buscar("Pizza americana").id }] });
  await promo({ nombre: "Gaseosas para el local", tipo: "porcentaje", porcentaje: 15, en_carta: false, items: [{ comida_id: coca.id }] });
  await anonimo(q, coca, db);
  await pedidosEnCurso(db, pedido);
}

// Una noche con mucho movimiento: pedidos de la carta en todos los estados
async function pedidosEnCurso(db, pedido) {
  const { q, anonimo: sinSesion } = herramientas(db);
  const estados = { pendiente: [7, 2, 11], en_preparacion: [5, 12, 38], enviado: [3, 30, 55], entregado: [3, 45, 70] }; // cuántos, desde y hasta hace cuántos minutos
  for (const [estado, [cuantos, desde, hasta]] of Object.entries(estados)) {
    for (let i = 0; i < cuantos; i++) {
      const { r } = (await sinSesion(() => q("select crear_pedido($1::jsonb, $2, $3, '3884000099') as r", [J(pedido()), uno(CLIENTES), azar() < 0.5 ? "Envío a domicilio: Belgrano 450" : "Retira en el local"])))[0];
      const minutos = Math.round(hasta - ((hasta - desde) * i) / Math.max(1, cuantos - 1));
      await db.exec(`set session_replication_role = replica;
        update public.ventas set estado = '${estado}', created_at = now() - interval '${minutos} minutes' where numero = ${Number(r.numero)};
        set session_replication_role = origin;`);
    }
  }
}

// Un pedido que entró por la carta online
async function anonimo(q, coca, db) {
  const { anonimo: sinSesion } = herramientas(db);
  await sinSesion(() => q("select crear_pedido($1::jsonb, 'Ana (web)', null, '3884000099')", [J([{ comida_id: coca.id, cantidad: 2 }])]));
}
