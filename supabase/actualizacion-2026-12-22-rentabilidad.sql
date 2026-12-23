-- =====================================================================
-- Las Palmeras Club · Actualización del 22/12/2026
-- Rentabilidad: costo de cada plato, costo de las bebidas, costos fijos
-- (personal, luz, gas, cancha…) y control de stock por período.
--
-- Para una base que YA está andando: pegá este archivo entero en
-- Supabase → SQL Editor → New query → Run. No borra nada: solo agrega.
-- Se puede volver a correr sin romper nada.
-- Correlo ANTES de publicar el código nuevo del panel.
-- =====================================================================

begin;

-- >>> rentabilidad (este bloque es el mismo en schema.sql)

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
           lateral (select regexp_replace(p_detalle, '^Regalo · ', '') as detalle) d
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
  v_d timestamptz := desde::timestamp at time zone 'America/Argentina/Buenos_Aires';
  v_h timestamptz := hasta::timestamp at time zone 'America/Argentina/Buenos_Aires';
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
        select i.nombre, i.cantidad, i.subtotal, x.variante,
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
        select area, nombre, variante, sum(cantidad)::int as unidades, sum(subtotal) as ventas,
               coalesce(sum(costo * cantidad), 0) as costo,
               coalesce(sum(subtotal) filter (where costo is null), 0) as sin_costo
          from items group by area, nombre, variante order by sum(subtotal) desc) p),
    -- clase: mercaderia (ya se cuenta en el costo de lo vendido), fijo o variable
    'gastos', (select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb) from (
        select g.area, g.categoria,
               case when g.categoria in ('Mercadería e insumos', 'Bebidas', 'Descartables y packaging') then 'mercaderia' else g.tipo end as clase,
               sum(g.monto) as monto
          from public.gastos g where g.fecha >= desde and g.fecha < hasta
         group by 1, 2, 3 order by 4 desc) g),
    'cancha', (select jsonb_build_object('turnos', count(*), 'minutos', coalesce(sum(t.minutos), 0))
                 from public.cancha_turnos t join public.ventas v on v.id = t.venta_id
                where v.estado = 'cerrado' and v.created_at >= v_d and v.created_at < v_h),
    'faltantes', (select coalesce(sum(-s.ajustes * coalesce(s.costo, 0)), 0) from public._control_stock(desde, hasta) s),
    -- Ventas fiadas que ya se contaron y no se van a cobrar nunca
    'perdones', (select coalesce(sum(p.monto), 0) from public.cuenta_perdones p where p.created_at >= v_d and p.created_at < v_h),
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

-- <<< rentabilidad

commit;

-- Comprobación: tiene que mostrar 7 tablas (todas en 0 la primera vez)
select 'insumos' as tabla, count(*) as filas from public.insumos
union all select 'recetas', count(*) from public.recetas
union all select 'comida_costos', count(*) from public.comida_costos
union all select 'venta_costos', count(*) from public.venta_costos
union all select 'compra_costos', count(*) from public.compra_costos
union all select 'costos_fijos', count(*) from public.costos_fijos
union all select 'costos_ajustes', count(*) from public.costos_ajustes;
