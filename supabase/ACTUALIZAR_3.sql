-- =====================================================================
-- MtiGo! — ACTUALIZAR_3.sql  (03-12-2026)
-- Avisos de solicitudes cercanas (como Uber) + notificaciones push.
-- Cómo usarlo: Supabase → SQL Editor → New query → pegar TODO → Run.
-- Debe terminar en "Success". Se puede ejecutar más de una vez sin problema.
-- =====================================================================

-- =====================================================================
-- MtiGo! — Avisos de solicitudes cercanas (como Uber) + notificaciones push.
--
-- 1. Cada persona puede guardar su zona aproximada (redondeada a ~100 m)
--    y el radio en que quiere recibir avisos.
-- 2. Al publicar una solicitud se avisa a quienes están dentro de su radio
--    (o en la misma ciudad si no compartieron ubicación).
-- 3. Toda notificación interna queda "pendiente de push"; la función
--    "push-send" (Supabase Edge Function + Firebase) la envía al celular.
--    Sin Firebase configurado, todo sigue funcionando dentro de la app.
-- =====================================================================

-- ---------- Zona de avisos ----------
alter table public.profile_private
  add column if not exists alert_lat numeric(8,4) check (alert_lat between -90 and 90),
  add column if not exists alert_lng numeric(8,4) check (alert_lng between -180 and 180),
  add column if not exists alert_located_at timestamptz,
  add column if not exists alert_radius_m integer not null default 3000
    check (alert_radius_m between 500 and 20000);

-- ---------- Dispositivos para push ----------
create table if not exists public.push_devices (
  token text primary key check (char_length(token) between 20 and 4096),
  user_id uuid not null references public.profiles(id) on delete cascade,
  platform text not null default 'android' check (platform in ('android', 'ios', 'web')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_devices_user_idx on public.push_devices (user_id);
alter table public.push_devices enable row level security;
revoke all on public.push_devices from anon, authenticated;

-- ---------- Estado de push en cada notificación ----------
alter table public.notifications
  add column if not exists push_state text not null default 'pendiente'
    check (push_state in ('pendiente', 'enviando', 'enviada', 'sin_dispositivo', 'error')),
  add column if not exists push_attempts smallint not null default 0;
create index if not exists notifications_push_pending_idx on public.notifications (created_at)
  where push_state in ('pendiente', 'enviando');

-- Configuración privada (URL de la función push). Sin permisos para la app.
create table if not exists public.app_settings (
  key text primary key,
  value text not null
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;

-- ---------- Distancia en metros (haversine) ----------
create or replace function public._distance_m(lat1 numeric, lng1 numeric, lat2 numeric, lng2 numeric)
returns double precision language sql immutable as $$
  select 2 * 6371000 * asin(sqrt(
    power(sin(radians((lat2 - lat1)::float8) / 2), 2) +
    cos(radians(lat1::float8)) * cos(radians(lat2::float8)) *
    power(sin(radians((lng2 - lng1)::float8) / 2), 2)))
$$;

-- ---------- RPC: zona y radio de avisos ----------
create or replace function public.update_alert_location(p_lat numeric, p_lng numeric)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := public._require_user();
begin
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    perform public._err('INVALID_LOCATION'); end if;
  insert into public.profile_private (user_id, alert_lat, alert_lng, alert_located_at)
  values (uid, round(p_lat, 3), round(p_lng, 3), now())
  on conflict (user_id) do update
    set alert_lat = excluded.alert_lat, alert_lng = excluded.alert_lng,
        alert_located_at = now(), updated_at = now();
end $$;

create or replace function public.set_alert_settings(p_enabled boolean, p_radius_m integer)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := public._require_user();
begin
  if p_radius_m is null or p_radius_m not between 500 and 20000 then
    perform public._err('INVALID_RADIUS'); end if;
  update public.profiles set notify_new_requests = coalesce(p_enabled, true), updated_at = now() where id = uid;
  insert into public.profile_private (user_id, alert_radius_m) values (uid, p_radius_m)
  on conflict (user_id) do update set alert_radius_m = excluded.alert_radius_m, updated_at = now();
end $$;

create or replace function public.forget_alert_location()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := public._require_user();
begin
  update public.profile_private set alert_lat = null, alert_lng = null, alert_located_at = null, updated_at = now()
   where user_id = uid;
end $$;

create or replace function public.my_alert_settings()
returns table (enabled boolean, radius_m integer, has_location boolean, located_at timestamptz, devices integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.notify_new_requests,
         coalesce(pp.alert_radius_m, 3000),
         pp.alert_lat is not null,
         pp.alert_located_at,
         (select count(*)::int from public.push_devices d where d.user_id = p.id)
    from public.profiles p
    left join public.profile_private pp on pp.user_id = p.id
   where p.id = auth.uid()
$$;

-- ---------- RPC: registrar / quitar el celular para push ----------
create or replace function public.register_push_token(p_token text, p_platform text default 'android')
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := public._require_user();
begin
  if p_token is null or char_length(p_token) not between 20 and 4096 then
    perform public._err('INVALID_TOKEN'); end if;
  if coalesce(p_platform, 'android') not in ('android', 'ios', 'web') then
    perform public._err('INVALID_TOKEN'); end if;
  if (select count(*) from public.push_devices where user_id = uid and token <> p_token) >= 5 then
    delete from public.push_devices where token = (
      select token from public.push_devices where user_id = uid order by updated_at asc limit 1);
  end if;
  -- Un token pertenece a un solo usuario (si otra cuenta inicia sesión en ese celular, pasa a ella).
  insert into public.push_devices (token, user_id, platform) values (p_token, uid, coalesce(p_platform, 'android'))
  on conflict (token) do update set user_id = uid, platform = excluded.platform, updated_at = now();
end $$;

create or replace function public.unregister_push_token(p_token text)
returns void language sql security definer set search_path = public, pg_temp as $$
  delete from public.push_devices where token = p_token and user_id = auth.uid()
$$;

-- ---------- create_request: aviso a quienes están cerca ----------
create or replace function public.create_request(
  p_client_request_id uuid,
  p_title text,
  p_description text,
  p_category_slug text,
  p_evidence_type public.evidence_type,
  p_reward_clp integer,
  p_address text,
  p_city_slug text,
  p_expires_at timestamptz,
  p_lat numeric default null,
  p_lng numeric default null,
  p_radius_m integer default null)
returns public.requests
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  uid uuid := public._require_user();
  v public.requests;
  v_active int;
  v_recent int;
  v_city_name text;
  v_reward text;
begin
  if p_client_request_id is null then perform public._err('INVALID_CLIENT_ID'); end if;

  -- Idempotencia: el mismo envío repetido devuelve la misma solicitud.
  select * into v from public.requests
   where requester_id = uid and client_request_id = p_client_request_id;
  if found then return v; end if;

  if (select accepted_terms_at from public.profiles where id = uid) is null then
    perform public._err('TERMS_REQUIRED'); end if;
  if p_title is null or char_length(btrim(p_title)) not between 5 and 80 then
    perform public._err('INVALID_TITLE'); end if;
  if p_description is null or char_length(btrim(p_description)) not between 10 and 500 then
    perform public._err('INVALID_DESCRIPTION'); end if;
  if not exists (select 1 from public.categories where slug = p_category_slug and active) then
    perform public._err('INVALID_CATEGORY'); end if;
  if p_evidence_type is null then perform public._err('INVALID_EVIDENCE_TYPE'); end if;
  -- 0 = solicitud solidaria (gratis); si no, entre $50 y $50.000.
  if p_reward_clp is null or (p_reward_clp <> 0 and p_reward_clp not between 50 and 50000) then
    perform public._err('INVALID_REWARD'); end if;
  if p_address is null or char_length(btrim(p_address)) not between 3 and 200 then
    perform public._err('INVALID_ADDRESS'); end if;
  select name into v_city_name from public.cities where slug = p_city_slug and active;
  if v_city_name is null then perform public._err('INVALID_CITY'); end if;
  if p_expires_at is null
     or p_expires_at < now() + interval '10 minutes'
     or p_expires_at > now() + interval '72 hours' then
    perform public._err('INVALID_EXPIRY'); end if;
  if (p_lat is null) <> (p_lng is null)
     or (p_lat is not null and (p_lat not between -90 and 90 or p_lng not between -180 and 180)) then
    perform public._err('INVALID_LOCATION'); end if;
  if p_radius_m is not null and (p_lat is null or p_radius_m not between 100 and 5000) then
    perform public._err('INVALID_RADIUS'); end if;

  select count(*) into v_active from public.requests
   where requester_id = uid
     and status in ('disponible', 'aceptada', 'en_proceso', 'evidencia_entregada')
     and not (status = 'disponible' and expires_at <= now());
  if v_active >= 5 then perform public._err('TOO_MANY_ACTIVE'); end if;

  select count(*) into v_recent from public.requests
   where requester_id = uid and created_at > now() - interval '24 hours';
  if v_recent >= 20 then perform public._err('RATE_LIMIT'); end if;

  insert into public.requests (
    requester_id, client_request_id, title, description, category_slug, evidence_type,
    reward_clp, address, city_slug, lat, lng, radius_m, expires_at)
  values (
    uid, p_client_request_id, btrim(p_title), btrim(p_description), p_category_slug, p_evidence_type,
    p_reward_clp, btrim(p_address), p_city_slug, p_lat, p_lng, p_radius_m, p_expires_at)
  returning * into v;

  v_reward := case when v.reward_clp = 0 then '💚 Gratis'
                   else '$' || replace(to_char(v.reward_clp, 'FM999G999'), ',', '.') end;

  -- Avisos: quien tiene zona guardada (últimos 7 días) recibe solo lo que cae
  -- dentro de su radio; quien no compartió ubicación, lo de su ciudad.
  -- Máximo 30 avisos de este tipo por persona al día y 300 por solicitud.
  -- (Un solo INSERT: así el envío push se dispara una vez por solicitud.)
  insert into public.notifications (user_id, kind, request_id, title, body)
  select c.id, 'nueva_solicitud', v.id,
         case when c.dist is not null
              then '📍 A ' || case when c.dist < 1000 then greatest(50, (round(c.dist / 50) * 50))::int || ' m'
                                   else replace(to_char(round((c.dist / 1000)::numeric, 1), 'FM990.0'), '.', ',') || ' km' end
                   || ' de ti · ' || v_reward
              else '🆕 Nueva solicitud en ' || v_city_name || ' · ' || v_reward end,
         v.title
    from (
      select p.id,
             case when pp.alert_lat is not null and pp.alert_located_at > now() - interval '7 days' and v.lat is not null
                  then public._distance_m(pp.alert_lat, pp.alert_lng, v.lat, v.lng) end as dist,
             pp.alert_lat is not null and pp.alert_located_at > now() - interval '7 days' as has_zone,
             coalesce(pp.alert_radius_m, 3000) as radius,
             p.city_slug, p.created_at
        from public.profiles p
        left join public.profile_private pp on pp.user_id = p.id
       where p.notify_new_requests and p.id <> uid
         and p.deletion_requested_at is null
         and not public._is_blocked_between(uid, p.id)
         and (select count(*) from public.notifications n
               where n.user_id = p.id and n.kind = 'nueva_solicitud'
                 and n.created_at > now() - interval '24 hours') < 30
    ) c
   where case when c.has_zone and c.dist is not null then c.dist <= c.radius
              else c.city_slug = v.city_slug end
   order by c.dist nulls last, c.created_at desc
   limit 300;

  return v;
end $$;

-- ---------- Envío push: lote para la función "push-send" (solo service_role) ----------
create or replace function public.claim_push_batch(p_limit integer default 100)
returns table (notification_id uuid, user_id uuid, kind text, request_id uuid, title text, body text, tokens text[])
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- Notificaciones antiguas o con muchos intentos ya no se envían.
  update public.notifications set push_state = 'error'
   where push_state in ('pendiente', 'enviando')
     and (created_at < now() - interval '2 hours' or push_attempts >= 5);

  return query
  with picked as (
    select n.id from public.notifications n
     where (n.push_state = 'pendiente'
            or (n.push_state = 'enviando' and n.created_at < now() - interval '2 minutes'))
     order by n.created_at
     limit greatest(1, least(coalesce(p_limit, 100), 500))
     for update skip locked
  ), upd as (
    update public.notifications n
       set push_state = case when exists (select 1 from public.push_devices d where d.user_id = n.user_id)
                             then 'enviando' else 'sin_dispositivo' end,
           push_attempts = n.push_attempts + 1
      from picked where n.id = picked.id
    returning n.*
  )
  select u.id, u.user_id, u.kind, u.request_id, u.title, u.body,
         array(select d.token from public.push_devices d where d.user_id = u.user_id order by d.updated_at desc)
    from upd u where u.push_state = 'enviando';
end $$;

create or replace function public.finish_push(p_sent uuid[], p_failed uuid[], p_bad_tokens text[])
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.notifications set push_state = 'enviada' where id = any(coalesce(p_sent, '{}'));
  update public.notifications set push_state = 'pendiente'
   where id = any(coalesce(p_failed, '{}')) and push_state = 'enviando';
  delete from public.push_devices where token = any(coalesce(p_bad_tokens, '{}'));
end $$;

-- ---------- Disparo inmediato (pg_net) cuando hay una notificación nueva ----------
-- Solo actúa si existen la extensión pg_net y la URL en app_settings
-- (las deja listas ACTUALIZAR_3.sql). Si algo falla, nunca bloquea la app.
create or replace function public._kick_push()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_url text;
begin
  select value into v_url from public.app_settings where key = 'push_function_url';
  if v_url is null or v_url = '' then return null; end if;
  begin
    execute 'select net.http_post(url := $1, body := ''{}''::jsonb, headers := ''{"Content-Type":"application/json"}''::jsonb, timeout_milliseconds := 5000)'
      using v_url;
  exception when others then null;
  end;
  return null;
end $$;

drop trigger if exists notifications_kick_push on public.notifications;
create trigger notifications_kick_push
  after insert on public.notifications
  for each statement execute function public._kick_push();

-- ---------- Permisos ----------
revoke execute on function public.update_alert_location(numeric, numeric), public.set_alert_settings(boolean, integer),
  public.forget_alert_location(), public.my_alert_settings(), public.register_push_token(text, text),
  public.unregister_push_token(text) from public, anon;
grant execute on function public.update_alert_location(numeric, numeric), public.set_alert_settings(boolean, integer),
  public.forget_alert_location(), public.my_alert_settings(), public.register_push_token(text, text),
  public.unregister_push_token(text) to authenticated;
revoke execute on function public.claim_push_batch(integer), public.finish_push(uuid[], uuid[], text[]),
  public._kick_push(), public._distance_m(numeric, numeric, numeric, numeric) from public, anon, authenticated;
grant execute on function public.claim_push_batch(integer), public.finish_push(uuid[], uuid[], text[]) to service_role;
grant execute on function public._distance_m(numeric, numeric, numeric, numeric) to service_role;

-- Llamada directa (para pg_cron): solo si hay avisos pendientes recientes.
create or replace function public._kick_push_now()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_url text;
begin
  if not exists (select 1 from public.notifications
                  where push_state in ('pendiente', 'enviando') and created_at > now() - interval '2 hours') then
    return;
  end if;
  select value into v_url from public.app_settings where key = 'push_function_url';
  if v_url is null or v_url = '' then return; end if;
  begin
    execute 'select net.http_post(url := $1, body := ''{}''::jsonb, headers := ''{"Content-Type":"application/json"}''::jsonb, timeout_milliseconds := 5000)'
      using v_url;
  exception when others then null;
  end;
end $$;
revoke execute on function public._kick_push_now() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Envío inmediato y respaldo automático (pg_net + pg_cron).
-- Si tu proyecto no permite alguna extensión, el resto igual queda listo.
-- ---------------------------------------------------------------------
insert into public.app_settings (key, value)
values ('push_function_url', 'https://vvccxexegswnsmqwllyl.supabase.co/functions/v1/push-send')
on conflict (key) do update set value = excluded.value;

do $$
begin
  begin create extension if not exists pg_net; exception when others then raise notice 'pg_net no disponible: %', sqlerrm; end;
  begin create extension if not exists pg_cron; exception when others then raise notice 'pg_cron no disponible: %', sqlerrm; end;
end $$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('mtigo-push', 'mtigo-vencimientos');
    -- Reintenta cada minuto lo que no se pudo enviar al instante.
    perform cron.schedule('mtigo-push', '* * * * *', $job$
      select public._kick_push_now()
    $job$);
    -- Vence solicitudes automáticamente cada 5 minutos.
    perform cron.schedule('mtigo-vencimientos', '*/5 * * * *', $job$select public.expire_overdue_requests()$job$);
  end if;
end $$;
