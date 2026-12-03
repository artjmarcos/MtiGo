// Lógica de Mercado Pago para MtiGo! (sin APIs de Deno, para probarla en Node).
// MtiGo! nunca retiene dinero: cada pago se crea con el token del colaborador
// (vinculado por OAuth) y Mercado Pago descuenta la comisión (marketplace_fee).

export interface MpEnv {
  supabaseUrl: string;
  serviceKey: string;
  clientId: string;
  clientSecret: string;
  mode: 'test' | 'live';
  feePercent: number;
  functionsBase: string;            // https://<ref>.supabase.co/functions/v1
  webUrl: string;                   // https://artjmarcos.github.io/MtiGo/
  fetch?: typeof fetch;
  now?: () => number;
  mpApi?: string;                   // para pruebas
  mpAuth?: string;                  // para pruebas
}

const API = (env: MpEnv) => env.mpApi ?? 'https://api.mercadopago.com';
const AUTH = (env: MpEnv) => env.mpAuth ?? 'https://auth.mercadopago.com';
const f = (env: MpEnv) => env.fetch ?? fetch;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class MpError extends Error {
  code: string;
  status: number;
  constructor(code: string, status = 400) { super(code); this.code = code; this.status = status; }
}

export async function rpc<T>(env: MpEnv, name: string, args: Record<string, unknown>): Promise<T> {
  const res = await f(env)(`${env.supabaseUrl}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: env.serviceKey, Authorization: `Bearer ${env.serviceKey}` },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  if (!res.ok) {
    const m = /MTIGO_([A-Z_]+)/.exec(text);
    throw new MpError(m ? m[1] : 'SERVER', m ? 400 : 500);
  }
  return (text ? JSON.parse(text) : null) as T;
}

/** Usuario dueño del JWT (sesión de la app). */
export async function userFromJwt(env: MpEnv, authHeader: string | null): Promise<string> {
  const jwt = authHeader?.replace(/^Bearer\s+/i, '');
  if (!jwt) throw new MpError('AUTH_REQUIRED', 401);
  const res = await f(env)(`${env.supabaseUrl}/auth/v1/user`, { headers: { apikey: env.serviceKey, Authorization: `Bearer ${jwt}` } });
  if (!res.ok) throw new MpError('AUTH_REQUIRED', 401);
  const u = await res.json();
  if (!u?.id) throw new MpError('AUTH_REQUIRED', 401);
  return u.id as string;
}

const redirectUri = (env: MpEnv) => `${env.functionsBase}/mp-oauth`;

/** 1) Link para que el colaborador autorice a MtiGo! en Mercado Pago. */
export async function startLink(env: MpEnv, userId: string, fromApp = true): Promise<string> {
  const rows = await rpc<Record<string, string>[] | string>(env, 'mp_new_state', { p_user: userId, p_app: fromApp });
  const state = typeof rows === 'string' ? rows : Object.values((rows as Record<string, string>[])[0] ?? {})[0];
  const q = new URLSearchParams({ client_id: env.clientId, response_type: 'code', platform_id: 'mp', state, redirect_uri: redirectUri(env) });
  return `${AUTH(env)}/authorization?${q}`;
}

/** Página de regreso a la app (GitHub Pages abre la app o la versión web). */
export function backToApp(env: MpEnv, params: Record<string, string>): string {
  return `${env.webUrl}volver.html?${new URLSearchParams(params)}`;
}

/** 2) Mercado Pago vuelve con ?code&state: se guardan los tokens del colaborador. */
export async function finishLink(env: MpEnv, code: string | null, state: string | null): Promise<string> {
  if (!code || !state || !UUID.test(state)) return backToApp(env, { t: 'mp', ok: '0' });
  const rows = await rpc<{ user_id: string; from_app: boolean }[]>(env, 'mp_consume_state', { p_state: state });
  const userId = rows?.[0]?.user_id;
  if (!userId) return backToApp(env, { t: 'mp', ok: '0', e: 'expirado' });
  const app = rows[0].from_app ? '1' : '0';
  const res = await f(env)(`${API(env)}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: env.clientId, client_secret: env.clientSecret, code, grant_type: 'authorization_code',
      redirect_uri: redirectUri(env), test_token: env.mode === 'test',
    }),
  });
  if (!res.ok) return backToApp(env, { t: 'mp', ok: '0', app, e: 'token' });
  const tok = await res.json();
  if (!tok?.access_token || !tok?.user_id) return backToApp(env, { t: 'mp', ok: '0', app, e: 'token' });
  await rpc(env, 'mp_save_account', {
    p_user: userId, p_mp_user: Number(tok.user_id), p_access: tok.access_token, p_refresh: tok.refresh_token ?? null,
    p_live: !!tok.live_mode, p_expires_in: tok.expires_in ?? null,
  });
  return backToApp(env, { t: 'mp', ok: '1', app });
}

async function refreshIfNeeded(env: MpEnv, userId: string, mpUser: number, token: string, refresh: string | null, expires: string | null): Promise<string> {
  const now = env.now?.() ?? Date.now();
  if (!refresh || !expires || new Date(expires).getTime() - now > 7 * 86400_000) return token;
  const res = await f(env)(`${API(env)}/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: env.clientId, client_secret: env.clientSecret, grant_type: 'refresh_token', refresh_token: refresh }),
  });
  if (!res.ok) return token;
  const t = await res.json();
  if (!t?.access_token) return token;
  await rpc(env, 'mp_save_account', { p_user: userId, p_mp_user: mpUser, p_access: t.access_token, p_refresh: t.refresh_token ?? refresh, p_live: !!t.live_mode, p_expires_in: t.expires_in ?? null });
  return t.access_token;
}

interface Prepared { payment_id: string; title: string; amount_clp: number; fee_clp: number; seller_token: string; seller_refresh: string | null; seller_expires: string | null; seller_user: string; live_mode: boolean }

/** 3) "Aprobar y pagar": crea la preferencia de Checkout Pro a nombre del colaborador. */
export async function createCheckout(env: MpEnv, userId: string, requestId: string, app: boolean): Promise<{ url: string; payment_id: string }> {
  if (!UUID.test(requestId)) throw new MpError('NOT_FOUND', 404);
  const [p] = await rpc<Prepared[]>(env, 'mp_prepare_payment', { p_request_id: requestId, p_requester: userId, p_fee_percent: env.feePercent });
  if (!p) throw new MpError('NOT_FOUND', 404);
  const collector = await rpc<number>(env, 'mp_payment_collector', { p_payment_id: p.payment_id });
  const token = await refreshIfNeeded(env, p.seller_user, Number(collector), p.seller_token, p.seller_refresh, p.seller_expires);
  const back = `${env.functionsBase}/mp-return?${new URLSearchParams({ r: requestId, app: app ? '1' : '0' })}`;
  const now = env.now?.() ?? Date.now();
  const body = {
    items: [{ id: requestId, title: `MtiGo!: ${p.title}`.slice(0, 250), quantity: 1, unit_price: p.amount_clp, currency_id: 'CLP' }],
    marketplace_fee: p.fee_clp,
    external_reference: p.payment_id,
    notification_url: `${env.functionsBase}/mp-webhook`,
    back_urls: { success: back, failure: back, pending: back },
    auto_return: 'approved',
    binary_mode: true,
    statement_descriptor: 'MTIGO',
    expires: true,
    expiration_date_to: new Date(now + 30 * 60_000).toISOString(),
    metadata: { request_id: requestId },
  };
  const res = await f(env)(`${API(env)}/checkout/preferences`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-Idempotency-Key': p.payment_id },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new MpError('MP_UNAVAILABLE', 502);
  const pref = await res.json();
  await rpc(env, 'mp_set_preference', { p_payment_id: p.payment_id, p_preference: String(pref.id ?? '') });
  const url = env.mode === 'test' ? (pref.sandbox_init_point ?? pref.init_point) : pref.init_point;
  if (!url) throw new MpError('MP_UNAVAILABLE', 502);
  return { url, payment_id: p.payment_id };
}

/** 4) Verifica un pago contra la API de Mercado Pago y, si está aprobado, aprueba la solicitud. */
export async function verifyPayment(env: MpEnv, mpPaymentId: string, sellerToken: string): Promise<string> {
  if (!/^\d{1,20}$/.test(mpPaymentId)) return 'invalido';
  const res = await f(env)(`${API(env)}/v1/payments/${mpPaymentId}`, { headers: { Authorization: `Bearer ${sellerToken}` } });
  if (res.status === 404) return 'no_encontrado';
  if (!res.ok) throw new MpError('MP_UNAVAILABLE', 502);
  const pay = await res.json();
  if (pay.status !== 'approved' || pay.currency_id !== 'CLP' || !UUID.test(String(pay.external_reference ?? ''))) return String(pay.status ?? 'desconocido');
  const r = await rpc<string>(env, 'mp_mark_paid', {
    p_payment_id: pay.external_reference, p_mp_payment_id: String(pay.id),
    p_amount: Math.round(Number(pay.transaction_amount)), p_collector: Number(pay.collector_id),
  });
  return typeof r === 'string' ? r : String(Object.values((r as unknown as Record<string, string>[])[0] ?? {})[0]);
}

async function tokenFor(env: MpEnv, mpUser: number): Promise<string | null> {
  const rows = await rpc<{ access_token: string }[]>(env, 'mp_account_token', { p_mp_user: mpUser });
  return rows?.[0]?.access_token ?? null;
}

/** Aviso (webhook) de Mercado Pago: {type:'payment', data:{id}, user_id}. */
export async function handleWebhook(env: MpEnv, query: URLSearchParams, body: Record<string, unknown> | null): Promise<string> {
  const type = String(body?.type ?? query.get('type') ?? query.get('topic') ?? '');
  if (type !== 'payment') return 'ignorado';
  const id = String((body?.data as { id?: unknown } | undefined)?.id ?? query.get('data.id') ?? query.get('id') ?? '');
  const mpUser = Number(body?.user_id ?? 0);
  if (!id || !mpUser) return 'ignorado';
  const token = await tokenFor(env, mpUser);
  if (!token) return 'sin_cuenta';
  return verifyPayment(env, id, token);
}

/** Regreso desde Checkout Pro (back_urls): verifica el pago y vuelve a la app. */
export async function handleReturn(env: MpEnv, query: URLSearchParams): Promise<string> {
  const requestId = query.get('r') ?? '';
  const app = query.get('app') === '1';
  const ref = query.get('external_reference') ?? '';
  const payId = query.get('payment_id') ?? query.get('collection_id') ?? '';
  let result = 'pendiente';
  if (UUID.test(ref) && /^\d+$/.test(payId)) {
    try {
      const collector = await rpc<number>(env, 'mp_payment_collector', { p_payment_id: ref });
      const token = collector ? await tokenFor(env, Number(collector)) : null;
      if (token) result = await verifyPayment(env, payId, token);
    } catch { result = 'pendiente'; }
  }
  const status = query.get('status') ?? query.get('collection_status') ?? '';
  return backToApp(env, {
    t: 'pago', r: UUID.test(requestId) ? requestId : '', app: app ? '1' : '0',
    ok: result === 'pagado' || result === 'ya_pagado' || status === 'approved' ? '1' : '0',
  });
}
