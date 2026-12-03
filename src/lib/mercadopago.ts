// "Aprobar y pagar" con Mercado Pago (cliente). MtiGo! nunca toca el dinero:
// el pago va directo a la cuenta del colaborador y Mercado Pago descuenta la comisión.
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { sb } from '../supabase';
import { config } from '../config';
import { go } from './router';
import { toast } from './ui';

export const mpAvailable = (): boolean => config.mpEnabled;

async function invoke<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await sb().functions.invoke(name, { body });
  if (error) {
    let code = 'MP_UNAVAILABLE';
    try {
      const ctx = (error as { context?: Response }).context;
      const j = ctx ? await ctx.json() : null;
      if (j?.error) code = String(j.error);
    } catch { /* respuesta sin JSON */ }
    throw new Error(`MTIGO_${code}`);
  }
  return data as T;
}

async function openUrl(url: string): Promise<void> {
  if (!/^https:\/\//.test(url) && !/^http:\/\/127\.0\.0\.1[:/]/.test(url)) throw new Error('MTIGO_MP_UNAVAILABLE');
  if (Capacitor.isNativePlatform()) await Browser.open({ url });
  else location.href = url;
}

export async function mpStatus(): Promise<{ connected: boolean; live_mode: boolean }> {
  const { data, error } = await sb().rpc('my_mp_status');
  if (error) throw error;
  const row = (data as { connected: boolean; live_mode: boolean }[])[0];
  return row ?? { connected: false, live_mode: false };
}

export async function connectMp(): Promise<void> {
  const { url } = await invoke<{ url: string }>('mp-link', { app: Capacitor.isNativePlatform() });
  await openUrl(url);
}

export async function disconnectMp(): Promise<void> {
  const { error } = await sb().rpc('disconnect_mp');
  if (error) throw error;
}

export async function canPayWithMp(requestId: string): Promise<boolean> {
  if (!mpAvailable()) return false;
  const { data, error } = await sb().rpc('can_pay_with_mp', { p_request_id: requestId });
  if (error) return false;
  return data === true;
}

export async function payWithMp(requestId: string): Promise<void> {
  const { url } = await invoke<{ url: string }>('mp-checkout', { request_id: requestId, app: Capacitor.isNativePlatform() });
  await openUrl(url);
}

/** Regreso a la app (io.artjmarcos.mtigo://pago… o ://mp…). Devuelve true si lo manejó. */
export function handleMpReturn(url: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'io.artjmarcos.mtigo:') return false;
  const host = u.hostname || u.pathname.replace(/^\/\//, '').split(/[/?]/)[0];
  const ok = u.searchParams.get('ok') === '1';
  if (host === 'pago') {
    void Browser.close().catch(() => undefined);
    const r = u.searchParams.get('r') ?? '';
    if (/^[0-9a-f-]{36}$/i.test(r)) go(`/solicitud/${r}`);
    toast(ok ? '🎉 ¡Pago realizado! La solicitud quedó aprobada.' : 'El pago no se completó. No se cobró nada.', ok ? 'ok' : 'error');
    return true;
  }
  if (host === 'mp') {
    void Browser.close().catch(() => undefined);
    go('/perfil');
    toast(ok ? '✅ ¡Mercado Pago conectado!' : 'No se pudo conectar Mercado Pago. Inténtalo otra vez.', ok ? 'ok' : 'error');
    return true;
  }
  return false;
}
