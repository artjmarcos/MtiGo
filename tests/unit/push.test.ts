import { describe, it, expect } from 'vitest';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { runPush, signedJwt, fcmMessage, isBadToken, type PushJob } from '../../supabase/functions/push-send/push';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const sa = {
  project_id: 'mtigo-test', client_email: 'push@mtigo-test.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  token_uri: 'https://oauth.test/token',
};

const job = (over: Partial<PushJob> = {}): PushJob => ({
  notification_id: 'n1', user_id: 'u1', kind: 'nueva_solicitud', request_id: 'r1',
  title: '📍 A 500 m de ti · $500', body: '¿Hay fila en BancoEstado?', tokens: ['tok-ok'], ...over,
});

describe('JWT de la cuenta de servicio', () => {
  it('es RS256 válido con el alcance de Firebase Messaging', async () => {
    const jwt = await signedJwt(sa, 1_700_000_000);
    const [h, c, s] = jwt.split('.');
    const v = createVerify('RSA-SHA256'); v.update(`${h}.${c}`);
    expect(v.verify(publicKey, Buffer.from(s, 'base64url'))).toBe(true);
    const claims = JSON.parse(Buffer.from(c, 'base64url').toString());
    expect(claims).toMatchObject({ iss: sa.client_email, aud: sa.token_uri, scope: 'https://www.googleapis.com/auth/firebase.messaging', exp: 1_700_003_600 });
  });
});

describe('mensaje FCM', () => {
  it('abre la solicitud al tocar y usa el canal de MtiGo!', () => {
    const m = fcmMessage(job(), 'tok') as { message: Record<string, any> };
    expect(m.message.token).toBe('tok');
    expect(m.message.data.url).toBe('#/solicitud/r1');
    expect(m.message.android.notification.channel_id).toBe('mtigo_avisos');
    expect(m.message.notification.title).toBe('📍 A 500 m de ti · $500');
  });
  it('detecta tokens inválidos', () => {
    expect(isBadToken(404, '{"error":{"status":"NOT_FOUND","details":[{"errorCode":"UNREGISTERED"}]}}')).toBe(true);
    expect(isBadToken(503, 'unavailable')).toBe(false);
  });
});

describe('runPush', () => {
  function fakeServer(batches: PushJob[][], fcm: (token: string) => number) {
    const calls: { url: string; body: any }[] = [];
    const fetchMock = (async (url: string, init: RequestInit) => {
      const body = typeof init.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : init.body;
      calls.push({ url, body });
      if (url.endsWith('/rpc/claim_push_batch')) return new Response(JSON.stringify(batches.shift() ?? []));
      if (url.endsWith('/rpc/finish_push')) return new Response('');
      if (url === sa.token_uri) return new Response(JSON.stringify({ access_token: 'ya29.test' }));
      const status = fcm(body.message.token);
      return new Response(status === 200 ? '{"name":"x"}' : status === 404 ? '{"error":{"details":[{"errorCode":"UNREGISTERED"}]}}' : 'busy', { status });
    }) as unknown as typeof fetch;
    return { calls, fetchMock };
  }
  const env = (f: typeof fetch) => ({ supabaseUrl: 'https://db.test', serviceKey: 'svc', serviceAccount: sa, fetch: f });

  it('envía, limpia tokens viejos y deja reintentar los errores pasajeros', async () => {
    const { calls, fetchMock } = fakeServer([[
      job({ notification_id: 'ok', tokens: ['tok-ok', 'tok-viejo'] }),
      job({ notification_id: 'caido', tokens: ['tok-503'] }),
      job({ notification_id: 'solo-viejo', tokens: ['tok-viejo2'] }),
    ]], (t) => (t === 'tok-ok' ? 200 : t.startsWith('tok-viejo') ? 404 : 503));
    const r = await runPush(env(fetchMock));
    expect(r).toMatchObject({ sent: 2, failed: 1, badTokens: 2 });
    const finish = calls.find((c) => c.url.endsWith('/rpc/finish_push'))!.body;
    expect(finish.p_sent.sort()).toEqual(['ok', 'solo-viejo']);
    expect(finish.p_failed).toEqual(['caido']);
    expect(finish.p_bad_tokens.sort()).toEqual(['tok-viejo', 'tok-viejo2']);
    const send = calls.find((c) => c.url.includes('/messages:send'))!;
    expect(send.url).toBe('https://fcm.googleapis.com/v1/projects/mtigo-test/messages:send');
  });

  it('sin trabajo no pide token a Google', async () => {
    const { calls, fetchMock } = fakeServer([[]], () => 200);
    await runPush(env(fetchMock));
    expect(calls.some((c) => c.url === sa.token_uri)).toBe(false);
  });
});
