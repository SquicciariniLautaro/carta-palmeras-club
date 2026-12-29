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
await prueba("sí cambia precios (y queda en la actividad)", () => como(EMPLEADO, () => q("update comidas set precio = 3100 where id = $1", [COCA])));
await prueba("sí marca que no hay", () => como(EMPLEADO, () => q("update comidas set activo = false where id = $1", [BURGUER])));
await prueba("…y vuelve a marcar que hay", () => como(EMPLEADO, () => q("update comidas set activo = true where id = $1", [BURGUER])));
await prueba("sí crea productos", () =>
  como(EMPLEADO, () => q("insert into comidas (nombre, precio, categoria_id) select 'Producto del empleado', 10, categoria_id from comidas where id = $1", [COCA])));
await rechaza("no borra productos", () => como(EMPLEADO, () => q("delete from comidas where nombre = 'Producto del empleado'")), "solo el dueño");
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
// Los de las 00:00 se guardan con la fecha real (el día siguiente) y se ven en la grilla de la noche anterior
await prueba("turno de las 00:00 después del de las 23:00", async () => {
  await reservar(EMPLEADO, "2030-01-22", "23:00", 60, 30000, "Los de las 23");
  await reservar(EMPLEADO, "2030-01-23", "00:00", 60, 30000, "Los de las 00");
});
await rechaza("el de las 00:00 se pisa con uno de las 23:00 que dura 2 h", async () => {
  await reservar(EMPLEADO, "2030-01-20", "23:00", 120, 60000, "Largo");
  await reservar(EMPLEADO, "2030-01-21", "00:00", 60, 30000, "Pisado");
}, "ya está reservada");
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
console.log("\nPlatos del mediodía");
const POLLO_LIMON = await id("Pollo al limón");
await prueba("los 44 platos en 5 categorías quedan a $ 7.500 y disponibles", async () => {
  const filas = await q(`select c.nombre, count(*)::int as n, bool_and(m.precio = 7500 and m.activo and m.turno = 'mediodia') as ok
                           from comidas m join categorias c on c.id = m.categoria_id
                          where c.turno = 'mediodia' and not c.controla_stock group by c.nombre`);
  const por = Object.fromEntries(filas.map((f) => [f.nombre, f.n]));
  igual(J(por), J({ ...por, Pollo: 10, Carnes: 12, "Guisos y estofados": 5, Pastas: 9, "Al horno y rellenos": 8 }), "platos por categoría");
  igual(filas.every((f) => f.ok), true, "a $ 7.500 y disponibles");
});
await prueba("la carga y el cambio de precio no anotan una línea por plato en la actividad", async () => {
  igual((await uno("select count(*)::int as n from actividad where accion in ('Creó un producto', 'Cambió el precio') and detalle like 'Pollo al limón%'")).n, 0, "líneas");
  igual((await uno("select count(*)::int as n from actividad where accion = 'Puso $ 7.500 a los platos del mediodía'")).n, 1, "una sola vez");
});
await prueba("volver a correr la actualización no pisa los precios", async () => {
  await como(DUENO, () => q("update comidas set precio = 9000 where id = $1", [POLLO_LIMON]));
  const archivo = actualizaciones().find((a) => a.includes("cuentas-cancha-regalos"));
  await db.exec(leerSql(archivo));
  igual(Number((await uno("select precio from comidas where id = $1", [POLLO_LIMON])).precio), 9000, "precio");
  igual((await uno("select detalle from actividad where accion = 'Cambió el precio' order by id desc limit 1")).detalle, "Pollo al limón · $ 7500.00 → $ 9000.00", "actividad");
});
let SIN_PRECIO;
await prueba("un plato nuevo se puede cargar sin precio (no disponible)", async () => {
  SIN_PRECIO = (await como(DUENO, () =>
    uno("insert into comidas (nombre, precio, activo, categoria_id) select 'Plato a definir', null, false, categoria_id from comidas where id = $1 returning id", [POLLO_LIMON]))).id;
});
await rechaza("el empleado no lo puede marcar disponible sin precio", () =>
  como(EMPLEADO, () => q("update comidas set activo = true where id = $1", [SIN_PRECIO])), "comidas_precio_activo_check");
await rechaza("no se puede vender sin precio", () =>
  como(EMPLEADO, () => uno("select registrar_venta_local($1::jsonb, 'mediodia', null, null, null) as r", [J([{ comida_id: SIN_PRECIO, cantidad: 1 }])])), "precio_unitario");

// ---------------------------------------------------------------------------
console.log("\nCuentas abiertas (mesas y barra) y regalos");
const totalDe = async (venta) => Number((await uno("select total from ventas where id = $1", [venta])).total);
const lineas = (venta) => q("select nombre, cantidad, precio_unitario::float as precio, subtotal::float as subtotal, regalo, precio_lista::float as lista, detalle from venta_items where venta_id = $1 order by nombre, regalo", [venta]);
let mesa;
await prueba("una venta en caja sin cobrar queda como cuenta abierta (fuera del tablero)", async () => {
  mesa = (await como(EMPLEADO, () => uno("select registrar_venta_local($1::jsonb, 'noche', 'Mesa 4', null, null) as r", [J([{ comida_id: COCA, cantidad: 2 }])]))).r;
  const v = await uno("select es_cuenta, estado from ventas where id = $1", [mesa.id]);
  igual(`${v.es_cuenta} ${v.estado}`, "true entregado", "cuenta");
});
await prueba("sumar a la cuenta junta las líneas iguales y descuenta el stock una vez", async () => {
  const antes = await stock(COCA);
  await como(EMPLEADO, () => q("select sumar_a_cuenta($1, $2::jsonb)", [mesa.id, J([{ comida_id: COCA, cantidad: 3 }, { comida_id: BURGUER, cantidad: 1 }])]));
  igual(await stock(COCA), antes - 3, "stock");
  const l = await lineas(mesa.id);
  igual(l.filter((x) => x.nombre === "Coca-Cola 500 ml").map((x) => x.cantidad).join(","), "5", "una sola línea de coca");
  igual(await totalDe(mesa.id), 5 * 3200 + 7500, "total");
  igual((await q("select cantidad from stock_movimientos where comida_id = $1 order by id desc limit 1", [COCA]))[0].cantidad, -3, "un solo movimiento");
});
await prueba("un regalo va a $ 0, descuenta stock y guarda lo que vale", async () => {
  const antes = await stock(COCA);
  await como(EMPLEADO, () => q("select sumar_a_cuenta($1, $2::jsonb)", [mesa.id, J([{ comida_id: COCA, cantidad: 1, regalo: true, aclaracion: "de la casa" }])]));
  igual(await stock(COCA), antes - 1, "stock");
  const r = (await lineas(mesa.id)).find((x) => x.regalo);
  igual(`${r.precio} ${r.subtotal} ${r.lista} ${r.detalle}`, `0 0 3200 Regalo · "de la casa"`, "línea");
  igual(await totalDe(mesa.id), 5 * 3200 + 7500, "el total no cambia");
  const a = await uno("select usuario, detalle, monto from actividad where accion = 'Anotó un regalo' order by id desc limit 1");
  igual(`${a.usuario} ${Number(a.monto)}`, `${EMPLEADO.email} 3200`, "actividad");
});
await rechaza("la carta online no puede pedir regalos", () =>
  anonimo(() => q("select crear_pedido($1::jsonb, 'Ana', null, '3884131570')", [J([{ comida_id: COCA, cantidad: 1, regalo: true }])])), "datos inválidos");
await prueba("se cobra la cuenta y deja de estar abierta", async () => {
  await como(EMPLEADO, () => q("select cobrar_venta($1, $2::jsonb)", [mesa.id, J(EFECTIVO)]));
  igual((await uno("select estado from ventas where id = $1", [mesa.id])).estado, "cerrado", "estado");
});
await rechaza("a una cuenta cobrada no se le suma", () =>
  como(EMPLEADO, () => q("select sumar_a_cuenta($1, $2::jsonb)", [mesa.id, J([{ comida_id: COCA, cantidad: 1 }])])), "ya está cobrada");
let soloRegalo;
await prueba("un regalo suelto (sin cuenta) se cierra en $ 0 sin cobro", async () => {
  soloRegalo = (await como(EMPLEADO, () => uno("select registrar_venta_local($1::jsonb, 'noche', 'Regalo', null, '[]'::jsonb) as r", [J([{ comida_id: COCA, cantidad: 2, regalo: true }])]))).r;
  igual(`${soloRegalo.estado} ${Number(soloRegalo.total)}`, "cerrado 0", "venta");
});
await rechaza("el empleado no borra un regalo ya cerrado", () => como(EMPLEADO, () => q("delete from ventas where id = $1", [soloRegalo.id])), "solo el dueño");
await rechaza("…ni lo reabre", () => como(EMPLEADO, () => q("update ventas set estado = 'entregado' where id = $1", [soloRegalo.id])), "solo el dueño");
await rechaza("una cuenta con algo para cobrar no se cierra sin cobro", () =>
  como(EMPLEADO, () => uno("select registrar_venta_local($1::jsonb, 'noche', null, null, '[]'::jsonb) as r", [J([{ comida_id: COCA, cantidad: 1 }])])), "Indicá cómo se pagó");

// ---------------------------------------------------------------------------
console.log("\nCancha: consumos en la cuenta del turno");
let tc;
const ventaTurno = async (t) => (await uno("select venta_id from cancha_turnos where id = $1", [t])).venta_id;
await prueba("se suman bebidas y una cerveza de regalo al turno", async () => {
  tc = await reservar(EMPLEADO, "2030-02-01", "20:00", 60, 30000, "Los del viernes");
  await como(EMPLEADO, () => q("select sumar_a_turno_cancha($1, $2::jsonb)", [tc, J([{ comida_id: AGUA, cantidad: 4 }, { comida_id: COCA, cantidad: 1, regalo: true, aclaracion: "con el alquiler" }])]));
  const v = await ventaTurno(tc);
  igual(await totalDe(v), 30000 + 4 * 2000, "alquiler + consumos");
  igual((await lineas(v)).map((x) => `${x.cantidad}x ${x.nombre}${x.regalo ? " (regalo)" : ""}`).join(", "),
    "4x Agua mineral 500 ml, 1x Alquiler de cancha, 1x Coca-Cola 500 ml (regalo)", "cuenta");
});
await rechaza("el alquiler no se saca desde la cuenta", async () => {
  const v = await ventaTurno(tc);
  const items = await q("select id, cantidad from venta_items where venta_id = $1 and comida_id is not null", [v]);
  await como(EMPLEADO, () => q("select editar_venta($1, $2::jsonb)", [v, J(items)]));
}, "alquiler de la cancha");
await prueba("la seña tiene en cuenta los consumos", async () => {
  const r = (await como(EMPLEADO, () => uno("select senar_turno_cancha($1, 10000, 'efectivo') as r", [tc]))).r;
  igual(r.resta, 28000, "resta");
});
await rechaza("no se cierra con la seña si tiene consumos", () => como(DUENO, () => q("select cerrar_turno_con_sena($1)", [tc])), "consumos");
await prueba("al cobrar se cobra todo junto (menos la seña)", async () => {
  await como(EMPLEADO, () => q("select cobrar_turno_cancha($1, $2::jsonb)", [tc, J(EFECTIVO)]));
  const pagos = await q("select monto::float as m from pagos where venta_id = $1 order by monto", [await ventaTurno(tc)]);
  igual(pagos.map((p) => p.m).join(" + "), "10000 + 28000", "pagos");
});
await rechaza("a un turno cobrado no se le suman consumos", () =>
  como(EMPLEADO, () => q("select sumar_a_turno_cancha($1, $2::jsonb)", [tc, J([{ comida_id: AGUA, cantidad: 1 }])])), "ya está cobrado");
await prueba("anular el cobro deja la cuenta con sus consumos, abierta", async () => {
  const v = await ventaTurno(tc);
  await como(DUENO, () => q("select anular_cobro_cancha($1)", [tc]));
  const x = await uno("select estado, total from ventas where id = $1", [v]);
  igual(`${x.estado} ${Number(x.total)}`, "entregado 38000", "venta");
  igual((await uno("select count(*)::int as n from pagos where venta_id = $1", [v])).n, 0, "pagos");
});
await prueba("sacar todos los consumos borra la cuenta y el turno queda reservado", async () => {
  const v = await ventaTurno(tc);
  const alquiler = await q("select id, cantidad from venta_items where venta_id = $1 and comida_id is null", [v]);
  const agua = await stock(AGUA);
  await como(EMPLEADO, () => q("select editar_venta($1, $2::jsonb)", [v, J(alquiler)]));
  igual(await ventaTurno(tc), null, "venta del turno");
  igual(await stock(AGUA), agua + 4, "el agua vuelve al stock");
  await como(EMPLEADO, () => q("delete from cancha_turnos where id = $1", [tc]));
});

// ---------------------------------------------------------------------------
console.log("\nCuentas corrientes: perdonar deuda");
const saldoDe = async (c) => Number((await uno("select saldo from clientes_saldos where id = $1", [c])).saldo);
const resumenDe = async (c) => (await uno("select _resumen_caja($1) as r", [c])).r;
let deudor;
await prueba("le fían $6.000 a los del partido", async () => {
  deudor = (await como(EMPLEADO, () => uno("insert into clientes (nombre) values ('Los del partido') returning id"))).id;
  await como(EMPLEADO, () => venta([{ comida_id: AGUA, cantidad: 3 }], [{ metodo: "cuenta_corriente", monto: null, cliente_id: deudor }]));
  igual(await saldoDe(deudor), 6000, "saldo");
});
await rechaza("el empleado no perdona deudas", () => como(EMPLEADO, () => q("select perdonar_deuda($1)", [deudor])), "Solo el dueño");
await rechaza("el empleado no anota un perdón a mano", () =>
  como(EMPLEADO, () => q("insert into cuenta_perdones (cliente_id, monto) values ($1, 6000)", [deudor])), "permission denied");
await rechaza("no se perdona más de lo que debe", () => como(DUENO, () => q("select perdonar_deuda($1, 7000)", [deudor])), "mayor a lo que debe");
let antesPerdon;
await prueba("el dueño perdona una parte ($1.000) y no toca la caja", async () => {
  antesPerdon = await resumenDe(caja);
  const r = (await como(DUENO, () => uno("select perdonar_deuda($1, 1000, 'Ganaron el partido') as r", [deudor]))).r;
  igual(r.saldo, 5000, "saldo");
  igual((await resumenDe(caja)).efectivo_esperado, antesPerdon.efectivo_esperado, "efectivo esperado");
});
await prueba("perdona el resto y lo da de baja", async () => {
  const r = (await como(DUENO, () => uno("select perdonar_deuda($1, null, 'No va a pagar', true) as r", [deudor]))).r;
  igual(r.perdonado, 5000, "perdonado");
  const c = await como(EMPLEADO, () => uno("select saldo, total_perdonado, activo from clientes_saldos where id = $1", [deudor]));
  igual(`${Number(c.saldo)} ${Number(c.total_perdonado)} ${c.activo}`, "0 6000 false", "cuenta");
  igual((await resumenDe(caja)).total_vendido, antesPerdon.total_vendido, "total vendido");
});
await rechaza("sin deuda no hay nada que perdonar", () => como(DUENO, () => q("select perdonar_deuda($1)", [deudor])), "no tiene deuda");
await prueba("el empleado ve los perdones y quedan en Actividad", async () => {
  igual((await como(EMPLEADO, () => q("select monto from cuenta_perdones where cliente_id = $1", [deudor]))).length, 2, "perdones");
  igual((await uno("select count(*)::int as n from actividad where accion = 'Perdonó una deuda'")).n, 2, "actividad");
});
await rechaza("la carta online no ve los perdones", () => anonimo(() => q("select * from cuenta_perdones")), "permission denied");

// ---------------------------------------------------------------------------
console.log("\nArqueo: turno señado en un arqueo y cobrado en otro");
let tArqueo;
let cancha0;
let caja2;
await prueba("seña de $8.000 en el arqueo 1 y se cierra", async () => {
  cancha0 = Number((await resumenDe(caja)).vendido_cancha);
  tArqueo = await reservar(EMPLEADO, "2030-03-01", "20:00", 60, 30000, "Seña y resto");
  await como(EMPLEADO, () => q("select senar_turno_cancha($1, 8000, 'efectivo')", [tArqueo]));
  await como(EMPLEADO, () => q("select cerrar_caja($1, 0)", [caja]));
});
await prueba("el resto ($22.000) entra en el arqueo 2 y cada uno muestra lo suyo", async () => {
  caja2 = (await como(EMPLEADO, () => uno("select abrir_caja(0) as c"))).c.id;
  await como(EMPLEADO, () => q("select cobrar_turno_cancha($1, $2::jsonb)", [tArqueo, J(EFECTIVO)]));
  const r2 = await resumenDe(caja2);
  igual(`${Number(r2.vendido_cancha)} ${Number(r2.total_vendido)}`, "22000 22000", "arqueo 2");
  igual(Number((await resumenDe(caja)).vendido_cancha) - cancha0, 8000, "arqueo 1 (solo la seña)");
});
await prueba("noche + mediodía + cancha = total vendido", async () => {
  for (const c of [caja, caja2]) {
    const r = await resumenDe(c);
    igual(Number(r.vendido_noche) + Number(r.vendido_mediodia) + Number(r.vendido_cancha), Number(r.total_vendido), "suma");
  }
});
await prueba("la actualización corrige los arqueos cerrados", async () => {
  await db.exec("alter table cajas disable trigger cajas_bloquear_cerrada; update cajas set resumen = resumen || '{\"vendido_cancha\": 999999}' where id = '" + caja + "'; alter table cajas enable trigger cajas_bloquear_cerrada;");
  await db.exec(leerSql("actualizacion-2026-12-17-perdones-y-arqueo.sql"));
  const r = (await uno("select resumen from cajas where id = $1", [caja])).resumen;
  igual(Number(r.vendido_cancha) - cancha0, 8000, "vendido cancha guardado");
  igual((await uno("select estado from cajas where id = $1", [caja])).estado, "cerrada", "sigue cerrada");
});

// ---------------------------------------------------------------------------
console.log("\nRentabilidad: costos y recetas");
// Cada prueba mira solo lo que agrega: se compara contra la foto de antes
const HOY = (await uno("select _jornada(now())::text as d")).d;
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
await prueba("una bebida vendida al mediodía sale de la misma heladera y cuenta como kiosco", async () => {
  const antes = await stock(COCA);
  const v = await datos();
  await como(EMPLEADO, () => q("select registrar_venta_local($1::jsonb, 'mediodia', null, null, $2::jsonb)", [J([{ comida_id: COCA, cantidad: 2 }]), J(EFECTIVO)]));
  igual(antes - (await stock(COCA)), 2, "stock");
  const d = (await datos()).productos.filter((p) => p.nombre === "Coca-Cola 500 ml");
  igual(d.map((p) => p.area).join(), "kiosco", "área");
  igual(d[0].unidades - linea(v, "Coca-Cola 500 ml").unidades, 2, "unidades");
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
await prueba("lo que consumen en la cancha va a su área y con su costo, no al alquiler", async () => {
  const antes = await datos();
  await guardar(DUENO, AGUA, "", 700, 0);
  const t = (await como(EMPLEADO, () => uno("insert into cancha_turnos (fecha, desde, minutos, cliente_nombre, precio) values ($1::date + 40, '10:00', 60, 'Rentabilidad', 30000) returning id", [HOY]))).id;
  await como(EMPLEADO, () => q("select sumar_a_turno_cancha($1, $2::jsonb)", [t, J([{ comida_id: AGUA, cantidad: 3 }, { comida_id: BURGUER, cantidad: 1, variante: "Simple" }])]));
  await como(EMPLEADO, () => q("select cobrar_turno_cancha($1, $2::jsonb)", [t, J(EFECTIVO)]));
  const d = await datos();
  const area = (x, id) => x.productos.filter((p) => p.area === id).reduce((a, p) => ({ ventas: a.ventas + Number(p.ventas), costo: a.costo + Number(p.costo) }), { ventas: 0, costo: 0 });
  igual(area(d, "cancha").ventas - area(antes, "cancha").ventas, 30000, "cancha: solo el alquiler");
  igual(`${d.cancha.turnos - antes.cancha.turnos} ${d.cancha.minutos - antes.cancha.minutos}`, "1 60", "un turno de una hora");
  igual(area(d, "cancha").costo, 0, "el alquiler no tiene costo de mercadería");
  igual(linea(d, "Agua mineral 500 ml").unidades - linea(antes, "Agua mineral 500 ml").unidades, 3, "aguas");
  igual(d.productos.find((p) => p.nombre === "Agua mineral 500 ml").area, "kiosco", "área del agua");
  igual(area(d, "noche").ventas - area(antes, "noche").ventas, 7500, "la burguer va a la cocina");
});
await prueba("un regalo no suma ventas pero sí lo que costó (también con variante)", async () => {
  const antes = linea(await datos(), "Burguer Cheese", "Doble");
  const costo = Number((await uno("select _costo_comida($1, 'Doble') as c", [BURGUER])).c);
  await como(EMPLEADO, () => venta([{ comida_id: BURGUER, cantidad: 1, variante: "Doble", regalo: true }], []));
  const d = linea(await datos(), "Burguer Cheese", "Doble");
  igual(`${d.ventas - antes.ventas} ${d.costo - antes.costo}`, `0 ${costo}`, "ventas y costo");
});
await prueba("las deudas perdonadas se informan aparte", async () =>
  igual(Number((await datos()).perdones), Number((await uno("select coalesce(sum(monto), 0) as m from cuenta_perdones")).m), "perdones"));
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
  const efectivo = async () => Number((await como(DUENO, () => uno("select resumen_caja($1) as r", [caja2]))).r.efectivo_esperado);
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
  const t = await uno("select count(*)::int as n, sum(c.minutos)::int as m from cancha_turnos c join ventas v on v.id = c.venta_id where v.estado = 'cerrado'");
  igual(`${cancha.turnos} ${cancha.minutos}`, `${t.n} ${t.m}`, "turnos y minutos");
  // Los alquileres (y las señas de los que no vinieron) son las líneas sin producto
  const alquiler = await uno("select sum(i.subtotal)::float as t from venta_items i join ventas v on v.id = i.venta_id where v.turno = 'cancha' and v.estado = 'cerrado' and i.comida_id is null");
  igual(productos.filter((p) => p.area === "cancha").reduce((a, p) => a + p.ventas, 0), alquiler.t, "ventas");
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

// ---------------------------------------------------------------------------
// Más arriba se volvieron a correr actualizaciones viejas, que pisan funciones
await db.exec(leerSql(actualizaciones().at(-1)));
console.log("\nRediseño: jornada de 6 a 6");
await prueba("la madrugada es de la noche anterior y la semana corta el lunes a las 6", async () => {
  const j = async (t) => (await uno("select _jornada($1::timestamptz)::text as d", [t])).d;
  igual(await j("2026-12-28 02:30-03"), "2026-12-27", "lunes 2:30 → domingo");
  igual(await j("2026-12-28 05:59-03"), "2026-12-27", "lunes 5:59 → domingo");
  igual(await j("2026-12-28 06:00-03"), "2026-12-28", "lunes 6:00 → lunes");
  igual((await uno("select _inicio_jornada('2026-12-28') = '2026-12-28 06:00-03'::timestamptz as r")).r, true, "inicio");
});

console.log("\nRediseño: promos");
const JORNADA = (await uno("select _jornada(now())::text as d")).d;
const dia = async (n) => (await uno("select ($1::date + $2::int)::text as d", [JORNADA, n])).d;
const guardarPromo = (quien, p) => como(quien, () => uno("select guardar_promo($1::jsonb) as id", [J({ desde: JORNADA, activa: true, ...p })])).then((x) => x.id);
const lineasDe = (v) => q("select nombre, detalle, precio_unitario::float as precio, cantidad, subtotal::float, regalo, precio_lista::float as lista, promo_nombre, promo_grupo from venta_items where venta_id = $1 order by promo_grupo nulls first, regalo, precio_unitario desc", [v.id]);
const precio = async (c, v = "") => Number((await uno("select _precio_lista($1, $2) as p", [c, v])).p);
const pCoca = await precio(COCA), pPapas = await precio(PAPAS), pDoble = await precio(BURGUER, "Doble");
await rechaza("el empleado no crea promos", () => guardarPromo(EMPLEADO, { nombre: "x", tipo: "precio", precio: 1, items: [{ comida_id: COCA }] }), "solo el dueño");
await rechaza("una promo sin precio no se guarda", () => guardarPromo(DUENO, { nombre: "x", tipo: "precio", items: [{ comida_id: COCA }] }), "promos_valores");
await rechaza("un combo más caro que por separado no se guarda", () =>
  guardarPromo(DUENO, { nombre: "x", tipo: "combo", precio: 999999, items: [{ comida_id: COCA }, { comida_id: PAPAS }] }), "menos que los productos");
let pDesc;
await prueba("20% en la doble: se aplica solo, y guarda el precio de lista", async () => {
  pDesc = await guardarPromo(DUENO, { nombre: "20% doble", tipo: "porcentaje", porcentaje: 20, items: [{ comida_id: BURGUER, variante: "Doble" }] });
  const v = await como(EMPLEADO, () => venta([{ comida_id: BURGUER, cantidad: 2, variante: "Doble" }, { comida_id: BURGUER, cantidad: 1, variante: "Simple" }], EFECTIVO));
  const l = await lineasDe(v);
  const d = l.find((x) => x.detalle.startsWith("Doble"));
  igual(`${d.precio} ${d.lista} ${d.promo_nombre}`, `${Math.round(pDoble * 0.8)} ${pDoble} 20% doble`, "doble");
  igual(l.find((x) => x.detalle.startsWith("Simple")).promo_nombre, null, "la simple no");
});
await prueba("la carta no la cobra rebajada si no está marcada para la carta", async () => {
  igual((await anonimo(() => q("select id from promos"))).length, 0, "la carta no la ve");
  const r = (await anonimo(() => uno("select crear_pedido($1::jsonb, 'Ana', null, '3884131570') as r", [J([{ comida_id: BURGUER, cantidad: 1, variante: "Doble" }])]))).r;
  igual(Number(r.total), pDoble, "total");
  await guardarPromo(DUENO, { id: pDesc, nombre: "20% doble", tipo: "porcentaje", porcentaje: 20, en_carta: true, items: [{ comida_id: BURGUER, variante: "Doble" }] });
  igual((await anonimo(() => q("select id from promos"))).length, 1, "ahora la ve");
  igual((await anonimo(() => q("select promo_id from promo_items"))).length, 1, "y sus productos");
  const r2 = (await anonimo(() => uno("select crear_pedido($1::jsonb, 'Ana', null, '3884131570') as r", [J([{ comida_id: BURGUER, cantidad: 1, variante: "Doble" }])]))).r;
  igual(Number(r2.total), Math.round(pDoble * 0.8), "total con promo");
});
await prueba("vencida, futura, apagada o de otro día no se aplica", async () => {
  const total = async () => Number((await como(EMPLEADO, () => venta([{ comida_id: BURGUER, cantidad: 1, variante: "Doble" }], EFECTIVO))).total);
  const dow = (await uno("select extract(dow from $1::date)::int as d", [JORNADA])).d;
  const base = { id: pDesc, nombre: "20% doble", tipo: "porcentaje", porcentaje: 20, items: [{ comida_id: BURGUER, variante: "Doble" }] };
  for (const [que, extra] of [["vencida", { desde: await dia(-5), hasta: await dia(-1) }], ["futura", { desde: await dia(1) }], ["apagada", { activa: false }], ["otro día", { dias: [(dow + 1) % 7] }]]) {
    await guardarPromo(DUENO, { ...base, ...extra });
    igual(await total(), pDoble, que);
  }
  await guardarPromo(DUENO, { ...base, dias: [dow], hasta: JORNADA });
  igual(await total(), Math.round(pDoble * 0.8), "hoy sí");
  await como(DUENO, () => q("update promos set activa = false where id = $1", [pDesc]));
});
let vCombo, combo;
await prueba("combo: reparte el precio, descuenta el stock y suma justo", async () => {
  const antes = await stock(COCA);
  const comboPrecio = pDoble + pPapas + 2 * pCoca - 1001;
  combo = await guardarPromo(DUENO, { nombre: "Combo noche", tipo: "combo", precio: comboPrecio, items: [{ comida_id: BURGUER, variante: "Doble" }, { comida_id: PAPAS }, { comida_id: COCA, cantidad: 2 }] });
  vCombo = await como(EMPLEADO, () => venta([{ promo_id: combo, cantidad: 3 }]));
  igual(Number(vCombo.total), comboPrecio * 3, "total");
  igual(antes - (await stock(COCA)), 6, "cocas");
  const l = await lineasDe(vCombo);
  igual(l.reduce((a, x) => a + x.subtotal, 0), comboPrecio * 3, "líneas");
  igual(l.every((x) => Number.isInteger(x.precio) && x.promo_grupo === l[0].promo_grupo && x.precio * x.cantidad === x.subtotal), true, "pesos enteros y mismo grupo");
});
await rechaza("de un combo no se saca un producto suelto", async () => {
  const items = await q("select id, cantidad from venta_items where venta_id = $1", [vCombo.id]);
  await como(EMPLEADO, () => q("select editar_venta($1, $2::jsonb)", [vCombo.id, J(items.slice(1))]));
}, "todos juntos");
await prueba("el combo entero sí se saca", async () => {
  const items = await q("select id, cantidad from venta_items where venta_id = $1", [vCombo.id]);
  const v = await como(EMPLEADO, () => uno("select editar_venta($1, $2::jsonb, $3::jsonb) as r", [vCombo.id, "[]", J([{ comida_id: PAPAS, cantidad: 1 }])])).catch((e) => { throw new Error(e.message + " " + items.length); });
  igual(Number(v.r.total), pPapas, "queda lo nuevo");
});
await prueba("2x1: paga una, lleva dos y descuenta las dos", async () => {
  const antes = await stock(COCA);
  const p = await guardarPromo(DUENO, { nombre: "2x1 coca", tipo: "nxm", lleva: 2, paga: 1, items: [{ comida_id: COCA }] });
  const v = await como(EMPLEADO, () => venta([{ promo_id: p, comida_id: COCA, cantidad: 2 }], EFECTIVO));
  igual(Number(v.total), pCoca * 2, "total");
  igual(antes - (await stock(COCA)), 4, "stock");
  igual((await lineasDe(v)).map((x) => `${x.cantidad} ${x.precio} ${x.regalo}`).join(), `2 ${pCoca} false,2 0 true`, "líneas");
});
await prueba("dos combos en la misma cuenta quedan separados", async () => {
  const v = await como(EMPLEADO, () => venta([{ promo_id: combo, cantidad: 1 }]));
  await como(EMPLEADO, () => q("select sumar_a_cuenta($1, $2::jsonb)", [v.id, J([{ promo_id: combo, cantidad: 1 }])]));
  igual(new Set((await lineasDe(v)).map((x) => x.promo_grupo)).size, 2, "grupos");
  await como(EMPLEADO, () => q("update ventas set estado = 'cancelado' where id = $1", [v.id]));
});
await rechaza("la carta no compra un combo interno", () => anonimo(() => q("select crear_pedido($1::jsonb, 'Ana', null, '3884131570')", [J([{ promo_id: combo, cantidad: 1 }])])), "ya no está disponible");
await prueba("un producto sin cargo se anota como sin cargo", async () => {
  const v = await como(EMPLEADO, () => venta([{ comida_id: PAPAS, cantidad: 1, regalo: true }], []));
  igual((await lineasDe(v))[0].detalle, "Sin cargo", "detalle");
});

console.log("\nRediseño: compras, conteo del lunes y semana");
const LUNES = (await uno("select date_trunc('week', $1::date)::date::text as d", [JORNADA])).d;
const sem = async (n) => (await uno("select ($1::date + 7 * $2::int)::text as d", [LUNES, n])).d;
const semana = async (d) => (await como(DUENO, () => uno("select rentabilidad_semanas($1) as r", [d]))).r[0];
const cosa = (s, i) => s.stock.find((x) => x.id === i);
const compra = (quien, items, fecha = null, pago = null) =>
  como(quien, () => uno("select cargar_compra($1::jsonb, $2, 'Proveedor', $3) as t", [J(items), fecha, pago])).then((x) => Number(x.t));
const HARINA = (await como(DUENO, () => uno("insert into insumos (nombre, unidad, grupo) values ('Harina', 'kg', 'cocina') returning id"))).id;
const VIEJA = await sem(-2), ANTERIOR = await sem(-1);
await prueba("el empleado anota lo que llega, sin precio", async () => {
  const antes = await stock(COCA);
  igual(await compra(EMPLEADO, [{ comida_id: COCA, cantidad: 6 }, { insumo_id: HARINA, cantidad: 2.5 }]), 0, "total");
  igual((await stock(COCA)) - antes, 6, "coca");
  const m = (await como(EMPLEADO, () => uno("select mercaderia() as r"))).r;
  igual(m.some((x) => "costo" in x || "precio" in x || "total" in x), false, "sin precios ni costos");
  igual(m.some((x) => x.id === HARINA), true, "ve los insumos");
});
await rechaza("el empleado no le pone precio", () => compra(EMPLEADO, [{ comida_id: COCA, cantidad: 1, total: 100 }]), "solo el dueño");
await rechaza("el empleado no cambia la fecha", () => compra(EMPLEADO, [{ comida_id: COCA, cantidad: 1 }], VIEJA), "solo el dueño");
await prueba("el dueño le pone el precio después y queda el costo por kilo", async () => {
  const c = (await como(DUENO, () => uno("select compras_periodo($1, $1::date + 7) as r", [LUNES]))).r.find((x) => x.nombre === "Harina");
  await como(DUENO, () => q("select costear_compra('insumo', $1, 5000)", [c.id]));
  igual((await uno("select costo from insumos where id = $1", [HARINA])).costo, 2000, "costo por kilo");
});
await prueba("la compra pagada anota un gasto por rubro, marcado como mercadería", async () => {
  await compra(DUENO, [{ comida_id: COCA, cantidad: 1, total: 1500 }, { insumo_id: HARINA, cantidad: 1, total: 2100 }], null, "transferencia");
  const g = await q("select categoria, area, monto::float, es_compra from gastos where proveedor = 'Proveedor' order by categoria");
  igual(g.map((x) => `${x.categoria} ${x.area} ${x.monto} ${x.es_compra}`).join(), "Bebidas kiosco 1500 true,Mercadería e insumos cocina 2100 true", "gastos");
});
await prueba("inicial 10 + compras 5 − final 3 = 12 kg usados, con lo contado", async () => {
  const contar = (f, n) => como(DUENO, () => q("select guardar_conteo($1, $2::jsonb)", [f, J([{ insumo_id: HARINA, contado: n }])]));
  await contar(VIEJA, 10);
  await db.query("update conteos set ajuste = 0 where fecha = $1", [VIEJA]);
  await compra(DUENO, [{ insumo_id: HARINA, cantidad: 5, total: 10500 }], VIEJA);
  await contar(ANTERIOR, 3);
  await db.query("update conteos set ajuste = 0 where fecha = $1", [ANTERIOR]);
  const h = cosa(await semana(VIEJA), HARINA);
  igual(`${h.inicial} ${h.compras} ${h.final} ${h.inicial_contado}`, "10 5 3 true", "harina");
  igual(cosa(await semana(ANTERIOR), HARINA).inicial, 3, "el final es el inicial de la siguiente");
});
await prueba("contar el lunes a la tarde: lo vendido y lo que entró desde las 6 no ensucia", async () => {
  const hay = await stock(COCA);
  const s = await uno("select (select coalesce(sum(cantidad), 0) from _salidas_kiosco(_inicio_jornada($1), now()) where comida_id = $2)::int as v, (select coalesce(sum(cantidad), 0) from _compras_stock($1, 'infinity') where id = $2)::int as c", [LUNES, COCA]);
  await como(DUENO, () => q("select guardar_conteo($1, $2::jsonb)", [LUNES, J([{ comida_id: COCA, contado: hay - 1 }])]));
  igual(await stock(COCA), hay - 1, "stock de la caja = lo contado");
  igual(cosa(await semana(LUNES), COCA).inicial, hay - 1 + s.v - s.c, "inicial a las 6 h");
  await como(DUENO, () => q("select guardar_conteo($1, $2::jsonb)", [LUNES, J([{ comida_id: COCA, contado: hay }])]));
  igual(await stock(COCA), hay, "corregir el conteo corrige el stock");
});
await rechaza("el conteo es solo los lunes", async () => { const m = await dia(0); await como(DUENO, () => q("select guardar_conteo((date_trunc('week', $1::date) + interval '1 day')::date, '[]')", [m])); }, "los lunes");
await rechaza("el empleado no cuenta", () => como(EMPLEADO, () => q("select guardar_conteo($1, '[]')", [LUNES])), "solo el dueño");
await prueba("los 7 días suman lo mismo que las ventas cobradas de la semana", async () => {
  const s = await semana(LUNES);
  igual(s.dias.length, 7, "días");
  igual(s.dias.reduce((a, d) => a + d.noche + d.mediodia + d.cancha, 0), s.productos.reduce((a, p) => a + p.ventas, 0), "total");
  igual(s.productos.some((p) => p.sin_cargo > 0), true, "informa lo que salió sin cargo");
  igual(s.bonificado.promos > 0 && s.bonificado.cortesias > 0, true, "bonificado");
});
await rechaza("la semana en curso no se cierra", () => como(DUENO, () => q("select cerrar_semana($1)", [LUNES])), "todavía no terminó");
await prueba("cerrar la semana congela los números", async () => {
  await como(DUENO, () => q("select cerrar_semana($1, 'Todo contado')", [VIEJA]));
  await como(DUENO, () => q("update insumos set costo = 99999 where id = $1", [HARINA]));
  const s = await semana(VIEJA);
  igual(`${s.cierre.nota} ${cosa(s, HARINA).costo !== 99999}`, "Todo contado true", "foto");
  igual((await semana(ANTERIOR)).cierre, null, "las otras siguen abiertas");
});
await rechaza("en una semana cerrada no entran compras", () => compra(DUENO, [{ insumo_id: HARINA, cantidad: 1 }], VIEJA), "ya está cerrada");
await prueba("reabrirla la vuelve a dejar editable", async () => {
  await como(DUENO, () => q("select reabrir_semana($1)", [VIEJA]));
  await compra(DUENO, [{ insumo_id: HARINA, cantidad: 1 }], VIEJA);
});
await prueba("borrar una compra vuelve atrás el stock", async () => {
  await compra(DUENO, [{ comida_id: AGUA, cantidad: 7 }]);
  const antes = await stock(AGUA);
  const c = (await como(DUENO, () => uno("select compras_periodo($1, $1::date + 7) as r", [LUNES]))).r.find((x) => x.nombre === "Agua mineral 500 ml" && x.cantidad === 7);
  await como(DUENO, () => q("select borrar_compra('producto', $1)", [c.id]));
  igual(antes - (await stock(AGUA)), 7, "agua");
});
await prueba("personal por turno y por semana", async () => {
  const f = await como(DUENO, () => q("insert into costos_fijos (nombre, rubro, modo, monto, cantidad, pct_cocina, pct_kiosco, pct_cancha) values ('Mozo', 'personal', 'turno', 12000, 6, 100, 0, 0), ('Delivery', 'personal', 'semanal', 60000, 1, 100, 0, 0) returning mensual::float"));
  igual(f.map((x) => x.mensual).join(), "312000,260000", "por mes");
});
await prueba("evolución de varias semanas y promedio de platos", async () => {
  igual((await como(DUENO, () => uno("select rentabilidad_semanas($1, 8) as r", [LUNES]))).r.length, 8, "semanas");
  const p = (await como(DUENO, () => uno("select promedio_ventas() as r"))).r;
  igual(p.platos > 0 && p.kiosco > 0, true, "promedio");
});
for (const t of ["insumo_compras", "conteos", "semanas_cerradas"]) {
  await prueba(`el empleado no ve ${t}`, async () => igual((await como(EMPLEADO, () => q(`select * from ${t}`))).length, 0, "filas"));
  await rechaza(`la carta no puede leer ${t}`, () => anonimo(() => q(`select * from ${t}`)), "permission denied");
}
await rechaza("el empleado no ve la semana", () => como(EMPLEADO, () => q("select rentabilidad_semanas($1)", [LUNES])), "solo el dueño");
await prueba("el empleado no apaga promos", async () => {
  await como(EMPLEADO, () => q("update promos set activa = false where id = $1", [combo]));
  igual((await uno("select activa from promos where id = $1", [combo])).activa, true, "activa");
});

const { fallas, total } = resultado();
console.log(fallas ? `\n${fallas} de ${total} pruebas fallaron\n` : `\nLas ${total} pruebas dieron bien\n`);
process.exit(fallas ? 1 : 0);
