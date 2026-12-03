-- =====================================================================
-- MtiGo! — ACTUALIZAR_5.sql  (03-12-2026)
-- "Aprobar y pagar" con Mercado Pago (MtiGo! no retiene dinero).
-- Supabase → SQL Editor → New query → pegar TODO → Run → "Success".
-- Se puede ejecutar más de una vez.
-- =====================================================================

-- =====================================================================
-- MtiGo! — "Aprobar y pagar" con Mercado Pago (split de pagos / marketplace).
-- * El colaborador conecta su cuenta de Mercado Pago (OAuth) una vez.
-- * Al aprobar, el solicitante paga en Mercado Pago (débito, crédito, saldo).
--   El dinero va DIRECTO a la cuenta del colaborador; Mercado Pago descuenta
--   la comisión de MtiGo! (marketplace_fee). MtiGo! nunca retiene dinero.
-- * Cuando Mercado Pago confirma el pago, la solicitud se aprueba sola.
-- Todo lo sensible (tokens) vive en tablas sin acceso desde la app:
-- solo las funciones del servidor (service_role) las usan.
-- =====================================================================

create table if not exists public.mp_accounts (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  mp_user_id bigint not null,
  access_token text not null,
  refresh_token text,
  live_mode boolean not null default false,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists mp_accounts_mp_user_idx on public.mp_accounts (mp_user_id);
alter table public.mp_accounts enable row level security;
revoke all on public.mp_accounts from anon, authenticated;

create table if not exists public.mp_oauth_states (
  state uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  from_app boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.mp_oauth_states enable row level security;
revoke all on public.mp_oauth_states from anon, authenticated;

create table if not exists public.mp_payments (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests(id) on delete cascade,
  requester_id uuid references public.profiles(id) on delete set null,
  collaborator_id uuid references public.profiles(id) on delete set null,
  mp_collector_id bigint not null,
  amount_clp integer not null check (amount_clp > 0),
  fee_clp integer not null check (fee_clp >= 0),
  preference_id text,
  mp_payment_id text unique,
  status text not null default 'creado' check (status in ('creado', 'aprobado', 'rechazado', 'anulado')),
  live_mode boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists mp_payments_request_idx on public.mp_payments (request_id);
alter table public.mp_payments enable row level security;
revoke all on public.mp_payments from anon, authenticated;

alter table public.request_payments add column if not exists paid_via text
  check (paid_via is null or paid_via in ('directo', 'mercadopago'));

-- ---------- Para la app ----------
create or replace function public.my_mp_status()
returns table (connected boolean, live_mode boolean, connected_at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.mp_accounts where user_id = auth.uid()),
         coalesce((select m.live_mode from public.mp_accounts m where m.user_id = auth.uid()), false),
         (select m.created_at from public.mp_accounts m where m.user_id = auth.uid())
$$;

create or replace function public.disconnect_mp()
returns void language sql security definer set search_path = public, pg_temp as $$
  delete from public.mp_accounts where user_id = auth.uid()
$$;

-- ¿Se puede "Aprobar y pagar" esta solicitud? (solicitante, evidencia entregada, colaborador con Mercado Pago)
create or replace function public.can_pay_with_mp(p_request_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.requests r
      join public.request_assignments a on a.request_id = r.id and a.status = 'activa'
      join public.mp_accounts m on m.user_id = a.collaborator_id
     where r.id = p_request_id and r.requester_id = auth.uid()
       and r.status = 'evidencia_entregada' and r.reward_clp > 0)
$$;

-- ---------- Solo servidor (funciones de Supabase) ----------
-- Prepara un pago: valida todo y devuelve lo necesario para crear la preferencia.
create or replace function public.mp_prepare_payment(p_request_id uuid, p_requester uuid, p_fee_percent numeric)
returns table (payment_id uuid, title text, amount_clp integer, fee_clp integer,
               seller_token text, seller_refresh text, seller_expires timestamptz, seller_user uuid, live_mode boolean)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v public.requests; a public.request_assignments; m public.mp_accounts;
  v_fee integer; v_id uuid;
begin
  select * into v from public.requests where id = p_request_id for update;
  if not found then perform public._err('NOT_FOUND'); end if;
  if v.requester_id is distinct from p_requester then perform public._err('NOT_ALLOWED'); end if;
  if v.status <> 'evidencia_entregada' then perform public._err('INVALID_STATE'); end if;
  if v.reward_clp <= 0 then perform public._err('NO_PAYMENT'); end if;
  select * into a from public.request_assignments where request_id = p_request_id and status = 'activa';
  if not found then perform public._err('INVALID_STATE'); end if;
  select * into m from public.mp_accounts where user_id = a.collaborator_id;
  if not found then perform public._err('MP_NOT_CONNECTED'); end if;
  v_fee := least(v.reward_clp - 1, greatest(0, round(v.reward_clp * coalesce(p_fee_percent, 10) / 100.0)::int));
  -- Anula intentos anteriores sin pagar y crea uno nuevo.
  update public.mp_payments set status = 'anulado', updated_at = now()
   where request_id = p_request_id and status = 'creado';
  insert into public.mp_payments (request_id, requester_id, collaborator_id, mp_collector_id, amount_clp, fee_clp, live_mode)
  values (p_request_id, p_requester, a.collaborator_id, m.mp_user_id, v.reward_clp, v_fee, m.live_mode)
  returning id into v_id;
  return query select v_id, v.title, v.reward_clp, v_fee, m.access_token, m.refresh_token, m.expires_at, m.user_id, m.live_mode;
end $$;

-- Pago confirmado por Mercado Pago (ya verificado por el servidor contra la API).
create or replace function public.mp_mark_paid(p_payment_id uuid, p_mp_payment_id text, p_amount integer, p_collector bigint)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p public.mp_payments; v public.requests; s public.evidence_submissions; v_name text;
begin
  select * into p from public.mp_payments where id = p_payment_id for update;
  if not found then return 'desconocido'; end if;
  if p.status = 'aprobado' then return 'ya_pagado'; end if;
  if p_amount is distinct from p.amount_clp or p_collector is distinct from p.mp_collector_id then
    return 'no_coincide';
  end if;
  update public.mp_payments set status = 'aprobado', mp_payment_id = p_mp_payment_id, updated_at = now() where id = p.id;

  select * into v from public.requests where id = p.request_id for update;
  -- Aprobación automática (misma lógica que review_evidence).
  if v.status = 'evidencia_entregada' then
    select s2.* into s from public.evidence_submissions s2
      join public.request_assignments a on a.id = s2.assignment_id
     where s2.request_id = v.id and s2.status = 'entregada' and a.status = 'activa'
     for update of s2;
    if found then
      update public.evidence_submissions set status = 'aprobada', reviewed_at = now() where id = s.id;
      update public.request_assignments set status = 'completada', finished_at = now() where id = s.assignment_id;
      perform public._set_status(v.id, 'aprobada', v.requester_id, '💳 Aprobada y pagada con Mercado Pago');
      perform public._notify(s.collaborator_id, 'solicitud_aprobada', v.id, '¡Evidencia aprobada!', v.title);
    end if;
  end if;

  insert into public.request_payments (request_id, requester_id, collaborator_id, amount_clp,
                                       requester_marked_at, collaborator_confirmed_at, paid_via)
  values (v.id, p.requester_id, p.collaborator_id, p.amount_clp, now(), now(), 'mercadopago')
  on conflict (request_id) do update set requester_marked_at = coalesce(request_payments.requester_marked_at, now()),
    collaborator_confirmed_at = now(), paid_via = 'mercadopago';
  select display_name into v_name from public.profiles where id = p.requester_id;
  perform public._notify(p.collaborator_id, 'pago_recibido', v.id,
    '💳 ' || coalesce(v_name, 'El solicitante') || ' te pagó $' || replace(to_char(p.amount_clp - p.fee_clp, 'FM999G999'), ',', '.') || ' por Mercado Pago',
    v.title);
  perform public._notify(p.requester_id, 'pago_recibido', v.id, '✅ Pago realizado con Mercado Pago', v.title);
  return 'pagado';
end $$;

-- No se puede rechazar una evidencia que ya se está pagando con éxito.
create or replace function public._guard_reject_paid()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status = 'rechazada' and old.status = 'entregada'
     and exists (select 1 from public.mp_payments where request_id = new.request_id and status = 'aprobado') then
    perform public._err('ALREADY_PAID');
  end if;
  return new;
end $$;
drop trigger if exists evidence_guard_reject_paid on public.evidence_submissions;
create trigger evidence_guard_reject_paid before update on public.evidence_submissions
  for each row execute function public._guard_reject_paid();

-- request_payment ahora informa si se pagó por Mercado Pago.
drop function if exists public.request_payment(uuid);
create or replace function public.request_payment(p_request_id uuid)
returns table (
  my_role text, amount_clp integer, requester_name text, collaborator_name text,
  payment_link text, payment_note text,
  requester_marked_at timestamptz, collaborator_confirmed_at timestamptz, paid_via text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  uid uuid := public._require_user();
  c record;
  p public.request_payments;
begin
  select * into c from public._payment_context(p_request_id);
  if uid is distinct from (c.r).requester_id and uid is distinct from c.collaborator then
    perform public._err('NOT_ALLOWED'); end if;
  select * into p from public.request_payments where request_id = p_request_id;
  return query
  select case when uid = (c.r).requester_id then 'solicitante' else 'colaborador' end,
         (c.r).reward_clp,
         (select display_name from public.profiles where id = (c.r).requester_id),
         (select display_name from public.profiles where id = c.collaborator),
         (select pp.payment_link from public.profile_private pp where pp.user_id = c.collaborator),
         (select pp.payment_note from public.profile_private pp where pp.user_id = c.collaborator),
         p.requester_marked_at, p.collaborator_confirmed_at, p.paid_via;
end $$;

-- Limpieza de estados OAuth viejos.
create or replace function public.mp_consume_state(p_state uuid)
returns table (user_id uuid, from_app boolean) language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.mp_oauth_states s where s.created_at < now() - interval '1 day';
  return query
  delete from public.mp_oauth_states s where s.state = p_state and s.created_at > now() - interval '15 minutes'
  returning s.user_id, s.from_app;
end $$;

create or replace function public.mp_new_state(p_user uuid, p_app boolean default true)
returns uuid language sql security definer set search_path = public, pg_temp as $$
  insert into public.mp_oauth_states (user_id, from_app) values (p_user, coalesce(p_app, true)) returning state
$$;

create or replace function public.mp_save_account(p_user uuid, p_mp_user bigint, p_access text, p_refresh text,
                                                  p_live boolean, p_expires_in integer)
returns void language sql security definer set search_path = public, pg_temp as $$
  insert into public.mp_accounts (user_id, mp_user_id, access_token, refresh_token, live_mode, expires_at)
  values (p_user, p_mp_user, p_access, p_refresh, coalesce(p_live, false),
          case when p_expires_in is null then null else now() + make_interval(secs => p_expires_in) end)
  on conflict (user_id) do update set mp_user_id = excluded.mp_user_id, access_token = excluded.access_token,
    refresh_token = excluded.refresh_token, live_mode = excluded.live_mode, expires_at = excluded.expires_at,
    updated_at = now()
$$;

create or replace function public.mp_set_preference(p_payment_id uuid, p_preference text)
returns void language sql security definer set search_path = public, pg_temp as $$
  update public.mp_payments set preference_id = p_preference, updated_at = now() where id = p_payment_id
$$;

create or replace function public.mp_account_token(p_mp_user bigint)
returns table (user_id uuid, access_token text, refresh_token text, expires_at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select user_id, access_token, refresh_token, expires_at from public.mp_accounts where mp_user_id = p_mp_user
  order by updated_at desc limit 1
$$;

-- ---------- Permisos ----------
revoke execute on function public.my_mp_status(), public.disconnect_mp(), public.can_pay_with_mp(uuid),
  public.request_payment(uuid) from public, anon;
grant execute on function public.my_mp_status(), public.disconnect_mp(), public.can_pay_with_mp(uuid),
  public.request_payment(uuid) to authenticated;
revoke execute on function public.mp_prepare_payment(uuid, uuid, numeric), public.mp_mark_paid(uuid, text, integer, bigint),
  public.mp_consume_state(uuid), public.mp_new_state(uuid, boolean),
  public.mp_save_account(uuid, bigint, text, text, boolean, integer), public.mp_set_preference(uuid, text),
  public.mp_account_token(bigint), public._guard_reject_paid() from public, anon, authenticated;
grant execute on function public.mp_prepare_payment(uuid, uuid, numeric), public.mp_mark_paid(uuid, text, integer, bigint),
  public.mp_consume_state(uuid), public.mp_new_state(uuid, boolean),
  public.mp_save_account(uuid, bigint, text, text, boolean, integer), public.mp_set_preference(uuid, text),
  public.mp_account_token(bigint) to service_role;

create or replace function public.mp_payment_collector(p_payment_id uuid)
returns bigint language sql stable security definer set search_path = public, pg_temp as $$
  select mp_collector_id from public.mp_payments where id = p_payment_id
$$;
revoke execute on function public.mp_payment_collector(uuid) from public, anon, authenticated;
grant execute on function public.mp_payment_collector(uuid) to service_role;
