-- =====================================================================
-- MtiGo! — ACTUALIZAR_4.sql  (03-12-2026)
-- Pago directo entre personas (Etapa 1). MtiGo! no mueve dinero.
-- Supabase → SQL Editor → New query → pegar TODO → Run → "Success".
-- Se puede ejecutar más de una vez.
-- =====================================================================

-- =====================================================================
-- MtiGo! — Etapa 1 de pagos: "pago directo" entre personas.
-- MtiGo! NO cobra, NO retiene y NO transfiere dinero. Solo:
--   * guarda (si el colaborador quiere) su link de pago y una nota;
--   * se lo muestra al solicitante SOLO cuando aprobó su evidencia;
--   * registra "Ya pagué" (solicitante) y "Recibí el pago" (colaborador)
--     para construir confianza (reputación de pago).
-- =====================================================================

alter table public.profile_private
  add column if not exists payment_link text
    check (payment_link is null or (char_length(payment_link) <= 300
           and payment_link ~ '^https://[A-Za-z0-9.-]+\.[A-Za-z]{2,}(/[^\s<>"]*)?$')),
  add column if not exists payment_note text
    check (payment_note is null or char_length(payment_note) <= 140);

create table if not exists public.request_payments (
  request_id uuid primary key references public.requests(id) on delete cascade,
  requester_id uuid references public.profiles(id) on delete set null,
  collaborator_id uuid references public.profiles(id) on delete set null,
  amount_clp integer not null check (amount_clp > 0),
  requester_marked_at timestamptz,
  collaborator_confirmed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists request_payments_requester_idx on public.request_payments (requester_id);
alter table public.request_payments enable row level security;
revoke all on public.request_payments from anon, authenticated;

-- Nuevos tipos de aviso.
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'nueva_solicitud', 'solicitud_aceptada', 'evidencia_entregada',
  'solicitud_aprobada', 'solicitud_rechazada', 'solicitud_cancelada',
  'solicitud_liberada', 'nuevo_mensaje', 'pago_enviado', 'pago_recibido'));

-- ---------- Mi forma de pago ----------
create or replace function public.update_payment_info(p_link text, p_note text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  uid uuid := public._require_user();
  v_link text := nullif(btrim(coalesce(p_link, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_link is not null and (char_length(v_link) > 300
      or v_link !~ '^https://[A-Za-z0-9.-]+\.[A-Za-z]{2,}(/[^\s<>"]*)?$') then
    perform public._err('INVALID_PAYMENT_LINK'); end if;
  if v_note is not null and char_length(v_note) > 140 then perform public._err('INVALID_PAYMENT_NOTE'); end if;
  insert into public.profile_private (user_id, payment_link, payment_note) values (uid, v_link, v_note)
  on conflict (user_id) do update set payment_link = v_link, payment_note = v_note, updated_at = now();
end $$;

create or replace function public.my_payment_info()
returns table (payment_link text, payment_note text)
language sql stable security definer set search_path = public, pg_temp as $$
  select pp.payment_link, pp.payment_note from public.profile_private pp where pp.user_id = auth.uid()
$$;

-- ---------- Datos internos de pago de una solicitud aprobada ----------
create or replace function public._payment_context(p_request_id uuid, out r public.requests, out collaborator uuid)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  select * into r from public.requests where id = p_request_id;
  if not found then perform public._err('NOT_FOUND'); end if;
  if r.status <> 'aprobada' or r.reward_clp <= 0 then perform public._err('NO_PAYMENT'); end if;
  select a.collaborator_id into collaborator from public.request_assignments a
   where a.request_id = p_request_id and a.status = 'completada'
   order by a.finished_at desc nulls last limit 1;
  if collaborator is null then perform public._err('NO_PAYMENT'); end if;
end $$;

drop function if exists public.request_payment(uuid);
create or replace function public.request_payment(p_request_id uuid)
returns table (
  my_role text, amount_clp integer, requester_name text, collaborator_name text,
  payment_link text, payment_note text,
  requester_marked_at timestamptz, collaborator_confirmed_at timestamptz)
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
         -- El link y la nota del colaborador solo los ve quien debe pagar (o el propio colaborador).
         (select pp.payment_link from public.profile_private pp where pp.user_id = c.collaborator),
         (select pp.payment_note from public.profile_private pp where pp.user_id = c.collaborator),
         p.requester_marked_at, p.collaborator_confirmed_at;
end $$;

create or replace function public.mark_payment_sent(p_request_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  uid uuid := public._require_user();
  c record;
  v_name text;
begin
  select * into c from public._payment_context(p_request_id);
  if uid is distinct from (c.r).requester_id then perform public._err('NOT_ALLOWED'); end if;
  if exists (select 1 from public.request_payments where request_id = p_request_id
              and (requester_marked_at is not null or collaborator_confirmed_at is not null)) then return; end if;
  insert into public.request_payments (request_id, requester_id, collaborator_id, amount_clp, requester_marked_at)
  values (p_request_id, uid, c.collaborator, (c.r).reward_clp, now())
  on conflict (request_id) do update set requester_marked_at = now();
  select display_name into v_name from public.profiles where id = uid;
  insert into public.request_status_history (request_id, from_status, to_status, actor_id, note)
  values (p_request_id, 'aprobada', 'aprobada', uid, '💸 El solicitante marcó que pagó');
  perform public._notify(c.collaborator, 'pago_enviado', p_request_id,
    '💸 ' || coalesce(v_name, 'El solicitante') || ' dice que te pagó $' || replace(to_char((c.r).reward_clp, 'FM999G999'), ',', '.'),
    'Revisa tu cuenta y confirma en la app cuando lo recibas.');
end $$;

create or replace function public.confirm_payment_received(p_request_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  uid uuid := public._require_user();
  c record;
  v_name text;
  v_prev timestamptz;
begin
  select * into c from public._payment_context(p_request_id);
  if uid is distinct from c.collaborator then perform public._err('NOT_ALLOWED'); end if;
  select collaborator_confirmed_at into v_prev from public.request_payments where request_id = p_request_id;
  if v_prev is not null then return; end if;
  insert into public.request_payments (request_id, requester_id, collaborator_id, amount_clp, collaborator_confirmed_at)
  values (p_request_id, (c.r).requester_id, uid, (c.r).reward_clp, now())
  on conflict (request_id) do update set collaborator_confirmed_at = now();
  select display_name into v_name from public.profiles where id = uid;
  insert into public.request_status_history (request_id, from_status, to_status, actor_id, note)
  values (p_request_id, 'aprobada', 'aprobada', uid, '✅ El colaborador confirmó que recibió el pago');
  perform public._notify((c.r).requester_id, 'pago_recibido', p_request_id,
    '✅ ' || coalesce(v_name, 'El colaborador') || ' confirmó tu pago', (c.r).title);
end $$;

-- Reputación de pago de un solicitante (solo conteos, sin montos ni detalles).
create or replace function public.payment_reputation(p_user uuid)
returns table (paid integer, pending integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select
    (select count(*)::int from public.request_payments rp
      where rp.requester_id = p_user and rp.collaborator_confirmed_at is not null),
    (select count(*)::int from public.requests r
      where r.requester_id = p_user and r.status = 'aprobada' and r.reward_clp > 0
        and r.updated_at < now() - interval '48 hours'
        and not exists (select 1 from public.request_payments rp
                         where rp.request_id = r.id and rp.collaborator_confirmed_at is not null))
  where auth.uid() is not null
$$;

revoke execute on function public.update_payment_info(text, text), public.my_payment_info(),
  public.request_payment(uuid), public.mark_payment_sent(uuid), public.confirm_payment_received(uuid),
  public.payment_reputation(uuid), public._payment_context(uuid) from public, anon;
revoke execute on function public._payment_context(uuid) from authenticated;
grant execute on function public.update_payment_info(text, text), public.my_payment_info(),
  public.request_payment(uuid), public.mark_payment_sent(uuid), public.confirm_payment_received(uuid),
  public.payment_reputation(uuid) to authenticated;
