-- =====================================================================
-- Las Palmeras Club · Actualización del 28/12/2026
-- Rediseño: jornada de 6 a 6, promos, stock de todo (bebidas e insumos),
-- conteo de los lunes, cierre de semana y personal por turno o por semana.
--
-- Para una base que YA está andando: pegá este archivo entero en
-- Supabase → SQL Editor → New query → Run. No borra ventas ni productos.
-- Se puede volver a correr sin romper nada.
-- Correlo ANTES de publicar el código nuevo del panel (el panel anterior
-- sigue andando igual con la base ya actualizada).
-- =====================================================================

begin;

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

-- 8. Funciones que ya existían y cambian ------------------------------------------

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

commit;

-- Comprobación: tiene que mostrar 5 tablas (en 0 la primera vez)
select 'promos' as tabla, count(*) as filas from public.promos
union all select 'promo_items', count(*) from public.promo_items
union all select 'insumo_compras', count(*) from public.insumo_compras
union all select 'conteos', count(*) from public.conteos
union all select 'semanas_cerradas', count(*) from public.semanas_cerradas;
