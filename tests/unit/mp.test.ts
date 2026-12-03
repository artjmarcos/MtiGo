import { describe, it, expect } from 'vitest';
import { startLink, finishLink, createCheckout, handleWebhook, handleReturn, verifyPayment, type MpEnv } from '../../supabase/functions/_shared/mp';

const PAY_ROW = '11111111-2222-4333-8444-555555555555';
const REQ = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const STATE = '99999999-8888-4777-8666-555555555555';

function fakeEnv(mp: { payment?: Record<string, unknown> } = {}) {
  const calls: { url: string; body: any; headers: any }[] = [];
  const rpcResults: Record<string, unknown> = {
    mp_new_state: STATE,
    mp_consume_state: [{ user_id: 'user-benja', from_app: true }],
    mp_save_account: null,
    mp_prepare_payment: [{ payment_id: PAY_ROW, title: '¿Hay fila?', amount_clp: 1000, fee_clp: 100, seller_token: 'TEST-seller', seller_refresh: 'TG-r', seller_expires: '2099-01-01T00:00:00Z', seller_user: 'user-benja', live_mode: false }],
    mp_payment_collector: 5551,
    mp_set_preference: null,
    mp_account_token: [{ user_id: 'user-benja', access_token: 'TEST-seller' }],
    mp_mark_paid: 'pagado',
  };
  const fetchMock = (async (url: string, init: RequestInit = {}) => {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    calls.push({ url, body, headers: init.headers });
    const m = /\/rest\/v1\/rpc\/(\w+)$/.exec(url);
    if (m) return new Response(JSON.stringify(rpcResults[m[1]] ?? null));
    if (url.endsWith('/oauth/token')) return new Response(JSON.stringify({ access_token: 'TEST-seller', refresh_token: 'TG-r', user_id: 5551, live_mode: false, expires_in: 15552000 }));
    if (url.endsWith('/checkout/preferences')) return new Response(JSON.stringify({ id: 'pref-1', init_point: 'https://www.mercadopago.cl/checkout/v1/redirect?pref_id=pref-1', sandbox_init_point: 'https://sandbox.mercadopago.cl/checkout/v1/redirect?pref_id=pref-1' }));
    if (/\/v1\/payments\/\d+$/.test(url)) return new Response(JSON.stringify(mp.payment ?? { id: 777, status: 'approved', currency_id: 'CLP', transaction_amount: 1000, collector_id: 5551, external_reference: PAY_ROW }));
    if (url.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: 'user-ana' }));
    return new Response('?', { status: 404 });
  }) as unknown as typeof fetch;
  const env: MpEnv = {
    supabaseUrl: 'https://db.test', serviceKey: 'svc', clientId: 'APPID', clientSecret: 'SECRET', mode: 'test', feePercent: 10,
    functionsBase: 'https://db.test/functions/v1', webUrl: 'https://artjmarcos.github.io/MtiGo/', fetch: fetchMock,
  };
  return { env, calls };
}

describe('Mercado Pago: conectar cuenta (OAuth)', () => {
  it('arma el link de autorización con state y redirect fijo', async () => {
    const { env } = fakeEnv();
    const url = new URL(await startLink(env, 'user-benja'));
    expect(url.origin).toBe('https://auth.mercadopago.com');
    expect(url.searchParams.get('client_id')).toBe('APPID');
    expect(url.searchParams.get('state')).toBe(STATE);
    expect(url.searchParams.get('redirect_uri')).toBe('https://db.test/functions/v1/mp-oauth');
  });
  it('canjea el code y guarda los tokens del colaborador (modo prueba)', async () => {
    const { env, calls } = fakeEnv();
    const to = await finishLink(env, 'TG-code', STATE);
    expect(to).toBe('https://artjmarcos.github.io/MtiGo/volver.html?t=mp&ok=1&app=1');
    const tok = calls.find((c) => c.url.endsWith('/oauth/token'))!;
    expect(tok.body).toMatchObject({ client_id: 'APPID', client_secret: 'SECRET', code: 'TG-code', grant_type: 'authorization_code', test_token: true });
    const save = calls.find((c) => c.url.endsWith('/rpc/mp_save_account'))!;
    expect(save.body).toMatchObject({ p_user: 'user-benja', p_mp_user: 5551, p_access: 'TEST-seller' });
  });
  it('rechaza un state inválido sin llamar a Mercado Pago', async () => {
    const { env, calls } = fakeEnv();
    expect(await finishLink(env, 'TG-code', 'no-es-uuid')).toContain('ok=0');
    expect(calls.length).toBe(0);
  });
});

describe('Mercado Pago: aprobar y pagar', () => {
  it('crea la preferencia con el token del colaborador y la comisión de MtiGo!', async () => {
    const { env, calls } = fakeEnv();
    const out = await createCheckout(env, 'user-ana', REQ, true);
    expect(out.url).toContain('sandbox.mercadopago.cl');
    const pref = calls.find((c) => c.url.endsWith('/checkout/preferences'))!;
    expect(pref.headers.Authorization).toBe('Bearer TEST-seller');
    expect(pref.body.marketplace_fee).toBe(100);
    expect(pref.body.items[0]).toMatchObject({ unit_price: 1000, currency_id: 'CLP', quantity: 1 });
    expect(pref.body.external_reference).toBe(PAY_ROW);
    expect(pref.body.binary_mode).toBe(true);
    expect(pref.body.notification_url).toBe('https://db.test/functions/v1/mp-webhook');
    expect(pref.body.back_urls.success).toBe(`https://db.test/functions/v1/mp-return?r=${REQ}&app=1`);
  });
  it('el aviso (webhook) se verifica contra la API antes de aprobar', async () => {
    const { env, calls } = fakeEnv();
    const r = await handleWebhook(env, new URLSearchParams(), { type: 'payment', data: { id: '777' }, user_id: 5551 });
    expect(r).toBe('pagado');
    const mark = calls.find((c) => c.url.endsWith('/rpc/mp_mark_paid'))!;
    expect(mark.body).toEqual({ p_payment_id: PAY_ROW, p_mp_payment_id: '777', p_amount: 1000, p_collector: 5551 });
  });
  it('no aprueba pagos rechazados ni en otra moneda', async () => {
    for (const payment of [
      { id: 1, status: 'rejected', currency_id: 'CLP', transaction_amount: 1000, collector_id: 5551, external_reference: PAY_ROW },
      { id: 2, status: 'approved', currency_id: 'USD', transaction_amount: 1000, collector_id: 5551, external_reference: PAY_ROW },
    ]) {
      const { env, calls } = fakeEnv({ payment });
      await verifyPayment(env, String(payment.id), 'TEST-seller');
      expect(calls.some((c) => c.url.endsWith('/rpc/mp_mark_paid'))).toBe(false);
    }
  });
  it('ignora avisos que no son de pagos o sin vendedor', async () => {
    const { env, calls } = fakeEnv();
    expect(await handleWebhook(env, new URLSearchParams({ type: 'merchant_order' }), null)).toBe('ignorado');
    expect(await handleWebhook(env, new URLSearchParams(), { type: 'payment', data: { id: '1' } })).toBe('ignorado');
    expect(calls.length).toBe(0);
  });
  it('al volver de Mercado Pago verifica y regresa a la app', async () => {
    const { env } = fakeEnv();
    const to = await handleReturn(env, new URLSearchParams({ r: REQ, app: '1', external_reference: PAY_ROW, payment_id: '777', status: 'approved' }));
    expect(to).toBe(`https://artjmarcos.github.io/MtiGo/volver.html?t=pago&r=${REQ}&app=1&ok=1`);
  });
});
