// Mercado Pago simulado + Edge Functions de MtiGo! (mp-*) para las pruebas E2E.
// Usa el MISMO código de las funciones (supabase/functions/_shared/mp.ts).
import { createCheckout, finishLink, handleReturn, handleWebhook, startLink, userFromJwt, MpError } from '../../supabase/functions/_shared/mp.ts';

export function installFakeMercadoPago(stack, { serviceKey, webUrl }) {
  const base = `${stack.url}/functions/v1`;
  const SELLER_TOKEN = 'TEST-token-colaborador';
  const SELLER_ID = 5551;
  const prefs = new Map();
  const payments = new Map();
  const log = { preferences: [], webhooks: [] };
  let seq = 1;
  const env = {
    supabaseUrl: stack.url, serviceKey, clientId: 'APP-E2E', clientSecret: 'SECRET-E2E', mode: 'test', feePercent: 10,
    functionsBase: base, webUrl, mpApi: `${base}/__mp/api`, mpAuth: `${base}/__mp/auth`,
  };
  const readBody = (req) => new Promise((r) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => r(d)); });
  const json = (res, status, data) => { res.writeHead(status, { ...stack.cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  const redirect = (res, to) => { res.writeHead(302, { Location: to }); res.end(); };

  stack.setFunctions(async (req, res, url) => {
    const p = url.pathname.replace('/functions/v1', '');
    // ---------- Mercado Pago simulado ----------
    if (p === '/__mp/auth/authorization') {
      const to = new URL(url.searchParams.get('redirect_uri'));
      to.searchParams.set('code', 'TG-e2e-code');
      to.searchParams.set('state', url.searchParams.get('state'));
      return redirect(res, to.toString());
    }
    if (p === '/__mp/api/oauth/token') {
      const b = JSON.parse(await readBody(req));
      if (b.client_secret !== 'SECRET-E2E' || b.code !== 'TG-e2e-code' || b.test_token !== true) return json(res, 400, { message: 'invalid_grant' });
      return json(res, 200, { access_token: SELLER_TOKEN, refresh_token: 'TG-refresh', user_id: SELLER_ID, live_mode: false, expires_in: 15552000 });
    }
    if (p === '/__mp/api/checkout/preferences') {
      if (req.headers.authorization !== `Bearer ${SELLER_TOKEN}`) return json(res, 401, { message: 'unauthorized' });
      const b = JSON.parse(await readBody(req));
      const id = `pref-${seq++}`;
      prefs.set(id, b); log.preferences.push(b);
      const point = `${base}/__mp/checkout?pref=${id}`;
      return json(res, 201, { id, init_point: point, sandbox_init_point: point });
    }
    if (p === '/__mp/checkout') {
      // El comprador paga en Mercado Pago (simulado) y vuelve por back_urls.success.
      const pref = prefs.get(url.searchParams.get('pref'));
      if (!pref) return json(res, 404, {});
      const id = 900000 + seq++;
      payments.set(String(id), { id, status: 'approved', currency_id: 'CLP', transaction_amount: pref.items[0].unit_price, collector_id: SELLER_ID, external_reference: pref.external_reference, marketplace_fee: pref.marketplace_fee });
      const back = new URL(pref.back_urls.success);
      back.searchParams.set('payment_id', String(id));
      back.searchParams.set('status', 'approved');
      back.searchParams.set('external_reference', pref.external_reference);
      return redirect(res, back.toString());
    }
    const pay = /^\/__mp\/api\/v1\/payments\/(\d+)$/.exec(p);
    if (pay) {
      if (req.headers.authorization !== `Bearer ${SELLER_TOKEN}`) return json(res, 401, {});
      const found = payments.get(pay[1]);
      return found ? json(res, 200, found) : json(res, 404, {});
    }
    // ---------- Funciones de MtiGo! ----------
    try {
      if (p === '/mp-link') {
        const uid = await userFromJwt(env, req.headers.authorization);
        const b = JSON.parse((await readBody(req)) || '{}');
        return json(res, 200, { url: await startLink(env, uid, b.app !== false) });
      }
      if (p === '/mp-checkout') {
        const uid = await userFromJwt(env, req.headers.authorization);
        const b = JSON.parse((await readBody(req)) || '{}');
        return json(res, 200, await createCheckout(env, uid, String(b.request_id ?? ''), b.app === true));
      }
      if (p === '/mp-oauth') return redirect(res, await finishLink(env, url.searchParams.get('code'), url.searchParams.get('state')));
      if (p === '/mp-return') return redirect(res, await handleReturn(env, url.searchParams));
      if (p === '/mp-webhook') {
        const b = JSON.parse((await readBody(req)) || 'null');
        const r = await handleWebhook(env, url.searchParams, b);
        log.webhooks.push(r);
        return json(res, 200, { ok: true, r });
      }
    } catch (e) {
      if (e instanceof MpError) return json(res, e.status, { error: e.code });
      throw e;
    }
    return json(res, 404, { message: 'función desconocida' });
  });
  return { log, payments, SELLER_ID };
}
