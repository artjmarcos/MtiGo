// Configuración común de las funciones de Mercado Pago (Deno).
import type { MpEnv } from './mp.ts';

export function mpEnv(): MpEnv {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  return {
    supabaseUrl,
    serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    clientId: (Deno.env.get('MP_CLIENT_ID') ?? '').trim(),
    clientSecret: (Deno.env.get('MP_CLIENT_SECRET') ?? '').trim(),
    mode: Deno.env.get('MP_MODE') === 'live' ? 'live' : 'test',
    feePercent: Number(Deno.env.get('MP_FEE_PERCENT') ?? '10'),
    functionsBase: `${supabaseUrl}/functions/v1`,
    webUrl: Deno.env.get('MTIGO_WEB_URL') ?? 'https://artjmarcos.github.io/MtiGo/',
  };
}

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
