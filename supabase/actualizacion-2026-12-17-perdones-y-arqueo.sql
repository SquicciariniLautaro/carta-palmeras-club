-- =====================================================================
-- Las Palmeras Club · Actualización del 17/12/2026
-- Perdonar deudas de cuentas corrientes y desglose del arqueo
--
--   1. Perdonar deuda (solo el dueño): una cuenta corriente que no se va a
--      cobrar nunca se puede dejar en cero sin inventar un pago. No entra
--      plata a la caja; queda anotado con el motivo, en el estado de cuenta,
--      en Actividad y en Finanzas ("Deudas perdonadas").
--   2. Arqueo de caja: el desglose Venta noche / Venta mediodía / Cancha
--      ahora suma lo cobrado en ESE arqueo. Antes, un turno de cancha
--      señado en un arqueo y cobrado en otro aparecía entero en los dos.
--      Se corrigen también los arqueos ya cerrados (solo esas tres líneas:
--      el efectivo, el total vendido y la diferencia no cambian).
--
-- Para una base que YA está andando: pegá este archivo entero en
-- Supabase → SQL Editor → New query → Run. Se puede volver a correr.
-- =====================================================================

begin;

-- 1. Deudas perdonadas --------------------------------------------------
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

-- Saldo = lo fiado − lo pagado − lo perdonado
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

-- 2. Arqueo: el desglose por turno suma lo cobrado en el arqueo ----------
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

-- Arqueos ya cerrados: se corrigen solo las tres líneas del desglose
alter table public.cajas disable trigger cajas_bloquear_cerrada;
select set_config('palmeras.automatico', 'si', true);
update public.cajas c
   set resumen = c.resumen || jsonb_build_object(
         'vendido_noche',    (public._resumen_caja(c.id) ->> 'vendido_noche')::numeric,
         'vendido_mediodia', (public._resumen_caja(c.id) ->> 'vendido_mediodia')::numeric,
         'vendido_cancha',   (public._resumen_caja(c.id) ->> 'vendido_cancha')::numeric)
 where c.estado = 'cerrada' and c.resumen is not null;
select set_config('palmeras.automatico', '', true);
alter table public.cajas enable trigger cajas_bloquear_cerrada;

commit;
