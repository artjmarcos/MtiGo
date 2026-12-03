// Mercado Pago vuelve aquí después de que el colaborador autoriza a MtiGo!.
import { backToApp, finishLink } from '../_shared/mp.ts';
import { mpEnv } from '../_shared/deno-env.ts';

Deno.serve(async (req) => {
  const env = mpEnv();
  const q = new URL(req.url).searchParams;
  let to: string;
  try { to = await finishLink(env, q.get('code'), q.get('state')); }
  catch (e) { console.error(e); to = backToApp(env, { t: 'mp', ok: '0' }); }
  return new Response(null, { status: 302, headers: { Location: to } });
});
