// Supabase Edge Function "push-send": envía las notificaciones pendientes al celular.
// La llama la base de datos (pg_net) al crearse una notificación, y pg_cron cada minuto como respaldo.
// Secretos necesarios en Supabase: FIREBASE_SERVICE_ACCOUNT (el JSON de la cuenta de servicio de Firebase).
import { runPush, type ServiceAccount } from './push.ts';

Deno.serve(async () => {
  const raw = Deno.env.get('FIREBASE_SERVICE_ACCOUNT');
  if (!raw) return new Response(JSON.stringify({ ok: false, error: 'FIREBASE_SERVICE_ACCOUNT no configurado' }), { status: 503 });
  try {
    const result = await runPush({
      supabaseUrl: Deno.env.get('SUPABASE_URL')!,
      serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      serviceAccount: JSON.parse(raw) as ServiceAccount,
    });
    return new Response(JSON.stringify({ ok: true, ...result }), { headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({ ok: false, error: 'error interno' }), { status: 500 });
  }
});
