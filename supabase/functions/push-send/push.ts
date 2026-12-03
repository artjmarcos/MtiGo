// Lógica del envío push (sin APIs propias de Deno, para poder probarla en Node).
// Lee la cola de notificaciones de Supabase y la envía con Firebase Cloud
// Messaging (FCM HTTP v1). Nunca recibe datos del exterior: solo procesa lo
// que el servidor ya dejó en la cola, así que llamarla de más no hace daño.

export interface ServiceAccount { project_id: string; client_email: string; private_key: string; token_uri?: string }
export interface PushJob { notification_id: string; user_id: string; kind: string; request_id: string | null; title: string; body: string; tokens: string[] }
export interface Env { supabaseUrl: string; serviceKey: string; serviceAccount: ServiceAccount; fcmBase?: string; fetch?: typeof fetch; now?: () => number }

const b64url = (data: ArrayBuffer | Uint8Array | string): string => {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  let s = ''; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

function pemToDer(pem: string): ArrayBuffer {
  const body = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

/** JWT firmado (RS256) para pedir un token de acceso de Google. */
export async function signedJwt(sa: ServiceAccount, nowSec: number): Promise<string> {
  const header = { alg: 'RS256', typ: 'JWT' };
  const claims = {
    iss: sa.client_email, sub: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: sa.token_uri ?? 'https://oauth2.googleapis.com/token',
    iat: nowSec, exp: nowSec + 3600,
  };
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${b64url(sig)}`;
}

async function accessToken(env: Env): Promise<string> {
  const f = env.fetch ?? fetch;
  const jwt = await signedJwt(env.serviceAccount, Math.floor((env.now?.() ?? Date.now()) / 1000));
  const res = await f(env.serviceAccount.token_uri ?? 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${jwt}`,
  });
  if (!res.ok) throw new Error(`Google OAuth ${res.status}: ${await res.text()}`);
  return (await res.json()).access_token as string;
}

async function rpc<T>(env: Env, name: string, args: Record<string, unknown>): Promise<T> {
  const f = env.fetch ?? fetch;
  const res = await f(`${env.supabaseUrl}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: env.serviceKey, Authorization: `Bearer ${env.serviceKey}` },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`Supabase ${name} ${res.status}: ${await res.text()}`);
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

/** Mensaje FCM para una notificación de MtiGo! */
export function fcmMessage(job: PushJob, token: string): Record<string, unknown> {
  const url = job.request_id ? `#/solicitud/${job.request_id}` : '#/avisos';
  return {
    message: {
      token,
      notification: { title: job.title.slice(0, 120), body: job.body.slice(0, 240) },
      data: { url, kind: job.kind, request_id: job.request_id ?? '', notification_id: job.notification_id },
      android: {
        priority: 'high',
        ttl: '3600s',
        notification: { channel_id: 'mtigo_avisos', icon: 'ic_stat_mtigo', color: '#4CAF50', tag: job.notification_id },
      },
    },
  };
}

/** Token que ya no sirve (app desinstalada, sesión vieja...). */
export function isBadToken(status: number, body: string): boolean {
  return status === 404 || /UNREGISTERED|registration-token-not-registered|INVALID_ARGUMENT.*token|not a valid FCM registration token/i.test(body)
    || (status === 400 && /token/i.test(body));
}

export interface RunResult { sent: number; failed: number; badTokens: number; batches: number }

/** Procesa la cola hasta vaciarla (máximo 10 lotes por llamada). */
export async function runPush(env: Env): Promise<RunResult> {
  const f = env.fetch ?? fetch;
  const out: RunResult = { sent: 0, failed: 0, badTokens: 0, batches: 0 };
  let token: string | null = null;
  const base = env.fcmBase ?? 'https://fcm.googleapis.com';
  for (let i = 0; i < 10; i++) {
    const jobs = await rpc<PushJob[]>(env, 'claim_push_batch', { p_limit: 100 });
    if (!jobs?.length) break;
    out.batches++;
    token ??= await accessToken(env);
    const sent: string[] = []; const failed: string[] = []; const bad: string[] = [];
    await Promise.all(jobs.map(async (job) => {
      let ok = false; let transient = false;
      for (const t of job.tokens) {
        try {
          const res = await f(`${base}/v1/projects/${env.serviceAccount.project_id}/messages:send`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify(fcmMessage(job, t)),
          });
          if (res.ok) { ok = true; continue; }
          const body = await res.text();
          if (isBadToken(res.status, body)) bad.push(t); else transient = true;
        } catch { transient = true; }
      }
      // Llegó a algún celular, o todos sus tokens eran inválidos: listo. Si fue un error pasajero, se reintenta.
      if (ok || !transient) sent.push(job.notification_id); else failed.push(job.notification_id);
    }));
    out.sent += sent.length; out.failed += failed.length; out.badTokens += bad.length;
    await rpc(env, 'finish_push', { p_sent: sent, p_failed: failed, p_bad_tokens: bad });
    if (failed.length) break; // no insistir en el mismo minuto si FCM está fallando
  }
  return out;
}
