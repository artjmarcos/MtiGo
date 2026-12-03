// Regreso desde la página de pago de Mercado Pago: verifica y vuelve a MtiGo!.
import { backToApp, handleReturn } from '../_shared/mp.ts';
import { mpEnv } from '../_shared/deno-env.ts';

Deno.serve(async (req) => {
  const env = mpEnv();
  let to: string;
  try { to = await handleReturn(env, new URL(req.url).searchParams); }
  catch (e) { console.error(e); to = backToApp(env, { t: 'pago', ok: '0' }); }
  return new Response(null, { status: 302, headers: { Location: to } });
});
