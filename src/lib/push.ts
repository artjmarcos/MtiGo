// Notificaciones push en Android (Firebase Cloud Messaging vía Capacitor).
// Solo funciona en la app instalada y si la compilación incluyó Firebase
// (config.pushEnabled). En la web todo sigue funcionando con los avisos internos.
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import * as api from './api';
import { config } from '../config';
import { go } from './router';
import { toast } from './ui';

const TOKEN_KEY = 'mtigo.pushToken';
let listening = false;

export function pushAvailable(): boolean {
  return config.pushEnabled && Capacitor.isNativePlatform();
}

function savedToken(): string | null { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } }

/** Escucha eventos de push. Llamar una vez al iniciar la app. */
export async function initPush(onReceived: () => void): Promise<void> {
  if (!pushAvailable() || listening) return;
  listening = true;
  await PushNotifications.createChannel({
    id: 'mtigo_avisos', name: 'Avisos de MtiGo!', description: 'Solicitudes cerca de ti y novedades de tus solicitudes',
    importance: 4, visibility: 1, lights: true, lightColor: '#4CAF50', vibration: true,
  }).catch(() => undefined);
  await PushNotifications.addListener('registration', ({ value }) => {
    try { localStorage.setItem(TOKEN_KEY, value); } catch { /* sin almacenamiento */ }
    void api.registerPushToken(value, Capacitor.getPlatform()).catch(() => undefined);
  });
  await PushNotifications.addListener('registrationError', () => {
    toast('No se pudieron activar las notificaciones en este celular.', 'error');
  });
  // Con la app abierta: aviso dentro de la app.
  await PushNotifications.addListener('pushNotificationReceived', (n) => {
    onReceived();
    if (n.title) toast(`🔔 ${n.title}`, 'info');
  });
  // Al tocar la notificación: abrir la solicitud.
  await PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => {
    const url = String(notification.data?.url ?? '');
    if (/^#\/(solicitud\/[0-9a-f-]{36}|avisos)$/.test(url)) go(url.slice(1));
  });
  // Si ya había permiso, renovar el registro (el token puede cambiar).
  const perm = await PushNotifications.checkPermissions().catch(() => null);
  if (perm?.receive === 'granted') await PushNotifications.register().catch(() => undefined);
}

/** Pide permiso y registra este celular. Devuelve true si quedó activo. */
export async function enablePush(): Promise<boolean> {
  if (!pushAvailable()) return false;
  let perm = await PushNotifications.checkPermissions();
  if (perm.receive !== 'granted') perm = await PushNotifications.requestPermissions();
  if (perm.receive !== 'granted') return false;
  await PushNotifications.register();
  return true;
}

export async function pushPermission(): Promise<'granted' | 'denied' | 'prompt' | 'unavailable'> {
  if (!pushAvailable()) return 'unavailable';
  const p = await PushNotifications.checkPermissions().catch(() => null);
  if (!p) return 'unavailable';
  return p.receive === 'granted' ? 'granted' : p.receive === 'denied' ? 'denied' : 'prompt';
}

/** Al cerrar sesión: este celular deja de recibir avisos de esa cuenta. */
export async function forgetThisDevice(): Promise<void> {
  const tok = savedToken();
  if (tok) await api.unregisterPushToken(tok).catch(() => undefined);
}
