-- MtiGo! — Recompensas más bajas y solicitudes gratis (solidarias).
-- Ejecutar en Supabase > SQL Editor. Se puede repetir sin problema.
alter table public.requests drop constraint if exists requests_reward_clp_check;
alter table public.requests add constraint requests_reward_clp_check
  check (reward_clp = 0 or reward_clp between 50 and 50000);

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
  v_count int := 0;
  r record;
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

  -- Aviso interno a usuarios de la misma ciudad (máx. 200 en el piloto).
  for r in
    select p.id from public.profiles p
     where p.city_slug = p_city_slug and p.notify_new_requests and p.id <> uid
       and not public._is_blocked_between(uid, p.id)
     order by p.created_at desc limit 200
  loop
    perform public._notify(r.id, 'nueva_solicitud', v.id,
      'Nueva solicitud en ' || v_city_name, v.title);
    v_count := v_count + 1;
  end loop;

  return v;
end $$;
