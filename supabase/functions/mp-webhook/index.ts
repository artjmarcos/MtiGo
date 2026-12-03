// Avisos de Mercado Pago. Nunca confía en el contenido del aviso: vuelve a
// consultar el pago en la API de Mercado Pago antes de aprobar nada.
import { MpError, handleWebhook } from '../_shared/mp.ts';
import { mpEnv } from '../_shared/deno-env.ts';

Deno.serve(async (req) => {
  const env = mpEnv();
  const q = new URL(req.url).searchParams;
  const body = req.method === 'POST' ? await req.json().catch(() => null) : null;
  try {
    const r = await handleWebhook(env, q, body);
    return new Response(JSON.stringify({ ok: true, r }), { headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    // 5xx => Mercado Pago reintenta más tarde.
    console.error(e);
    return new Response('retry', { status: e instanceof MpError && e.status < 500 ? 200 : 500 });
  }
});
