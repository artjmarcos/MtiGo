// Configuración pública de compilación (archivo .env). La "anon key" de
// Supabase es pública por diseño: la seguridad la dan RLS y las funciones
// del servidor. NUNCA poner aquí la service_role key.
export const config = {
  supabaseUrl: (import.meta.env.VITE_SUPABASE_URL ?? '').trim(),
  supabaseAnonKey: (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim(),
  /** URL pública de la versión web (GitHub Pages): recuperación de contraseña y enlaces legales. */
  publicWebUrl: (import.meta.env.VITE_PUBLIC_WEB_URL ?? '').trim(),
  supportEmail: (import.meta.env.VITE_SUPPORT_EMAIL ?? '').trim(),
  /** Proveedores de ingreso social ya configurados en Supabase, ej: "google,facebook". */
  authProviders: (import.meta.env.VITE_AUTH_PROVIDERS ?? '').split(',').map((p) => p.trim().toLowerCase()).filter(Boolean),
  /** Notificaciones push (Firebase). Solo se activa si la compilación incluyó google-services.json. */
  pushEnabled: (import.meta.env.VITE_PUSH_ENABLED ?? '').trim() === 'true',
  /** "Aprobar y pagar" con Mercado Pago. Se activa en la compilación cuando están las credenciales. */
  mpEnabled: (import.meta.env.VITE_MP_ENABLED ?? '').trim() === 'true',
  /** Modo de Mercado Pago que se muestra al usuario ('test' muestra el aviso de prueba). */
  mpMode: (import.meta.env.VITE_MP_MODE ?? 'test').trim() === 'live' ? 'live' : 'test',
  defaultCity: 'villarrica',
  defaultCenter: { lat: -39.2826, lng: -72.2272 },
  appVersion: __APP_VERSION__,
};

export function isConfigured(): boolean {
  // HTTPS obligatorio; http solo para un servidor local de desarrollo/pruebas.
  const urlOk = /^https:\/\/.+/.test(config.supabaseUrl) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(config.supabaseUrl);
  return urlOk && config.supabaseAnonKey.length > 20;
}
