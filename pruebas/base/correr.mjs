// Pruebas de la base: npm run probar-base
//
// Arma una base nueva con supabase/schema.sql, le corre encima todas las
// actualizaciones (dos veces: se tienen que poder repetir) y prueba las
// reglas del negocio como dueño, como empleado y como la carta online.
import { DUENO, EMPLEADO, actualizaciones, crearBase, herramientas, leerSql } from "./entorno.mjs";

const db = await crearBase();
const { q, uno, prueba, rechaza, igual, como, anonimo, resultado } = herramientas(db);
const J = JSON.stringify;

console.log("\nInstalación");
await prueba("schema.sql en una base nueva", () => db.exec(leerSql("schema.sql")));
for (const archivo of actualizaciones()) {
  await prueba(`${archivo} (dos veces)`, async () => {
    await db.exec(leerSql(archivo));
    await db.exec(leerSql(archivo));
  });
}
await prueba("schema.sql se puede volver a correr", () => db.exec(leerSql("schema.sql")));

await db.exec(`
  insert into auth.users values ('${DUENO.id}', '${DUENO.email}'), ('${EMPLEADO.id}', '${EMPLEADO.email}');
  insert into public.admins (user_id) values ('${DUENO.id}');
  insert into public.admins (user_id, rol) values ('${EMPLEADO.id}', 'empleado');
`);
const id = async (nombre) => (await uno("select id from comidas where nombre = $1", [nombre])).id;
const COCA = await id("Coca-Cola 500 ml");
const AGUA = await id("Agua mineral 500 ml");
const BURGUER = await id("Burguer Cheese");
const stock = async (comida) => (await uno("select stock from comidas where id = $1", [comida])).stock;
const venta = (items, pagos = null) =>
  uno("select registrar_venta_local($1::jsonb, 'noche', null, null, $2::jsonb) as r", [J(items), pagos && J(pagos)]).then((x) => x.r);
const EFECTIVO = [{ metodo: "efectivo", monto: null }];

// ---------------------------------------------------------------------------
console.log("\nRoles");
await prueba("mi_rol: dueño y empleado", async () => {
  igual(await como(DUENO, () => uno("select mi_rol() as r").then((x) => x.r)), "dueno", "dueño");
  igual(await como(EMPLEADO, () => uno("select mi_rol() as r").then((x) => x.r)), "empleado", "empleado");
});
await rechaza("el empleado no se puede hacer dueño", () => como(EMPLEADO, () => q("update admins set rol = 'dueno'")), "permission denied");
await rechaza("la carta no puede preguntar roles", () => anonimo(() => q("select mi_rol()")), "permission denied");

// ---------------------------------------------------------------------------
console.log("\nCaja (la abre el empleado)");
let caja;
await prueba("el empleado abre la caja", async () => {
  caja = (await como(EMPLEADO, () => uno("select abrir_caja(1000) as c"))).c.id;
});
await rechaza("el empleado no cambia el efectivo inicial", () =>
  como(EMPLEADO, () => q("update cajas set monto_inicial = 0 where id = $1", [caja])), "efectivo inicial");
await prueba("el empleado sí carga el conteo", () =>
  como(EMPLEADO, () => q(`update cajas set conteo = '{"1000": 1}' where id = $1`, [caja])));
let retiro;
await prueba("el empleado hace un retiro y queda su usuario", async () => {
  retiro = await como(EMPLEADO, () => uno("insert into caja_movimientos (caja_id, tipo, concepto, monto) values ($1, 'retiro', 'Hielo', 500) returning id, usuario", [caja]));
  igual(retiro.usuario, EMPLEADO.email, "usuario");
});
await rechaza("el empleado no borra el retiro", () => como(EMPLEADO, () => q("delete from caja_movimientos where id = $1", [retiro.id])), "Solo el dueño");
await rechaza("el empleado no borra arqueos", () => como(EMPLEADO, () => q("delete from cajas where id = $1", [caja])), "Solo el dueño");

// ---------------------------------------------------------------------------
console.log("\nStock");
await rechaza("nadie escribe el stock a mano (ni el dueño)", () =>
  como(DUENO, () => q("update comidas set stock = 99 where id = $1", [COCA])), "pestaña Stock");
await rechaza("el empleado no ajusta el stock", () => como(EMPLEADO, () => q("select ajustar_stock($1, 50)", [COCA])), "Solo el dueño");
await prueba("el dueño ajusta el stock (conteo)", async () => {
  await como(DUENO, () => q("select ajustar_stock($1, 5, 'Conteo inicial')", [COCA]));
  igual(await stock(COCA), 5, "stock");
});
await prueba("el empleado carga mercadería y suma", async () => {
  await como(EMPLEADO, () => q("select cargar_mercaderia($1::jsonb, 'Remito 123')", [J([{ comida_id: COCA, cantidad: 10 }, { comida_id: AGUA, cantidad: 6 }])]));
  igual(await stock(COCA), 15, "coca");
  igual(await stock(AGUA), 6, "agua (arrancaba sin cargar)");
  const m = await uno("select tipo, cantidad, stock_resultante, usuario, nota from stock_movimientos where comida_id = $1 order by id desc limit 1", [COCA]);
  igual(`${m.tipo} ${m.cantidad} ${m.stock_resultante} ${m.usuario} ${m.nota}`, `ingreso 10 15 ${EMPLEADO.email} Remito 123`, "movimiento");
});
await rechaza("no se carga mercadería de cocina", () =>
  como(EMPLEADO, () => q("select cargar_mercaderia($1::jsonb)", [J([{ comida_id: BURGUER, cantidad: 3 }])])), "kiosco");
let vLocal;
await prueba("vender descuenta y anota la venta en el historial", async () => {
  vLocal = await como(EMPLEADO, () => venta([{ comida_id: COCA, cantidad: 2 }, { comida_id: BURGUER, cantidad: 1, variante: "Doble" }]));
  igual(await stock(COCA), 13, "coca");
  const m = await uno("select tipo, cantidad, venta_numero from stock_movimientos where comida_id = $1 order by id desc limit 1", [COCA]);
  igual(`${m.tipo} ${m.cantidad} ${m.venta_numero}`, `venta -2 ${vLocal.numero}`, "movimiento");
});
await prueba("editar el pedido (2 → 1) devuelve 1", async () => {
  const items = await q("select id, comida_id from venta_items where venta_id = $1", [vLocal.id]);
  await como(EMPLEADO, () => q("select editar_venta($1, $2::jsonb)", [vLocal.id, J(items.map((i) => ({ id: i.id, cantidad: 1 })))]));
  igual(await stock(COCA), 14, "coca");
});
await prueba("cancelar el pedido abierto devuelve el stock", async () => {
  await como(EMPLEADO, () => q("update ventas set estado = 'cancelado' where id = $1", [vLocal.id]));
  igual(await stock(COCA), 15, "coca");
});
await rechaza("pedido web con más de lo que hay", () =>
  anonimo(() => q("select crear_pedido($1::jsonb, 'Ana', null, '3884131570')", [J([{ comida_id: AGUA, cantidad: 7 }])])), "stock suficiente");
await prueba("pedido web con lo justo deja 0 y la carta lo oculta", async () => {
  await anonimo(() => q("select crear_pedido($1::jsonb, 'Ana', null, '3884131570')", [J([{ comida_id: AGUA, cantidad: 6 }])]));
  igual(await stock(AGUA), 0, "agua");
  igual((await anonimo(() => q("select id from comidas where id = $1", [AGUA]))).length, 0, "visible en la carta");
  igual((await anonimo(() => q("select id from comidas where id = $1", [COCA]))).length, 1, "la coca sigue visible");
});
await prueba("en el local se puede vender de más (queda negativo)", async () => {
  await como(EMPLEADO, () => venta([{ comida_id: AGUA, cantidad: 2 }], EFECTIVO));
  igual(await stock(AGUA), -2, "agua");
});

// ---------------------------------------------------------------------------
console.log("\nPermisos del empleado en productos y ventas");
await rechaza("no cambia precios", () => como(EMPLEADO, () => q("update comidas set precio = 1 where id = $1", [COCA])), "solo el dueño");
await prueba("sí marca que no hay", () => como(EMPLEADO, () => q("update comidas set activo = false where id = $1", [BURGUER])));
await prueba("…y vuelve a marcar que hay", () => como(EMPLEADO, () => q("update comidas set activo = true where id = $1", [BURGUER])));
await rechaza("no crea productos", () =>
  como(EMPLEADO, () => q("insert into comidas (nombre, precio, categoria_id) select 'X', 10, categoria_id from comidas where id = $1", [COCA])), "solo el dueño");
await rechaza("no borra productos", () => como(EMPLEADO, () => q("delete from comidas where id = $1", [COCA])), "solo el dueño");
await rechaza("no toca categorías", () => como(EMPLEADO, () => q("update categorias set nombre = 'X' where nombre = 'Bebidas'")), "solo el dueño");
await rechaza("no toca horarios", () => como(EMPLEADO, () => q("update horarios set abierto = false")), "solo el dueño");
await rechaza("no arma el menú del día", () =>
  como(EMPLEADO, () => q("insert into menu_dia (fecha, comida_id) values (current_date, $1)", [BURGUER])), "solo el dueño");
await prueba("el dueño sí cambia precios", () => como(DUENO, () => q("update comidas set precio = 3200 where id = $1", [COCA])));

let cobrada;
await prueba("el empleado cobra una venta y queda quién cobró", async () => {
  cobrada = await como(EMPLEADO, () => venta([{ comida_id: BURGUER, cantidad: 1 }], EFECTIVO));
  igual((await uno("select usuario from pagos where venta_id = $1", [cobrada.id])).usuario, EMPLEADO.email, "usuario del cobro");
});
await rechaza("no borra una venta cobrada", () => como(EMPLEADO, () => q("delete from ventas where id = $1", [cobrada.id])), "solo el dueño");
await rechaza("no anula el cobro", () => como(EMPLEADO, () => q("select anular_cobro($1)", [cobrada.id])), "Solo el dueño");
await rechaza("no cambia el total de una venta a mano", async () => {
  const abierta = await como(EMPLEADO, () => venta([{ comida_id: BURGUER, cantidad: 1 }]));
  await como(EMPLEADO, () => q("update ventas set total = 1 where id = $1", [abierta.id]));
}, "solo podés cambiar el estado");
await rechaza("no agrega productos a una venta por fuera de las funciones", () =>
  como(EMPLEADO, () => q("insert into venta_items (venta_id, nombre, precio_unitario, cantidad, subtotal) values ($1, 'x', 0, 1, 0)", [cobrada.id])), "permission denied");
await prueba("el dueño sí anula el cobro", () => como(DUENO, () => q("select anular_cobro($1)", [cobrada.id])));

// ---------------------------------------------------------------------------
console.log("\nCuentas corrientes y gastos");
let cliente;
await prueba("el empleado crea una cuenta corriente", async () => {
  cliente = (await como(EMPLEADO, () => uno("insert into clientes (nombre) values ('Vecino') returning id"))).id;
});
await prueba("…y le corrige el teléfono", () => como(EMPLEADO, () => q("update clientes set telefono = '388111' where id = $1", [cliente])));
await rechaza("no le cambia el límite de crédito", () =>
  como(EMPLEADO, () => q("update clientes set limite_credito = 999999 where id = $1", [cliente])), "límite de crédito");
await rechaza("no la da de baja", () => como(EMPLEADO, () => q("update clientes set activo = false where id = $1", [cliente])), "límite de crédito");
await prueba("el dueño carga dos gastos (uno con la caja)", () =>
  como(DUENO, async () => {
    await q("insert into gastos (categoria, descripcion, monto, metodo, caja_id) values ('Insumos', 'Hielo', 2000, 'efectivo', $1)", [caja]);
    await q("insert into gastos (categoria, descripcion, monto, metodo) values ('Sueldos', 'Encargado', 500000, 'transferencia')");
  }));
await prueba("el empleado solo ve el gasto de la caja", async () => {
  const filas = await como(EMPLEADO, () => q("select descripcion from gastos"));
  igual(filas.map((f) => f.descripcion).join(","), "Hielo", "gastos visibles");
});
await rechaza("el empleado no carga gastos", () =>
  como(EMPLEADO, () => q("insert into gastos (categoria, descripcion, monto, metodo) values ('x', 'y', 1, 'efectivo')")), "row-level security");

// ---------------------------------------------------------------------------
console.log("\nCancha: precio, señas y cobro");
await rechaza("el empleado no fija el precio de la cancha", () =>
  como(EMPLEADO, () => q("insert into ajustes values ('cancha_precio_hora', 1)")), "solo el dueño");
await prueba("el dueño fija $30.000 la hora", () => como(DUENO, () => q("insert into ajustes values ('cancha_precio_hora', 30000)")));
const reservar = (usuario, fecha, desde, minutos, precio, cliente = "Los pibes") =>
  como(usuario, () =>
    uno("insert into cancha_turnos (fecha, desde, minutos, cliente_nombre, precio) values ($1, $2, $3, $4, $5) returning id",
      [fecha, desde, minutos, cliente, precio])).then((x) => x.id);
await rechaza("el empleado no reserva con otro precio", () => reservar(EMPLEADO, "2030-01-10", "20:00", 60, 25000), "lo define el dueño");
let turno;
await prueba("el empleado reserva al precio del dueño (1 h 30 = $45.000)", async () => {
  turno = await reservar(EMPLEADO, "2030-01-10", "20:00", 90, 45000);
});
await rechaza("se pisa con otro turno", () => reservar(EMPLEADO, "2030-01-10", "21:00", 60, 30000), "ya está reservada");
await prueba("el dueño puede hacer un precio especial", () => reservar(DUENO, "2030-01-10", "22:00", 60, 20000, "Amigos del club"));
await rechaza("la seña no puede ser todo", () =>
  como(EMPLEADO, () => q("select senar_turno_cancha($1, 45000, 'efectivo')", [turno])), "menor que lo que falta");
await prueba("el empleado cobra una seña de $10.000", async () => {
  const r = (await como(EMPLEADO, () => uno("select senar_turno_cancha($1, 10000, 'transferencia') as r", [turno]))).r;
  igual(r.resta, 35000, "resta");
  const resumen = (await como(EMPLEADO, () => uno("select resumen_caja($1) as r", [caja]))).r;
  igual(resumen.ventas_transferencia, 10000, "la seña entró en la caja");
});
await rechaza("no se borra un turno señado", () => como(DUENO, () => q("delete from cancha_turnos where id = $1", [turno])), "señado");
await prueba("al cobrar se cobra solo lo que falta", async () => {
  await como(EMPLEADO, () => q("select cobrar_turno_cancha($1, $2::jsonb)", [turno, J(EFECTIVO)]));
  const pagos = await q("select p.monto, p.nota from pagos p join cancha_turnos t on t.venta_id = p.venta_id where t.id = $1 order by p.created_at, p.monto", [turno]);
  igual(pagos.map((p) => `${Number(p.monto)}${p.nota ? ` ${p.nota}` : ""}`).sort().join(" + "), "10000 Seña + 35000", "pagos");
  igual((await uno("select v.estado from ventas v join cancha_turnos t on t.venta_id = v.id where t.id = $1", [turno])).estado, "cerrado", "estado");
});
let noVino;
await prueba("turno señado que no viene: lo cierra el dueño con la seña", async () => {
  noVino = await reservar(EMPLEADO, "2030-01-11", "19:00", 60, 30000, "Faltó");
  await como(EMPLEADO, () => q("select senar_turno_cancha($1, 5000, 'efectivo')", [noVino]));
  await como(DUENO, () => q("select cerrar_turno_con_sena($1)", [noVino]));
  const v = await uno("select v.estado, v.total from ventas v join cancha_turnos t on t.venta_id = v.id where t.id = $1", [noVino]);
  igual(`${v.estado} ${Number(v.total)}`, "cerrado 5000", "venta");
});
await rechaza("el empleado no cierra con la seña", async () => {
  const t = await reservar(EMPLEADO, "2030-01-12", "19:00", 60, 30000, "Otro");
  await como(EMPLEADO, () => q("select senar_turno_cancha($1, 5000, 'efectivo')", [t]));
  await como(EMPLEADO, () => q("select cerrar_turno_con_sena($1)", [t]));
}, "Solo el dueño");
await rechaza("el empleado no anula cobros de la cancha", () => como(EMPLEADO, () => q("select anular_cobro_cancha($1)", [turno])), "Solo el dueño");

// ---------------------------------------------------------------------------
console.log("\nCancha: turnos fijos");
const martes = (await uno("select (current_date + ((2 - extract(dow from current_date)::int + 7) % 7) + 7)::text as d")).d;
const martesSiguiente = (await uno("select ($1::date + 7)::text as d", [martes])).d;
let fijo;
await prueba("el empleado anota un turno fijo los martes 20:00", async () => {
  fijo = (await como(EMPLEADO, () => uno(
    "insert into cancha_fijos (dia_semana, desde, minutos, cliente_nombre, precio) values (2, '20:00', 60, 'Los del martes', 30000) returning id"))).id;
});
await rechaza("otro fijo no se le pisa", () =>
  como(EMPLEADO, () => q("insert into cancha_fijos (dia_semana, desde, minutos, cliente_nombre, precio) values (2, '20:30', 60, 'Otros', 30000)")), "turno fijo de Los del martes");
await prueba("el martes que viene aparece anotado (una sola vez)", async () => {
  igual((await como(EMPLEADO, () => uno("select preparar_turnos_fijos($1) as n", [martes]))).n, 1, "anotados");
  igual((await como(EMPLEADO, () => uno("select preparar_turnos_fijos($1) as n", [martes]))).n, 0, "segunda vez");
});
await rechaza("un turno suelto no se le pisa", () => reservar(EMPLEADO, martes, "20:00", 60, 30000, "Suelto"), "ya está reservada");
await prueba("en un día pasado no anota nada", async () => {
  igual((await como(EMPLEADO, () => uno("select preparar_turnos_fijos('2020-01-07') as n"))).n, 0, "anotados");
});
await prueba("liberar ese martes no lo vuelve a anotar", async () => {
  await como(EMPLEADO, () => q("delete from cancha_turnos where fijo_id = $1 and fecha = $2", [fijo, martes]));
  igual((await como(EMPLEADO, () => uno("select preparar_turnos_fijos($1) as n", [martes]))).n, 0, "anotados");
});
await prueba("si el dueño cambia el precio, se corrige en los días que vienen", async () => {
  await como(EMPLEADO, () => q("select preparar_turnos_fijos($1)", [martesSiguiente]));
  await como(DUENO, () => q("update cancha_fijos set precio = 25000 where id = $1", [fijo]));
  igual(Number((await uno("select precio from cancha_turnos where fijo_id = $1 and fecha = $2", [fijo, martesSiguiente])).precio), 25000, "precio");
});
await prueba("se señó y después se borró el fijo: el turno señado queda", async () => {
  const t = (await uno("select id from cancha_turnos where fijo_id = $1 and fecha = $2", [fijo, martesSiguiente])).id;
  await como(EMPLEADO, () => q("select senar_turno_cancha($1, 5000, 'efectivo')", [t]));
  await como(DUENO, () => q("delete from cancha_fijos where id = $1", [fijo]));
  igual((await q("select id from cancha_turnos where id = $1", [t])).length, 1, "turno señado");
});

// ---------------------------------------------------------------------------
console.log("\nRegistro de actividad");
await prueba("el empleado no ve el registro", async () => {
  igual((await como(EMPLEADO, () => q("select * from actividad"))).length, 0, "filas");
});
await rechaza("nadie lo puede borrar", () => como(DUENO, () => q("delete from actividad")), "permission denied");
await prueba("el dueño ve quién hizo cada cosa", async () => {
  const filas = await como(DUENO, () => q("select usuario, accion from actividad order by id"));
  const hay = (usuario, accion) => filas.some((f) => f.usuario === usuario && f.accion === accion);
  const faltan = [
    [EMPLEADO.email, "Abrió la caja"],
    [EMPLEADO.email, "Retiro de efectivo"],
    [DUENO.email, "Ajustó el stock"],
    [EMPLEADO.email, "Cargó mercadería"],
    [EMPLEADO.email, "Venta en caja"],
    [EMPLEADO.email, "Editó un pedido"],
    [EMPLEADO.email, "Canceló un pedido"],
    [null, "Pedido web"],
    [EMPLEADO.email, "Cobró"],
    [EMPLEADO.email, "Marcó que no hay"],
    [DUENO.email, "Cambió el precio"],
    [DUENO.email, "Anuló un cobro"],
    [EMPLEADO.email, "Creó una cuenta corriente"],
    [DUENO.email, "Cargó un gasto"],
    [DUENO.email, "Cambió el precio de la cancha"],
    [EMPLEADO.email, "Reservó un turno"],
    [EMPLEADO.email, "Cobró una seña"],
    [DUENO.email, "Cerró un turno con la seña (no vino)"],
    [EMPLEADO.email, "Anotó un turno fijo"],
    [EMPLEADO.email, "Liberó un turno fijo"],
    [DUENO.email, "Borró un turno fijo"],
  ].filter(([u, a]) => !hay(u, a));
  if (faltan.length) throw new Error("faltan: " + faltan.map(([u, a]) => `${a} (${u ?? "carta"})`).join(", "));
});

// ---------------------------------------------------------------------------
console.log("\nPlatos del mediodía sin precio");
const POLLO_LIMON = await id("Pollo al limón");
await prueba("se cargan los 44 platos en 5 categorías, sin precio y no disponibles", async () => {
  const filas = await q(`select c.nombre, count(*)::int as n, bool_and(m.precio is null and not m.activo and m.turno = 'mediodia') as ok
                           from comidas m join categorias c on c.id = m.categoria_id
                          where c.turno = 'mediodia' group by c.nombre`);
  const por = Object.fromEntries(filas.map((f) => [f.nombre, f.n]));
  igual(J(por), J({ ...por, Pollo: 10, Carnes: 12, "Guisos y estofados": 5, Pastas: 9, "Al horno y rellenos": 8 }), "platos por categoría");
  igual(filas.every((f) => f.ok), true, "sin precio y no disponibles");
});
await prueba("la carga no anota 44 líneas en la actividad", async () => {
  igual((await uno("select count(*)::int as n from actividad where accion = 'Creó un producto' and detalle in (select nombre from comidas where turno = 'mediodia')")).n, 0, "líneas");
});
await rechaza("el empleado no lo puede marcar disponible sin precio", () =>
  como(EMPLEADO, () => q("update comidas set activo = true where id = $1", [POLLO_LIMON])), "comidas_precio_activo_check");
await rechaza("no se puede vender sin precio", () =>
  como(EMPLEADO, () => uno("select registrar_venta_local($1::jsonb, 'mediodia', null, null, null) as r", [J([{ comida_id: POLLO_LIMON, cantidad: 1 }])])), "precio_unitario");
await prueba("el dueño le pone precio y queda disponible", async () => {
  await como(DUENO, () => q("update comidas set precio = 9000, activo = true where id = $1", [POLLO_LIMON]));
  const r = await como(EMPLEADO, () => uno("select registrar_venta_local($1::jsonb, 'mediodia', null, null, null) as r", [J([{ comida_id: POLLO_LIMON, cantidad: 2 }])]));
  igual(Number((await uno("select total from ventas where id = $1", [r.r.id ?? r.r])).total), 18000, "total");
  igual((await uno("select detalle from actividad where accion = 'Cambió el precio' order by id desc limit 1")).detalle, "Pollo al limón · sin precio → $ 9000.00", "actividad");
});

// ---------------------------------------------------------------------------
console.log("\nRentabilidad: costos y recetas");
// Cada prueba mira solo lo que agrega: se compara contra la foto de antes
const HOY = (await uno("select (now() at time zone 'America/Argentina/Buenos_Aires')::date::text as d")).d;
const MANANA = (await uno("select ($1::date + 1)::text as d", [HOY])).d;
const datos = () => como(DUENO, () => uno("select datos_rentabilidad($1, $2) as r", [HOY, MANANA])).then((x) => x.r);
const linea = (d, nombre, variante = "") => d.productos.find((p) => p.nombre === nombre && p.variante === variante) ?? { unidades: 0, ventas: 0, costo: 0, sin_costo: 0 };
const guardar = (usuario, comida, variante, costo, minutos, receta = []) =>
  como(usuario, () => q("select guardar_costo_plato($1, $2, $3, $4, $5::jsonb)", [comida, variante, costo, minutos, J(receta)]));
const COCA15 = await id("Coca-Cola 1,5 L");
const PAPAS = await id("Papas simples");
let ins;
await prueba("el dueño carga insumos con su precio por kilo, litro o unidad", async () => {
  const filas = await como(DUENO, () =>
    q("insert into insumos (nombre, unidad, costo) values ('Carne picada', 'kg', 8000), ('Pan', 'un', 400), ('Cheddar', 'kg', 10000), ('Aceite', 'l', 2000), ('Salsa', 'kg', null) returning id, nombre"));
  ins = Object.fromEntries(filas.map((f) => [f.nombre, f.id]));
});
await rechaza("no se repite un insumo", () => como(DUENO, () => q("insert into insumos (nombre) values (' carne PICADA')")), "insumos_nombre_idx");
await prueba("venta anterior a cargar costos: figura como \"sin costo\"", async () => {
  await como(EMPLEADO, () => venta([{ comida_id: PAPAS, cantidad: 1 }], EFECTIVO));
  const p = linea(await datos(), "Papas simples");
  igual(`${p.costo} ${p.sin_costo}`, "0 8000", "costo y sin costo");
});
await prueba("receta simple y doble (150 g y 300 g de carne)", async () => {
  await guardar(DUENO, BURGUER, "Simple", null, 6, [{ insumo_id: ins["Carne picada"], cantidad: 150 }, { insumo_id: ins.Pan, cantidad: 1 }, { insumo_id: ins.Cheddar, cantidad: 30 }]);
  await guardar(DUENO, BURGUER, "Doble", null, 8, [{ insumo_id: ins["Carne picada"], cantidad: 300 }, { insumo_id: ins.Pan, cantidad: 1 }, { insumo_id: ins.Cheddar, cantidad: 60 }, { insumo_id: ins.Aceite, cantidad: 50 }]);
  igual((await uno("select _costo_comida($1, 'Simple') as c", [BURGUER])).c, 1900, "simple: 1200 + 400 + 300");
  igual((await uno("select _costo_comida($1, 'Doble') as c", [BURGUER])).c, 3500, "doble: 2400 + 400 + 600 + 100");
});
await prueba("si a un insumo le falta el precio, el costo no se sabe (no es 0)", async () => {
  await guardar(DUENO, COCA15, "", null, 0, [{ insumo_id: ins.Salsa, cantidad: 10 }]);
  igual((await uno("select _costo_comida($1, '') as c", [COCA15])).c, null, "costo");
  await guardar(DUENO, COCA15, "", null, 0);
});
await prueba("vender guarda el costo de cada variante", async () => {
  const antes = await datos();
  await como(EMPLEADO, () => venta([{ comida_id: BURGUER, cantidad: 2, variante: "Doble", aclaracion: "bien cocida" }, { comida_id: BURGUER, cantidad: 1, variante: "Simple" }], EFECTIVO));
  const d = await datos();
  const dif = (v, campo) => linea(d, "Burguer Cheese", v)[campo] - linea(antes, "Burguer Cheese", v)[campo];
  igual(`${dif("Doble", "ventas")} ${dif("Doble", "costo")}`, "22000 7000", "2 dobles");
  igual(`${dif("Simple", "ventas")} ${dif("Simple", "costo")}`, "7500 1900", "1 simple");
});
await prueba("si después sube la carne, lo ya vendido no cambia y lo nuevo sí", async () => {
  const antes = linea(await datos(), "Burguer Cheese", "Doble");
  await como(DUENO, () => q("update insumos set costo = 10000 where id = $1", [ins["Carne picada"]]));
  igual(linea(await datos(), "Burguer Cheese", "Doble").costo, antes.costo, "costo de lo vendido");
  await como(EMPLEADO, () => venta([{ comida_id: BURGUER, cantidad: 1, variante: "Doble" }], EFECTIVO));
  igual(linea(await datos(), "Burguer Cheese", "Doble").costo - antes.costo, 4100, "la nueva: 3000 + 400 + 600 + 100");
});
await prueba("al cargar el costo a mano, lo vendido sin costo se completa", async () => {
  await guardar(DUENO, PAPAS, "", 2500, 5);
  const p = linea(await datos(), "Papas simples");
  igual(`${p.costo} ${p.sin_costo}`, "2500 0", "costo y sin costo");
});
await prueba("una venta sin cobrar no cuenta", async () => {
  const antes = linea(await datos(), "Papas simples").unidades;
  await como(EMPLEADO, () => venta([{ comida_id: PAPAS, cantidad: 3 }]));
  igual(linea(await datos(), "Papas simples").unidades, antes, "unidades");
});
await rechaza("no se borra un insumo que está en una receta", () => como(DUENO, () => q("delete from insumos where id = $1", [ins.Pan])), "foreign key");

console.log("\nRentabilidad: stock y compras de bebidas");
const control = async (comida) =>
  (await como(DUENO, () => uno("select control_stock($1, $2) as r", [HOY, MANANA]))).r.productos.find((p) => p.id === comida || p.comida_id === comida);
await prueba("primer conteo = stock inicial, no un sobrante", async () => {
  await como(DUENO, () => q("select contar_stock($1::jsonb)", [J([{ comida_id: COCA15, stock_real: 10 }])]));
  const c = await control(COCA15);
  igual(`${c.inicial} ${c.compras} ${c.vendido} ${c.ajustes} ${c.final}`, "10 0 0 0 10", "control");
});
await prueba("comprar 12 a $ 30.000: suma stock, costo $ 2.500 y gasto en Bebidas", async () => {
  igual((await como(DUENO, () => uno("select registrar_compra($1::jsonb, 'Distribuidora', 'transferencia') as t", [J([{ comida_id: COCA15, cantidad: 12, total: 30000 }])]))).t, 30000, "total");
  igual(await stock(COCA15), 22, "stock");
  igual((await uno("select _costo_comida($1, '') as c", [COCA15])).c, 2500, "costo por unidad");
  const g = await uno("select categoria, area, monto, metodo, proveedor, descripcion from gastos where categoria = 'Bebidas'");
  igual(`${g.categoria} ${g.area} ${Number(g.monto)} ${g.metodo} ${g.proveedor} ${g.descripcion}`, "Bebidas kiosco 30000 transferencia Distribuidora Compra: 12 Coca-Cola 1,5 L", "gasto");
});
await prueba("inicial 10 + compré 12 − vendí 5 − faltaron 2 = quedan 15", async () => {
  await como(EMPLEADO, () => venta([{ comida_id: COCA15, cantidad: 5 }], EFECTIVO));
  const antes = (await datos()).faltantes;
  await como(DUENO, () => q("select contar_stock($1::jsonb, 'Conteo del lunes')", [J([{ comida_id: COCA15, stock_real: 15 }])]));
  const c = await control(COCA15);
  igual(`${c.inicial} ${c.compras} ${c.vendido} ${c.ajustes} ${c.final}`, "10 12 5 -2 15", "control");
  igual(c.final, await stock(COCA15), "coincide con el stock");
  igual((await datos()).faltantes - antes, 5000, "las 2 que faltaron, a $ 2.500");
});
await prueba("todos los productos: la cuenta cierra con el stock que hay", async () => {
  const { productos } = (await como(DUENO, () => uno("select control_stock($1, $2) as r", [HOY, MANANA]))).r;
  for (const p of productos) igual(p.final, (await stock(p.comida_id)) ?? 0, p.nombre);
});
await prueba("mirando un período viejo, el stock inicial de hoy sigue siendo el del cierre anterior", async () => {
  const r = (await como(DUENO, () => uno("select control_stock($1, ($1::date + 7)) as r", [MANANA]))).r.productos.find((p) => p.comida_id === COCA15);
  igual(`${r.inicial} ${r.compras} ${r.vendido} ${r.final}`, "15 0 0 15", "semana siguiente");
});
await prueba("si la carga el empleado (sin precio), el dueño le pone el precio después", async () => {
  await como(EMPLEADO, () => q("select cargar_mercaderia($1::jsonb, 'Remito 9')", [J([{ comida_id: COCA15, cantidad: 6 }])]));
  const r = (await como(DUENO, () => uno("select control_stock($1, $2) as r", [HOY, MANANA]))).r;
  const pendiente = r.sin_precio.find((x) => x.nota === "Remito 9");
  await como(DUENO, () => q("select costear_ingreso($1, 18000)", [pendiente.id]));
  igual((await uno("select _costo_comida($1, '') as c", [COCA15])).c, 3000, "costo nuevo");
  igual((await control(COCA15)).compras_monto, 48000, "comprado en el período");
});
await prueba("ponerle precio a una compra vieja no pisa el costo de la última", async () => {
  const vieja = await uno("select id from stock_movimientos where comida_id = $1 and tipo = 'ingreso' order by id limit 1", [COCA15]);
  await como(DUENO, () => q("select costear_ingreso($1, 24000)", [vieja.id]));
  igual((await uno("select _costo_comida($1, '') as c", [COCA15])).c, 3000, "costo");
});
await rechaza("compra sin precio no se puede anotar como gasto", () =>
  como(DUENO, () => q("select registrar_compra($1::jsonb, null, 'efectivo')", [J([{ comida_id: COCA15, cantidad: 1 }])])), "cuánto pagaste");
await prueba("compra pagada con la caja: baja el efectivo del arqueo", async () => {
  const efectivo = async () => Number((await como(DUENO, () => uno("select resumen_caja($1) as r", [caja]))).r.efectivo_esperado);
  const antes = await efectivo();
  await como(DUENO, () => q("select registrar_compra($1::jsonb, null, 'caja')", [J([{ comida_id: COCA15, cantidad: 1, total: 3000 }])]));
  igual(antes - (await efectivo()), 3000, "efectivo");
});

console.log("\nRentabilidad: costos fijos, gastos y permisos");
await prueba("personal por hora, luz mensual y red que dura 10 meses", async () => {
  const filas = await como(DUENO, () => q(`insert into costos_fijos (nombre, modo, monto, cantidad, pct_cocina, pct_kiosco, pct_cancha) values
    ('Cocinero', 'horas', 3000, 40, 100, 0, 0), ('Luz', 'mensual', 100000, 1, 40, 10, 50), ('Red del arco', 'duracion', 60000, 10, 0, 0, 100) returning mensual`));
  igual(filas.map((f) => Number(f.mensual)).join(" "), "520000 100000 6000", "por mes");
});
await rechaza("el reparto tiene que sumar 100", () =>
  como(DUENO, () => q("insert into costos_fijos (nombre, monto, pct_cocina, pct_kiosco, pct_cancha) values ('Gas', 1, 50, 0, 0)")), "costos_fijos_reparto");
await prueba("la mercadería no se cuenta dos veces: va como \"mercaderia\"", async () => {
  await como(DUENO, () => q("insert into gastos (categoria, area, tipo, descripcion, monto, metodo) values ('Mercadería e insumos', 'cocina', 'variable', 'Carne', 80000, 'efectivo'), ('Pelotas', 'cancha', 'variable', 'Pelota rota', 9000, 'efectivo')"));
  const { gastos } = await datos();
  igual(gastos.filter((g) => g.clase === "mercaderia").map((g) => `${g.area} ${g.monto}`).sort().join(), "cocina 80000,kiosco 33000", "compras");
  igual(gastos.find((g) => g.area === "cancha").clase, "variable", "pelota");
});
await prueba("la cancha trae los turnos y las horas cobradas", async () => {
  const { cancha, productos } = await datos();
  igual(`${cancha.turnos} ${cancha.minutos}`, "2 150", "turnos y minutos");
  igual(productos.filter((p) => p.area === "cancha").reduce((a, p) => a + p.ventas, 0), 50000, "ventas (45.000 + seña de 5.000)");
});
await prueba("las ventas del reporte son todas las cobradas", async () => {
  const total = (await datos()).productos.reduce((a, p) => a + p.ventas, 0);
  igual(total, Number((await uno("select sum(total) as t from ventas where estado = 'cerrado'")).t), "total");
});
for (const t of ["insumos", "recetas", "comida_costos", "venta_costos", "compra_costos", "costos_fijos", "costos_ajustes"]) {
  await prueba(`el empleado no ve ${t}`, async () => igual((await como(EMPLEADO, () => q(`select * from ${t}`))).length, 0, "filas"));
  await rechaza(`la carta no puede leer ${t}`, () => anonimo(() => q(`select * from ${t}`)), "permission denied");
}
await rechaza("el empleado no carga insumos", () => como(EMPLEADO, () => q("insert into insumos (nombre) values ('x')")), "row-level security");
await rechaza("el empleado no guarda costos", () => guardar(EMPLEADO, PAPAS, "", 1, 0), "solo el dueño");
await rechaza("el empleado no pide la rentabilidad", () => como(EMPLEADO, () => q("select datos_rentabilidad($1, $2)", [HOY, MANANA])), "solo el dueño");
await rechaza("el empleado no pide el control de stock", () => como(EMPLEADO, () => q("select control_stock($1, $2)", [HOY, MANANA])), "solo el dueño");
await rechaza("el empleado no carga compras con precio", () => como(EMPLEADO, () => q("select registrar_compra('[]'::jsonb)")), "solo el dueño");
await rechaza("la carta no llama a la rentabilidad", () => anonimo(() => q("select datos_rentabilidad($1, $2)", [HOY, MANANA])), "permission denied");
await rechaza("nadie calcula costos por fuera", () => como(EMPLEADO, () => q("select _costo_comida($1, '')", [PAPAS])), "permission denied");

const { fallas, total } = resultado();
console.log(fallas ? `\n${fallas} de ${total} pruebas fallaron\n` : `\nLas ${total} pruebas dieron bien\n`);
process.exit(fallas ? 1 : 0);
