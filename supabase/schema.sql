-- =====================================================================
-- Las Palmeras Club · Esquema completo de Supabase
-- Pegá este archivo entero en Supabase → SQL Editor → New query → Run.
-- Se puede volver a correr: usa "if not exists" / "create or replace"
-- y borra las políticas antes de crearlas de nuevo. En una base creada
-- con una versión anterior, también la migra (turnos, cobros, caja,
-- gastos y cuentas corrientes).
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1. Tablas
-- ---------------------------------------------------------------------

-- Turnos del negocio:
--   noche    → la carta online (pedidos por WhatsApp) y las ventas de la noche
--   mediodia → menú del mediodía, solo de uso interno (no aparece en la carta)

create table if not exists public.categorias (
  id     uuid primary key default gen_random_uuid(),
  nombre text not null check (length(btrim(nombre)) between 1 and 60),
  orden  int  not null default 0,
  turno  text not null default 'noche'
);

alter table public.categorias add column if not exists turno text not null default 'noche';
alter table public.categorias drop constraint if exists categorias_turno_check;
alter table public.categorias add constraint categorias_turno_check check (turno in ('noche', 'mediodia'));
-- El nombre se repite solo entre turnos distintos ("Bebidas" puede estar en los dos)
alter table public.categorias drop constraint if exists categorias_nombre_key;
create unique index if not exists categorias_turno_nombre_idx on public.categorias (turno, nombre);

-- Categorías de kiosco (bebidas, golosinas): son las únicas que llevan stock,
-- y lo que se vende de ellas no necesita comanda de cocina.
-- La primera vez marca solas las que se llaman Bebidas o Golosinas.
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'categorias' and column_name = 'controla_stock') then
    alter table public.categorias add column controla_stock boolean not null default false;
    update public.categorias set controla_stock = true
     where nombre ilike 'bebida%' or nombre ilike 'golosina%';
  end if;
end;
$$;

create table if not exists public.comidas (
  id           uuid primary key default gen_random_uuid(),
  nombre       text not null check (length(btrim(nombre)) between 1 and 120),
  descripcion  text check (descripcion is null or length(descripcion) <= 1000),
  precio       numeric(12,2) not null check (precio > 0),
  precio_promo numeric(12,2) check (precio_promo is null or (precio_promo > 0 and precio_promo < precio)),
  -- "restrict": no se puede borrar una categoría que todavía tiene comidas
  categoria_id uuid not null references public.categorias (id) on delete restrict,
  imagen_url   text,
  imagen_path  text,          -- ruta dentro del bucket "comidas", para poder borrarla
  destacado    boolean not null default false,
  activo       boolean not null default true,
  -- Opciones para personalizar el pedido (todas opcionales):
  --   variantes: [{ "nombre": "Simple", "precio": 8500 }, ...]  (si hay, el precio sale de acá)
  --   quitar:    ["Cebolla", "Tomate"]                          (ingredientes que se pueden sacar)
  --   agregar:   [{ "nombre": "Huevo", "precio": 1000 }, ...]   (extras con costo)
  --   pregunta:  "¿Para cuántas personas?"                     (título de las variantes en la carta)
  opciones     jsonb not null default '{}'::jsonb check (jsonb_typeof(opciones) = 'object'),
  -- Lo copia un trigger desde la categoría: no hace falta mandarlo
  turno        text not null default 'noche',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- Para bases creadas con una versión anterior de este archivo
alter table public.comidas
  add column if not exists opciones jsonb not null default '{}'::jsonb;
alter table public.comidas add column if not exists turno text not null default 'noche';
alter table public.comidas drop constraint if exists comidas_turno_check;
alter table public.comidas add constraint comidas_turno_check check (turno in ('noche', 'mediodia'));

-- Stock: solo cuenta en las categorías de kiosco (controla_stock).
-- null = sin control. Las ventas lo descuentan solas (trigger venta_items_stock).
-- Las comidas de cocina no llevan stock: si no hay, se desactivan desde el panel.
alter table public.comidas add column if not exists stock int;

-- Platos sin precio: se pueden cargar sin precio (por ejemplo una lista nueva
-- del mediodía) para que el dueño lo ponga después. Mientras no tengan precio
-- no pueden estar disponibles, así nadie los vende a $ 0.
alter table public.comidas alter column precio drop not null;
alter table public.comidas drop constraint if exists comidas_precio_activo_check;
alter table public.comidas add constraint comidas_precio_activo_check check (precio is not null or not activo);

create index if not exists comidas_categoria_idx on public.comidas (categoria_id);

-- Clientes con cuenta corriente (fiado)
create table if not exists public.clientes (
  id             uuid primary key default gen_random_uuid(),
  nombre         text not null check (length(btrim(nombre)) between 1 and 80),
  telefono       text check (telefono is null or length(telefono) <= 30),
  documento      text check (documento is null or length(documento) <= 20),   -- DNI / CUIT
  notas          text check (notas is null or length(notas) <= 300),
  limite_credito numeric(12,2) check (limite_credito is null or limite_credito >= 0),
  activo         boolean not null default true,
  created_at     timestamptz not null default now()
);

create table if not exists public.ventas (
  id               uuid primary key default gen_random_uuid(),
  numero           bigint generated always as identity unique,  -- número de pedido legible
  created_at       timestamptz not null default now(),
  -- pendiente → en_preparacion → enviado → entregado → cerrado (cobrado)
  estado           text not null default 'pendiente',
  total            numeric(12,2) not null default 0 check (total >= 0),
  cliente_nombre   text check (cliente_nombre is null or length(cliente_nombre) <= 80),
  cliente_telefono text check (cliente_telefono is null or cliente_telefono ~ '^[0-9]{8,15}$'),
  nota             text check (nota is null or length(nota) <= 300),
  origen           text not null default 'web' check (origen in ('web', 'manual')),
  turno            text not null default 'noche',
  cerrada_at       timestamptz          -- cuándo se cobró
);

alter table public.ventas add column if not exists turno text not null default 'noche';
alter table public.ventas add column if not exists cliente_telefono text;
alter table public.ventas add column if not exists cerrada_at timestamptz;
alter table public.ventas drop constraint if exists ventas_turno_check;
-- 'cancha' = cobro de un turno de la cancha de fútbol (ver cancha_turnos)
alter table public.ventas add constraint ventas_turno_check check (turno in ('noche', 'mediodia', 'cancha'));
alter table public.ventas drop constraint if exists ventas_cliente_telefono_check;
alter table public.ventas add constraint ventas_cliente_telefono_check
  check (cliente_telefono is null or cliente_telefono ~ '^[0-9]{8,15}$');

-- Estados del pedido. Las bases anteriores usaban confirmada/cancelada:
-- se pasan a cerrado/cancelado antes de poner la regla nueva.
alter table public.ventas drop constraint if exists ventas_estado_check;
update public.ventas set estado = 'cerrado'   where estado = 'confirmada';
update public.ventas set estado = 'cancelado' where estado = 'cancelada';
-- Los pedidos cancelados se eliminan solos (ver trigger más abajo)
delete from public.ventas where estado = 'cancelado';
update public.ventas set cerrada_at = created_at where estado = 'cerrado' and cerrada_at is null;
alter table public.ventas add constraint ventas_estado_check
  check (estado in ('pendiente', 'en_preparacion', 'enviado', 'entregado', 'cerrado', 'cancelado'));

-- Cuentas que pagan al final (mesas, barra): se van sumando cosas y se cobran
-- al irse. Van al panel "Cuentas abiertas", no al tablero de pedidos (delivery / carta).
alter table public.ventas add column if not exists es_cuenta boolean not null default false;
-- Las ventas en caja que quedaron abiertas de antes pasan a ser cuentas
update public.ventas set es_cuenta = true
 where origen = 'manual' and turno in ('noche', 'mediodia') and estado <> 'cerrado' and not es_cuenta;

create index if not exists ventas_created_at_idx on public.ventas (created_at desc);
create index if not exists ventas_estado_idx on public.ventas (estado);
create index if not exists ventas_turno_idx on public.ventas (turno, created_at desc);

create table if not exists public.venta_items (
  id              uuid primary key default gen_random_uuid(),
  venta_id        uuid not null references public.ventas (id) on delete cascade,
  comida_id       uuid references public.comidas (id) on delete set null,
  nombre          text not null,              -- copia del nombre al momento de la venta
  detalle         text,                       -- opción elegida, ingredientes sacados, extras, aclaración
  precio_unitario numeric(12,2) not null check (precio_unitario >= 0),
  cantidad        int not null check (cantidad > 0),
  subtotal        numeric(12,2) not null check (subtotal >= 0)
);

alter table public.venta_items add column if not exists detalle text;

-- Regalos (cortesías: la cerveza que va con la cancha, una vuelta de la casa…):
-- no se cobran (precio 0) pero descuentan stock y quedan anotados con lo que
-- valen en la carta (precio_lista, por unidad), para saber cuánto se regala.
alter table public.venta_items add column if not exists regalo boolean not null default false;
alter table public.venta_items add column if not exists precio_lista numeric(12,2);
alter table public.venta_items drop constraint if exists venta_items_precio_lista_check;
alter table public.venta_items add constraint venta_items_precio_lista_check check (precio_lista is null or precio_lista >= 0);
alter table public.venta_items drop constraint if exists venta_items_regalo_check;
alter table public.venta_items add constraint venta_items_regalo_check check (not regalo or (precio_unitario = 0 and subtotal = 0));

create index if not exists venta_items_venta_idx on public.venta_items (venta_id);
create index if not exists venta_items_comida_idx on public.venta_items (comida_id);

create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

-- Quién usa el panel:
--   dueno    → todo, incluidos Gastos y costos y Finanzas
--   empleado → ventas (noche y mediodía), cancha, caja y cuentas corrientes
-- Los que ya estaban quedan como dueño.
alter table public.admins add column if not exists rol text not null default 'dueno';
alter table public.admins drop constraint if exists admins_rol_check;
alter table public.admins add constraint admins_rol_check check (rol in ('dueno', 'empleado'));

-- Horario de atención por turno: un turno por día (0 = domingo … 6 = sábado),
-- en hora de Argentina. El de la noche es el que controla la carta online.
--   desde < hasta  → turno normal (ej. 11:00 a 15:00)
--   desde > hasta  → cruza la medianoche (ej. 20:00 a 01:00)
--   desde = hasta  → abierto todo el día
create table if not exists public.horarios (
  turno   text not null default 'noche' check (turno in ('noche', 'mediodia')),
  dia     smallint not null check (dia between 0 and 6),
  abierto boolean not null default true,
  desde   time not null default '00:00',
  hasta   time not null default '00:00',
  primary key (turno, dia)
);

-- Bases anteriores: la clave era solo el día
alter table public.horarios add column if not exists turno text not null default 'noche';
do $$
begin
  if exists (select 1 from pg_constraint
              where conrelid = 'public.horarios'::regclass and contype = 'p'
                and array_length(conkey, 1) = 1) then
    alter table public.horarios drop constraint horarios_pkey;
    alter table public.horarios add primary key (turno, dia);
  end if;
end;
$$;
alter table public.horarios drop constraint if exists horarios_turno_check;
alter table public.horarios add constraint horarios_turno_check check (turno in ('noche', 'mediodia'));

insert into public.horarios (turno, dia)
select 'noche', d from generate_series(0, 6) as d
on conflict (turno, dia) do nothing;

insert into public.horarios (turno, dia, desde, hasta)
select 'mediodia', d, '11:30', '15:30' from generate_series(0, 6) as d
on conflict (turno, dia) do nothing;

-- Menú del mediodía: qué platos salen cada día (cronograma)
create table if not exists public.menu_dia (
  fecha     date not null,
  comida_id uuid not null references public.comidas (id) on delete cascade,
  orden     int  not null default 0,
  primary key (fecha, comida_id)
);

-- Caja: cada fila es un arqueo (apertura → cierre). Solo una abierta a la vez.
-- Un arqueo cerrado ya no se puede editar (si hubo un error, se borra).
create table if not exists public.cajas (
  id               uuid primary key default gen_random_uuid(),
  numero           bigint generated always as identity unique,
  estado           text not null default 'abierta' check (estado in ('abierta', 'cerrada')),
  turno            text check (turno is null or turno in ('noche', 'mediodia')),
  abierta_at       timestamptz not null default now(),
  abierta_por      text,
  monto_inicial    numeric(12,2) not null default 0 check (monto_inicial >= 0),
  cerrada_at       timestamptz,
  cerrada_por      text,
  efectivo_contado numeric(12,2) check (efectivo_contado is null or efectivo_contado >= 0),
  conteo           jsonb not null default '{}'::jsonb check (jsonb_typeof(conteo) = 'object'),
  resumen          jsonb,                 -- foto de los totales al cerrar
  nota             text check (nota is null or length(nota) <= 500)
);

create unique index if not exists cajas_una_abierta_idx on public.cajas ((estado)) where estado = 'abierta';
create index if not exists cajas_abierta_at_idx on public.cajas (abierta_at desc);

-- Cobros. Cada venta cobrada tiene uno o más pagos (se pueden combinar):
--   concepto 'venta'        → cobro de una venta (efectivo, transferencia o a cuenta corriente)
--   concepto 'cobro_cuenta' → el cliente paga (en efectivo o transferencia) lo que debe en su cuenta
create table if not exists public.pagos (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  venta_id   uuid references public.ventas (id) on delete cascade,
  cliente_id uuid references public.clientes (id) on delete restrict,
  caja_id    uuid references public.cajas (id) on delete set null,
  metodo     text not null check (metodo in ('efectivo', 'transferencia', 'cuenta_corriente')),
  monto      numeric(12,2) not null check (monto > 0),
  concepto   text not null default 'venta' check (concepto in ('venta', 'cobro_cuenta')),
  nota       text check (nota is null or length(nota) <= 200),
  constraint pagos_coherentes check (
    (concepto = 'venta' and venta_id is not null
       and (metodo <> 'cuenta_corriente' or cliente_id is not null))
    or
    (concepto = 'cobro_cuenta' and venta_id is null and cliente_id is not null
       and metodo <> 'cuenta_corriente')
  )
);

create index if not exists pagos_created_at_idx on public.pagos (created_at desc);
create index if not exists pagos_venta_idx on public.pagos (venta_id);
create index if not exists pagos_cliente_idx on public.pagos (cliente_id);
create index if not exists pagos_caja_idx on public.pagos (caja_id);

-- Deudas de cuentas corrientes que el dueño perdona (no entra plata a la caja)
create table if not exists public.cuenta_perdones (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  cliente_id uuid not null references public.clientes (id) on delete restrict,
  monto      numeric(12,2) not null check (monto > 0),
  motivo     text check (motivo is null or length(motivo) <= 200),
  usuario    text default (auth.jwt() ->> 'email')
);

create index if not exists cuenta_perdones_cliente_idx on public.cuenta_perdones (cliente_id);
create index if not exists cuenta_perdones_created_at_idx on public.cuenta_perdones (created_at desc);

-- Ingresos y retiros de efectivo de la caja que no son ventas
-- (cambio que se agrega, retiro del dueño, etc.)
create table if not exists public.caja_movimientos (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  caja_id    uuid not null references public.cajas (id) on delete cascade,
  tipo       text not null check (tipo in ('ingreso', 'retiro')),
  concepto   text not null check (length(btrim(concepto)) between 1 and 120),
  monto      numeric(12,2) not null check (monto > 0)
);

create index if not exists caja_movimientos_caja_idx on public.caja_movimientos (caja_id);

-- Gastos y costos del negocio
create table if not exists public.gastos (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  fecha       date not null default ((now() at time zone 'America/Argentina/Buenos_Aires')::date),
  categoria   text not null check (length(btrim(categoria)) between 1 and 60),
  tipo        text not null default 'variable' check (tipo in ('fijo', 'variable')),
  descripcion text not null check (length(btrim(descripcion)) between 1 and 200),
  proveedor   text check (proveedor is null or length(proveedor) <= 120),
  comprobante text check (comprobante is null or length(comprobante) <= 60),
  monto       numeric(12,2) not null check (monto > 0),
  -- pagado: ya salió la plata · pendiente: factura a pagar (cuenta en "por pagar")
  estado      text not null default 'pagado' check (estado in ('pagado', 'pendiente')),
  vencimiento date,
  metodo      text check (metodo is null or metodo in ('efectivo', 'transferencia', 'tarjeta')),
  -- si se pagó en efectivo con la plata de la caja abierta, descuenta del arqueo
  caja_id     uuid references public.cajas (id) on delete set null,
  constraint gastos_pagado_con_metodo check (estado = 'pendiente' or metodo is not null),
  constraint gastos_caja_solo_efectivo check (caja_id is null or (metodo = 'efectivo' and estado = 'pagado'))
);

create index if not exists gastos_fecha_idx on public.gastos (fecha desc);
create index if not exists gastos_caja_idx on public.gastos (caja_id);

-- Cancha de fútbol: turnos de alquiler. Al cobrarlo (cobrar_turno_cancha) se
-- arma una venta del turno 'cancha' y se cobra como cualquier otra: entra en
-- la caja, en finanzas, en los Excel y en las cuentas corrientes.
create table if not exists public.cancha_turnos (
  id               uuid primary key default gen_random_uuid(),
  created_at       timestamptz not null default now(),
  fecha            date not null,
  desde            time not null,
  minutos          int  not null default 60 check (minutos between 30 and 720),
  cliente_nombre   text not null check (length(btrim(cliente_nombre)) between 1 and 80),
  cliente_telefono text check (cliente_telefono is null or length(cliente_telefono) <= 30),
  precio           numeric(12,2) not null check (precio > 0),   -- total del turno
  nota             text check (nota is null or length(nota) <= 300),
  venta_id         uuid unique references public.ventas (id) on delete set null   -- el cobro
);

create index if not exists cancha_turnos_fecha_idx on public.cancha_turnos (fecha, desde);

-- Turnos fijos de la cancha (todas las semanas el mismo día y hora). El panel
-- los anota como turnos comunes de cada día (preparar_turnos_fijos) para
-- cobrarlos o señarlos; si un día no vienen, se libera ese día.
create table if not exists public.cancha_fijos (
  id               uuid primary key default gen_random_uuid(),
  created_at       timestamptz not null default now(),
  dia_semana       smallint not null check (dia_semana between 0 and 6),   -- 0 = domingo
  desde            time not null,
  minutos          int  not null default 60 check (minutos between 30 and 720),
  cliente_nombre   text not null check (length(btrim(cliente_nombre)) between 1 and 80),
  cliente_telefono text check (cliente_telefono is null or length(cliente_telefono) <= 30),
  precio           numeric(12,2) not null check (precio > 0),
  nota             text check (nota is null or length(nota) <= 300),
  activo           boolean not null default true,
  creado_por       text default (auth.jwt() ->> 'email')
);

alter table public.cancha_turnos add column if not exists fijo_id uuid references public.cancha_fijos (id) on delete set null;
alter table public.cancha_turnos add column if not exists creado_por text default (auth.jwt() ->> 'email');
create unique index if not exists cancha_turnos_fijo_fecha_idx on public.cancha_turnos (fijo_id, fecha);

-- Días en que un turno fijo no viene (para no volver a anotarlo)
create table if not exists public.cancha_fijos_libres (
  fijo_id uuid not null references public.cancha_fijos (id) on delete cascade,
  fecha   date not null,
  primary key (fijo_id, fecha)
);

-- Ajustes que define el dueño. Por ahora: cancha_precio_hora (precio por
-- hora de la cancha: el empleado no puede cobrar otro precio).
create table if not exists public.ajustes (
  clave text primary key,
  valor numeric(12,2) not null check (valor >= 0)
);

-- Quién cobró cada cosa y quién movió la caja (correo del usuario)
alter table public.pagos add column if not exists usuario text default (auth.jwt() ->> 'email');
alter table public.caja_movimientos add column if not exists usuario text default (auth.jwt() ->> 'email');

-- Stock: a partir de cuántas unidades avisa que queda poco
alter table public.comidas add column if not exists stock_minimo int not null default 5;
alter table public.comidas drop constraint if exists comidas_stock_minimo_check;
alter table public.comidas add constraint comidas_stock_minimo_check check (stock_minimo between 0 and 100000);

-- Historial de stock: cada venta, devolución, mercadería que entra y ajuste
create table if not exists public.stock_movimientos (
  id               bigint generated always as identity primary key,
  created_at       timestamptz not null default now(),
  comida_id        uuid references public.comidas (id) on delete set null,
  nombre           text not null,
  tipo             text not null check (tipo in ('venta', 'devolucion', 'ingreso', 'ajuste')),
  cantidad         int  not null,            -- + entra, − sale
  stock_resultante int,
  venta_numero     bigint,
  nota             text check (nota is null or length(nota) <= 200),
  usuario          text default (auth.jwt() ->> 'email')
);

create index if not exists stock_movimientos_fecha_idx on public.stock_movimientos (created_at desc);
create index if not exists stock_movimientos_comida_idx on public.stock_movimientos (comida_id, created_at desc);

-- Registro de actividad: quién hizo qué y cuándo. Lo llenan triggers y
-- funciones; solo lo ve el dueño y nadie lo puede editar ni borrar.
create table if not exists public.actividad (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  usuario    text,            -- correo; null = la carta online
  rol        text,
  tipo       text not null,   -- venta, cobro, caja, cancha, stock, catalogo, cliente, gasto
  accion     text not null,
  detalle    text,
  monto      numeric(12,2)
);

create index if not exists actividad_fecha_idx on public.actividad (created_at desc);

-- ---------------------------------------------------------------------
-- 2. Triggers
-- ---------------------------------------------------------------------

create or replace function public.tocar_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists comidas_updated_at on public.comidas;
create trigger comidas_updated_at
  before update on public.comidas
  for each row execute function public.tocar_updated_at();

-- La comida toma el turno de su categoría (noche o mediodía)
create or replace function public._turno_de_categoria()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  select c.turno into new.turno from public.categorias c where c.id = new.categoria_id;
  return new;
end;
$$;

drop trigger if exists comidas_turno on public.comidas;
create trigger comidas_turno
  before insert or update of categoria_id on public.comidas
  for each row execute function public._turno_de_categoria();

update public.comidas c set turno = k.turno
  from public.categorias k
 where k.id = c.categoria_id and c.turno <> k.turno;

-- Un pedido que pasa a "cancelado" se elimina automáticamente
create or replace function public._eliminar_cancelado()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.ventas where id = new.id;
  return null;
end;
$$;

drop trigger if exists ventas_eliminar_cancelado on public.ventas;
create trigger ventas_eliminar_cancelado
  after insert or update of estado on public.ventas
  for each row when (new.estado = 'cancelado')
  execute function public._eliminar_cancelado();

-- Una venta solo se cierra registrando el cobro, y una cobrada no se reabre
-- sin anular el cobro (así los números de caja siempre cierran)
create or replace function public._controlar_cierre_venta()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Una cuenta en $ 0 (todo de regalo) se cierra sin cobro
  if new.estado = 'cerrado' and old.estado <> 'cerrado' and new.total > 0
     and not exists (select 1 from public.pagos where venta_id = new.id) then
    raise exception 'Para cerrar la cuenta registrá el cobro (efectivo, transferencia o cuenta corriente).';
  end if;
  if old.estado = 'cerrado' and new.estado <> 'cerrado'
     and exists (select 1 from public.pagos where venta_id = new.id) then
    raise exception 'Esta venta ya está cobrada. Para cambiarla, primero anulá el cobro.';
  end if;
  return new;
end;
$$;

drop trigger if exists ventas_controlar_cierre on public.ventas;
create trigger ventas_controlar_cierre
  before update of estado on public.ventas
  for each row execute function public._controlar_cierre_venta();

-- Un arqueo cerrado no se edita (sí se puede borrar)
create or replace function public._bloquear_arqueo_cerrado()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.estado = 'cerrada' then
    raise exception 'Este arqueo está cerrado y ya no se puede editar. Si hubo un error, podés borrarlo.';
  end if;
  return new;
end;
$$;

drop trigger if exists cajas_bloquear_cerrada on public.cajas;
create trigger cajas_bloquear_cerrada
  before update on public.cajas
  for each row execute function public._bloquear_arqueo_cerrado();

-- Los movimientos de un arqueo cerrado (cobros, ingresos, retiros y gastos
-- pagados con la caja) tampoco se pueden tocar.
create or replace function public._bloquear_movimiento_cerrado()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op <> 'INSERT' and old.caja_id is not null
     and exists (select 1 from public.cajas where id = old.caja_id and estado = 'cerrada') then
    raise exception 'Este movimiento es parte de un arqueo cerrado y ya no se puede modificar ni borrar.';
  end if;
  if tg_op <> 'DELETE' and new.caja_id is not null
     and exists (select 1 from public.cajas where id = new.caja_id and estado = 'cerrada') then
    raise exception 'Ese arqueo ya está cerrado: no se le pueden sumar movimientos.';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists pagos_bloquear_cerrado on public.pagos;
create trigger pagos_bloquear_cerrado
  before insert or update or delete on public.pagos
  for each row execute function public._bloquear_movimiento_cerrado();

drop trigger if exists caja_movimientos_bloquear_cerrado on public.caja_movimientos;
create trigger caja_movimientos_bloquear_cerrado
  before insert or update or delete on public.caja_movimientos
  for each row execute function public._bloquear_movimiento_cerrado();

drop trigger if exists gastos_bloquear_cerrado on public.gastos;
create trigger gastos_bloquear_cerrado
  before insert or update or delete on public.gastos
  for each row execute function public._bloquear_movimiento_cerrado();

-- Stock de kiosco: suma o resta unidades a una comida, solo si su categoría
-- controla stock y la comida tiene stock cargado. Estricto = pedido web: no
-- deja vender más de lo que hay (en el local se puede quedar en negativo, así
-- se ve la diferencia y se corrige el conteo). Cada cambio queda en stock_movimientos.
drop function if exists public._ajustar_stock(uuid, int, boolean);
create or replace function public._ajustar_stock(p_comida_id uuid, p_delta int, p_estricto boolean, p_venta_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stock  int;
  v_nombre text;
  v_numero bigint;
begin
  if p_comida_id is null or p_delta = 0 then
    return;
  end if;
  update public.comidas c
     set stock = c.stock + p_delta
   where c.id = p_comida_id
     and c.stock is not null
     and exists (select 1 from public.categorias k where k.id = c.categoria_id and k.controla_stock)
  returning c.stock, c.nombre into v_stock, v_nombre;
  if not found then
    return;
  end if;
  if p_delta < 0 and p_estricto and v_stock < 0 then
    raise exception 'No nos queda stock suficiente de "%" (quedan %). Actualizá la página.',
      v_nombre, greatest(v_stock - p_delta, 0);
  end if;
  select v.numero into v_numero from public.ventas v where v.id = p_venta_id;
  insert into public.stock_movimientos (comida_id, nombre, tipo, cantidad, stock_resultante, venta_numero, nota)
  values (p_comida_id, v_nombre, case when p_delta < 0 then 'venta' else 'devolucion' end, p_delta, v_stock, v_numero,
          case when p_delta > 0 and v_numero is null then 'Pedido cancelado o venta borrada' end);
end;
$$;

-- Cada producto vendido descuenta su stock; si se saca del pedido, se borra
-- la venta o se cancela el pedido, vuelve.
create or replace function public._mover_stock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_web boolean;
begin
  -- Al juntar dos líneas iguales de una cuenta (_sumar_items) el stock ya se movió
  if current_setting('palmeras.sin_stock', true) = 'si' then
    return null;
  end if;
  if tg_op = 'DELETE' then
    perform public._ajustar_stock(old.comida_id, old.cantidad, false, old.venta_id);
    return old;
  end if;
  select v.origen = 'web' into v_web from public.ventas v where v.id = new.venta_id;
  if tg_op = 'INSERT' then
    perform public._ajustar_stock(new.comida_id, -new.cantidad, coalesce(v_web, false), new.venta_id);
  else
    perform public._ajustar_stock(new.comida_id, old.cantidad - new.cantidad, coalesce(v_web, false), new.venta_id);
  end if;
  return new;
end;
$$;

drop trigger if exists venta_items_stock on public.venta_items;
create trigger venta_items_stock
  after insert or update of cantidad or delete on public.venta_items
  for each row execute function public._mover_stock();

-- Turnos de la cancha: no se pisan, y uno cobrado no cambia de precio ni se
-- borra sin anular el cobro.
create or replace function public._controlar_turno_cancha()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.cancha_turnos%rowtype;
begin
  if tg_op = 'DELETE' then
    if old.venta_id is not null then
      raise exception 'Este turno ya está cobrado o señado, o tiene consumos anotados. Para borrarlo, primero anulá el cobro o sacá los consumos de su cuenta.';
    end if;
    -- Turno fijo: se libera solo ese día (no se vuelve a anotar)
    if old.fijo_id is not null then
      insert into public.cancha_fijos_libres (fijo_id, fecha) values (old.fijo_id, old.fecha) on conflict do nothing;
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and old.venta_id is not null and new.venta_id is not null and new.precio <> old.precio then
    raise exception 'Este turno ya tiene su cuenta (cobro, seña o consumos). Para cambiarle el precio, primero anulá el cobro o sacá los consumos.';
  end if;

  select * into t
    from public.cancha_turnos x
   where x.id <> new.id
     and (x.fecha + x.desde) < (new.fecha + new.desde) + make_interval(mins => new.minutos)
     and (new.fecha + new.desde) < (x.fecha + x.desde) + make_interval(mins => x.minutos)
   order by x.fecha, x.desde
   limit 1;
  if found then
    raise exception 'La cancha ya está reservada de % a % (%).',
      to_char(t.desde, 'HH24:MI'), to_char(t.desde + make_interval(mins => t.minutos), 'HH24:MI'), t.cliente_nombre;
  end if;
  return new;
end;
$$;

drop trigger if exists cancha_turnos_controlar on public.cancha_turnos;
create trigger cancha_turnos_controlar
  before insert or update or delete on public.cancha_turnos
  for each row execute function public._controlar_turno_cancha();

-- ---------------------------------------------------------------------
-- Permisos del empleado y registro de actividad
-- Las reglas miran current_user: 'authenticated' es alguien desde el panel
-- tocando la tabla directo. Las funciones de la base (cobrar, cerrar caja,
-- cargar mercadería…) corren como dueño de la base y ya hacen sus controles.
-- ---------------------------------------------------------------------

-- Anota una línea en el registro de actividad con el usuario que la hizo
create or replace function public._registrar(p_tipo text, p_accion text, p_detalle text default null, p_monto numeric default null)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.actividad (usuario, rol, tipo, accion, detalle, monto)
  values (auth.jwt() ->> 'email', (select a.rol from public.admins a where a.user_id = auth.uid()),
          p_tipo, p_accion, p_detalle, p_monto);
$$;

-- Venta nueva (pedido web o venta en caja)
create or replace function public._registrar_venta(p_venta_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.ventas%rowtype;
begin
  select * into v from public.ventas where id = p_venta_id;
  perform public._registrar('venta',
    case when v.origen = 'web' then 'Pedido web' when v.es_cuenta then 'Abrió una cuenta' else 'Venta en caja' end,
    '#' || v.numero || coalesce(' · ' || v.cliente_nombre, '') || ' · ' || initcap(v.turno), v.total);
end;
$$;

create or replace function public._nombre_estado(p_estado text)
returns text
language sql
immutable
as $$
  select case p_estado
    when 'pendiente' then 'Nuevo' when 'en_preparacion' then 'En preparación'
    when 'enviado' then 'En camino / listo' when 'entregado' then 'Entregado'
    when 'cerrado' then 'Cobrado' else p_estado end;
$$;

-- Lo que pasa en las tablas importantes queda en "actividad"
create or replace function public._actividad()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_numero bigint;
  v_turno  text;
  v_texto  text;
begin
  -- Cambios que hace la base sola (turnos fijos que se anotan o se corren)
  if current_setting('palmeras.automatico', true) = 'si' then
    return null;
  end if;

  case tg_table_name
  when 'ventas' then
    if tg_op = 'UPDATE' and new.estado <> old.estado and new.estado not in ('cerrado', 'cancelado') then
      perform public._registrar('venta', 'Cambió el estado',
        '#' || new.numero || ': ' || public._nombre_estado(old.estado) || ' → ' || public._nombre_estado(new.estado), null);
    elsif tg_op = 'DELETE' then
      perform public._registrar('venta',
        case when old.estado = 'cerrado' then 'Borró una venta cobrada' else 'Canceló un pedido' end,
        '#' || old.numero || coalesce(' · ' || old.cliente_nombre, '') || ' · ' || initcap(old.turno), old.total);
    end if;

  when 'pagos' then
    if tg_op = 'INSERT' then
      if new.concepto = 'cobro_cuenta' then
        perform public._registrar('cobro', 'Cobró cuenta corriente',
          (select c.nombre from public.clientes c where c.id = new.cliente_id) || ' · ' || initcap(replace(new.metodo, '_', ' ')), new.monto);
      else
        select v.numero, v.turno into v_numero, v_turno from public.ventas v where v.id = new.venta_id;
        perform public._registrar('cobro', case when new.nota = 'Seña' then 'Cobró una seña' else 'Cobró' end,
          '#' || v_numero || ' · ' || initcap(v_turno) || ' · ' || initcap(replace(new.metodo, '_', ' ')), new.monto);
      end if;
    elsif tg_op = 'DELETE' then
      select v.numero into v_numero from public.ventas v where v.id = old.venta_id;
      perform public._registrar('cobro', 'Anuló un cobro',
        coalesce('#' || v_numero || ' · ', '') || initcap(replace(old.metodo, '_', ' ')), old.monto);
    end if;

  when 'cajas' then
    if tg_op = 'INSERT' then
      perform public._registrar('caja', 'Abrió la caja', 'Arqueo N° ' || new.numero, new.monto_inicial);
    elsif tg_op = 'UPDATE' and new.estado = 'cerrada' and old.estado = 'abierta' then
      perform public._registrar('caja', 'Cerró la caja',
        'Arqueo N° ' || new.numero || ' · contado ' || public._pesos(new.efectivo_contado)
          || ' · diferencia ' || public._pesos(coalesce((new.resumen ->> 'diferencia')::numeric, 0)),
        new.efectivo_contado);
    elsif tg_op = 'DELETE' then
      perform public._registrar('caja', 'Borró un arqueo', 'Arqueo N° ' || old.numero, null);
    end if;

  when 'caja_movimientos' then
    if tg_op = 'INSERT' then
      perform public._registrar('caja', case when new.tipo = 'ingreso' then 'Ingreso de efectivo' else 'Retiro de efectivo' end,
        new.concepto, new.monto);
    elsif tg_op = 'DELETE' then
      perform public._registrar('caja', 'Borró un ingreso o retiro', old.concepto, old.monto);
    end if;

  when 'comidas' then
    if tg_op = 'INSERT' then
      perform public._registrar('catalogo', 'Creó un producto', new.nombre, new.precio);
    elsif tg_op = 'DELETE' then
      perform public._registrar('catalogo', 'Borró un producto', old.nombre, old.precio);
    else
      if new.precio is distinct from old.precio or new.precio_promo is distinct from old.precio_promo
         or new.opciones -> 'variantes' is distinct from old.opciones -> 'variantes' then
        perform public._registrar('catalogo', 'Cambió el precio', new.nombre || ' · ' || public._pesos(old.precio)
          || ' → ' || public._pesos(new.precio)
          || case when new.opciones -> 'variantes' is distinct from old.opciones -> 'variantes' then ' (variantes)' else '' end,
          new.precio);
      end if;
      if new.activo is distinct from old.activo then
        perform public._registrar('catalogo', case when new.activo then 'Marcó que hay' else 'Marcó que no hay' end, new.nombre, null);
      end if;
      if new.nombre is distinct from old.nombre then
        perform public._registrar('catalogo', 'Cambió el nombre', old.nombre || ' → ' || new.nombre, null);
      end if;
    end if;

  when 'clientes' then
    if tg_op = 'INSERT' then
      perform public._registrar('cliente', 'Creó una cuenta corriente', new.nombre, new.limite_credito);
    elsif tg_op = 'UPDATE' then
      if new.limite_credito is distinct from old.limite_credito then
        perform public._registrar('cliente', 'Cambió el límite de crédito', new.nombre, new.limite_credito);
      end if;
      if new.activo is distinct from old.activo then
        perform public._registrar('cliente', case when new.activo then 'Reactivó una cuenta' else 'Dio de baja una cuenta' end, new.nombre, null);
      end if;
    end if;

  when 'gastos' then
    perform public._registrar('gasto',
      case tg_op when 'INSERT' then 'Cargó un gasto' when 'UPDATE' then 'Modificó un gasto' else 'Borró un gasto' end,
      coalesce(new.descripcion, old.descripcion), coalesce(new.monto, old.monto));

  when 'cancha_turnos' then
    v_texto := to_char(coalesce(new.fecha, old.fecha), 'DD/MM') || ' ' || to_char(coalesce(new.desde, old.desde), 'HH24:MI')
               || ' · ' || coalesce(new.cliente_nombre, old.cliente_nombre);
    if tg_op = 'INSERT' then
      perform public._registrar('cancha', 'Reservó un turno', v_texto, new.precio);
    elsif tg_op = 'DELETE' then
      perform public._registrar('cancha', case when old.fijo_id is not null then 'Liberó un turno fijo' else 'Borró un turno' end,
        v_texto, old.precio);
    elsif (new.fecha, new.desde, new.minutos, new.precio, new.cliente_nombre)
          is distinct from (old.fecha, old.desde, old.minutos, old.precio, old.cliente_nombre) then
      perform public._registrar('cancha', 'Modificó un turno', v_texto, new.precio);
    end if;

  when 'cancha_fijos' then
    v_texto := (array['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'])[coalesce(new.dia_semana, old.dia_semana) + 1]
               || ' ' || to_char(coalesce(new.desde, old.desde), 'HH24:MI') || ' · ' || coalesce(new.cliente_nombre, old.cliente_nombre);
    perform public._registrar('cancha',
      case tg_op when 'INSERT' then 'Anotó un turno fijo' when 'UPDATE' then 'Modificó un turno fijo' else 'Borró un turno fijo' end,
      v_texto, coalesce(new.precio, old.precio));

  when 'ajustes' then
    perform public._registrar('cancha', 'Cambió el precio de la cancha', 'Por hora', coalesce(new.valor, old.valor));
  else
    null;
  end case;
  return null;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['ventas', 'pagos', 'cajas', 'caja_movimientos', 'comidas', 'clientes', 'gastos',
                           'cancha_turnos', 'cancha_fijos', 'ajustes'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_actividad', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public._actividad()',
                   t || '_actividad', t);
  end loop;
end;
$$;

-- Cosas que solo hace el dueño (categorías, horarios, menú del día, borrar
-- arqueos o movimientos de caja…). El argumento es el mensaje para el empleado.
create or replace function public._solo_dueno()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user = 'authenticated' and not public.es_dueno() then
    raise exception '%', coalesce(tg_argv[0], 'Esto lo puede hacer solo el dueño.');
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

do $$
declare
  r record;
begin
  for r in select * from (values
    ('categorias',       'insert or update or delete', 'Las categorías las cambia solo el dueño.'),
    ('horarios',         'insert or update or delete', 'Los horarios los cambia solo el dueño.'),
    ('menu_dia',         'insert or update or delete', 'El menú del día lo arma solo el dueño.'),
    ('comidas',          'delete',                     'Borrar un producto lo puede hacer solo el dueño.'),
    ('cajas',            'delete',                     'Solo el dueño puede borrar un arqueo.'),
    ('caja_movimientos', 'update or delete',           'Solo el dueño puede borrar o cambiar un ingreso o retiro.'),
    ('clientes',         'delete',                     'Solo el dueño puede borrar una cuenta corriente.'),
    ('ajustes',          'insert or update or delete', 'El precio de la cancha lo define solo el dueño.')
  ) as x (tabla, eventos, mensaje) loop
    execute format('drop trigger if exists %I on public.%I', r.tabla || '_solo_dueno', r.tabla);
    execute format('create trigger %I before %s on public.%I for each row execute function public._solo_dueno(%L)',
                   r.tabla || '_solo_dueno', r.eventos, r.tabla, r.mensaje);
  end loop;
end;
$$;

-- Columnas que el empleado sí puede cambiar a mano (lo demás, solo el dueño):
-- de una venta, el estado; de la caja, el conteo y la nota; de un cliente, sus datos pero no el límite ni la baja.
create or replace function public._solo_estas_columnas()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_nuevo jsonb := to_jsonb(new);
  v_viejo jsonb := to_jsonb(old);
  c       text;
begin
  if current_user <> 'authenticated' or public.es_dueno() then
    return new;
  end if;
  foreach c in array tg_argv loop
    v_nuevo := v_nuevo - c;
    v_viejo := v_viejo - c;
  end loop;
  if v_nuevo is distinct from v_viejo then
    raise exception '%', case tg_table_name
      when 'comidas'  then 'Los productos y los precios los cambia solo el dueño. Vos podés marcar si hay o no hay.'
      when 'cajas'    then 'Solo el dueño puede cambiar el efectivo inicial de la caja.'
      when 'clientes' then 'Solo el dueño puede cambiar el límite de crédito o dar de baja una cuenta.'
      else 'Esto lo puede cambiar solo el dueño.' end;
  end if;
  return new;
end;
$$;

-- Las comidas las agrega y edita también el empleado (solo el dueño las borra)
drop trigger if exists comidas_permisos on public.comidas;

drop trigger if exists cajas_permisos on public.cajas;
create trigger cajas_permisos before update on public.cajas
  for each row execute function public._solo_estas_columnas('conteo', 'efectivo_contado', 'nota');

drop trigger if exists clientes_permisos on public.clientes;
create trigger clientes_permisos before update on public.clientes
  for each row execute function public._solo_estas_columnas('nombre', 'telefono', 'documento', 'notas');

-- El stock no se escribe a mano (ni el dueño): se mueve con las ventas,
-- cargar_mercaderia y ajustar_stock, así siempre queda en el historial.
create or replace function public._stock_por_funciones()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user = 'authenticated' then
    if tg_op = 'INSERT' then
      new.stock := null;   -- un producto nuevo arranca sin stock: se carga con mercadería
    elsif new.stock is distinct from old.stock then
      raise exception 'El stock se cambia desde la pestaña Stock: cargar mercadería o ajustar.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists comidas_stock_por_funciones on public.comidas;
create trigger comidas_stock_por_funciones before insert or update on public.comidas
  for each row execute function public._stock_por_funciones();

-- Ventas: el empleado solo cambia el estado; no cancela ni borra una venta
-- que ya tiene plata cobrada (cobrada o señada).
create or replace function public._proteger_venta()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_id uuid := coalesce(new.id, old.id);
begin
  if current_user <> 'authenticated' or public.es_dueno() then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and (to_jsonb(new) - 'estado') is distinct from (to_jsonb(old) - 'estado') then
    raise exception 'De una venta solo podés cambiar el estado.';
  end if;
  if (tg_op = 'DELETE' or new.estado = 'cancelado')
     and (old.estado = 'cerrado' or exists (select 1 from public.pagos p where p.venta_id = v_id)) then
    raise exception 'Esta venta ya tiene un cobro: solo el dueño puede borrarla o cancelarla.';
  end if;
  -- Una venta cerrada (también una de regalos, sin cobro) la reabre solo el dueño
  if tg_op = 'UPDATE' and old.estado = 'cerrado' and new.estado <> 'cerrado' then
    raise exception 'Esta venta ya está cerrada: solo el dueño puede reabrirla.';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists ventas_proteger on public.ventas;
create trigger ventas_proteger before update or delete on public.ventas
  for each row execute function public._proteger_venta();

-- Cancha: el empleado cobra el precio que fijó el dueño (si lo cargó)
create or replace function public._precio_cancha()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_hora numeric;
begin
  if current_user <> 'authenticated' or public.es_dueno() then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.precio = old.precio and new.minutos = old.minutos then
    return new;
  end if;
  select a.valor into v_hora from public.ajustes a where a.clave = 'cancha_precio_hora';
  if v_hora is not null and new.precio <> round(v_hora * new.minutos / 60.0, 2) then
    raise exception 'El precio de la cancha lo define el dueño: % por hora (este turno: %).',
      public._pesos(v_hora), public._pesos(round(v_hora * new.minutos / 60.0, 2));
  end if;
  return new;
end;
$$;

drop trigger if exists cancha_turnos_precio on public.cancha_turnos;
create trigger cancha_turnos_precio before insert or update on public.cancha_turnos
  for each row execute function public._precio_cancha();

drop trigger if exists cancha_fijos_precio on public.cancha_fijos;
create trigger cancha_fijos_precio before insert or update on public.cancha_fijos
  for each row execute function public._precio_cancha();

-- Turnos fijos: dos fijos no se pisan el mismo día de la semana
create or replace function public._controlar_fijo()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  f      public.cancha_fijos%rowtype;
  v_ini  int := extract(hour from new.desde)::int * 60 + extract(minute from new.desde)::int;
begin
  if not new.activo then
    return new;
  end if;
  select * into f
    from public.cancha_fijos x
   where x.id <> new.id and x.activo and x.dia_semana = new.dia_semana
     and (extract(hour from x.desde)::int * 60 + extract(minute from x.desde)::int) < v_ini + new.minutos
     and v_ini < (extract(hour from x.desde)::int * 60 + extract(minute from x.desde)::int) + x.minutos
   limit 1;
  if found then
    raise exception 'Ese día y horario ya es el turno fijo de %.', f.cliente_nombre;
  end if;
  return new;
end;
$$;

drop trigger if exists cancha_fijos_controlar on public.cancha_fijos;
create trigger cancha_fijos_controlar before insert or update on public.cancha_fijos
  for each row execute function public._controlar_fijo();

-- Si cambia un turno fijo, se corrigen los días que vienen y todavía no se
-- pagaron. Si cambia de día o se da de baja, esos días se liberan.
create or replace function public._fijo_cambiado()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_id  uuid := coalesce(new.id, old.id);
begin
  perform set_config('palmeras.automatico', 'si', true);
  if tg_op = 'DELETE' or not new.activo or new.dia_semana <> old.dia_semana then
    delete from public.cancha_turnos t where t.fijo_id = v_id and t.fecha >= v_hoy and t.venta_id is null;
    delete from public.cancha_fijos_libres l where l.fijo_id = v_id and l.fecha >= v_hoy;
  else
    update public.cancha_turnos t
       set desde = new.desde, minutos = new.minutos, cliente_nombre = new.cliente_nombre,
           cliente_telefono = new.cliente_telefono, precio = new.precio, nota = new.nota
     where t.fijo_id = v_id and t.fecha >= v_hoy and t.venta_id is null;
  end if;
  perform set_config('palmeras.automatico', '', true);
  return coalesce(new, old);
end;
$$;

drop trigger if exists cancha_fijos_cambiado on public.cancha_fijos;
create trigger cancha_fijos_cambiado after update on public.cancha_fijos
  for each row execute function public._fijo_cambiado();

drop trigger if exists cancha_fijos_borrado on public.cancha_fijos;
create trigger cancha_fijos_borrado before delete on public.cancha_fijos
  for each row execute function public._fijo_cambiado();

-- ---------------------------------------------------------------------
-- 3. es_admin() y horario
-- security definer: lee "admins" sin pasar por RLS (evita recursión).
-- ---------------------------------------------------------------------

create or replace function public.es_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- Solo el dueño ve los gastos y las finanzas
create or replace function public.es_dueno()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.admins where user_id = auth.uid() and rol = 'dueno');
$$;

-- Rol de quien entra al panel: 'dueno', 'empleado' o null (sin acceso)
create or replace function public.mi_rol()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select rol from public.admins where user_id = auth.uid();
$$;

-- ¿La carta (turno noche) está abierta en este momento?
create or replace function public.local_abierto(p_momento timestamptz default now())
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_local timestamp := p_momento at time zone 'America/Argentina/Buenos_Aires';
  v_dia   int  := extract(dow from v_local)::int;
  v_hora  time := v_local::time;
  h       public.horarios%rowtype;
begin
  -- Sin horarios cargados: siempre abierto
  if not exists (select 1 from public.horarios where turno = 'noche') then
    return true;
  end if;

  -- Turno de hoy
  select * into h from public.horarios where turno = 'noche' and dia = v_dia;
  if found and h.abierto then
    if h.desde = h.hasta then
      return true;                                         -- todo el día
    elsif h.desde < h.hasta and v_hora >= h.desde and v_hora < h.hasta then
      return true;
    elsif h.desde > h.hasta and v_hora >= h.desde then
      return true;                                         -- turno que sigue después de las 00
    end if;
  end if;

  -- Lo que queda del turno de ayer, si cruzó la medianoche
  select * into h from public.horarios where turno = 'noche' and dia = (v_dia + 6) % 7;
  if found and h.abierto and h.desde > h.hasta and v_hora < h.hasta then
    return true;
  end if;

  return false;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Funciones internas (no se pueden llamar desde el cliente)
-- ---------------------------------------------------------------------

-- Funciones de versiones anteriores (manejaban stock o cambiaron de firma)
drop function if exists public.confirmar_venta(uuid);
drop function if exists public.cancelar_venta(uuid);
drop function if exists public._descontar_stock(uuid);
drop function if exists public._devolver_stock(uuid);
drop function if exists public._crear_venta(jsonb, text, text, text, boolean);
drop function if exists public._crear_venta(jsonb, text, text, text, boolean, text);
drop function if exists public.crear_pedido(jsonb, text, text);
drop function if exists public.registrar_venta_manual(jsonb, text, text);

-- Agrega ítems a una venta tomando los precios de la base.
-- p_items: [{ "comida_id": "<uuid>", "cantidad": 2,
--             "variante": "Doble", "quitar": ["Cebolla"], "agregar": ["Huevo"],
--             "aclaracion": "bien cocida" }, ...]
-- Solo comida_id y cantidad son obligatorios. Cada combinación distinta
-- (por ejemplo una doble sin cebolla) es una línea aparte.
-- "regalo": true = cortesía (solo desde el panel): va a $ 0, descuenta stock y
-- guarda en precio_lista lo que vale en la carta. Queda en Actividad.
-- p_solo_activas = pedido web: solo comidas activas de la carta (turno noche).
create or replace function public._agregar_items(
  p_venta_id uuid,
  p_items jsonb,
  p_solo_activas boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r          record;
  c          public.comidas%rowtype;
  v_precio   numeric(12,2);
  v_var      jsonb;
  v_extra    jsonb;
  v_texto    text;
  v_quitar   text[];
  v_agregar  text[];
  v_partes   text[];
  v_regalo   boolean;
  v_numero   bigint;
  v_lista    numeric(12,2);
  v_rebaja   numeric(12,2);
  v_promo    uuid;
  v_promo_n  text;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'El formato del pedido no es válido.';
  end if;
  if jsonb_array_length(p_items) > 30 then
    raise exception 'El pedido tiene demasiados productos (máximo 30 distintos).';
  end if;

  begin
    for r in
      select x.comida_id, x.cantidad,
             nullif(btrim(x.variante), '') as variante,
             coalesce(x.quitar, '[]'::jsonb) as quitar,
             coalesce(x.agregar, '[]'::jsonb) as agregar,
             nullif(btrim(x.aclaracion), '') as aclaracion,
             coalesce(x.regalo, false) as regalo, x.promo_id
      from jsonb_to_recordset(p_items)
           as x (comida_id uuid, cantidad int, variante text, quitar jsonb, agregar jsonb, aclaracion text, regalo boolean, promo_id uuid)
    loop
      if (r.comida_id is null and r.promo_id is null) or r.cantidad is null or r.cantidad <= 0 then
        raise exception 'Hay un producto con datos inválidos en el pedido.';
      end if;
      if r.cantidad > 50 then
        raise exception 'Se pueden pedir hasta 50 unidades de cada producto.';
      end if;
      if jsonb_typeof(r.quitar) <> 'array' or jsonb_typeof(r.agregar) <> 'array'
         or jsonb_array_length(r.quitar) > 20 or jsonb_array_length(r.agregar) > 10 then
        raise exception 'Las opciones del pedido no son válidas.';
      end if;
      if r.aclaracion is not null and length(r.aclaracion) > 80 then
        raise exception 'La aclaración es demasiado larga (máximo 80 caracteres).';
      end if;
      -- Los regalos los anota solo el local (nunca un pedido de la carta online)
      if r.regalo and p_solo_activas then
        raise exception 'Hay un producto con datos inválidos en el pedido.';
      end if;
      -- Combo o 2x1 / 3x2: arma sus propias líneas
      if r.promo_id is not null then
        perform public._agregar_promo(p_venta_id, r.promo_id, r.cantidad, r.comida_id, r.variante, r.aclaracion, p_solo_activas);
        continue;
      end if;
      v_regalo := r.regalo;

      select * into c from public.comidas where id = r.comida_id;
      if not found or (p_solo_activas and (not c.activo or c.turno <> 'noche')) then
        raise exception 'Un producto del pedido ya no está disponible. Actualizá la página e intentá de nuevo.';
      end if;

      v_precio  := coalesce(c.precio_promo, c.precio);   -- el precio sale de la base, nunca del cliente
      v_var     := null;
      v_partes  := case when v_regalo then array['Sin cargo'] else '{}'::text[] end;
      v_quitar  := '{}';
      v_agregar := '{}';

      -- Variante: si el producto tiene, su precio reemplaza al base (sin elegir, vale la primera)
      if jsonb_typeof(c.opciones -> 'variantes') = 'array' and jsonb_array_length(c.opciones -> 'variantes') > 0 then
        if r.variante is null then
          v_var := (c.opciones -> 'variantes') -> 0;
        else
          v_var := null;
          select e into v_var
            from jsonb_array_elements(c.opciones -> 'variantes') e
           where e ->> 'nombre' = r.variante
           limit 1;
          if v_var is null then
            raise exception 'La opción "%" ya no está disponible para "%". Actualizá la página.', r.variante, c.nombre;
          end if;
        end if;
        v_precio := (v_var ->> 'precio')::numeric;
        v_partes := v_partes || (v_var ->> 'nombre');
      elsif r.variante is not null then
        raise exception 'La opción "%" ya no está disponible para "%". Actualizá la página.', r.variante, c.nombre;
      end if;

      -- Promo de precio rebajado o descuento vigente: se aplica sola (la que más conviene)
      v_lista   := v_precio;
      v_promo   := null;
      v_promo_n := null;
      if not v_regalo then
        select p.id, p.nombre, case p.tipo when 'precio' then p.precio else round(v_lista * (1 - p.porcentaje / 100)) end
          into v_promo, v_promo_n, v_rebaja
          from public.promos p join public.promo_items i on i.promo_id = p.id and i.comida_id = c.id
         where p.tipo in ('precio', 'porcentaje') and (i.variante = '' or i.variante = v_var ->> 'nombre')
           and (p.en_carta or not p_solo_activas) and public._promo_vigente(p.activa, p.desde, p.hasta, p.dias)
         order by 3, p.id limit 1;
        if v_promo is not null and v_rebaja > 0 and v_rebaja < v_lista then
          v_precio := v_rebaja;
        else
          v_promo   := null;
          v_promo_n := null;
        end if;
      end if;

      -- Ingredientes que se sacan (sin costo)
      for v_texto in select distinct jsonb_array_elements_text(r.quitar) loop
        if not (coalesce(c.opciones -> 'quitar', '[]'::jsonb) ? v_texto) then
          raise exception '"%" no se puede sacar de "%". Actualizá la página.', v_texto, c.nombre;
        end if;
        v_quitar := v_quitar || v_texto;
      end loop;
      if array_length(v_quitar, 1) > 0 then
        v_partes := v_partes || ('sin ' || array_to_string(v_quitar, ', '));
      end if;

      -- Extras (suman al precio)
      for v_texto in select distinct jsonb_array_elements_text(r.agregar) loop
        v_extra := null;
        select e into v_extra
          from jsonb_array_elements(coalesce(c.opciones -> 'agregar', '[]'::jsonb)) e
         where e ->> 'nombre' = v_texto
         limit 1;
        if v_extra is null then
          raise exception '"%" no se puede agregar a "%". Actualizá la página.', v_texto, c.nombre;
        end if;
        v_precio  := v_precio + (v_extra ->> 'precio')::numeric;
        v_lista   := v_lista + (v_extra ->> 'precio')::numeric;
        -- precio 0 = el local confirma el precio por WhatsApp
        v_agregar := v_agregar || ((v_extra ->> 'nombre')
                     || case when (v_extra ->> 'precio')::numeric = 0 then ' (precio a confirmar)' else '' end);
      end loop;
      if array_length(v_agregar, 1) > 0 then
        v_partes := v_partes || ('extra ' || array_to_string(v_agregar, ', '));
      end if;

      if r.aclaracion is not null then
        v_partes := v_partes || ('"' || r.aclaracion || '"');
      end if;

      insert into public.venta_items (venta_id, comida_id, nombre, detalle, precio_unitario, cantidad, subtotal, regalo, precio_lista, promo_id, promo_nombre)
      values (p_venta_id, c.id, c.nombre, nullif(array_to_string(v_partes, ' · '), ''),
              case when v_regalo then 0 else v_precio end, r.cantidad,
              case when v_regalo then 0 else v_precio * r.cantidad end, v_regalo, v_lista, v_promo, v_promo_n);

      if v_regalo then
        select v.numero into v_numero from public.ventas v where v.id = p_venta_id;
        perform public._registrar('venta', 'Anotó un producto sin cargo',
          '#' || v_numero || ' · ' || r.cantidad || 'x ' || c.nombre || coalesce(' (' || r.aclaracion || ')', ''),
          v_precio * r.cantidad);
      end if;
    end loop;
  exception
    when invalid_text_representation or numeric_value_out_of_range then
      raise exception 'El formato del pedido no es válido.';
  end;
end;
$$;

-- Controla los límites del pedido y recalcula el total con sus ítems.
create or replace function public._recalcular_venta(p_venta_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lineas   int;
  v_unidades int;
  v_total    numeric(12,2);
  v_web      boolean;
  -- Pedido web: límites del carrito. En el local (cuentas de mesa, barra o
  -- cancha que se llenan durante horas) los límites son más amplios.
  v_max_lineas   int;
  v_max_unidades int;
  v_max_producto int;
begin
  select v.origen = 'web' into v_web from public.ventas v where v.id = p_venta_id;
  v_max_lineas   := case when v_web then 30 else 100 end;
  v_max_unidades := case when v_web then 100 else 500 end;
  v_max_producto := case when v_web then 50 else 200 end;

  select count(*), coalesce(sum(cantidad), 0), coalesce(sum(subtotal), 0)
    into v_lineas, v_unidades, v_total
    from public.venta_items
   where venta_id = p_venta_id;

  if v_lineas = 0 then
    raise exception 'El pedido está vacío.';
  end if;
  if v_lineas > v_max_lineas then
    raise exception 'El pedido tiene demasiados productos (máximo % distintos).', v_max_lineas;
  end if;
  if v_unidades > v_max_unidades then
    raise exception 'El pedido supera el máximo de % unidades.', v_max_unidades;
  end if;
  if exists (select 1 from public.venta_items
              where venta_id = p_venta_id
              group by comida_id
             having sum(cantidad) > v_max_producto) then
    raise exception 'Se pueden pedir hasta % unidades de cada producto.', v_max_producto;
  end if;

  update public.ventas set total = v_total where id = p_venta_id;
end;
$$;

-- "3884131570" / "+54 9 388 413-1570" → "5493884131570" (o null si no hay número)
create or replace function public._normalizar_telefono(p_telefono text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v text := regexp_replace(coalesce(p_telefono, ''), '\D', '', 'g');
begin
  if v = '' then
    return null;
  end if;
  v := regexp_replace(v, '^00', '');
  if v !~ '^54' then
    v := '549' || regexp_replace(v, '^0', '');
  end if;
  if length(v) < 10 or length(v) > 15 then
    raise exception 'El número de WhatsApp no es válido. Escribilo con código de área, por ejemplo 388 4131570.';
  end if;
  return v;
end;
$$;

-- Crea una venta con sus ítems y devuelve su id.
create or replace function public._crear_venta(
  p_items jsonb,
  p_cliente_nombre text,
  p_nota text,
  p_origen text,
  p_solo_activas boolean,
  p_estado text,
  p_turno text,
  p_telefono text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_venta_id uuid;
  v_cliente  text := nullif(btrim(coalesce(p_cliente_nombre, '')), '');
  v_nota     text := nullif(btrim(coalesce(p_nota, '')), '');
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El pedido está vacío.';
  end if;
  if v_cliente is not null and length(v_cliente) > 80 then
    raise exception 'El nombre es demasiado largo (máximo 80 caracteres).';
  end if;
  if v_nota is not null and length(v_nota) > 300 then
    raise exception 'La nota es demasiado larga (máximo 300 caracteres).';
  end if;
  if p_turno is null or p_turno not in ('noche', 'mediodia') then
    raise exception 'Elegí el turno de la venta (noche o mediodía).';
  end if;

  insert into public.ventas (estado, total, cliente_nombre, cliente_telefono, nota, origen, turno)
  values (p_estado, 0, v_cliente, public._normalizar_telefono(p_telefono), v_nota, p_origen, p_turno)
  returning id into v_venta_id;

  perform public._agregar_items(v_venta_id, p_items, p_solo_activas);
  perform public._recalcular_venta(v_venta_id);
  return v_venta_id;
end;
$$;

create or replace function public._caja_abierta()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.cajas where estado = 'abierta' limit 1;
$$;

-- Saldo de la cuenta corriente: lo que se cargó a cuenta menos lo que pagó
create or replace function public._saldo_cliente(p_cliente_id uuid)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select sum(case when metodo = 'cuenta_corriente' then monto
                                   when concepto = 'cobro_cuenta' then -monto
                                   else 0 end)
                     from public.pagos
                    where cliente_id = p_cliente_id), 0)
       - coalesce((select sum(monto) from public.cuenta_perdones where cliente_id = p_cliente_id), 0);
$$;

create or replace function public._pesos(p numeric)
returns text
language sql
immutable
as $$
  select coalesce('$ ' || trim(to_char(p, '999999999990.00')), 'sin precio');
$$;

-- Registra el cobro de una venta y la deja cerrada.
-- p_pagos: [{ "metodo": "efectivo", "monto": 5000 },
--           { "metodo": "cuenta_corriente", "monto": null, "cliente_id": "<uuid>" }]
-- Un pago con monto null se lleva lo que falta para completar el total.
-- Efectivo y transferencia necesitan la caja abierta (quedan en ese arqueo).
create or replace function public._cobrar(p_venta_id uuid, p_pagos jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v          public.ventas%rowtype;
  r          record;
  v_suma     numeric(12,2) := 0;
  v_sin_monto int := 0;
  v_cc_cli   uuid;
  v_cc_monto numeric(12,2) := 0;
  v_caja     uuid;
  v_con_caja boolean := false;
  v_cli      public.clientes%rowtype;
  v_lista    jsonb := '[]'::jsonb;
  v_monto    numeric(12,2);
  v_resta    numeric(12,2);   -- el total menos lo que ya se pagó antes (seña)
begin
  select * into v from public.ventas where id = p_venta_id for update;
  if not found then
    raise exception 'La venta no existe.';
  end if;
  if v.estado = 'cerrado' then
    raise exception 'Esta cuenta ya está cobrada.';
  end if;
  v_resta := v.total - (select coalesce(sum(p.monto), 0) from public.pagos p where p.venta_id = p_venta_id);

  -- No queda nada por cobrar (todo de regalo, o ya se pagó con la seña): se cierra sin cobro
  if v_resta = 0 and (p_pagos is null or jsonb_typeof(p_pagos) <> 'array' or jsonb_array_length(p_pagos) = 0) then
    update public.ventas set estado = 'cerrado', cerrada_at = now() where id = p_venta_id;
    return;
  end if;
  if p_pagos is null or jsonb_typeof(p_pagos) <> 'array' or jsonb_array_length(p_pagos) = 0 then
    raise exception 'Indicá cómo se pagó.';
  end if;
  if jsonb_array_length(p_pagos) > 3 then
    raise exception 'Se pueden combinar hasta 3 formas de pago.';
  end if;

  begin
    for r in select x.metodo, x.monto, x.cliente_id
               from jsonb_to_recordset(p_pagos) as x (metodo text, monto numeric, cliente_id uuid) loop
      if r.metodo is null or r.metodo not in ('efectivo', 'transferencia', 'cuenta_corriente') then
        raise exception 'Forma de pago no válida.';
      end if;
      if r.monto is null then
        v_sin_monto := v_sin_monto + 1;
      elsif r.monto <= 0 then
        raise exception 'Cada pago tiene que tener un monto mayor a 0.';
      else
        v_suma := v_suma + round(r.monto, 2);
      end if;
      if r.metodo = 'cuenta_corriente' then
        if r.cliente_id is null then
          raise exception 'Elegí el cliente de la cuenta corriente.';
        end if;
        if v_cc_cli is not null and v_cc_cli <> r.cliente_id then
          raise exception 'Solo se puede cargar a una cuenta corriente por venta.';
        end if;
        v_cc_cli := r.cliente_id;
      else
        v_con_caja := true;
      end if;
    end loop;
  exception
    when invalid_text_representation or numeric_value_out_of_range then
      raise exception 'El formato del pago no es válido.';
  end;

  if v_sin_monto > 1 then
    raise exception 'Solo una forma de pago puede quedar sin monto (se lleva el resto).';
  end if;
  if v_sin_monto = 1 and v_suma >= v_resta then
    raise exception 'Los montos ya cubren el total: sacá la forma de pago que sobra.';
  end if;
  if v_sin_monto = 0 and v_suma <> v_resta then
    raise exception 'Los pagos suman % y lo que hay que cobrar es %.', public._pesos(v_suma), public._pesos(v_resta);
  end if;

  -- Arma la lista final (completa el pago sin monto)
  for r in select x.metodo, x.monto, x.cliente_id
             from jsonb_to_recordset(p_pagos) as x (metodo text, monto numeric, cliente_id uuid) loop
    v_monto := coalesce(round(r.monto, 2), v_resta - v_suma);
    if r.metodo = 'cuenta_corriente' then
      v_cc_monto := v_cc_monto + v_monto;
    end if;
    v_lista := v_lista || jsonb_build_object('metodo', r.metodo, 'monto', v_monto,
                                             'cliente_id', case when r.metodo = 'cuenta_corriente' then r.cliente_id end);
  end loop;

  if v_cc_cli is not null then
    select * into v_cli from public.clientes where id = v_cc_cli;
    if not found or not v_cli.activo then
      raise exception 'El cliente de la cuenta corriente no existe o está dado de baja.';
    end if;
    if v_cli.limite_credito is not null
       and public._saldo_cliente(v_cc_cli) + v_cc_monto > v_cli.limite_credito then
      raise exception 'Con esta venta, la cuenta de % supera su límite de crédito (%).',
        v_cli.nombre, public._pesos(v_cli.limite_credito);
    end if;
  end if;

  v_caja := public._caja_abierta();
  if v_con_caja and v_caja is null then
    raise exception 'La caja está cerrada. Abrí la caja para registrar cobros en efectivo o por transferencia.';
  end if;

  insert into public.pagos (venta_id, cliente_id, caja_id, metodo, monto, concepto)
  select p_venta_id, x.cliente_id, v_caja, x.metodo, x.monto, 'venta'
    from jsonb_to_recordset(v_lista) as x (metodo text, monto numeric, cliente_id uuid);

  update public.ventas
     set estado = 'cerrado',
         cerrada_at = now(),
         cliente_nombre = coalesce(cliente_nombre, v_cli.nombre)
   where id = p_venta_id;
end;
$$;

-- Totales de un arqueo (en vivo mientras está abierto; al cerrar se guarda una copia)
create or replace function public._resumen_caja(p_caja_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c   public.cajas%rowtype;
  res jsonb;
begin
  select * into c from public.cajas where id = p_caja_id;
  if not found then
    raise exception 'El arqueo no existe.';
  end if;

  with p as (
    select * from public.pagos where caja_id = p_caja_id
  ), t as (
    select
      coalesce(sum(monto) filter (where concepto = 'venta' and metodo = 'efectivo'), 0)          as ventas_efectivo,
      coalesce(sum(monto) filter (where concepto = 'venta' and metodo = 'transferencia'), 0)     as ventas_transferencia,
      coalesce(sum(monto) filter (where concepto = 'venta' and metodo = 'cuenta_corriente'), 0)  as ventas_cuenta_corriente,
      coalesce(sum(monto) filter (where concepto = 'cobro_cuenta' and metodo = 'efectivo'), 0)      as cobros_cuenta_efectivo,
      coalesce(sum(monto) filter (where concepto = 'cobro_cuenta' and metodo = 'transferencia'), 0) as cobros_cuenta_transferencia,
      count(distinct venta_id) as cantidad_ventas
    from p
  ), m as (
    select
      coalesce(sum(monto) filter (where tipo = 'ingreso'), 0) as ingresos,
      coalesce(sum(monto) filter (where tipo = 'retiro'), 0)  as retiros
    from public.caja_movimientos where caja_id = p_caja_id
  ), g as (
    select coalesce(sum(monto), 0) as gastos_efectivo
      from public.gastos where caja_id = p_caja_id
  ), x as (
    -- Lo cobrado en este arqueo, por turno (una seña cuenta en el arqueo en que se pagó)
    select coalesce(sum(p.monto) filter (where v.turno = 'noche'), 0)    as vendido_noche,
           coalesce(sum(p.monto) filter (where v.turno = 'mediodia'), 0) as vendido_mediodia,
           coalesce(sum(p.monto) filter (where v.turno = 'cancha'), 0)   as vendido_cancha
      from p join public.ventas v on v.id = p.venta_id
     where p.concepto = 'venta'
  )
  select jsonb_build_object(
    'monto_inicial', c.monto_inicial,
    'ventas_efectivo', t.ventas_efectivo,
    'ventas_transferencia', t.ventas_transferencia,
    'ventas_cuenta_corriente', t.ventas_cuenta_corriente,
    'cobros_cuenta_efectivo', t.cobros_cuenta_efectivo,
    'cobros_cuenta_transferencia', t.cobros_cuenta_transferencia,
    'ingresos', m.ingresos,
    'retiros', m.retiros,
    'gastos_efectivo', g.gastos_efectivo,
    'cantidad_ventas', t.cantidad_ventas,
    'vendido_noche', x.vendido_noche,
    'vendido_mediodia', x.vendido_mediodia,
    'vendido_cancha', x.vendido_cancha,
    'total_vendido', t.ventas_efectivo + t.ventas_transferencia + t.ventas_cuenta_corriente,
    'total_transferencias', t.ventas_transferencia + t.cobros_cuenta_transferencia,
    'efectivo_esperado', c.monto_inicial + t.ventas_efectivo + t.cobros_cuenta_efectivo
                         + m.ingresos - m.retiros - g.gastos_efectivo
  ) into res
  from t, m, g, x;

  return res;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Funciones RPC (las que llama el frontend)
-- El cambio de estado y el borrado de pedidos los hace el panel directo
-- sobre la tabla "ventas" (las políticas RLS solo se lo permiten al admin).
-- ---------------------------------------------------------------------

-- La llama el catálogo (anónimo) justo antes de abrir WhatsApp.
-- Devuelve { numero, total, items: [{ nombre, detalle, cantidad, precio_unitario, subtotal }] }
create or replace function public.crear_pedido(
  items jsonb,
  cliente_nombre text default null,
  nota text default null,
  cliente_telefono text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if not public.local_abierto() then
    raise exception 'Ahora estamos cerrados. Mirá el horario en la carta y hacé tu pedido cuando abramos.';
  end if;

  -- Freno simple contra abuso: como mucho 20 pedidos web por minuto en total.
  if (select count(*) from public.ventas
       where origen = 'web' and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'Estamos recibiendo muchos pedidos en este momento. Probá de nuevo en un minuto.';
  end if;

  v_id := public._crear_venta(crear_pedido.items, crear_pedido.cliente_nombre, crear_pedido.nota,
                              'web', true, 'pendiente', 'noche', crear_pedido.cliente_telefono);
  perform public._registrar_venta(v_id);

  return (
    select jsonb_build_object(
      'numero', v.numero,
      'total',  v.total,
      'items',  coalesce((
        select jsonb_agg(jsonb_build_object(
                 'nombre', vi.nombre,
                 'detalle', vi.detalle,
                 'promo', vi.promo_nombre,
                 'grupo', vi.promo_grupo,
                 'cantidad', vi.cantidad,
                 'precio_unitario', vi.precio_unitario,
                 'subtotal', vi.subtotal) order by vi.promo_grupo nulls last, vi.nombre, vi.detalle nulls first)
        from public.venta_items vi where vi.venta_id = v.id), '[]'::jsonb)
    )
    from public.ventas v where v.id = v_id
  );
end;
$$;

-- Solo admin: venta en el local (caja), de la noche o del mediodía.
--   pagos = null  → queda como cuenta abierta (mesa, barra): va al panel
--                   "Cuentas abiertas", se le van sumando cosas y se cobra al final
--   pagos = [...] → se cobra en el momento (mismo formato que cobrar_venta)
--   pagos = []    → solo si da $ 0 (todo de regalo): se cierra sin cobro
-- Permite vender comidas inactivas (ocultas en el catálogo).
create or replace function public.registrar_venta_local(
  items jsonb,
  turno text,
  cliente_nombre text default null,
  nota text default null,
  pagos jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if not public.es_admin() then
    raise exception 'No tenés permisos para hacer esto.';
  end if;

  v_id := public._crear_venta(registrar_venta_local.items, registrar_venta_local.cliente_nombre,
                              registrar_venta_local.nota, 'manual', false,
                              case when registrar_venta_local.pagos is null then 'entregado' else 'pendiente' end,
                              registrar_venta_local.turno, null);
  if registrar_venta_local.pagos is null then
    update public.ventas v set es_cuenta = true where v.id = v_id;
  end if;
  perform public._registrar_venta(v_id);

  if registrar_venta_local.pagos is not null then
    perform public._cobrar(v_id, registrar_venta_local.pagos);
  end if;

  return (select jsonb_build_object('id', v.id, 'numero', v.numero, 'total', v.total, 'estado', v.estado)
          from public.ventas v where v.id = v_id);
end;
$$;

-- Solo admin: cobra una venta (cierra la cuenta).
create or replace function public.cobrar_venta(venta_id uuid, pagos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.es_admin() then
    raise exception 'No tenés permisos para hacer esto.';
  end if;
  perform public._cobrar(cobrar_venta.venta_id, cobrar_venta.pagos);
  return (select jsonb_build_object('numero', v.numero, 'total', v.total)
          from public.ventas v where v.id = cobrar_venta.venta_id);
end;
$$;

-- Solo admin: anula el cobro de una venta (vuelve a "entregado"). No se puede
-- si el cobro ya quedó en un arqueo cerrado.
create or replace function public.anular_cobro(venta_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.es_dueno() then
    raise exception 'Solo el dueño puede anular un cobro.';
  end if;
  if not exists (select 1 from public.ventas v where v.id = anular_cobro.venta_id and v.estado = 'cerrado') then
    raise exception 'Esta venta no está cobrada.';
  end if;
  delete from public.pagos p where p.venta_id = anular_cobro.venta_id;
  update public.ventas v set estado = 'entregado', cerrada_at = null where v.id = anular_cobro.venta_id;
end;
$$;

-- Solo admin: edita un pedido que todavía no se cobró.
--   items:  líneas que se conservan, con su cantidad: [{ "id": "<venta_item>", "cantidad": 2 }]
--           (las que no vienen se borran; mantienen el precio con el que se pidieron)
--   nuevos: líneas para sumar, mismo formato que crear_pedido (precio actual de la base)
-- En la cuenta de un turno de cancha, el alquiler no se saca (se cambia desde el
-- turno). Si se sacan todos los consumos y no hay seña, la cuenta se borra y el
-- turno vuelve a quedar solo reservado.
create or replace function public.editar_venta(
  venta_id uuid,
  items jsonb,
  nuevos jsonb default '[]'::jsonb,
  cliente_nombre text default null,
  nota text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_estado  text;
  v_items   jsonb := coalesce(editar_venta.items, '[]'::jsonb);
  v_nuevos  jsonb := coalesce(editar_venta.nuevos, '[]'::jsonb);
  v_cliente text := nullif(btrim(coalesce(editar_venta.cliente_nombre, '')), '');
  v_nota    text := nullif(btrim(coalesce(editar_venta.nota, '')), '');
  r         record;
  v_antes   public.ventas%rowtype;
  v_max     int;
  v_pagado  numeric(12,2);
  v_total   numeric(12,2);
begin
  if not public.es_admin() then
    raise exception 'No tenés permisos para hacer esto.';
  end if;

  select * into v_antes from public.ventas v where v.id = editar_venta.venta_id for update;
  v_max := case when v_antes.origen = 'web' then 50 else 200 end;
  v_estado := v_antes.estado;
  if not found then
    raise exception 'El pedido no existe.';
  end if;
  if v_estado = 'cerrado' then
    raise exception 'Esta venta ya está cobrada. Para modificarla, primero anulá el cobro.';
  end if;
  if jsonb_typeof(v_items) <> 'array' or jsonb_typeof(v_nuevos) <> 'array' then
    raise exception 'El formato del pedido no es válido.';
  end if;
  if v_cliente is not null and length(v_cliente) > 80 then
    raise exception 'El nombre es demasiado largo (máximo 80 caracteres).';
  end if;
  if v_nota is not null and length(v_nota) > 300 then
    raise exception 'La nota es demasiado larga (máximo 300 caracteres).';
  end if;

  begin
    -- El alquiler de la cancha queda como está
    if v_antes.turno = 'cancha' and exists (
         select 1 from public.venta_items vi
          where vi.venta_id = editar_venta.venta_id and vi.comida_id is null
            and not exists (select 1 from jsonb_to_recordset(v_items) as x (id uuid, cantidad int)
                             where x.id = vi.id and x.cantidad = vi.cantidad)) then
      raise exception 'El alquiler de la cancha no se saca ni se cambia desde la cuenta: cambialo desde el turno.';
    end if;

    -- Un combo o un 2x1 se saca entero: si no, quedaría un producto a precio de promo
    if exists (select 1 from public.venta_items vi
                 left join jsonb_to_recordset(v_items) as x (id uuid, cantidad int) on x.id = vi.id
                where vi.venta_id = editar_venta.venta_id and vi.promo_grupo is not null
                group by vi.promo_grupo
               having count(x.id) not in (0, count(*)) or bool_or(x.cantidad <> vi.cantidad)) then
      raise exception 'Los productos de un combo o promo se sacan todos juntos.';
    end if;

    -- Borra las líneas que ya no están
    delete from public.venta_items vi
     where vi.venta_id = editar_venta.venta_id
       and not exists (select 1 from jsonb_array_elements(v_items) e
                        where (e ->> 'id')::uuid = vi.id);

    -- Actualiza cantidades (el precio unitario queda como estaba)
    for r in select x.id, x.cantidad from jsonb_to_recordset(v_items) as x (id uuid, cantidad int) loop
      if r.id is null or r.cantidad is null or r.cantidad <= 0 or r.cantidad > v_max then
        raise exception 'Hay un producto con una cantidad inválida.';
      end if;
      update public.venta_items vi
         set cantidad = r.cantidad,
             subtotal = vi.precio_unitario * r.cantidad
       where vi.id = r.id and vi.venta_id = editar_venta.venta_id;
    end loop;
  exception
    when invalid_text_representation or numeric_value_out_of_range then
      raise exception 'El formato del pedido no es válido.';
  end;

  if jsonb_array_length(v_nuevos) > 0 then
    perform public._agregar_items(editar_venta.venta_id, v_nuevos, false);
  end if;

  update public.ventas v
     set cliente_nombre = v_cliente,
         nota = v_nota
   where v.id = editar_venta.venta_id;

  perform public._recalcular_venta(editar_venta.venta_id);
  v_total  := (select v.total from public.ventas v where v.id = editar_venta.venta_id);
  v_pagado := (select coalesce(sum(p.monto), 0) from public.pagos p where p.venta_id = editar_venta.venta_id);
  if v_total < v_pagado then
    raise exception 'La cuenta quedaría en % y ya se pagó % (seña): no puede quedar por debajo.',
      public._pesos(v_total), public._pesos(v_pagado);
  end if;

  -- Cancha sin consumos ni seña: se borra la cuenta y el turno queda solo reservado
  if v_antes.turno = 'cancha' and v_pagado = 0
     and not exists (select 1 from public.venta_items vi where vi.venta_id = editar_venta.venta_id and vi.comida_id is not null) then
    perform set_config('palmeras.automatico', 'si', true);
    delete from public.ventas v where v.id = editar_venta.venta_id;
    perform set_config('palmeras.automatico', '', true);
    perform public._registrar('cancha', 'Sacó los consumos de un turno',
      '#' || v_antes.numero || coalesce(' · ' || v_antes.cliente_nombre, '') || ' · total ' || public._pesos(v_antes.total)
        || ' → ' || public._pesos(v_total), v_total);
    return jsonb_build_object('numero', v_antes.numero, 'total', v_total);
  end if;

  perform public._registrar('venta', 'Editó un pedido',
    '#' || v_antes.numero || ' · total ' || public._pesos(v_antes.total) || ' → ' || public._pesos(v_total), v_total);

  return (select jsonb_build_object('numero', v.numero, 'total', v.total)
          from public.ventas v where v.id = editar_venta.venta_id);
end;
$$;

-- Solo admin: el cliente paga (todo o parte) lo que debe en su cuenta corriente.
create or replace function public.cobrar_cuenta_corriente(
  cliente_id uuid,
  monto numeric,
  metodo text,
  nota text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_saldo numeric(12,2);
  v_caja  uuid;
  v_nota  text := nullif(btrim(coalesce(cobrar_cuenta_corriente.nota, '')), '');
begin
  if not public.es_admin() then
    raise exception 'No tenés permisos para hacer esto.';
  end if;
  if not exists (select 1 from public.clientes c where c.id = cobrar_cuenta_corriente.cliente_id) then
    raise exception 'El cliente no existe.';
  end if;
  if cobrar_cuenta_corriente.metodo is null or cobrar_cuenta_corriente.metodo not in ('efectivo', 'transferencia') then
    raise exception 'Elegí si paga en efectivo o por transferencia.';
  end if;
  if cobrar_cuenta_corriente.monto is null or cobrar_cuenta_corriente.monto <= 0 then
    raise exception 'El monto tiene que ser mayor a 0.';
  end if;
  if v_nota is not null and length(v_nota) > 200 then
    raise exception 'La nota es demasiado larga (máximo 200 caracteres).';
  end if;

  v_saldo := public._saldo_cliente(cobrar_cuenta_corriente.cliente_id);
  if round(cobrar_cuenta_corriente.monto, 2) > v_saldo then
    raise exception 'El monto (%) es mayor a lo que debe (%).',
      public._pesos(cobrar_cuenta_corriente.monto), public._pesos(v_saldo);
  end if;

  v_caja := public._caja_abierta();
  if v_caja is null then
    raise exception 'La caja está cerrada. Abrí la caja para registrar el cobro.';
  end if;

  insert into public.pagos (cliente_id, caja_id, metodo, monto, concepto, nota)
  values (cobrar_cuenta_corriente.cliente_id, v_caja, cobrar_cuenta_corriente.metodo,
          round(cobrar_cuenta_corriente.monto, 2), 'cobro_cuenta', v_nota);

  return jsonb_build_object('saldo', public._saldo_cliente(cobrar_cuenta_corriente.cliente_id));
end;
$$;

-- Solo dueño: perdona la deuda de un cliente (toda, o una parte con monto).
-- No es un cobro: no pasa por la caja. Con dar_de_baja, además lo da de baja
-- para que no se le fíe más y salga de la lista de activos.
create or replace function public.perdonar_deuda(
  cliente_id uuid,
  monto numeric default null,
  motivo text default null,
  dar_de_baja boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cli    public.clientes%rowtype;
  v_saldo  numeric(12,2);
  v_monto  numeric(12,2);
  v_motivo text := nullif(btrim(coalesce(perdonar_deuda.motivo, '')), '');
begin
  if not public.es_dueno() then
    raise exception 'Solo el dueño puede perdonar una deuda.';
  end if;
  select * into v_cli from public.clientes c where c.id = perdonar_deuda.cliente_id for update;
  if not found then
    raise exception 'El cliente no existe.';
  end if;
  if v_motivo is not null and length(v_motivo) > 200 then
    raise exception 'El motivo es demasiado largo (máximo 200 caracteres).';
  end if;
  v_saldo := public._saldo_cliente(v_cli.id);
  if v_saldo <= 0 then
    raise exception 'La cuenta de % no tiene deuda para perdonar.', v_cli.nombre;
  end if;
  v_monto := coalesce(round(perdonar_deuda.monto, 2), v_saldo);
  if v_monto <= 0 then
    raise exception 'El monto tiene que ser mayor a 0.';
  end if;
  if v_monto > v_saldo then
    raise exception 'El monto (%) es mayor a lo que debe (%).', public._pesos(v_monto), public._pesos(v_saldo);
  end if;

  insert into public.cuenta_perdones (cliente_id, monto, motivo)
  values (v_cli.id, v_monto, v_motivo);
  perform public._registrar('cliente', 'Perdonó una deuda', v_cli.nombre || coalesce(' · ' || v_motivo, ''), v_monto);

  if perdonar_deuda.dar_de_baja and v_cli.activo then
    update public.clientes c set activo = false where c.id = v_cli.id;
  end if;

  return jsonb_build_object('saldo', public._saldo_cliente(v_cli.id), 'perdonado', v_monto);
end;
$$;

-- Solo admin: abre la caja (empieza un arqueo).
create or replace function public.abrir_caja(
  monto_inicial numeric default 0,
  turno text default null,
  nota text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_abierta public.cajas%rowtype;
  v_id      uuid;
begin
  if not public.es_admin() then
    raise exception 'No tenés permisos para hacer esto.';
  end if;
  select * into v_abierta from public.cajas where estado = 'abierta' limit 1;
  if found then
    raise exception 'Ya hay una caja abierta (arqueo N° %). Cerrala antes de abrir otra.', v_abierta.numero;
  end if;
  if coalesce(abrir_caja.monto_inicial, 0) < 0 then
    raise exception 'El efectivo inicial no puede ser negativo.';
  end if;

  insert into public.cajas (monto_inicial, turno, nota, abierta_por)
  values (round(coalesce(abrir_caja.monto_inicial, 0), 2), abrir_caja.turno,
          nullif(btrim(coalesce(abrir_caja.nota, '')), ''), auth.jwt() ->> 'email')
  returning id into v_id;

  return (select to_jsonb(c) from public.cajas c where c.id = v_id);
end;
$$;

-- Solo admin: totales en vivo de un arqueo.
create or replace function public.resumen_caja(caja_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.es_admin() then
    raise exception 'No tenés permisos para hacer esto.';
  end if;
  return public._resumen_caja(resumen_caja.caja_id);
end;
$$;

-- Solo admin: cierra el arqueo de forma definitiva con el efectivo contado.
create or replace function public.cerrar_caja(
  caja_id uuid,
  efectivo_contado numeric,
  conteo jsonb default '{}'::jsonb,
  nota text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c     public.cajas%rowtype;
  v_res jsonb;
begin
  if not public.es_admin() then
    raise exception 'No tenés permisos para hacer esto.';
  end if;
  select * into c from public.cajas where id = cerrar_caja.caja_id for update;
  if not found then
    raise exception 'El arqueo no existe.';
  end if;
  if c.estado = 'cerrada' then
    raise exception 'Este arqueo ya está cerrado.';
  end if;
  if cerrar_caja.efectivo_contado is null or cerrar_caja.efectivo_contado < 0 then
    raise exception 'Ingresá el efectivo que contaste en la caja.';
  end if;

  v_res := public._resumen_caja(c.id);
  v_res := v_res || jsonb_build_object(
    'efectivo_contado', round(cerrar_caja.efectivo_contado, 2),
    'diferencia', round(cerrar_caja.efectivo_contado, 2) - (v_res ->> 'efectivo_esperado')::numeric);

  update public.cajas
     set estado = 'cerrada',
         cerrada_at = now(),
         cerrada_por = auth.jwt() ->> 'email',
         efectivo_contado = round(cerrar_caja.efectivo_contado, 2),
         conteo = coalesce(cerrar_caja.conteo, '{}'::jsonb),
         resumen = v_res,
         nota = coalesce(nullif(btrim(coalesce(cerrar_caja.nota, '')), ''), c.nota)
   where id = c.id;

  return (select to_jsonb(x) from public.cajas x where x.id = c.id);
end;
$$;

-- Solo admin: suma a la caja abierta los cobros que quedaron sin arqueo
-- (por ejemplo, porque se borró el arqueo en el que estaban).
create or replace function public.asignar_cobros_sin_caja()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caja uuid;
  v_n    int;
begin
  if not public.es_admin() then
    raise exception 'No tenés permisos para hacer esto.';
  end if;
  v_caja := public._caja_abierta();
  if v_caja is null then
    raise exception 'No hay una caja abierta.';
  end if;
  update public.pagos set caja_id = v_caja where caja_id is null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- Solo admin: cobra un turno de la cancha. Arma la venta (turno 'cancha', una
-- línea "Alquiler de cancha") y la cobra con las mismas reglas que cobrar_venta.
-- Todo o nada: si el cobro falla (por ejemplo, caja cerrada), no queda la venta.
create or replace function public.cobrar_turno_cancha(turno_id uuid, pagos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  t       public.cancha_turnos%rowtype;
  v_venta uuid;
begin
  if not public.es_admin() then
    raise exception 'No tenés permisos para hacer esto.';
  end if;
  select * into t from public.cancha_turnos c where c.id = cobrar_turno_cancha.turno_id for update;
  if not found then
    raise exception 'El turno no existe.';
  end if;

  v_venta := public._venta_de_turno(t.id);
  perform public._cobrar(v_venta, cobrar_turno_cancha.pagos);

  return (select jsonb_build_object('id', v.id, 'numero', v.numero, 'total', v.total)
          from public.ventas v where v.id = v_venta);
end;
$$;

-- Solo dueño: anula el cobro (o la seña) de un turno de la cancha: lo cobrado
-- sale de la caja. Si la cuenta tiene consumos, quedan anotados y la cuenta
-- vuelve a estar abierta; si era solo el alquiler, se borra y el turno queda
-- reservado sin cobrar. No se puede si el cobro ya está en un arqueo cerrado.
create or replace function public.anular_cobro_cancha(turno_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.ventas%rowtype;
begin
  if not public.es_dueno() then
    raise exception 'Solo el dueño puede anular un cobro.';
  end if;
  select x.* into v
    from public.cancha_turnos c join public.ventas x on x.id = c.venta_id
   where c.id = anular_cobro_cancha.turno_id
     for update of c;
  if not found or (v.estado <> 'cerrado' and not exists (select 1 from public.pagos p where p.venta_id = v.id)) then
    raise exception 'Este turno no está cobrado ni señado.';
  end if;
  if exists (select 1 from public.venta_items i where i.venta_id = v.id and i.comida_id is not null) then
    delete from public.pagos p where p.venta_id = v.id;
    update public.ventas x set estado = 'entregado', cerrada_at = null where x.id = v.id;
  else
    delete from public.ventas x where x.id = v.id;   -- el turno queda sin cobrar (on delete set null)
  end if;
end;
$$;

-- La venta de un turno de cancha (la crea la primera vez que se paga algo)
create or replace function public._venta_de_turno(p_turno_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  t       public.cancha_turnos%rowtype;
  v_venta uuid;
begin
  select * into t from public.cancha_turnos c where c.id = p_turno_id for update;
  if t.venta_id is not null then
    return t.venta_id;
  end if;

  insert into public.ventas (estado, total, cliente_nombre, nota, origen, turno)
  values ('entregado', t.precio, t.cliente_nombre, t.nota, 'manual', 'cancha')
  returning id into v_venta;

  insert into public.venta_items (venta_id, comida_id, nombre, detalle, precio_unitario, cantidad, subtotal)
  values (v_venta, null, case when t.fijo_id is null then 'Alquiler de cancha' else 'Alquiler de cancha (turno fijo)' end,
          to_char(t.fecha, 'DD/MM') || ' · ' || to_char(t.desde, 'HH24:MI') || ' a '
            || to_char(t.desde + make_interval(mins => t.minutos), 'HH24:MI'),
          t.precio, 1, t.precio);

  update public.cancha_turnos c set venta_id = v_venta where c.id = t.id;
  return v_venta;
end;
$$;

-- Suma productos a una cuenta que todavía no se cobró (mismo formato que
-- crear_pedido, con "regalo" para las cortesías). Si ya hay una línea igual
-- (mismo producto, opciones y precio), le suma la cantidad en vez de repetirla.
create or replace function public._sumar_items(p_venta_id uuid, p_items jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_antes  uuid[];
  v_nuevas uuid[];
  r        record;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Agregá al menos un producto.';
  end if;
  v_antes := coalesce((select array_agg(i.id) from public.venta_items i where i.venta_id = p_venta_id), '{}');
  perform public._agregar_items(p_venta_id, p_items, false);
  v_nuevas := coalesce((select array_agg(i.id) from public.venta_items i
                         where i.venta_id = p_venta_id and not (i.id = any (v_antes))), '{}');

  -- El stock ya se descontó al agregar: juntar las líneas no lo vuelve a mover
  perform set_config('palmeras.sin_stock', 'si', true);
  for r in
    select n.id as nueva, n.cantidad,
           (select e.id from public.venta_items e
             where e.venta_id = n.venta_id and e.id = any (v_antes)
               and e.comida_id is not distinct from n.comida_id and e.nombre = n.nombre
               and e.detalle is not distinct from n.detalle and e.precio_unitario = n.precio_unitario
               and e.regalo = n.regalo and e.promo_id is not distinct from n.promo_id
               and e.promo_grupo is null and n.promo_grupo is null   -- un combo no se mezcla con otro
             order by e.id limit 1) as vieja
      from public.venta_items n
     where n.id = any (v_nuevas)
  loop
    if r.vieja is not null then
      update public.venta_items e
         set cantidad = e.cantidad + r.cantidad, subtotal = e.precio_unitario * (e.cantidad + r.cantidad)
       where e.id = r.vieja;
      delete from public.venta_items e where e.id = r.nueva;
    end if;
  end loop;
  perform set_config('palmeras.sin_stock', '', true);

  perform public._recalcular_venta(p_venta_id);
end;
$$;

-- Admin: suma productos (o regalos) a una cuenta abierta: mesa, barra o un
-- pedido que todavía no se cobró.
create or replace function public.sumar_a_cuenta(venta_id uuid, items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v       public.ventas%rowtype;
  v_total numeric(12,2);
begin
  if not public.es_admin() then
    raise exception 'No tenés permisos para hacer esto.';
  end if;
  select * into v from public.ventas x where x.id = sumar_a_cuenta.venta_id for update;
  if not found then
    raise exception 'La cuenta no existe.';
  end if;
  if v.estado = 'cerrado' then
    raise exception 'Esta cuenta ya está cobrada. Para sumarle algo, abrí otra cuenta.';
  end if;

  perform public._sumar_items(v.id, sumar_a_cuenta.items);
  v_total := (select x.total from public.ventas x where x.id = v.id);
  perform public._registrar('venta', 'Sumó a la cuenta',
    '#' || v.numero || coalesce(' · ' || v.cliente_nombre, '') || ' · total ' || public._pesos(v.total) || ' → ' || public._pesos(v_total),
    v_total);
  return jsonb_build_object('id', v.id, 'numero', v.numero, 'total', v_total);
end;
$$;

-- Admin: suma lo que consumen en la cancha (bebidas, comida, regalos) a la
-- cuenta del turno, así se cobra todo junto con el alquiler.
create or replace function public.sumar_a_turno_cancha(turno_id uuid, items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  t       public.cancha_turnos%rowtype;
  v_venta uuid;
  v_antes numeric(12,2);
  v       public.ventas%rowtype;
begin
  if not public.es_admin() then
    raise exception 'No tenés permisos para hacer esto.';
  end if;
  select * into t from public.cancha_turnos c where c.id = sumar_a_turno_cancha.turno_id for update;
  if not found then
    raise exception 'El turno no existe.';
  end if;
  if exists (select 1 from public.ventas x where x.id = t.venta_id and x.estado = 'cerrado') then
    raise exception 'Este turno ya está cobrado. Lo que consuman después, anotalo en una cuenta nueva.';
  end if;

  v_antes := coalesce((select x.total from public.ventas x where x.id = t.venta_id), t.precio);
  v_venta := public._venta_de_turno(t.id);
  perform public._sumar_items(v_venta, sumar_a_turno_cancha.items);
  select * into v from public.ventas x where x.id = v_venta;
  perform public._registrar('cancha', 'Sumó consumos al turno',
    to_char(t.fecha, 'DD/MM') || ' ' || to_char(t.desde, 'HH24:MI') || ' · ' || t.cliente_nombre
      || ' · total ' || public._pesos(v_antes) || ' → ' || public._pesos(v.total),
    v.total);
  return jsonb_build_object('id', v.id, 'numero', v.numero, 'total', v.total);
end;
$$;

-- Admin: seña de un turno (parte del precio, en efectivo o transferencia).
-- Entra en la caja abierta; al cobrar el turno se cobra solo lo que falta.
create or replace function public.senar_turno_cancha(turno_id uuid, monto numeric, metodo text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  t        public.cancha_turnos%rowtype;
  v_venta  uuid;
  v_pagado numeric(12,2);
  v_total  numeric(12,2);
  v_caja   uuid;
begin
  if not public.es_admin() then
    raise exception 'No tenés permisos para hacer esto.';
  end if;
  select * into t from public.cancha_turnos c where c.id = senar_turno_cancha.turno_id for update;
  if not found then
    raise exception 'El turno no existe.';
  end if;
  if senar_turno_cancha.metodo is null or senar_turno_cancha.metodo not in ('efectivo', 'transferencia') then
    raise exception 'La seña se cobra en efectivo o por transferencia.';
  end if;
  if senar_turno_cancha.monto is null or senar_turno_cancha.monto <= 0 then
    raise exception 'La seña tiene que ser mayor a 0.';
  end if;
  if exists (select 1 from public.ventas v where v.id = t.venta_id and v.estado = 'cerrado') then
    raise exception 'Este turno ya está cobrado.';
  end if;
  v_pagado := (select coalesce(sum(p.monto), 0) from public.pagos p where p.venta_id = t.venta_id);
  -- Lo que hay que pagar: el alquiler más lo que se consumió (si ya tiene cuenta)
  v_total := coalesce((select v.total from public.ventas v where v.id = t.venta_id), t.precio);
  if round(senar_turno_cancha.monto, 2) >= v_total - v_pagado then
    raise exception 'La seña tiene que ser menor que lo que falta pagar (%). Si paga todo, usá Cobrar.',
      public._pesos(v_total - v_pagado);
  end if;
  v_caja := public._caja_abierta();
  if v_caja is null then
    raise exception 'La caja está cerrada. Abrí la caja para cobrar la seña.';
  end if;

  v_venta := public._venta_de_turno(t.id);
  insert into public.pagos (venta_id, caja_id, metodo, monto, concepto, nota)
  values (v_venta, v_caja, senar_turno_cancha.metodo, round(senar_turno_cancha.monto, 2), 'venta', 'Seña');

  return jsonb_build_object('pagado', v_pagado + round(senar_turno_cancha.monto, 2),
                            'resta', v_total - v_pagado - round(senar_turno_cancha.monto, 2));
end;
$$;

-- Solo dueño: el turno señado no vino. Se cierra cobrando solo la seña.
create or replace function public.cerrar_turno_con_sena(turno_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  t        public.cancha_turnos%rowtype;
  v_pagado numeric(12,2);
begin
  if not public.es_dueno() then
    raise exception 'Solo el dueño puede cerrar un turno con la seña.';
  end if;
  select * into t from public.cancha_turnos c where c.id = cerrar_turno_con_sena.turno_id for update;
  if t.venta_id is null or exists (select 1 from public.ventas v where v.id = t.venta_id and v.estado = 'cerrado') then
    raise exception 'Este turno no tiene una seña pendiente.';
  end if;
  if exists (select 1 from public.venta_items i where i.venta_id = t.venta_id and i.comida_id is not null) then
    raise exception 'Este turno tiene consumos anotados en su cuenta: si no vino, sacalos antes de cerrarlo con la seña.';
  end if;
  if not exists (select 1 from public.pagos p where p.venta_id = t.venta_id) then
    raise exception 'Este turno no tiene una seña pendiente.';
  end if;
  v_pagado := (select coalesce(sum(p.monto), 0) from public.pagos p where p.venta_id = t.venta_id);

  update public.venta_items i
     set precio_unitario = v_pagado, subtotal = v_pagado, detalle = coalesce(i.detalle || ' · ', '') || 'no vino: quedó la seña'
   where i.venta_id = t.venta_id;
  update public.ventas v set total = v_pagado, estado = 'cerrado', cerrada_at = now() where v.id = t.venta_id;
  perform public._registrar('cancha', 'Cerró un turno con la seña (no vino)',
    to_char(t.fecha, 'DD/MM') || ' ' || to_char(t.desde, 'HH24:MI') || ' · ' || t.cliente_nombre, v_pagado);
end;
$$;

-- Admin: anota los turnos fijos de un día (desde hoy en adelante). Si ese
-- día está liberado, o ya hay un turno suelto en ese horario, no lo anota.
create or replace function public.preparar_turnos_fijos(fecha date)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  f   public.cancha_fijos%rowtype;
  v_n int := 0;
begin
  if not public.es_admin() then
    raise exception 'No tenés permisos para hacer esto.';
  end if;
  if preparar_turnos_fijos.fecha < (now() at time zone 'America/Argentina/Buenos_Aires')::date then
    return 0;
  end if;
  perform set_config('palmeras.automatico', 'si', true);
  for f in select * from public.cancha_fijos x
            where x.activo and x.dia_semana = extract(dow from preparar_turnos_fijos.fecha)
              and not exists (select 1 from public.cancha_turnos t where t.fijo_id = x.id and t.fecha = preparar_turnos_fijos.fecha)
              and not exists (select 1 from public.cancha_fijos_libres l where l.fijo_id = x.id and l.fecha = preparar_turnos_fijos.fecha)
  loop
    begin
      insert into public.cancha_turnos (fecha, desde, minutos, cliente_nombre, cliente_telefono, precio, nota, fijo_id, creado_por)
      values (preparar_turnos_fijos.fecha, f.desde, f.minutos, f.cliente_nombre, f.cliente_telefono, f.precio, f.nota, f.id, f.creado_por);
      v_n := v_n + 1;
    exception when raise_exception or unique_violation then
      null;   -- se pisa con un turno suelto: queda el que ya estaba
    end;
  end loop;
  perform set_config('palmeras.automatico', '', true);
  return v_n;
end;
$$;

-- Admin (dueño o empleado): entra mercadería de kiosco. Suma al stock.
-- items: [{ "comida_id": "<uuid>", "cantidad": 24 }]
create or replace function public.cargar_mercaderia(items jsonb, nota text default null)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  r       record;
  v_stock int;
  v_nom   text;
  v_nota  text := nullif(btrim(coalesce(cargar_mercaderia.nota, '')), '');
  v_n     int := 0;
begin
  if not public.es_admin() then
    raise exception 'No tenés permisos para hacer esto.';
  end if;
  if items is null or jsonb_typeof(items) <> 'array' or jsonb_array_length(items) = 0 then
    raise exception 'Agregá al menos un producto.';
  end if;
  if v_nota is not null and length(v_nota) > 200 then
    raise exception 'La nota es demasiado larga (máximo 200 caracteres).';
  end if;
  begin
    for r in select x.comida_id, x.cantidad from jsonb_to_recordset(items) as x (comida_id uuid, cantidad int) loop
      if r.comida_id is null or r.cantidad is null or r.cantidad <= 0 or r.cantidad > 100000 then
        raise exception 'Revisá las cantidades: tienen que ser números enteros mayores a 0.';
      end if;
      update public.comidas c
         set stock = coalesce(c.stock, 0) + r.cantidad
       where c.id = r.comida_id
         and exists (select 1 from public.categorias k where k.id = c.categoria_id and k.controla_stock)
      returning c.stock, c.nombre into v_stock, v_nom;
      if not found then
        raise exception 'Solo se carga mercadería de productos de kiosco (bebidas y golosinas).';
      end if;
      insert into public.stock_movimientos (comida_id, nombre, tipo, cantidad, stock_resultante, nota)
      values (r.comida_id, v_nom, 'ingreso', r.cantidad, v_stock, v_nota);
      perform public._registrar('stock', 'Cargó mercadería', v_nom || ' +' || r.cantidad || coalesce(' · ' || v_nota, ''), null);
      v_n := v_n + 1;
    end loop;
  exception
    when invalid_text_representation or numeric_value_out_of_range then
      raise exception 'El formato de la mercadería no es válido.';
  end;
  return v_n;
end;
$$;

-- Solo dueño: corrige el stock con lo que hay de verdad (después de contar).
create or replace function public.ajustar_stock(comida_id uuid, stock_real int, nota text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c      public.comidas%rowtype;
  v_nota text := nullif(btrim(coalesce(ajustar_stock.nota, '')), '');
  v_dif  int;
begin
  if not public.es_dueno() then
    raise exception 'Solo el dueño puede ajustar el stock.';
  end if;
  if ajustar_stock.stock_real is null or ajustar_stock.stock_real < 0 or ajustar_stock.stock_real > 1000000 then
    raise exception 'Poné la cantidad que hay (0 o más).';
  end if;
  if v_nota is not null and length(v_nota) > 200 then
    raise exception 'La nota es demasiado larga (máximo 200 caracteres).';
  end if;
  select * into c from public.comidas x where x.id = ajustar_stock.comida_id for update;
  if not found or not exists (select 1 from public.categorias k where k.id = c.categoria_id and k.controla_stock) then
    raise exception 'Solo los productos de kiosco llevan stock.';
  end if;
  v_dif := ajustar_stock.stock_real - coalesce(c.stock, 0);
  update public.comidas x set stock = ajustar_stock.stock_real where x.id = c.id;
  insert into public.stock_movimientos (comida_id, nombre, tipo, cantidad, stock_resultante, nota)
  values (c.id, c.nombre, 'ajuste', v_dif, ajustar_stock.stock_real, v_nota);
  perform public._registrar('stock', 'Ajustó el stock',
    c.nombre || ': ' || coalesce(c.stock::text, 'sin cargar') || ' → ' || ajustar_stock.stock_real || coalesce(' · ' || v_nota, ''), null);
end;
$$;

-- Saldos de las cuentas corrientes (respeta las políticas RLS de quien consulta)
drop view if exists public.clientes_saldos;
create view public.clientes_saldos
with (security_invoker = true)
as
select c.id, c.nombre, c.telefono, c.documento, c.notas, c.limite_credito, c.activo, c.created_at,
       coalesce(s.cargado, 0) as total_cargado,
       coalesce(s.pagado, 0)  as total_pagado,
       coalesce(d.perdonado, 0) as total_perdonado,
       coalesce(s.cargado, 0) - coalesce(s.pagado, 0) - coalesce(d.perdonado, 0) as saldo,
       nullif(greatest(coalesce(s.ultimo_movimiento, '-infinity'), coalesce(d.ultimo, '-infinity')), '-infinity') as ultimo_movimiento
  from public.clientes c
  left join (
    select p.cliente_id,
           sum(p.monto) filter (where p.metodo = 'cuenta_corriente') as cargado,
           sum(p.monto) filter (where p.concepto = 'cobro_cuenta')   as pagado,
           max(p.created_at) as ultimo_movimiento
      from public.pagos p
     where p.cliente_id is not null
     group by p.cliente_id
  ) s on s.cliente_id = c.id
  left join (
    select x.cliente_id, sum(x.monto) as perdonado, max(x.created_at) as ultimo
      from public.cuenta_perdones x
     group by x.cliente_id
  ) d on d.cliente_id = c.id;

-- Permisos de ejecución: por defecto Postgres deja ejecutar a todos.
revoke execute on function public._agregar_items(uuid, jsonb, boolean) from public, anon, authenticated;
revoke execute on function public._recalcular_venta(uuid) from public, anon, authenticated;
revoke execute on function public._crear_venta(jsonb, text, text, text, boolean, text, text, text) from public, anon, authenticated;
revoke execute on function public._normalizar_telefono(text) from public, anon, authenticated;
revoke execute on function public._caja_abierta() from public, anon, authenticated;
revoke execute on function public._saldo_cliente(uuid) from public, anon, authenticated;
revoke execute on function public._cobrar(uuid, jsonb) from public, anon, authenticated;
revoke execute on function public._resumen_caja(uuid) from public, anon, authenticated;
revoke execute on function public._turno_de_categoria() from public, anon, authenticated;
revoke execute on function public._eliminar_cancelado() from public, anon, authenticated;
revoke execute on function public._controlar_cierre_venta() from public, anon, authenticated;
revoke execute on function public._bloquear_movimiento_cerrado() from public, anon, authenticated;
revoke execute on function public._ajustar_stock(uuid, int, boolean, uuid) from public, anon, authenticated;
revoke execute on function public._mover_stock() from public, anon, authenticated;
revoke execute on function public._controlar_turno_cancha() from public, anon, authenticated;
revoke execute on function public.cobrar_turno_cancha(uuid, jsonb) from public, anon;
revoke execute on function public.anular_cobro_cancha(uuid) from public, anon;
revoke execute on function public.registrar_venta_local(jsonb, text, text, text, jsonb) from public, anon;
revoke execute on function public.cobrar_venta(uuid, jsonb) from public, anon;
revoke execute on function public.anular_cobro(uuid) from public, anon;
revoke execute on function public.editar_venta(uuid, jsonb, jsonb, text, text) from public, anon;
revoke execute on function public.cobrar_cuenta_corriente(uuid, numeric, text, text) from public, anon;
revoke execute on function public.abrir_caja(numeric, text, text) from public, anon;
revoke execute on function public.resumen_caja(uuid) from public, anon;
revoke execute on function public.cerrar_caja(uuid, numeric, jsonb, text) from public, anon;
revoke execute on function public.asignar_cobros_sin_caja() from public, anon;

grant execute on function public.es_admin() to anon, authenticated;   -- lo usan las políticas RLS
revoke execute on function public.es_dueno() from public, anon;
revoke execute on function public.mi_rol() from public, anon;
grant execute on function public.es_dueno() to authenticated;
grant execute on function public.mi_rol() to authenticated;
grant execute on function public.local_abierto(timestamptz) to anon, authenticated;
grant execute on function public.crear_pedido(jsonb, text, text, text) to anon, authenticated;
grant execute on function public.registrar_venta_local(jsonb, text, text, text, jsonb) to authenticated;
grant execute on function public.cobrar_venta(uuid, jsonb) to authenticated;
grant execute on function public.anular_cobro(uuid) to authenticated;
grant execute on function public.editar_venta(uuid, jsonb, jsonb, text, text) to authenticated;
grant execute on function public.cobrar_cuenta_corriente(uuid, numeric, text, text) to authenticated;
grant execute on function public.abrir_caja(numeric, text, text) to authenticated;
grant execute on function public.resumen_caja(uuid) to authenticated;
grant execute on function public.cerrar_caja(uuid, numeric, jsonb, text) to authenticated;
grant execute on function public.asignar_cobros_sin_caja() to authenticated;
grant execute on function public.cobrar_turno_cancha(uuid, jsonb) to authenticated;
grant execute on function public.anular_cobro_cancha(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 6. Seguridad a nivel de fila (RLS)
-- ---------------------------------------------------------------------

alter table public.categorias       enable row level security;
alter table public.comidas          enable row level security;
alter table public.ventas           enable row level security;
alter table public.venta_items      enable row level security;
alter table public.admins           enable row level security;
alter table public.horarios         enable row level security;
alter table public.clientes         enable row level security;
alter table public.menu_dia         enable row level security;
alter table public.cajas            enable row level security;
alter table public.pagos            enable row level security;
alter table public.caja_movimientos enable row level security;
alter table public.gastos           enable row level security;
alter table public.cancha_turnos    enable row level security;

-- Defensa extra: el rol anónimo no toca ventas, plata ni admins de forma directa.
revoke all on public.ventas, public.venta_items, public.admins, public.clientes, public.menu_dia,
              public.cajas, public.pagos, public.caja_movimientos, public.gastos, public.cancha_turnos from anon;
revoke all on public.clientes_saldos from anon;
revoke insert, update, delete on public.admins from authenticated;
-- Los cobros y los arqueos se crean y se cierran solo con las funciones de arriba
revoke insert, update on public.pagos from authenticated;

-- categorias: el público ve las de la carta (noche); escritura solo admin
drop policy if exists "categorias_lectura_publica" on public.categorias;
create policy "categorias_lectura_publica" on public.categorias
  for select to anon, authenticated using (turno = 'noche' or public.es_admin());

drop policy if exists "categorias_admin_inserta" on public.categorias;
create policy "categorias_admin_inserta" on public.categorias
  for insert to authenticated with check (public.es_admin());

drop policy if exists "categorias_admin_edita" on public.categorias;
create policy "categorias_admin_edita" on public.categorias
  for update to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists "categorias_admin_borra" on public.categorias;
create policy "categorias_admin_borra" on public.categorias
  for delete to authenticated using (public.es_admin());

-- comidas: el público ve solo las activas de la carta (sin las de kiosco que se
-- quedaron sin stock); el admin ve y edita todo
drop policy if exists "comidas_lectura" on public.comidas;
create policy "comidas_lectura" on public.comidas
  for select to anon, authenticated using (
    (activo and turno = 'noche'
     and not (coalesce(stock, 1) <= 0
              and exists (select 1 from public.categorias k where k.id = categoria_id and k.controla_stock)))
    or public.es_admin());

drop policy if exists "comidas_admin_inserta" on public.comidas;
create policy "comidas_admin_inserta" on public.comidas
  for insert to authenticated with check (public.es_admin());

drop policy if exists "comidas_admin_edita" on public.comidas;
create policy "comidas_admin_edita" on public.comidas
  for update to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists "comidas_admin_borra" on public.comidas;
create policy "comidas_admin_borra" on public.comidas
  for delete to authenticated using (public.es_admin());

-- horarios: lectura pública (la carta muestra si está abierto), escritura solo admin
drop policy if exists "horarios_lectura_publica" on public.horarios;
create policy "horarios_lectura_publica" on public.horarios
  for select to anon, authenticated using (true);

drop policy if exists "horarios_admin_inserta" on public.horarios;
create policy "horarios_admin_inserta" on public.horarios
  for insert to authenticated with check (public.es_admin());

drop policy if exists "horarios_admin_edita" on public.horarios;
create policy "horarios_admin_edita" on public.horarios
  for update to authenticated using (public.es_admin()) with check (public.es_admin());

-- Tablas de uso interno: todo solo para el admin
-- (ventas y venta_items: el público entra únicamente por crear_pedido)
do $$
declare
  t text;
begin
  foreach t in array array['ventas', 'venta_items', 'clientes', 'menu_dia', 'cajas', 'pagos', 'caja_movimientos', 'cancha_turnos'] loop
    execute format('drop policy if exists %I on public.%I', t || '_admin', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.es_admin()) with check (public.es_admin())',
                   t || '_admin', t);
  end loop;
end;
$$;

-- gastos: solo el dueño los carga y los ve. El empleado ve únicamente los
-- que se pagaron con la plata de la caja (aparecen en el arqueo).
drop policy if exists "gastos_admin" on public.gastos;
drop policy if exists "gastos_dueno" on public.gastos;
create policy "gastos_dueno" on public.gastos
  for all to authenticated using (public.es_dueno()) with check (public.es_dueno());

drop policy if exists "gastos_empleado_ve_caja" on public.gastos;
create policy "gastos_empleado_ve_caja" on public.gastos
  for select to authenticated using (caja_id is not null and public.es_admin());

-- cuenta_perdones: las ve el admin; se crean solo con perdonar_deuda (dueño)
alter table public.cuenta_perdones enable row level security;
revoke all on public.cuenta_perdones from anon;
-- Se crean solo con perdonar_deuda; nadie las cambia ni las borra a mano
revoke insert, update, delete on public.cuenta_perdones from authenticated;
drop policy if exists "cuenta_perdones_admin_ve" on public.cuenta_perdones;
create policy "cuenta_perdones_admin_ve" on public.cuenta_perdones
  for select to authenticated using (public.es_admin());

revoke all on public.clientes_saldos from anon;
revoke execute on function public.perdonar_deuda(uuid, numeric, text, boolean) from public, anon;
grant execute on function public.perdonar_deuda(uuid, numeric, text, boolean) to authenticated;

-- admins: cada usuario puede ver solamente su propio registro
drop policy if exists "admins_ver_propio" on public.admins;
create policy "admins_ver_propio" on public.admins
  for select to authenticated using (user_id = auth.uid());

-- Empleados: permisos, actividad, stock y cancha (29/10/2026)
revoke execute on function public._venta_de_turno(uuid) from public, anon, authenticated;
revoke execute on function public._registrar(text, text, text, numeric) from public, anon, authenticated;
revoke execute on function public._registrar_venta(uuid) from public, anon, authenticated;
revoke execute on function public._actividad() from public, anon, authenticated;
revoke execute on function public._controlar_fijo() from public, anon, authenticated;
revoke execute on function public._fijo_cambiado() from public, anon, authenticated;
revoke execute on function public.senar_turno_cancha(uuid, numeric, text) from public, anon;
revoke execute on function public.cerrar_turno_con_sena(uuid) from public, anon;
revoke execute on function public.preparar_turnos_fijos(date) from public, anon;
revoke execute on function public.cargar_mercaderia(jsonb, text) from public, anon;
revoke execute on function public.ajustar_stock(uuid, int, text) from public, anon;
revoke execute on function public._sumar_items(uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.sumar_a_cuenta(uuid, jsonb) from public, anon;
revoke execute on function public.sumar_a_turno_cancha(uuid, jsonb) from public, anon;
grant execute on function public.sumar_a_cuenta(uuid, jsonb) to authenticated;
grant execute on function public.sumar_a_turno_cancha(uuid, jsonb) to authenticated;
grant execute on function public.senar_turno_cancha(uuid, numeric, text) to authenticated;
grant execute on function public.cerrar_turno_con_sena(uuid) to authenticated;
grant execute on function public.preparar_turnos_fijos(date) to authenticated;
grant execute on function public.cargar_mercaderia(jsonb, text) to authenticated;
grant execute on function public.ajustar_stock(uuid, int, text) to authenticated;

alter table public.cancha_fijos        enable row level security;
alter table public.cancha_fijos_libres enable row level security;
alter table public.ajustes             enable row level security;
alter table public.stock_movimientos   enable row level security;
alter table public.actividad           enable row level security;

revoke all on public.cancha_fijos, public.cancha_fijos_libres, public.ajustes,
              public.stock_movimientos, public.actividad from anon;
-- Historiales: solo los escribe la base; nadie los edita ni los borra
revoke insert, update, delete on public.stock_movimientos, public.actividad, public.cancha_fijos_libres from authenticated;
-- Los productos de una venta y los cobros se tocan solo con las funciones
revoke insert, update, delete on public.venta_items from authenticated;
revoke delete on public.pagos from authenticated;

drop policy if exists "cancha_fijos_admin" on public.cancha_fijos;
create policy "cancha_fijos_admin" on public.cancha_fijos
  for all to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists "cancha_fijos_libres_admin" on public.cancha_fijos_libres;
create policy "cancha_fijos_libres_admin" on public.cancha_fijos_libres
  for select to authenticated using (public.es_admin());

drop policy if exists "ajustes_lectura" on public.ajustes;
create policy "ajustes_lectura" on public.ajustes
  for select to authenticated using (public.es_admin());
drop policy if exists "ajustes_dueno" on public.ajustes;
create policy "ajustes_dueno" on public.ajustes
  for all to authenticated using (public.es_dueno()) with check (public.es_dueno());

drop policy if exists "stock_movimientos_admin" on public.stock_movimientos;
create policy "stock_movimientos_admin" on public.stock_movimientos
  for select to authenticated using (public.es_admin());

drop policy if exists "actividad_dueno" on public.actividad;
create policy "actividad_dueno" on public.actividad
  for select to authenticated using (public.es_dueno());

-- Tiempo real: el panel se entera al instante de los pedidos nuevos o cambiados.
-- Respeta las políticas de arriba: solo el admin recibe los cambios de "ventas".
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'ventas') then
    alter publication supabase_realtime add table public.ventas;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 6b. Rentabilidad: costos, recetas, compras y control de stock (22/12/2026)
-- Es el mismo bloque de actualizacion-2026-12-22-rentabilidad.sql
-- ---------------------------------------------------------------------

-- 1. Tablas -------------------------------------------------------------
-- Los costos van en tablas aparte y no en "comidas": esa la lee cualquiera
-- que entra a la carta. Todo lo de acá lo ve solamente el dueño.

-- De quién es cada gasto: cocina, kiosco (bebidas y golosinas), cancha o general
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'gastos' and column_name = 'area') then
    alter table public.gastos add column area text not null default 'general'
      constraint gastos_area_check check (area in ('cocina', 'kiosco', 'cancha', 'general'));
    -- Sin triggers: los gastos de arqueos cerrados no se pueden tocar y esto no es una edición
    alter table public.gastos disable trigger user;
    update public.gastos set area = case
        when categoria = 'Bebidas' then 'kiosco'
        when categoria in ('Mercadería e insumos', 'Descartables y packaging', 'Delivery y transporte') then 'cocina'
        else 'general' end;
    alter table public.gastos enable trigger user;
  end if;
end;
$$;

-- Lo que se usa para cocinar y armar los pedidos (carne, pan, queso, caja…)
create table if not exists public.insumos (
  id         uuid primary key default gen_random_uuid(),
  nombre     text not null check (length(btrim(nombre)) between 1 and 80),
  unidad     text not null default 'kg' check (unidad in ('kg', 'l', 'un')),
  costo      numeric(12,2) check (costo is null or costo >= 0),   -- por kilo, litro o unidad
  updated_at timestamptz not null default now()
);
create unique index if not exists insumos_nombre_idx on public.insumos (lower(btrim(nombre)));

-- Receta de cada plato, por variante ('' = el plato no tiene variantes)
create table if not exists public.recetas (
  comida_id uuid not null references public.comidas (id) on delete cascade,
  variante  text not null default '',
  insumo_id uuid not null references public.insumos (id) on delete restrict,
  cantidad  numeric(12,3) not null check (cantidad > 0),   -- gramos, mililitros o unidades
  primary key (comida_id, variante, insumo_id)
);
create index if not exists recetas_insumo_idx on public.recetas (insumo_id);

-- Costo cargado a mano (o el de la última compra, en el kiosco) y minutos de
-- trabajo. Si el plato tiene receta, el costo sale de la receta.
create table if not exists public.comida_costos (
  comida_id uuid not null references public.comidas (id) on delete cascade,
  variante  text not null default '',
  costo     numeric(12,2) check (costo is null or costo >= 0),
  minutos   numeric(6,1) not null default 0 check (minutos between 0 and 1440),
  primary key (comida_id, variante)
);

-- Lo que costaba cada producto en el momento de venderlo: si mañana sube la
-- carne, la ganancia del mes pasado no cambia.
create table if not exists public.venta_costos (
  venta_item_id uuid primary key references public.venta_items (id) on delete cascade,
  costo         numeric(12,2) not null
);

-- Cuánto se pagó cada entrada de mercadería
create table if not exists public.compra_costos (
  movimiento_id bigint primary key references public.stock_movimientos (id) on delete cascade,
  total         numeric(12,2) not null check (total > 0)
);

-- Costos fijos predeterminados: lo que se paga se venda o no.
--   mensual  → monto por mes (luz, gas, alquiler)
--   horas    → monto = valor de la hora, cantidad = horas por semana (personal)
--   duracion → monto = lo que sale, cantidad = meses que dura (pelotas, red, caucho)
-- Los tres porcentajes dicen de qué parte del negocio es y suman 100.
create table if not exists public.costos_fijos (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  nombre     text not null check (length(btrim(nombre)) between 1 and 80),
  modo       text not null default 'mensual' check (modo in ('mensual', 'horas', 'duracion')),
  monto      numeric(12,2) not null check (monto > 0),
  cantidad   numeric(8,2) not null default 1 check (cantidad > 0),
  pct_cocina numeric(5,2) not null default 100 check (pct_cocina between 0 and 100),
  pct_kiosco numeric(5,2) not null default 0 check (pct_kiosco between 0 and 100),
  pct_cancha numeric(5,2) not null default 0 check (pct_cancha between 0 and 100),
  mensual    numeric(12,2) generated always as (round(case modo
               when 'horas' then monto * cantidad * 52 / 12
               when 'duracion' then monto / cantidad
               else monto end, 2)) stored,
  constraint costos_fijos_reparto check (pct_cocina + pct_kiosco + pct_cancha = 100)
);

-- Valores para calcular el costo de un plato: hora_cocina, gas_hora,
-- delivery_noche, delivery_mediodia (por envío) y margen_objetivo (%)
create table if not exists public.costos_ajustes (
  clave text primary key check (clave in ('hora_cocina', 'gas_hora', 'delivery_noche', 'delivery_mediodia', 'margen_objetivo')),
  valor numeric(12,2) not null check (valor >= 0)
);

-- 2. Costo de un producto ------------------------------------------------

-- Costo directo de una unidad: la receta y, si no tiene, el cargado a mano.
-- null = todavía no se sabe (no es lo mismo que costar $ 0).
create or replace function public._costo_comida(p_comida_id uuid, p_variante text)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select case
    when exists (select 1 from public.recetas r where r.comida_id = p_comida_id and r.variante = coalesce(p_variante, '')) then
      (select case when bool_or(i.costo is null) then null
                   else round(sum(r.cantidad * i.costo / case when i.unidad = 'un' then 1 else 1000 end), 2) end
         from public.recetas r join public.insumos i on i.id = r.insumo_id
        where r.comida_id = p_comida_id and r.variante = coalesce(p_variante, ''))
    else
      (select k.costo from public.comida_costos k where k.comida_id = p_comida_id and k.variante = coalesce(p_variante, ''))
  end;
$$;

-- Qué variante se vendió: el detalle de la venta siempre empieza con ella
-- (en los regalos, después de "Regalo · ")
create or replace function public._variante_vendida(p_comida_id uuid, p_detalle text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select e ->> 'nombre'
      from public.comidas c,
           jsonb_array_elements(case when jsonb_typeof(c.opciones -> 'variantes') = 'array' then c.opciones -> 'variantes' else '[]'::jsonb end) e,
           lateral (select regexp_replace(p_detalle, '^(Regalo|Sin cargo) · ', '') as detalle) d
     where c.id = p_comida_id
       and (d.detalle = e ->> 'nombre' or starts_with(d.detalle, (e ->> 'nombre') || ' · '))
     order by length(e ->> 'nombre') desc
     limit 1), '');
$$;

-- Con cada producto vendido se guarda su costo de ese momento
create or replace function public._anotar_costo_venta()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_costo numeric;
begin
  if new.comida_id is null then
    return null;
  end if;
  begin
    v_costo := public._costo_comida(new.comida_id, public._variante_vendida(new.comida_id, new.detalle));
    if v_costo is not null then
      insert into public.venta_costos (venta_item_id, costo) values (new.id, v_costo)
      on conflict (venta_item_id) do nothing;
    end if;
  exception when others then
    raise warning 'No se pudo anotar el costo de la venta: %', sqlerrm;   -- nunca frena una venta
  end;
  return null;
end;
$$;

drop trigger if exists venta_items_costo on public.venta_items;
create trigger venta_items_costo
  after insert on public.venta_items
  for each row execute function public._anotar_costo_venta();

-- 3. Funciones del panel (solo dueño) --------------------------------------

-- Guarda el costo de un plato: la receta completa (reemplaza la anterior),
-- el costo a mano y los minutos de trabajo.
-- receta: [{ "insumo_id": "<uuid>", "cantidad": 150 }]
create or replace function public.guardar_costo_plato(
  comida uuid, variante text, costo numeric, minutos numeric, receta jsonb default '[]'::jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_var text := coalesce(guardar_costo_plato.variante, '');
begin
  if not public.es_dueno() then
    raise exception 'Los costos los carga solo el dueño.';
  end if;
  if not exists (select 1 from public.comidas c where c.id = comida) then
    raise exception 'Ese producto ya no existe.';
  end if;
  if guardar_costo_plato.costo < 0 or guardar_costo_plato.minutos < 0 or guardar_costo_plato.minutos > 1440 then
    raise exception 'Revisá el costo y los minutos.';
  end if;
  insert into public.comida_costos as k (comida_id, variante, costo, minutos)
  values (comida, v_var, guardar_costo_plato.costo, coalesce(guardar_costo_plato.minutos, 0))
  on conflict on constraint comida_costos_pkey do update set costo = excluded.costo, minutos = excluded.minutos;

  delete from public.recetas r where r.comida_id = comida and r.variante = v_var;
  insert into public.recetas (comida_id, variante, insumo_id, cantidad)
  select comida, v_var, x.insumo_id, sum(x.cantidad)
    from jsonb_to_recordset(coalesce(receta, '[]'::jsonb)) as x (insumo_id uuid, cantidad numeric)
   group by x.insumo_id;
end;
$$;

-- Anota cuánto se pagó una entrada de mercadería. El costo del producto pasa
-- a ser el de esa compra, salvo que ya haya otra más nueva con precio.
create or replace function public._costear_ingreso(p_movimiento bigint, p_total numeric)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.stock_movimientos%rowtype;
begin
  select * into m from public.stock_movimientos where id = p_movimiento and tipo = 'ingreso';
  if not found then
    raise exception 'Esa entrada de mercadería no existe.';
  end if;
  if p_total is null or p_total <= 0 or p_total > 1000000000 then
    raise exception 'Poné cuánto pagaste en total (más de 0).';
  end if;
  insert into public.compra_costos (movimiento_id, total) values (p_movimiento, p_total)
  on conflict (movimiento_id) do update set total = excluded.total;
  if m.comida_id is not null and not exists (
       select 1 from public.stock_movimientos o join public.compra_costos k on k.movimiento_id = o.id
        where o.comida_id = m.comida_id and o.id > m.id) then
    insert into public.comida_costos (comida_id, variante, costo) values (m.comida_id, '', round(p_total / m.cantidad, 2))
    on conflict (comida_id, variante) do update set costo = excluded.costo;
  end if;
end;
$$;

create or replace function public.costear_ingreso(movimiento bigint, total numeric)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.es_dueno() then
    raise exception 'Los costos los carga solo el dueño.';
  end if;
  perform public._costear_ingreso(movimiento, total);
end;
$$;

-- Compra de bebidas o golosinas: suma al stock, guarda lo que costó y, si se
-- pide, la anota en Gastos (una sola carga para las tres cosas).
--   items: [{ "comida_id": "<uuid>", "cantidad": 24, "total": 36000 }]  (total opcional)
--   pago:  null = no anotar el gasto · 'caja' = efectivo de la caja abierta ·
--          'efectivo' · 'transferencia' · 'tarjeta' · 'pendiente'
create or replace function public.registrar_compra(items jsonb, nota text default null, pago text default null)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  r       record;
  v_mov   bigint;
  v_total numeric := 0;
  v_texto text;
  v_caja  uuid;
begin
  if not public.es_dueno() then
    raise exception 'Las compras con precio las carga solo el dueño.';
  end if;
  if pago is not null and pago not in ('caja', 'efectivo', 'transferencia', 'tarjeta', 'pendiente') then
    raise exception 'Elegí cómo se pagó la compra.';
  end if;
  if items is null or jsonb_typeof(items) <> 'array' or jsonb_array_length(items) = 0 then
    raise exception 'Agregá al menos un producto.';
  end if;
  for r in select x.comida_id, x.cantidad, x.total, x.linea
             from jsonb_array_elements(items) with ordinality e (valor, linea),
                  lateral (select (e.valor ->> 'comida_id')::uuid as comida_id, (e.valor ->> 'cantidad')::int as cantidad,
                                  (e.valor ->> 'total')::numeric as total, e.linea) x
            order by x.linea loop
    -- Reusa los controles de siempre (solo kiosco, cantidades válidas, historial y actividad)
    perform public.cargar_mercaderia(jsonb_build_array(jsonb_build_object('comida_id', r.comida_id, 'cantidad', r.cantidad)), nota);
    if r.total is not null then
      select max(m.id) into v_mov from public.stock_movimientos m
       where m.comida_id = r.comida_id and m.tipo = 'ingreso' and m.created_at = now();
      perform public._costear_ingreso(v_mov, r.total);
      v_total := v_total + r.total;
      v_texto := concat_ws(', ', v_texto, r.cantidad || ' ' || (select c.nombre from public.comidas c where c.id = r.comida_id));
    end if;
  end loop;
  if pago is not null then
    if v_total = 0 then
      raise exception 'Para anotar el gasto, poné cuánto pagaste.';
    end if;
    if pago = 'caja' then
      v_caja := public._caja_abierta();
      if v_caja is null then
        raise exception 'La caja está cerrada: abrila o elegí otra forma de pago.';
      end if;
    end if;
    insert into public.gastos (categoria, tipo, area, descripcion, proveedor, monto, estado, metodo, caja_id)
    values ('Bebidas', 'variable', 'kiosco', left('Compra: ' || v_texto, 200), left(nullif(btrim(coalesce(nota, '')), ''), 120), v_total,
            case when pago = 'pendiente' then 'pendiente' else 'pagado' end,
            case pago when 'pendiente' then null when 'caja' then 'efectivo' else pago end, v_caja);
  end if;
  return v_total;
end;
$$;

-- Conteo de varios productos juntos (el control de cada semana)
-- items: [{ "comida_id": "<uuid>", "stock_real": 18 }]
create or replace function public.contar_stock(items jsonb, nota text default null)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  r   record;
  v_n int := 0;
begin
  if not public.es_dueno() then
    raise exception 'Solo el dueño puede ajustar el stock.';
  end if;
  for r in select x.comida_id, x.stock_real from jsonb_to_recordset(items) as x (comida_id uuid, stock_real int) loop
    perform public.ajustar_stock(r.comida_id, r.stock_real, coalesce(nullif(btrim(coalesce(contar_stock.nota, '')), ''), 'Conteo'));
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- Stock del período (desde incluido, hasta sin incluir):
--   inicial + compras − vendido + ajustes = final
-- "ajustes" es lo que faltó (−) o sobró (+) al contar. El primer conteo de
-- un producto es su stock inicial, no un sobrante.
create or replace function public._control_stock(p_desde date, p_hasta date)
returns table (comida_id uuid, nombre text, turno text, categoria text, activo boolean, precio numeric, costo numeric,
               inicial int, compras int, vendido int, ajustes int, final int, compras_monto numeric, compras_sin_precio int)
language sql
stable
security definer
set search_path = public
as $$
  with b as (
    select p_desde::timestamp at time zone 'America/Argentina/Buenos_Aires' as d,
           p_hasta::timestamp at time zone 'America/Argentina/Buenos_Aires' as h
  ), base as (
    select c.id, c.nombre, c.turno, k.nombre as categoria, c.activo, coalesce(c.precio_promo, c.precio) as precio,
           public._costo_comida(c.id, '') as costo,
           case
             when ant.resultante is not null then ant.resultante
             when per.id = pri.id and pri.tipo = 'ajuste' then pri.resultante
             else coalesce(per.antes, pri.resultante - pri.cantidad, c.stock, 0)
           end as inicial,
           case when ant.resultante is null and per.id = pri.id and pri.tipo = 'ajuste' then pri.id end as primer_conteo
      from public.comidas c
      join public.categorias k on k.id = c.categoria_id and k.controla_stock
      cross join b
      left join lateral (select m.id, m.tipo, m.cantidad, m.stock_resultante as resultante from public.stock_movimientos m
                          where m.comida_id = c.id order by m.id limit 1) pri on true
      left join lateral (select m.stock_resultante as resultante from public.stock_movimientos m
                          where m.comida_id = c.id and m.created_at < b.d order by m.id desc limit 1) ant on true
      left join lateral (select m.id, m.stock_resultante - m.cantidad as antes from public.stock_movimientos m
                          where m.comida_id = c.id and m.created_at >= b.d and m.created_at < b.h order by m.id limit 1) per on true
  ), mov as (
    select x.id,
           coalesce(sum(m.cantidad) filter (where m.tipo = 'ingreso'), 0)::int as compras,
           coalesce(-sum(m.cantidad) filter (where m.tipo in ('venta', 'devolucion')), 0)::int as vendido,
           coalesce(sum(m.cantidad) filter (where m.tipo = 'ajuste'), 0)::int as ajustes,
           coalesce(sum(cc.total), 0) as compras_monto,
           count(*) filter (where m.tipo = 'ingreso' and cc.total is null)::int as compras_sin_precio
      from base x
      cross join b
      left join public.stock_movimientos m on m.comida_id = x.id and m.created_at >= b.d and m.created_at < b.h
                                          and m.id is distinct from x.primer_conteo
      left join public.compra_costos cc on cc.movimiento_id = m.id
     group by x.id
  )
  select x.id, x.nombre, x.turno, x.categoria, x.activo, x.precio, x.costo, x.inicial, m.compras, m.vendido, m.ajustes,
         x.inicial + m.compras - m.vendido + m.ajustes, m.compras_monto, m.compras_sin_precio
    from base x join mov m on m.id = x.id
   order by x.nombre, x.turno;
$$;

create or replace function public.control_stock(desde date, hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.es_dueno() then
    raise exception 'La rentabilidad la ve solo el dueño.';
  end if;
  return jsonb_build_object(
    'productos', (select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) from public._control_stock(desde, hasta) s),
    -- Entradas de los últimos meses que cargó un empleado y todavía no tienen precio
    'sin_precio', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select m.id, m.created_at, m.nombre, m.cantidad, m.nota, m.usuario
          from public.stock_movimientos m left join public.compra_costos k on k.movimiento_id = m.id
         where m.tipo = 'ingreso' and k.movimiento_id is null and m.comida_id is not null
           and m.created_at > now() - interval '60 days'
         order by m.id desc limit 100) x));
end;
$$;

-- Los números del período (ventas cobradas, por fecha de la venta). Las
-- cuentas finales las hace el panel: src/lib/rentabilidad.js
create or replace function public.datos_rentabilidad(desde date, hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_d timestamptz := public._inicio_jornada(desde);
  v_h timestamptz := public._inicio_jornada(hasta);
begin
  if not public.es_dueno() then
    raise exception 'La rentabilidad la ve solo el dueño.';
  end if;
  return jsonb_build_object(
    -- area: noche y mediodia (cocina), kiosco o cancha. costo null = no se sabe
    -- La cuenta de un turno de cancha trae el alquiler (la línea sin producto) y lo
    -- que consumieron: cada consumo va a su área, con su costo. Los regalos suman
    -- costo aunque no se cobren.
    'productos', (
      with items as (
        select i.comida_id, i.nombre, i.cantidad, i.subtotal, i.regalo, x.variante,
               case when x.alquiler then 'cancha' when k.controla_stock then 'kiosco'
                    when v.turno = 'cancha' then coalesce(c.turno, 'noche') else v.turno end as area,
               case when x.alquiler then 0 else coalesce(vc.costo, public._costo_comida(i.comida_id, x.variante)) end as costo
          from public.ventas v
          join public.venta_items i on i.venta_id = v.id
          left join public.comidas c on c.id = i.comida_id
          left join public.categorias k on k.id = c.categoria_id
          left join public.venta_costos vc on vc.venta_item_id = i.id
          cross join lateral (select public._variante_vendida(i.comida_id, i.detalle) as variante,
                                     v.turno = 'cancha' and i.comida_id is null and i.precio_lista is null as alquiler) x
         where v.estado = 'cerrado' and v.created_at >= v_d and v.created_at < v_h
      )
      select coalesce(jsonb_agg(to_jsonb(p)), '[]'::jsonb) from (
        select area, comida_id, nombre, variante, sum(cantidad)::int as unidades, coalesce(sum(cantidad) filter (where regalo), 0)::int as sin_cargo, sum(subtotal) as ventas,
               coalesce(sum(costo * cantidad), 0) as costo,
               coalesce(sum(subtotal) filter (where costo is null), 0) as sin_costo
          from items group by area, comida_id, nombre, variante order by sum(subtotal) desc) p),
    -- clase: mercaderia (ya se cuenta en el costo de lo vendido), fijo o variable
    'gastos', (select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb) from (
        select g.area, g.categoria,
               case when g.es_compra or g.categoria in ('Mercadería e insumos', 'Bebidas', 'Descartables y packaging') then 'mercaderia' else g.tipo end as clase,
               sum(g.monto) as monto
          from public.gastos g where g.fecha >= desde and g.fecha < hasta
         group by 1, 2, 3 order by 4 desc) g),
    'cancha', (select jsonb_build_object('turnos', count(*), 'minutos', coalesce(sum(t.minutos), 0))
                 from public.cancha_turnos t join public.ventas v on v.id = t.venta_id
                where v.estado = 'cerrado' and v.created_at >= v_d and v.created_at < v_h),
    'faltantes', (select coalesce(sum(-s.ajustes * coalesce(s.costo, 0)), 0) from public._control_stock(desde, hasta) s),
    -- Ventas fiadas que ya se contaron y no se van a cobrar nunca
    'perdones', (select coalesce(sum(p.monto), 0) from public.cuenta_perdones p where p.created_at >= v_d and p.created_at < v_h),
    -- Lo que se dejó de cobrar, a precio de lista
    'bonificado', (select jsonb_build_object(
                       'cortesias', coalesce(sum(i.precio_lista * i.cantidad) filter (where i.regalo and i.promo_nombre is null), 0),
                       'promos', coalesce(sum((i.precio_lista - i.precio_unitario) * i.cantidad) filter (where i.promo_nombre is not null), 0))
                     from public.ventas v join public.venta_items i on i.venta_id = v.id
                    where v.estado = 'cerrado' and v.created_at >= v_d and v.created_at < v_h),
    'envios', (select count(*) from public.ventas v
                where v.estado = 'cerrado' and v.created_at >= v_d and v.created_at < v_h and v.nota ~* '^env[ií]o a domicilio'));
end;
$$;

-- 4. Permisos -----------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['insumos', 'recetas', 'comida_costos', 'venta_costos', 'compra_costos', 'costos_fijos', 'costos_ajustes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('drop policy if exists %I on public.%I', t || '_dueno', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.es_dueno()) with check (public.es_dueno())',
                   t || '_dueno', t);
  end loop;
end;
$$;
-- Estas se escriben solo con las funciones de arriba
revoke insert, update, delete on public.recetas, public.comida_costos, public.venta_costos, public.compra_costos from authenticated;

revoke execute on function public._costo_comida(uuid, text) from public, anon, authenticated;
revoke execute on function public._variante_vendida(uuid, text) from public, anon, authenticated;
revoke execute on function public._anotar_costo_venta() from public, anon, authenticated;
revoke execute on function public._costear_ingreso(bigint, numeric) from public, anon, authenticated;
revoke execute on function public._control_stock(date, date) from public, anon, authenticated;
revoke execute on function public.guardar_costo_plato(uuid, text, numeric, numeric, jsonb) from public, anon;
revoke execute on function public.costear_ingreso(bigint, numeric) from public, anon;
revoke execute on function public.registrar_compra(jsonb, text, text) from public, anon;
revoke execute on function public.contar_stock(jsonb, text) from public, anon;
revoke execute on function public.control_stock(date, date) from public, anon;
revoke execute on function public.datos_rentabilidad(date, date) from public, anon;
grant execute on function public.guardar_costo_plato(uuid, text, numeric, numeric, jsonb) to authenticated;
grant execute on function public.costear_ingreso(bigint, numeric) to authenticated;
grant execute on function public.registrar_compra(jsonb, text, text) to authenticated;
grant execute on function public.contar_stock(jsonb, text) to authenticated;
grant execute on function public.control_stock(date, date) to authenticated;
grant execute on function public.datos_rentabilidad(date, date) to authenticated;


-- ---------------------------------------------------------------------
-- 6c. Rediseño: jornada, promos, stock de todo y cierre de semana (28/12/2026)
-- Es el mismo bloque de actualizacion-2026-12-28-rediseno.sql
-- ---------------------------------------------------------------------

-- >>> rediseño (este bloque es el mismo en schema.sql)

-- 1. Jornada: el día del negocio va de 6 a 6 --------------------------------
-- La mitad de las ventas de la noche son después de las 00:00. Con esto, la
-- madrugada del domingo sigue siendo domingo y la semana va de lunes 6 h a
-- lunes 6 h.
create or replace function public._jornada(p_momento timestamptz default now())
returns date
language sql
stable
set search_path = public
as $$
  select ((p_momento at time zone 'America/Argentina/Buenos_Aires') - interval '6 hours')::date;
$$;

create or replace function public._inicio_jornada(p_dia date)
returns timestamptz
language sql
stable
set search_path = public
as $$
  select (p_dia::timestamp + interval '6 hours') at time zone 'America/Argentina/Buenos_Aires';
$$;

grant execute on function public._jornada(timestamptz) to anon, authenticated;
revoke execute on function public._inicio_jornada(date) from public, anon, authenticated;

-- Un gasto cargado a la madrugada es de la noche que se está cerrando
alter table public.gastos alter column fecha set default public._jornada(now());

-- 2. Promos ------------------------------------------------------------------
--   precio     → cada producto de la promo a ese precio
--   porcentaje → cada producto de la promo con ese descuento
--   combo      → todos los productos juntos a un solo precio
--   nxm        → llevás "lleva" y pagás "paga" (2x1, 3x2) del mismo producto
-- Rige desde / hasta (jornadas, incluidas) y, si se quiere, solo algunos días.
create table if not exists public.promos (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  nombre      text not null check (length(btrim(nombre)) between 1 and 80),
  descripcion text check (descripcion is null or length(descripcion) <= 300),
  tipo        text not null check (tipo in ('precio', 'porcentaje', 'combo', 'nxm')),
  precio      numeric(12,2),
  porcentaje  numeric(5,2),
  lleva       int,
  paga        int,
  desde       date not null default public._jornada(now()),
  hasta       date,                      -- null = hasta que se corte a mano
  dias        int[],                     -- 0 domingo … 6 sábado; null = todos
  en_carta    boolean not null default false,
  activa      boolean not null default true,
  constraint promos_valores check (coalesce(case tipo
    when 'porcentaje' then porcentaje > 0 and porcentaje < 100
    when 'nxm' then paga >= 1 and lleva > paga and lleva <= 12
    else precio > 0 end, false)),
  constraint promos_fechas check (hasta is null or hasta >= desde),
  constraint promos_dias check (dias is null or (dias <@ array[0,1,2,3,4,5,6] and cardinality(dias) > 0))
);

create table if not exists public.promo_items (
  promo_id  uuid not null references public.promos (id) on delete cascade,
  comida_id uuid not null references public.comidas (id) on delete restrict,
  variante  text not null default '',   -- '' = todas (o el producto no tiene variantes)
  cantidad  int not null default 1 check (cantidad between 1 and 20),
  primary key (promo_id, comida_id, variante)
);
create index if not exists promo_items_comida_idx on public.promo_items (comida_id);

-- De qué promo salió cada línea. Las de un combo o 2x1 comparten grupo: se
-- sacan todas juntas.
alter table public.venta_items add column if not exists promo_id uuid references public.promos (id) on delete set null;
alter table public.venta_items add column if not exists promo_nombre text;
alter table public.venta_items add column if not exists promo_grupo uuid;
create index if not exists venta_items_promo_idx on public.venta_items (promo_id) where promo_id is not null;

create or replace function public._promo_vigente(p_activa boolean, p_desde date, p_hasta date, p_dias int[])
returns boolean
language sql
stable
set search_path = public
as $$
  select p_activa and j.d >= p_desde and (p_hasta is null or j.d <= p_hasta)
         and (p_dias is null or extract(dow from j.d)::int = any (p_dias))
    from (select public._jornada(now()) as d) j;
$$;
grant execute on function public._promo_vigente(boolean, date, date, int[]) to anon, authenticated;

-- Precio de lista de un producto (con su variante), sin promos
create or replace function public._precio_lista(p_comida_id uuid, p_variante text)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select case
    when jsonb_typeof(c.opciones -> 'variantes') = 'array' and jsonb_array_length(c.opciones -> 'variantes') > 0 then
      (select (e ->> 'precio')::numeric from jsonb_array_elements(c.opciones -> 'variantes') with ordinality x (e, n)
        where coalesce(p_variante, '') = '' or e ->> 'nombre' = p_variante order by n limit 1)
    else coalesce(c.precio_promo, c.precio) end
    from public.comidas c where c.id = p_comida_id;
$$;

-- Agrega un combo o un 2x1 / 3x2 a una venta. Cada producto va en su línea,
-- con la parte del precio que le toca: así descuenta su stock y su costo.
create or replace function public._agregar_promo(
  p_venta_id uuid, p_promo_id uuid, p_cantidad int, p_comida_id uuid, p_variante text, p_aclaracion text, p_web boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  p         public.promos%rowtype;
  r         record;
  v_grupo   uuid := gen_random_uuid();
  v_total   numeric;     -- lo que se cobra por todos los combos
  v_lista   numeric;     -- lo que valdrían por separado
  v_acum    numeric := 0;
  v_cobrado numeric := 0;
  v_parte   numeric;
  v_unidad  numeric;
  v_n       int;
  v_detalle text;
begin
  select * into p from public.promos x where x.id = p_promo_id;
  if not found or p.tipo not in ('combo', 'nxm') or not public._promo_vigente(p.activa, p.desde, p.hasta, p.dias)
     or (p_web and not p.en_carta) then
    raise exception 'Esa promo ya no está disponible. Actualizá la página e intentá de nuevo.';
  end if;
  if p_cantidad is null or p_cantidad <= 0 or p_cantidad > 50 then
    raise exception 'Revisá la cantidad de la promo "%".', p.nombre;
  end if;
  if exists (select 1 from public.promo_items i join public.comidas c on c.id = i.comida_id
              where i.promo_id = p.id and (p.tipo = 'combo' or c.id = p_comida_id)
                and (public._precio_lista(c.id, i.variante) is null or (p_web and (not c.activo or c.turno <> 'noche')))) then
    raise exception 'Un producto de la promo "%" no está disponible.', p.nombre;
  end if;

  if p.tipo = 'nxm' then
    select c.id, c.nombre, coalesce(nullif(i.variante, ''), nullif(btrim(coalesce(p_variante, '')), '')) as variante into r
      from public.promo_items i join public.comidas c on c.id = i.comida_id
     where i.promo_id = p.id and c.id = p_comida_id and (i.variante = '' or i.variante = coalesce(btrim(p_variante), ''))
     order by i.variante desc limit 1;
    if not found then
      raise exception 'Elegí el producto de la promo "%".', p.nombre;
    end if;
    -- Si tiene variantes, siempre queda anotada cuál es (sin elegir, la primera)
    if r.variante is null then
      r.variante := (select c.opciones -> 'variantes' -> 0 ->> 'nombre' from public.comidas c where c.id = r.id);
    end if;
    v_unidad := public._precio_lista(r.id, r.variante);
    if v_unidad is null then
      raise exception 'Un producto de la promo "%" no está disponible.', p.nombre;
    end if;
    v_detalle := nullif(concat_ws(' · ', r.variante, '"' || p_aclaracion || '"'), '');
    insert into public.venta_items (venta_id, comida_id, nombre, detalle, precio_unitario, cantidad, subtotal, precio_lista, promo_id, promo_nombre, promo_grupo)
    values (p_venta_id, r.id, r.nombre, v_detalle, v_unidad, p.paga * p_cantidad, v_unidad * p.paga * p_cantidad, v_unidad, p.id, p.nombre, v_grupo);
    insert into public.venta_items (venta_id, comida_id, nombre, detalle, precio_unitario, cantidad, subtotal, regalo, precio_lista, promo_id, promo_nombre, promo_grupo)
    values (p_venta_id, r.id, r.nombre, r.variante, 0, (p.lleva - p.paga) * p_cantidad, 0, true, v_unidad, p.id, p.nombre, v_grupo);
    return;
  end if;

  v_total := p.precio * p_cantidad;
  v_lista := (select sum(public._precio_lista(i.comida_id, i.variante) * i.cantidad) from public.promo_items i where i.promo_id = p.id);
  if coalesce(v_lista, 0) <= 0 then
    raise exception 'La promo "%" no tiene productos.', p.nombre;
  end if;
  for r in
    select c.id, c.nombre, i.cantidad,
           coalesce(nullif(i.variante, ''), c.opciones -> 'variantes' -> 0 ->> 'nombre') as variante,
           public._precio_lista(i.comida_id, i.variante) as lista,
           row_number() over w as n, count(*) over () as de
      from public.promo_items i join public.comidas c on c.id = i.comida_id
     where i.promo_id = p.id
    window w as (order by public._precio_lista(i.comida_id, i.variante) * i.cantidad desc, c.id, i.variante)
     order by 6
  loop
    v_acum  := v_acum + r.lista * r.cantidad;
    v_parte := case when r.n = r.de then v_total else round(v_total * v_acum / v_lista) end - v_cobrado;
    v_cobrado := v_cobrado + v_parte;
    v_n       := r.cantidad * p_cantidad;
    v_unidad  := floor(v_parte / v_n);
    v_detalle := nullif(concat_ws(' · ', r.variante, case when r.n = 1 then '"' || p_aclaracion || '"' end), '');
    -- Si no se divide justo, una unidad se lleva los pesos que sobran
    if v_unidad * v_n <> v_parte and v_n > 1 then
      insert into public.venta_items (venta_id, comida_id, nombre, detalle, precio_unitario, cantidad, subtotal, precio_lista, promo_id, promo_nombre, promo_grupo)
      values (p_venta_id, r.id, r.nombre, v_detalle, v_unidad, v_n - 1, v_unidad * (v_n - 1), r.lista, p.id, p.nombre, v_grupo);
      v_parte := v_parte - v_unidad * (v_n - 1);
      v_n := 1;
    end if;
    insert into public.venta_items (venta_id, comida_id, nombre, detalle, precio_unitario, cantidad, subtotal, precio_lista, promo_id, promo_nombre, promo_grupo)
    values (p_venta_id, r.id, r.nombre, v_detalle, v_parte / v_n, v_n, v_parte, r.lista, p.id, p.nombre, v_grupo);
  end loop;
end;
$$;

-- Solo dueño: crea o cambia una promo con sus productos.
-- promo: { id?, nombre, descripcion, tipo, precio, porcentaje, lleva, paga, desde, hasta,
--          dias, en_carta, activa, items: [{ comida_id, variante, cantidad }] }
create or replace function public.guardar_promo(promo jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id    uuid := nullif(promo ->> 'id', '')::uuid;
  v_tipo  text := promo ->> 'tipo';
  v_dias  int[] := (select array_agg(distinct x::int) from jsonb_array_elements_text(
                     case when jsonb_typeof(promo -> 'dias') = 'array' then promo -> 'dias' else '[]'::jsonb end) x);
  v_lista numeric;
begin
  if not public.es_dueno() then
    raise exception 'Las promos las arma solo el dueño.';
  end if;
  if jsonb_typeof(promo -> 'items') is distinct from 'array' or jsonb_array_length(promo -> 'items') = 0 then
    raise exception 'Agregá al menos un producto a la promo.';
  end if;
  if cardinality(v_dias) = 7 then
    v_dias := null;
  end if;
  if v_id is null then
    insert into public.promos (nombre, tipo, precio, porcentaje, lleva, paga)
    values (btrim(promo ->> 'nombre'), v_tipo, (promo ->> 'precio')::numeric, (promo ->> 'porcentaje')::numeric,
            (promo ->> 'lleva')::int, (promo ->> 'paga')::int)
    returning id into v_id;
  end if;
  update public.promos p
     set nombre = btrim(promo ->> 'nombre'), descripcion = nullif(btrim(coalesce(promo ->> 'descripcion', '')), ''),
         tipo = v_tipo,
         precio = case when v_tipo in ('precio', 'combo') then (promo ->> 'precio')::numeric end,
         porcentaje = case when v_tipo = 'porcentaje' then (promo ->> 'porcentaje')::numeric end,
         lleva = case when v_tipo = 'nxm' then (promo ->> 'lleva')::int end,
         paga = case when v_tipo = 'nxm' then (promo ->> 'paga')::int end,
         desde = coalesce((promo ->> 'desde')::date, p.desde), hasta = (promo ->> 'hasta')::date,
         dias = v_dias,
         en_carta = coalesce((promo ->> 'en_carta')::boolean, false), activa = coalesce((promo ->> 'activa')::boolean, true)
   where p.id = v_id;
  if not found then
    raise exception 'Esa promo ya no existe.';
  end if;
  delete from public.promo_items i where i.promo_id = v_id;
  insert into public.promo_items (promo_id, comida_id, variante, cantidad)
  select v_id, x.comida_id, coalesce(btrim(x.variante), ''), case when v_tipo = 'combo' then sum(coalesce(x.cantidad, 1)) else 1 end
    from jsonb_to_recordset(promo -> 'items') as x (comida_id uuid, variante text, cantidad int)
   group by x.comida_id, coalesce(btrim(x.variante), '');

  if v_tipo = 'combo' then
    if (select sum(i.cantidad) from public.promo_items i where i.promo_id = v_id) < 2 then
      raise exception 'Un combo lleva al menos 2 productos.';
    end if;
    v_lista := (select sum(public._precio_lista(i.comida_id, i.variante) * i.cantidad) from public.promo_items i where i.promo_id = v_id);
    if v_lista is null or (promo ->> 'precio')::numeric >= v_lista then
      raise exception 'El combo tiene que salir menos que los productos por separado (%).', coalesce(public._pesos(v_lista), 'hay uno sin precio');
    end if;
  end if;
  perform public._registrar('catalogo', case when promo ->> 'id' is null then 'Creó una promo' else 'Cambió una promo' end,
                            promo ->> 'nombre', (promo ->> 'precio')::numeric);
  return v_id;
end;
$$;

-- 3. Stock de todo: insumos además de bebidas y golosinas ---------------------
alter table public.insumos add column if not exists grupo text not null default 'cocina';
alter table public.insumos drop constraint if exists insumos_grupo_check;
alter table public.insumos add constraint insumos_grupo_check check (grupo in ('cocina', 'descartables', 'limpieza', 'cancha', 'otros'));
alter table public.insumos add column if not exists activo boolean not null default true;

create table if not exists public.insumo_compras (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  fecha      date not null default public._jornada(now()),
  insumo_id  uuid not null references public.insumos (id) on delete restrict,
  cantidad   numeric(12,3) not null check (cantidad > 0),   -- kilos, litros o unidades
  total      numeric(12,2) check (total is null or total > 0),  -- null = falta ponerle lo que se pagó
  nota       text check (nota is null or length(nota) <= 200),
  usuario    text default (auth.jwt() ->> 'email')
);
create index if not exists insumo_compras_fecha_idx on public.insumo_compras (fecha desc);
create index if not exists insumo_compras_insumo_idx on public.insumo_compras (insumo_id, fecha);

-- A qué jornada corresponde una entrada de bebidas (null = la del momento en que se cargó)
alter table public.stock_movimientos add column if not exists fecha date;
-- El gasto de una compra de mercadería: en Rentabilidad no se resta otra vez
alter table public.gastos add column if not exists es_compra boolean not null default false;

-- Conteo de los lunes: es el stock final de la semana que termina y el inicial
-- de la que empieza. "ajuste" lleva lo contado a las 6 h del lunes: lo que se
-- vendió desde esa hora hasta contar, menos lo que entró.
create table if not exists public.conteos (
  id         bigint generated always as identity primary key,
  fecha      date not null check (extract(isodow from fecha) = 1),
  comida_id  uuid references public.comidas (id) on delete cascade,
  insumo_id  uuid references public.insumos (id) on delete restrict,
  contado    numeric(12,3) not null check (contado >= 0),
  ajuste     numeric(12,3) not null default 0,
  cantidad   numeric(12,3) generated always as (contado + ajuste) stored,
  costo      numeric(12,2),              -- lo que costaba cada uno en ese momento
  contado_at timestamptz not null default now(),
  usuario    text default (auth.jwt() ->> 'email'),
  constraint conteos_uno check (num_nonnulls(comida_id, insumo_id) = 1)
);
create unique index if not exists conteos_comida_idx on public.conteos (fecha, comida_id) where comida_id is not null;
create unique index if not exists conteos_insumo_idx on public.conteos (fecha, insumo_id) where insumo_id is not null;

-- Semanas cerradas: guardan una foto de todos sus números. Si después cambia
-- una receta, un precio o un sueldo, la semana cerrada no se mueve.
create table if not exists public.semanas_cerradas (
  desde      date primary key check (extract(isodow from desde) = 1),
  created_at timestamptz not null default now(),
  usuario    text default (auth.jwt() ->> 'email'),
  nota       text check (nota is null or length(nota) <= 500),
  datos      jsonb not null
);

create or replace function public._semana_abierta(p_dia date)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.semanas_cerradas s where p_dia >= s.desde and p_dia < s.desde + 7) then
    raise exception 'La semana del % ya está cerrada. Para cambiarla, primero reabrila.', to_char(date_trunc('week', p_dia), 'DD/MM');
  end if;
end;
$$;

-- Lo que se usó de cada insumo según las recetas de lo que se vendió
create or replace function public._consumo_insumos(p_desde timestamptz, p_hasta timestamptz)
returns table (insumo_id uuid, cantidad numeric)
language sql
stable
security definer
set search_path = public
as $$
  select r.insumo_id, sum(i.cantidad * r.cantidad / case when n.unidad = 'un' then 1 else 1000 end)
    from public.ventas v
    join public.venta_items i on i.venta_id = v.id and i.comida_id is not null
    join public.recetas r on r.comida_id = i.comida_id and r.variante = public._variante_vendida(i.comida_id, i.detalle)
    join public.insumos n on n.id = r.insumo_id
   where v.created_at >= p_desde and v.created_at < p_hasta
   group by r.insumo_id;
$$;

-- Unidades vendidas (cobradas o no, y sin cargo) de cada producto
create or replace function public._salidas_kiosco(p_desde timestamptz, p_hasta timestamptz)
returns table (comida_id uuid, cantidad numeric)
language sql
stable
security definer
set search_path = public
as $$
  select i.comida_id, sum(i.cantidad)::numeric
    from public.ventas v join public.venta_items i on i.venta_id = v.id and i.comida_id is not null
   where v.created_at >= p_desde and v.created_at < p_hasta
   group by i.comida_id;
$$;

-- Lo comprado de cada producto entre dos jornadas (hasta sin incluir)
create or replace function public._compras_stock(p_desde date, p_hasta date)
returns table (clase text, id uuid, cantidad numeric, total numeric, sin_precio int)
language sql
stable
security definer
set search_path = public
as $$
  select 'producto', m.comida_id, sum(m.cantidad)::numeric, coalesce(sum(k.total), 0), count(*) filter (where k.total is null)::int
    from public.stock_movimientos m left join public.compra_costos k on k.movimiento_id = m.id
   where m.tipo = 'ingreso' and m.comida_id is not null
     and coalesce(m.fecha, public._jornada(m.created_at)) >= p_desde and coalesce(m.fecha, public._jornada(m.created_at)) < p_hasta
   group by m.comida_id
  union all
  select 'insumo', c.insumo_id, sum(c.cantidad), coalesce(sum(c.total), 0), count(*) filter (where c.total is null)::int
    from public.insumo_compras c
   where c.fecha >= p_desde and c.fecha < p_hasta
   group by c.insumo_id;
$$;

-- Cuánto tendría que haber de cada cosa al empezar una jornada: el último
-- conteo, más lo que entró, menos lo que salió. null = nunca se contó.
create or replace function public._stock_al(p_dia date)
returns table (clase text, id uuid, cantidad numeric)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  f record;
begin
  for f in select u.fecha, array_agg(u.comida_id) filter (where u.comida_id is not null) as comidas,
                  array_agg(u.insumo_id) filter (where u.insumo_id is not null) as insumos
             from (select distinct on (c.comida_id, c.insumo_id) c.comida_id, c.insumo_id, c.fecha from public.conteos c
                    where c.fecha <= p_dia order by c.comida_id, c.insumo_id, c.fecha desc) u
            group by u.fecha loop
    return query
      select x.clase, x.id, x.base + coalesce(k.cantidad, 0) - coalesce(s.cantidad, 0)
        from (select case when c.insumo_id is null then 'producto' else 'insumo' end as clase, coalesce(c.insumo_id, c.comida_id) as id, c.cantidad as base
                from public.conteos c where c.fecha = f.fecha and (c.comida_id = any (f.comidas) or c.insumo_id = any (f.insumos))) x
        left join public._compras_stock(f.fecha, p_dia) k on k.clase = x.clase and k.id = x.id
        left join (select 'producto' as clase, a.comida_id as id, a.cantidad from public._salidas_kiosco(public._inicio_jornada(f.fecha), public._inicio_jornada(p_dia)) a
                   union all
                   select 'insumo', b.insumo_id, b.cantidad from public._consumo_insumos(public._inicio_jornada(f.fecha), public._inicio_jornada(p_dia)) b) s
               on s.clase = x.clase and s.id = x.id;
  end loop;
  -- Bebidas que todavía no se contaron un lunes: se vuelve atrás desde el stock de hoy
  return query
    select 'producto', c.id, c.stock + coalesce(s.cantidad, 0) - coalesce(k.cantidad, 0)
      from public.comidas c
      join public.categorias g on g.id = c.categoria_id and g.controla_stock
      left join public._salidas_kiosco(public._inicio_jornada(p_dia), 'infinity') s on s.comida_id = c.id
      left join public._compras_stock(p_dia, 'infinity') k on k.clase = 'producto' and k.id = c.id
     where c.stock is not null and not exists (select 1 from public.conteos x where x.comida_id = c.id and x.fecha <= p_dia);
end;
$$;

-- Entra mercadería: bebidas, golosinas o insumos.
--   items: [{ "comida_id" | "insumo_id": "<uuid>", "cantidad": 24, "total": 36000 }]
-- El empleado anota lo que llega, sin precio. El dueño además le pone lo que
-- pagó y, si elige cómo, queda anotado en Gastos (una sola carga).
--   pago: null = no anotar el gasto · 'caja' · 'efectivo' · 'transferencia' · 'tarjeta' · 'pendiente'
create or replace function public.cargar_compra(
  items jsonb, fecha date default null, proveedor text default null, pago text default null)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  r       record;
  g       record;
  v_fecha date := coalesce(cargar_compra.fecha, public._jornada(now()));
  v_prov  text := left(nullif(btrim(coalesce(cargar_compra.proveedor, '')), ''), 120);
  v_dueno boolean := public.es_dueno();
  v_total numeric := 0;
  v_mov   bigint;
  v_stock int;
  v_nom   text;
  v_caja  uuid;
  v_texto text;
  v_lineas jsonb := '[]'::jsonb;
begin
  if not public.es_admin() then
    raise exception 'No tenés permisos para hacer esto.';
  end if;
  if items is null or jsonb_typeof(items) <> 'array' or jsonb_array_length(items) = 0 then
    raise exception 'Agregá al menos un producto.';
  end if;
  if not v_dueno and (pago is not null or cargar_compra.fecha is not null
                      or exists (select 1 from jsonb_array_elements(items) e where e ->> 'total' is not null)) then
    raise exception 'Los precios de las compras los carga solo el dueño.';
  end if;
  if pago is not null and pago not in ('caja', 'efectivo', 'transferencia', 'tarjeta', 'pendiente') then
    raise exception 'Elegí cómo se pagó la compra.';
  end if;
  if v_fecha > public._jornada(now()) then
    raise exception 'La fecha de la compra no puede ser futura.';
  end if;
  perform public._semana_abierta(v_fecha);

  for r in select x.comida_id, x.insumo_id, x.cantidad, x.total
             from jsonb_to_recordset(items) as x (comida_id uuid, insumo_id uuid, cantidad numeric, total numeric) loop
    if num_nonnulls(r.comida_id, r.insumo_id) <> 1 or r.cantidad is null or r.cantidad <= 0 or r.cantidad > 100000 then
      raise exception 'Revisá las cantidades: tienen que ser mayores a 0.';
    end if;
    if r.total is not null and (r.total <= 0 or r.total > 1000000000) then
      raise exception 'Revisá lo que pagaste: tiene que ser más de 0.';
    end if;
    if r.comida_id is not null then
      if r.cantidad <> trunc(r.cantidad) then
        raise exception 'Las bebidas y golosinas se cargan por unidad, sin decimales.';
      end if;
      -- Si ya hubo un conteo después de esa fecha, lo que se contó ya la incluye
      update public.comidas c
         set stock = coalesce(c.stock, 0) + case when exists (select 1 from public.conteos k where k.comida_id = c.id and k.fecha > v_fecha)
                                                 then 0 else r.cantidad::int end
       where c.id = r.comida_id
         and exists (select 1 from public.categorias k where k.id = c.categoria_id and k.controla_stock)
      returning c.stock, c.nombre into v_stock, v_nom;
      if not found then
        raise exception 'Solo se carga mercadería de bebidas, golosinas e insumos.';
      end if;
      insert into public.stock_movimientos (comida_id, nombre, tipo, cantidad, stock_resultante, nota, fecha)
      values (r.comida_id, v_nom, 'ingreso', r.cantidad::int, v_stock, v_prov, v_fecha)
      returning id into v_mov;
      if r.total is not null then
        perform public._costear_ingreso(v_mov, r.total);
      end if;
      v_lineas := v_lineas || jsonb_build_object('categoria', 'Bebidas', 'area', 'kiosco', 'total', r.total, 'texto', r.cantidad::int || ' ' || v_nom);
    else
      select n.nombre || case n.unidad when 'kg' then ' (kg)' when 'l' then ' (l)' else '' end as nombre, n.grupo into g
        from public.insumos n where n.id = r.insumo_id;
      if not found then
        raise exception 'Ese insumo ya no existe.';
      end if;
      insert into public.insumo_compras (fecha, insumo_id, cantidad, total, nota)
      values (v_fecha, r.insumo_id, r.cantidad, r.total, v_prov);
      if r.total is not null then
        perform public._costo_insumo(r.insumo_id);
      end if;
      v_nom := g.nombre;
      v_lineas := v_lineas || jsonb_build_object(
        'categoria', case g.grupo when 'cocina' then 'Mercadería e insumos' when 'descartables' then 'Descartables y packaging'
                                  when 'limpieza' then 'Limpieza' when 'cancha' then 'Elementos de la cancha (pelotas, red, caucho)' else 'Otros' end,
        'area', case when g.grupo in ('cocina', 'descartables') then 'cocina' when g.grupo = 'cancha' then 'cancha' else 'general' end,
        'total', r.total, 'texto', trim(to_char(r.cantidad, 'FM999990.###'), '.') || ' ' || v_nom);
    end if;
    v_total := v_total + coalesce(r.total, 0);
    v_texto := concat_ws(', ', v_texto, v_lineas -> -1 ->> 'texto');
  end loop;

  perform public._registrar('stock', 'Cargó mercadería', left(v_texto || coalesce(' · ' || v_prov, ''), 500), nullif(v_total, 0));

  if pago is not null then
    if v_total = 0 then
      raise exception 'Para anotar el gasto, poné cuánto pagaste.';
    end if;
    if pago = 'caja' then
      v_caja := public._caja_abierta();
      if v_caja is null then
        raise exception 'La caja está cerrada: abrila o elegí otra forma de pago.';
      end if;
    end if;
    insert into public.gastos (fecha, categoria, tipo, area, descripcion, proveedor, monto, estado, metodo, caja_id, es_compra)
    select v_fecha, l ->> 'categoria', 'variable', l ->> 'area', left('Compra: ' || string_agg(l ->> 'texto', ', '), 200), v_prov,
           sum((l ->> 'total')::numeric), case when pago = 'pendiente' then 'pendiente' else 'pagado' end,
           case pago when 'pendiente' then null when 'caja' then 'efectivo' else pago end, v_caja, true
      from jsonb_array_elements(v_lineas) l
     where l ->> 'total' is not null
     group by l ->> 'categoria', l ->> 'area';
  end if;
  return v_total;
end;
$$;

-- El costo de un insumo es el de su última compra con precio
create or replace function public._costo_insumo(p_insumo_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.insumos n set costo = round(c.total / c.cantidad, 2), updated_at = now()
    from (select x.total, x.cantidad from public.insumo_compras x
           where x.insumo_id = p_insumo_id and x.total is not null order by x.fecha desc, x.id desc limit 1) c
   where n.id = p_insumo_id;
$$;

-- Solo dueño: le pone (o corrige) lo que se pagó por una compra ya cargada
create or replace function public.costear_compra(clase text, compra bigint, total numeric)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.insumo_compras%rowtype;
begin
  if not public.es_dueno() then
    raise exception 'Los costos los carga solo el dueño.';
  end if;
  if costear_compra.clase = 'producto' then
    perform public._semana_abierta((select coalesce(m.fecha, public._jornada(m.created_at)) from public.stock_movimientos m where m.id = compra));
    perform public._costear_ingreso(compra, costear_compra.total);
    return;
  end if;
  select * into c from public.insumo_compras x where x.id = compra;
  if not found then
    raise exception 'Esa compra ya no existe.';
  end if;
  if costear_compra.total is null or costear_compra.total <= 0 or costear_compra.total > 1000000000 then
    raise exception 'Poné cuánto pagaste en total (más de 0).';
  end if;
  perform public._semana_abierta(c.fecha);
  update public.insumo_compras x set total = costear_compra.total where x.id = compra;
  perform public._costo_insumo(c.insumo_id);
end;
$$;

-- Solo dueño: borra una compra mal cargada (el gasto, si se anotó, se borra desde Gastos)
create or replace function public.borrar_compra(clase text, compra bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.stock_movimientos%rowtype;
  c public.insumo_compras%rowtype;
begin
  if not public.es_dueno() then
    raise exception 'Las compras las borra solo el dueño.';
  end if;
  if borrar_compra.clase = 'producto' then
    select * into m from public.stock_movimientos x where x.id = compra and x.tipo = 'ingreso';
    if not found then
      raise exception 'Esa compra ya no existe.';
    end if;
    perform public._semana_abierta(coalesce(m.fecha, public._jornada(m.created_at)));
    update public.comidas x set stock = x.stock - m.cantidad
     where x.id = m.comida_id and x.stock is not null
       and not exists (select 1 from public.conteos k where k.comida_id = x.id and k.fecha > coalesce(m.fecha, public._jornada(m.created_at)));
    delete from public.stock_movimientos x where x.id = m.id;
    perform public._registrar('stock', 'Borró una compra', m.cantidad || ' ' || m.nombre, null);
    return;
  end if;
  select * into c from public.insumo_compras x where x.id = compra;
  if not found then
    raise exception 'Esa compra ya no existe.';
  end if;
  perform public._semana_abierta(c.fecha);
  delete from public.insumo_compras x where x.id = c.id;
  perform public._costo_insumo(c.insumo_id);
  perform public._registrar('stock', 'Borró una compra',
    trim(to_char(c.cantidad, 'FM999990.###'), '.') || ' ' || (select n.nombre from public.insumos n where n.id = c.insumo_id), c.total);
end;
$$;

-- Solo dueño: compras entre dos jornadas (hasta sin incluir)
create or replace function public.compras_periodo(desde date, hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.es_dueno() then
    raise exception 'Las compras las ve solo el dueño.';
  end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.fecha desc, x.created_at desc, x.nombre), '[]'::jsonb) from (
    select 'producto' as clase, m.id, m.created_at, coalesce(m.fecha, public._jornada(m.created_at)) as fecha, m.nombre, m.cantidad::numeric as cantidad,
           'un' as unidad, k.total, m.nota, m.usuario
      from public.stock_movimientos m left join public.compra_costos k on k.movimiento_id = m.id
     where m.tipo = 'ingreso' and coalesce(m.fecha, public._jornada(m.created_at)) >= compras_periodo.desde
       and coalesce(m.fecha, public._jornada(m.created_at)) < compras_periodo.hasta
    union all
    select 'insumo', c.id, c.created_at, c.fecha, n.nombre, c.cantidad, n.unidad, c.total, c.nota, c.usuario
      from public.insumo_compras c join public.insumos n on n.id = c.insumo_id
     where c.fecha >= compras_periodo.desde and c.fecha < compras_periodo.hasta) x);
end;
$$;

-- Admin: todo lo que lleva stock y cuánto hay, sin precios ni costos (la usa
-- el empleado para anotar lo que llega)
create or replace function public.mercaderia()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.es_admin() then
    raise exception 'No tenés permisos para hacer esto.';
  end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.nombre), '[]'::jsonb) from (
    select 'producto' as clase, c.id, c.nombre, 'un' as unidad, g.nombre as grupo, c.stock::numeric as hay
      from public.comidas c join public.categorias g on g.id = c.categoria_id and g.controla_stock
    union all
    select 'insumo', n.id, n.nombre, n.unidad, n.grupo, round(s.cantidad, 2)
      from public.insumos n left join public._stock_al(public._jornada(now()) + 1) s on s.clase = 'insumo' and s.id = n.id
     where n.activo) x);
end;
$$;

-- Solo dueño: guarda el conteo de un lunes (se puede cargar por partes).
--   items: [{ "comida_id" | "insumo_id": "<uuid>", "contado": 18.5 }]  (contado null = borrar ese conteo)
create or replace function public.guardar_conteo(fecha date, items jsonb)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  r         record;
  c         public.conteos%rowtype;
  v_ini     timestamptz := public._inicio_jornada(guardar_conteo.fecha);
  v_n       int := 0;
  v_ajuste  numeric;
  v_stock   int;
  v_delta   int;
  v_nom     text;
begin
  if not public.es_dueno() then
    raise exception 'El conteo lo carga solo el dueño.';
  end if;
  if guardar_conteo.fecha is null or extract(isodow from guardar_conteo.fecha) <> 1 then
    raise exception 'El conteo se hace los lunes.';
  end if;
  if guardar_conteo.fecha > public._jornada(now()) + 1 then
    raise exception 'Ese lunes todavía no llegó.';
  end if;
  perform public._semana_abierta(guardar_conteo.fecha);
  perform public._semana_abierta(guardar_conteo.fecha - 1);

  for r in select x.comida_id, x.insumo_id, x.contado from jsonb_to_recordset(items) as x (comida_id uuid, insumo_id uuid, contado numeric) loop
    if num_nonnulls(r.comida_id, r.insumo_id) <> 1 or r.contado < 0 or r.contado > 1000000 then
      raise exception 'Revisá las cantidades: tienen que ser 0 o más.';
    end if;
    c := null;
    select * into c from public.conteos k
     where k.fecha = guardar_conteo.fecha and k.comida_id is not distinct from r.comida_id and k.insumo_id is not distinct from r.insumo_id;
    if r.contado is null then
      delete from public.conteos k where k.id = c.id;
      continue;
    end if;
    if r.comida_id is not null and r.contado <> trunc(r.contado) then
      raise exception 'Las bebidas y golosinas se cuentan por unidad, sin decimales.';
    end if;

    if c.id is not null then
      update public.conteos k set contado = r.contado where k.id = c.id;
      v_delta := (r.contado - c.contado)::int;
    else
      v_ajuste := 0;
      if now() > v_ini then
        if r.comida_id is not null then
          v_ajuste := coalesce((select s.cantidad from public._salidas_kiosco(v_ini, now()) s where s.comida_id = r.comida_id), 0);
        else
          v_ajuste := coalesce((select s.cantidad from public._consumo_insumos(v_ini, now()) s where s.insumo_id = r.insumo_id), 0);
        end if;
        v_ajuste := v_ajuste - coalesce((select k.cantidad from public._compras_stock(guardar_conteo.fecha, 'infinity') k
                                          where k.id = coalesce(r.comida_id, r.insumo_id)), 0);
      end if;
      insert into public.conteos (fecha, comida_id, insumo_id, contado, ajuste, costo)
      values (guardar_conteo.fecha, r.comida_id, r.insumo_id, r.contado, v_ajuste,
              case when r.comida_id is not null then public._costo_comida(r.comida_id, '')
                   else (select n.costo from public.insumos n where n.id = r.insumo_id) end);
      v_delta := null;
    end if;
    v_n := v_n + 1;

    -- El stock que usan la venta en caja y la carta queda con lo contado
    if r.comida_id is not null and not exists (select 1 from public.conteos k where k.comida_id = r.comida_id and k.fecha > guardar_conteo.fecha) then
      select x.stock, x.nombre into v_stock, v_nom from public.comidas x where x.id = r.comida_id for update;
      v_delta := case when v_delta is null then r.contado::int - coalesce(v_stock, 0) else greatest(v_delta, -coalesce(v_stock, 0)) end;
      if v_delta <> 0 or v_stock is null then
        update public.comidas x set stock = coalesce(v_stock, 0) + v_delta where x.id = r.comida_id;
        insert into public.stock_movimientos (comida_id, nombre, tipo, cantidad, stock_resultante, nota)
        values (r.comida_id, v_nom, 'ajuste', v_delta, coalesce(v_stock, 0) + v_delta, 'Conteo del lunes ' || to_char(guardar_conteo.fecha, 'DD/MM'));
      end if;
    end if;
  end loop;
  perform public._registrar('stock', 'Cargó el conteo del lunes', to_char(guardar_conteo.fecha, 'DD/MM/YYYY') || ' · ' || v_n || ' productos', null);
  return v_n;
end;
$$;

-- 4. Costos del personal por turno o por semana ---------------------------------
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'costos_fijos' and column_name = 'rubro') then
    alter table public.costos_fijos add column rubro text not null default 'otros'
      constraint costos_fijos_rubro_check check (rubro in ('personal', 'servicios', 'local', 'cancha', 'impuestos', 'otros'));
    update public.costos_fijos set rubro = 'personal' where modo = 'horas';
    -- La cuenta del costo por mes suma dos formas de pago: por turno y por semana
    alter table public.costos_fijos drop column mensual;
    alter table public.costos_fijos drop constraint if exists costos_fijos_modo_check;
    alter table public.costos_fijos add constraint costos_fijos_modo_check check (modo in ('mensual', 'semanal', 'turno', 'horas', 'duracion'));
    alter table public.costos_fijos add column mensual numeric(12,2) generated always as (round(case modo
      when 'horas' then monto * cantidad * 52 / 12      -- valor de la hora × horas por semana
      when 'turno' then monto * cantidad * 52 / 12      -- lo que cobra por turno × turnos por semana
      when 'semanal' then monto * 52 / 12
      when 'duracion' then monto / cantidad
      else monto end, 2)) stored;
  end if;
end;
$$;

-- ganancia_objetivo: % del precio que tiene que quedar después de pagar todo
alter table public.costos_ajustes drop constraint if exists costos_ajustes_clave_check;
alter table public.costos_ajustes add constraint costos_ajustes_clave_check
  check (clave in ('hora_cocina', 'gas_hora', 'delivery_noche', 'delivery_mediodia', 'margen_objetivo', 'ganancia_objetivo'));

-- 5. La semana completa ------------------------------------------------------------
create or replace function public._datos_semana(p_desde date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_fin date := p_desde + 7;
  v_d   timestamptz := public._inicio_jornada(p_desde);
  v_h   timestamptz := public._inicio_jornada(p_desde + 7);
begin
  return public.datos_rentabilidad(p_desde, v_fin) || jsonb_build_object(
    'desde', p_desde,
    'fijos', (select coalesce(jsonb_agg(to_jsonb(f)), '[]'::jsonb) from public.costos_fijos f),
    -- inicial y final: contados un lunes o, si no se contó, lo que tendría que haber (contado = false)
    'stock', (
      with cosas as (
        select 'producto' as clase, c.id, c.nombre, g.nombre as grupo, 'un' as unidad, coalesce(c.precio_promo, c.precio) as precio,
               public._costo_comida(c.id, '') as costo, c.activo
          from public.comidas c join public.categorias g on g.id = c.categoria_id and g.controla_stock
        union all
        select 'insumo', n.id, n.nombre, n.grupo, n.unidad, null, n.costo, n.activo from public.insumos n
      ), salidas as (
        select 'producto' as clase, s.comida_id as id, s.cantidad from public._salidas_kiosco(v_d, v_h) s
        union all
        select 'insumo', s.insumo_id, s.cantidad from public._consumo_insumos(v_d, v_h) s
      )
      select coalesce(jsonb_agg(jsonb_build_object(
               'clase', x.clase, 'id', x.id, 'nombre', x.nombre, 'grupo', x.grupo, 'unidad', x.unidad, 'precio', x.precio, 'costo', x.costo,
               'inicial', coalesce(ci.cantidad, e.cantidad), 'inicial_contado', ci.id is not null, 'costo_inicial', coalesce(ci.costo, x.costo),
               'compras', coalesce(k.cantidad, 0), 'compras_monto', coalesce(k.total, 0), 'compras_sin_precio', coalesce(k.sin_precio, 0),
               'salida', coalesce(s.cantidad, 0),
               'final', cf.cantidad, 'contado_final', cf.contado, 'contado_inicial', ci.contado, 'costo_final', coalesce(cf.costo, x.costo)) order by x.nombre), '[]'::jsonb)
        from cosas x
        left join public.conteos ci on ci.fecha = p_desde and ((x.clase = 'producto' and ci.comida_id = x.id) or (x.clase = 'insumo' and ci.insumo_id = x.id))
        left join public.conteos cf on cf.fecha = v_fin and ((x.clase = 'producto' and cf.comida_id = x.id) or (x.clase = 'insumo' and cf.insumo_id = x.id))
        left join public._stock_al(p_desde) e on e.clase = x.clase and e.id = x.id
        left join public._compras_stock(p_desde, v_fin) k on k.clase = x.clase and k.id = x.id
        left join salidas s on s.clase = x.clase and s.id = x.id
       where x.activo or ci.id is not null or cf.id is not null or k.id is not null or s.id is not null),
    -- Caja de ingreso y de egreso de cada jornada
    'dias', (
      select jsonb_agg(jsonb_build_object(
               'fecha', d.dia,
               'noche', coalesce(v.noche, 0), 'mediodia', coalesce(v.mediodia, 0), 'cancha', coalesce(v.cancha, 0), 'ventas', coalesce(v.n, 0),
               'efectivo', coalesce(p.efectivo, 0), 'transferencia', coalesce(p.transferencia, 0), 'fiado', coalesce(p.fiado, 0),
               'ingresos', coalesce(m.ingresos, 0), 'retiros', coalesce(m.retiros, 0),
               'compras', coalesce(g.compras, 0), 'gastos', coalesce(g.otros, 0), 'gastos_efectivo', coalesce(g.efectivo, 0)) order by d.dia)
        from (select p_desde + n as dia from generate_series(0, 6) n) d
        left join (select public._jornada(x.created_at) as dia, count(*) as n, sum(x.total) filter (where x.turno = 'noche') as noche,
                          sum(x.total) filter (where x.turno = 'mediodia') as mediodia, sum(x.total) filter (where x.turno = 'cancha') as cancha
                     from public.ventas x where x.estado = 'cerrado' and x.created_at >= v_d and x.created_at < v_h group by 1) v on v.dia = d.dia
        left join (select public._jornada(x.created_at) as dia, sum(x.monto) filter (where x.metodo = 'efectivo') as efectivo,
                          sum(x.monto) filter (where x.metodo = 'transferencia') as transferencia, sum(x.monto) filter (where x.metodo = 'cuenta_corriente') as fiado
                     from public.pagos x where x.created_at >= v_d and x.created_at < v_h group by 1) p on p.dia = d.dia
        left join (select public._jornada(x.created_at) as dia, sum(x.monto) filter (where x.tipo = 'ingreso') as ingresos, sum(x.monto) filter (where x.tipo = 'retiro') as retiros
                     from public.caja_movimientos x where x.created_at >= v_d and x.created_at < v_h group by 1) m on m.dia = d.dia
        left join (select x.fecha as dia, sum(x.monto) filter (where x.es_compra or x.categoria in ('Mercadería e insumos', 'Bebidas', 'Descartables y packaging')) as compras,
                          sum(x.monto) filter (where not (x.es_compra or x.categoria in ('Mercadería e insumos', 'Bebidas', 'Descartables y packaging'))) as otros,
                          sum(x.monto) filter (where x.metodo = 'efectivo') as efectivo
                     from public.gastos x where x.estado = 'pagado' and x.fecha >= p_desde and x.fecha < v_fin group by 1) g on g.dia = d.dia));
end;
$$;

-- Solo dueño: los números de una o varias semanas seguidas (la última es
-- "desde"). Las cerradas salen de su foto.
create or replace function public.rentabilidad_semanas(desde date, cuantas int default 1)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.es_dueno() then
    raise exception 'La rentabilidad la ve solo el dueño.';
  end if;
  if extract(isodow from rentabilidad_semanas.desde) <> 1 or cuantas not between 1 and 12 then
    raise exception 'La semana va de lunes a lunes.';
  end if;
  return (select jsonb_agg(coalesce(s.datos, public._datos_semana(w.lunes))
                           || jsonb_build_object('cierre', case when s.desde is not null then jsonb_build_object('created_at', s.created_at, 'usuario', s.usuario, 'nota', s.nota) end)
                           order by w.lunes)
            from (select rentabilidad_semanas.desde - 7 * n as lunes from generate_series(0, cuantas - 1) n) w
            left join public.semanas_cerradas s on s.desde = w.lunes);
end;
$$;

create or replace function public.cerrar_semana(desde date, nota text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.es_dueno() then
    raise exception 'La semana la cierra solo el dueño.';
  end if;
  if extract(isodow from cerrar_semana.desde) <> 1 then
    raise exception 'La semana va de lunes a lunes.';
  end if;
  if now() < public._inicio_jornada(cerrar_semana.desde + 7) then
    raise exception 'La semana todavía no terminó: se cierra desde el lunes % a las 6 h.', to_char(cerrar_semana.desde + 7, 'DD/MM');
  end if;
  if exists (select 1 from public.semanas_cerradas s where s.desde = cerrar_semana.desde) then
    raise exception 'Esa semana ya está cerrada.';
  end if;
  insert into public.semanas_cerradas (desde, nota, datos)
  values (cerrar_semana.desde, nullif(btrim(coalesce(cerrar_semana.nota, '')), ''), public._datos_semana(cerrar_semana.desde));
  perform public._registrar('stock', 'Cerró la semana', to_char(cerrar_semana.desde, 'DD/MM/YYYY') || ' al ' || to_char(cerrar_semana.desde + 6, 'DD/MM/YYYY'), null);
end;
$$;

create or replace function public.reabrir_semana(desde date)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.es_dueno() then
    raise exception 'La semana la reabre solo el dueño.';
  end if;
  delete from public.semanas_cerradas s where s.desde = reabrir_semana.desde;
  if not found then
    raise exception 'Esa semana no está cerrada.';
  end if;
  perform public._registrar('stock', 'Reabrió la semana', to_char(reabrir_semana.desde, 'DD/MM/YYYY'), null);
end;
$$;

-- Solo dueño: cuántos platos y bebidas se venden por semana, promedio de las
-- últimas 4 semanas completas (o lo que va de esta, si todavía no hay). Es entre
-- lo que se reparten el personal y los demás costos fijos.
create or replace function public.promedio_ventas()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_lunes date := date_trunc('week', public._jornada(now()))::date;
  v       record;
begin
  if not public.es_dueno() then
    raise exception 'La rentabilidad la ve solo el dueño.';
  end if;
  select count(distinct date_trunc('week', public._jornada(x.created_at)))::int as semanas,
         coalesce(sum(i.cantidad) filter (where not coalesce(k.controla_stock, false)), 0)::numeric as platos,
         coalesce(sum(i.cantidad) filter (where k.controla_stock), 0)::numeric as kiosco
    into v
    from public.ventas x
    join public.venta_items i on i.venta_id = x.id and i.comida_id is not null
    left join public.comidas c on c.id = i.comida_id
    left join public.categorias k on k.id = c.categoria_id
   where x.estado = 'cerrado' and x.created_at >= public._inicio_jornada(v_lunes - 28) and x.created_at < public._inicio_jornada(v_lunes);
  if v.semanas > 0 then
    return jsonb_build_object('semanas', v.semanas, 'platos', round(v.platos / v.semanas, 1), 'kiosco', round(v.kiosco / v.semanas, 1));
  end if;
  return (select jsonb_build_object('semanas', 0,
                 'platos', coalesce(sum(i.cantidad) filter (where not coalesce(k.controla_stock, false)), 0),
                 'kiosco', coalesce(sum(i.cantidad) filter (where k.controla_stock), 0))
            from public.ventas x join public.venta_items i on i.venta_id = x.id and i.comida_id is not null
            left join public.comidas c on c.id = i.comida_id left join public.categorias k on k.id = c.categoria_id
           where x.estado = 'cerrado' and x.created_at >= public._inicio_jornada(v_lunes));
end;
$$;

-- 6. "Regalo" pasa a llamarse "sin cargo" --------------------------------------
update public.venta_items set detalle = regexp_replace(detalle, '^Regalo', 'Sin cargo') where regalo and detalle ~ '^Regalo';

-- 7. Permisos ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['promos', 'promo_items', 'insumo_compras', 'conteos', 'semanas_cerradas'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_ver', t);
  end loop;
  foreach t in array array['insumo_compras', 'conteos', 'semanas_cerradas'] loop
    execute format('create policy %I on public.%I for select to authenticated using (public.es_dueno())', t || '_ver', t);
  end loop;
end;
$$;

-- Promos: la carta ve solo las vigentes marcadas "en carta"; el dueño las prende, apaga y borra
grant select on public.promos, public.promo_items to anon;
create policy "promos_ver" on public.promos for select to anon, authenticated
  using ((en_carta and public._promo_vigente(activa, desde, hasta, dias)) or public.es_admin());
create policy "promo_items_ver" on public.promo_items for select to anon, authenticated
  using (exists (select 1 from public.promos p where p.id = promo_id));
grant update (activa), delete on public.promos to authenticated;
drop policy if exists "promos_dueno_cambia" on public.promos;
create policy "promos_dueno_cambia" on public.promos for update to authenticated using (public.es_dueno()) with check (public.es_dueno());
drop policy if exists "promos_dueno_borra" on public.promos;
create policy "promos_dueno_borra" on public.promos for delete to authenticated using (public.es_dueno());

revoke execute on function public._precio_lista(uuid, text) from public, anon, authenticated;
revoke execute on function public._agregar_promo(uuid, uuid, int, uuid, text, text, boolean) from public, anon, authenticated;
revoke execute on function public._semana_abierta(date) from public, anon, authenticated;
revoke execute on function public._consumo_insumos(timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public._salidas_kiosco(timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public._compras_stock(date, date) from public, anon, authenticated;
revoke execute on function public._stock_al(date) from public, anon, authenticated;
revoke execute on function public._costo_insumo(uuid) from public, anon, authenticated;
revoke execute on function public._datos_semana(date) from public, anon, authenticated;
do $$
declare
  f text;
begin
  foreach f in array array['guardar_promo(jsonb)', 'cargar_compra(jsonb, date, text, text)', 'costear_compra(text, bigint, numeric)', 'borrar_compra(text, bigint)',
                           'compras_periodo(date, date)', 'mercaderia()', 'guardar_conteo(date, jsonb)', 'rentabilidad_semanas(date, int)',
                           'cerrar_semana(date, text)', 'reabrir_semana(date)', 'promedio_ventas()'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end;
$$;

-- <<< rediseño
-- ---------------------------------------------------------------------
-- 7. Storage: bucket público "comidas"
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('comidas', 'comidas', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Al ser público, las imágenes se ven por su URL pública sin política de
-- lectura. Listar, subir, reemplazar y borrar: solo admin.
drop policy if exists "comidas_storage_admin_lista" on storage.objects;
create policy "comidas_storage_admin_lista" on storage.objects
  for select to authenticated using (bucket_id = 'comidas' and public.es_admin());

drop policy if exists "comidas_storage_admin_sube" on storage.objects;
create policy "comidas_storage_admin_sube" on storage.objects
  for insert to authenticated with check (bucket_id = 'comidas' and public.es_admin());

drop policy if exists "comidas_storage_admin_reemplaza" on storage.objects;
create policy "comidas_storage_admin_reemplaza" on storage.objects
  for update to authenticated
  using (bucket_id = 'comidas' and public.es_admin())
  with check (bucket_id = 'comidas' and public.es_admin());

drop policy if exists "comidas_storage_admin_borra" on storage.objects;
create policy "comidas_storage_admin_borra" on storage.objects
  for delete to authenticated using (bucket_id = 'comidas' and public.es_admin());

-- ---------------------------------------------------------------------
-- 8. Datos iniciales: el menú impreso de Las Palmeras Club
-- Solo inserta lo que falta (no pisa cambios hechos desde el panel).
-- ---------------------------------------------------------------------

insert into public.categorias (nombre, orden, controla_stock) values
  ('Burguers', 1, false),
  ('Combos', 2, false),
  ('Pizzas', 3, false),
  ('Sandwiches', 4, false),
  ('Napolitanas', 5, false),
  ('Papas', 6, false),
  ('Bebidas', 7, true),
  ('Golosinas', 8, true)
on conflict (turno, nombre) do nothing;

-- Hamburguesas: un solo producto por hamburguesa, con variantes (Simple / Doble)
-- y los ingredientes que se pueden sacar. Si la base todavía tiene los
-- productos separados ("X doble" y "X simple"), los une en uno (conserva la
-- foto del doble). Se puede volver a correr sin problema.
do $$
declare
  v_cat   uuid;
  r       record;
  d       public.comidas%rowtype;
  s       public.comidas%rowtype;
  v_vars  jsonb;
  v_opc   jsonb;
  -- Extras de arranque con precio 0: el local confirma el precio por WhatsApp.
  -- El dueño les pone precio (o los saca) desde el panel: Comidas → Editar.
  v_extras jsonb := '[{"nombre":"Carne extra","precio":0},{"nombre":"Cheddar extra","precio":0},{"nombre":"Bacon extra","precio":0},{"nombre":"Huevo","precio":0}]'::jsonb;
begin
  select id into v_cat from public.categorias where nombre = 'Burguers';
  if v_cat is null then
    return;
  end if;

  for r in
    select * from (values
      ('Burguer Cheese', 'Medallones de carne y cheddar.', 7500, 11000, '[]'::jsonb),
      ('Burguer Big Mac', 'Medallones de carne, salsa Big Mac, cheddar, pepinillos, lechuga y cebolla.', 8500, 11000,
        '["Salsa Big Mac","Cheddar","Pepinillos","Lechuga","Cebolla"]'::jsonb),
      ('Burguer Big Bang', 'Medallones de carne, salsa de la casa, cheddar, cebolla y bacon.', 8500, 11000,
        '["Salsa de la casa","Cheddar","Cebolla","Bacon"]'::jsonb),
      ('Burguer Texas', 'Medallones de carne, cheddar, bacon, barbacoa y aros de cebolla.', 8500, 11000,
        '["Cheddar","Bacon","Barbacoa","Aros de cebolla"]'::jsonb),
      ('Burguer Milwaukee', 'Medallones de carne, cheddar, bacon, cebolla crispy, lechuga, tomate y mayonesa.', 8500, 11000,
        '["Cheddar","Bacon","Cebolla crispy","Lechuga","Tomate","Mayonesa"]'::jsonb),
      ('Burguer Cuarto de Libra', 'Medallones de carne, cheddar, extra bacon y cebolla en cubos.', 8500, 11000,
        '["Cheddar","Extra bacon","Cebolla en cubos"]'::jsonb),
      ('Burguer Americana', 'Medallones de carne, cheddar, extra bacon, pepinillos, cebolla morada, ketchup y alioli.', 8500, 11000,
        '["Cheddar","Extra bacon","Pepinillos","Cebolla morada","Ketchup","Alioli"]'::jsonb),
      ('Burguer Alabama', 'Medallones de carne, cheddar, pepinillos, cebolla crispy, lechuga, tomate y mayonesa.', 8500, 11000,
        '["Cheddar","Pepinillos","Cebolla crispy","Lechuga","Tomate","Mayonesa"]'::jsonb),
      ('Burguer CBH', 'Medallones de carne, cheddar, extra bacon, manteca y miel.', 8500, 11000,
        '["Cheddar","Extra bacon","Manteca","Miel"]'::jsonb)
    ) as t (base, descripcion, precio_simple, precio_doble, quitar)
  loop
    v_vars := jsonb_build_array(
      jsonb_build_object('nombre', 'Simple', 'precio', r.precio_simple),
      jsonb_build_object('nombre', 'Doble',  'precio', r.precio_doble));
    v_opc := jsonb_build_object('variantes', v_vars, 'quitar', r.quitar, 'agregar', v_extras);

    if exists (select 1 from public.comidas where nombre = r.base) then
      -- ya está unificada: solo le damos los extras si nunca tuvo la lista
      -- (si el dueño la dejó vacía desde el panel, queda guardada como [] y no se toca)
      update public.comidas
         set opciones = opciones || jsonb_build_object('agregar', v_extras)
       where nombre = r.base and not (opciones ? 'agregar');
      continue;
    end if;

    select * into d from public.comidas where nombre = r.base || ' doble';
    select * into s from public.comidas where nombre = r.base || ' simple';

    if d.id is not null then
      update public.comidas
         set nombre       = r.base,
             descripcion  = r.descripcion,
             precio       = r.precio_simple,
             precio_promo = null,
             opciones     = v_opc,
             imagen_url   = coalesce(d.imagen_url, s.imagen_url),
             imagen_path  = case when d.imagen_url is null then s.imagen_path else d.imagen_path end
       where id = d.id;
      if s.id is not null then
        delete from public.comidas where id = s.id;   -- las ventas viejas conservan el nombre
      end if;
    else
      insert into public.comidas (nombre, descripcion, precio, categoria_id, opciones)
      values (r.base, r.descripcion, r.precio_simple, v_cat, v_opc);
    end if;
  end loop;
end;
$$;

-- Napolitana: un solo producto y el cliente elige para cuántas personas.
-- Si la base todavía tiene las tres separadas, las une en una (conserva sus
-- precios y la primera foto que encuentre). Se puede volver a correr.
do $$
declare
  v_cat  uuid;
  u      public.comidas%rowtype;
  d      public.comidas%rowtype;
  t      public.comidas%rowtype;
  v_base uuid;
  v_vars jsonb;
  v_opc  jsonb;
begin
  if exists (select 1 from public.comidas where nombre = 'Napolitana') then
    return;
  end if;

  select * into u from public.comidas where nombre = 'Napolitana para una persona';
  select * into d from public.comidas where nombre = 'Napolitana para dos personas';
  select * into t from public.comidas where nombre = 'Napolitana para tres personas';

  v_vars := jsonb_build_array(
    jsonb_build_object('nombre', 'Para 1 persona',  'precio', coalesce(u.precio_promo, u.precio, 10000)),
    jsonb_build_object('nombre', 'Para 2 personas', 'precio', coalesce(d.precio_promo, d.precio, 19000)),
    jsonb_build_object('nombre', 'Para 3 personas', 'precio', coalesce(t.precio_promo, t.precio, 28000)));
  v_opc := jsonb_build_object('variantes', v_vars, 'pregunta', '¿Para cuántas personas?');
  v_base := coalesce(u.id, d.id, t.id);

  if v_base is null then
    select id into v_cat from public.categorias where nombre = 'Napolitanas';
    if v_cat is not null then
      insert into public.comidas (nombre, precio, categoria_id, opciones)
      values ('Napolitana', (v_vars -> 0 ->> 'precio')::numeric, v_cat, v_opc);
    end if;
    return;
  end if;

  update public.comidas
     set nombre       = 'Napolitana',
         precio       = (v_vars -> 0 ->> 'precio')::numeric,
         precio_promo = null,
         opciones     = opciones || v_opc,
         imagen_url   = coalesce(u.imagen_url, d.imagen_url, t.imagen_url),
         imagen_path  = case when u.imagen_url is not null then u.imagen_path
                             when d.imagen_url is not null then d.imagen_path
                             else t.imagen_path end
   where id = v_base;

  -- las ventas viejas conservan el nombre de cada napolitana
  delete from public.comidas where id in (u.id, d.id, t.id) and id <> v_base;
end;
$$;

insert into public.comidas (nombre, descripcion, precio, destacado, categoria_id)
select m.nombre, m.descripcion, m.precio, m.destacado, c.id
from (values
  ('Combos', 'Promo Cheese Simples', '3 burguers cheese simples con papas.', 17000, true),
  ('Combos', 'Promo Burritos Burguer', '2 burritos a elección (Texas o Milwaukee) con papas.', 16000, true),
  ('Pizzas', 'Pizza muzzarella clásica', null, 9000, false),
  ('Pizzas', 'Pizza muzzarella especial', null, 9000, false),
  ('Pizzas', 'Pizza napolitana', null, 9000, false),
  ('Pizzas', 'Pizza de huevo', null, 9000, false),
  ('Pizzas', 'Pizza de choclo', null, 9000, false),
  ('Pizzas', 'Pizza provenzal', null, 9000, false),
  ('Pizzas', 'Pizza americana', null, 10000, false),
  ('Pizzas', 'Pizza fugazzeta', null, 9000, false),
  ('Sandwiches', 'Sándwich de lomito especial', null, 9500, false),
  ('Sandwiches', 'Sándwich de lomito criollo', null, 9500, false),
  ('Sandwiches', 'Sándwich de lomito americano', null, 9500, false),
  ('Sandwiches', 'Sándwich de milanesa especial', null, 9500, false),
  ('Sandwiches', 'Sándwich de milanesa criolla', null, 9500, false),
  ('Sandwiches', 'Sándwich de milanesa de la casa', null, 9500, false),
  ('Papas', 'Papas con salchicha', null, 8500, false),
  ('Papas', 'Papas tradicionales a caballo', null, 9000, false),
  ('Papas', 'Papas americanas', null, 10000, false),
  ('Papas', 'Papas con huevo revuelto', null, 8500, false),
  ('Papas', 'Papas simples', null, 8000, false),
  ('Bebidas', 'Coca-Cola 500 ml', null, 3000, false),
  ('Bebidas', 'Aquarius 1,5 L', null, 3500, false),
  ('Bebidas', 'Coca-Cola 1,5 L', null, 4500, false),
  ('Bebidas', 'Agua mineral 500 ml', null, 2000, false)
) as m (categoria, nombre, descripcion, precio, destacado)
join public.categorias c on c.nombre = m.categoria
where not exists (select 1 from public.comidas x where x.nombre = m.nombre);

-- ---------------------------------------------------------------------
-- 9. Dar permisos de administrador al dueño
-- Primero creá el usuario en Authentication → Users → Add user, y después
-- descomentá y corré esta línea con su correo:
-- ---------------------------------------------------------------------

-- insert into public.admins (user_id)
-- select id from auth.users where email = 'dueño@ejemplo.com';
--
-- Empleados (sin Gastos ni Finanzas): igual, pero con rol 'empleado':
-- insert into public.admins (user_id, rol)
-- select id, 'empleado' from auth.users where email = 'caja1@laspalmeras.club'
-- on conflict (user_id) do update set rol = excluded.rol;
