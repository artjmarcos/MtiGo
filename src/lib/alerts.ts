// "Avisos cerca de ti": guarda la zona aproximada (redondeada a ~100 m en el
// servidor) cuando la persona usa la app, como hace Uber con los conductores.
// Nunca pide permiso por su cuenta: solo actualiza si el permiso ya fue dado.
import * as api from './api';
import { getCurrentPosition } from './geo';
import { state } from '../state';

const KEY = 'mtigo.alertZoneAt';
const EVERY_MS = 10 * 60 * 1000;

async function locationAlreadyAllowed(): Promise<boolean> {
  try {
    const p = await navigator.permissions?.query({ name: 'geolocation' as PermissionName });
    return p?.state === 'granted';
  } catch { return false; }
}

function lastUpdate(): number {
  try { return Number(localStorage.getItem(KEY) ?? 0); } catch { return 0; }
}
function remember(): void { try { localStorage.setItem(KEY, String(Date.now())); } catch { /* sin almacenamiento */ } }
export function forgetZoneTimestamp(): void { try { localStorage.removeItem(KEY); } catch { /* sin almacenamiento */ } }

/** Actualiza la zona en segundo plano (como máximo cada 10 minutos). */
export async function refreshAlertZone(force = false): Promise<boolean> {
  if (!state.session || !state.profile?.notify_new_requests) return false;
  if (!force && Date.now() - lastUpdate() < EVERY_MS) return false;
  if (!force && !(await locationAlreadyAllowed())) return false;
  try {
    const c = await getCurrentPosition(force ? 15000 : 8000);
    await api.updateAlertLocation(c.lat, c.lng);
    remember();
    return true;
  } catch {
    if (force) throw new Error('No pudimos obtener tu ubicación. Revisa que el GPS esté encendido y que MtiGo! tenga permiso.');
    return false;
  }
}

export const RADIUS_OPTIONS: [number, string][] = [
  [1000, '1 km'], [3000, '3 km'], [5000, '5 km'], [10000, '10 km'], [20000, '20 km'],
];
