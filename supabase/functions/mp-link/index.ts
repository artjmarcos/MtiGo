// Devuelve el link para conectar la cuenta de Mercado Pago del colaborador.
import { MpError, startLink, userFromJwt } from '../_shared/mp.ts';
import { CORS, json, mpEnv } from '../_shared/deno-env.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const env = mpEnv();
  if (!env.clientId || !env.clientSecret) return json({ error: 'MP_NOT_CONFIGURED' }, 503);
  try {
    const uid = await userFromJwt(env, req.headers.get('Authorization'));
    const body = await req.json().catch(() => ({}));
    return json({ url: await startLink(env, uid, body.app !== false) });
  } catch (e) {
    if (e instanceof MpError) return json({ error: e.code }, e.status);
    console.error(e); return json({ error: 'SERVER' }, 500);
  }
});
