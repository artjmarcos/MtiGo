// Abrir enlaces externos (links de pago) fuera de la app.
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';

export function safeHttpsHost(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password ? u.hostname : null;
  } catch { return null; }
}

export async function openExternal(url: string): Promise<void> {
  if (!safeHttpsHost(url)) return;
  if (Capacitor.isNativePlatform()) await Browser.open({ url });
  else window.open(url, '_blank', 'noopener,noreferrer');
}
