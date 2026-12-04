// "La app entiende lo que escribes": saca el lugar y el plazo de la pregunta.
// Reglas simples y predecibles (sin IA externa): si no está seguro, no adivina.

export interface Understood {
  place?: string;
  /** Minutos hasta el vencimiento (entre 10 y 72 h). */
  minutes?: number;
  /** Texto corto para mostrar: "hasta las 12:00", "en 30 min". */
  deadlineLabel?: string;
}

const PLACE_WORDS = 'banco\\w*|caja vecina|cajero|farmacia|supermercado|super|minimarket|almac[eé]n|tienda|local|negocio|ferreter[ií]a|panader[ií]a|botiller[ií]a|feria|mercado|municipalidad|muni|registro civil|notar[ií]a|correos|hospital|cesfam|consultorio|cl[ií]nica|sapu|terminal|paradero|estacionamiento|bencinera|copec|shell|plaza|costanera|playa|lago|parque|mirador|termas|restaurant\\w*|restor[aá]n|caf[eé]\\w*|cafeter[ií]a|helader[ií]a|pizzer[ií]a|sushi|colegio|escuela|liceo|jard[ií]n|universidad|iglesia|estadio|gimnasio|piscina|calle|avenida|av\\.|pasaje|camino|ruta|puente|cruce|esquina';
const STOP = '(?=\\s+(?:antes|hoy|ahora|ya|a las|hasta|para|porque|que|si|y\\s+(?:si|me|necesito))\\b|[?¿.,;!]|$)';

function cleanPlace(p: string): string | undefined {
  const t = p.replace(/\s+/g, ' ').trim().replace(/^(el|la|los|las)\s+/i, '');
  if (t.length < 3 || t.length > 80) return undefined;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function findPlace(text: string): string | undefined {
  const byWord = new RegExp(`\\b((?:${PLACE_WORDS})[^?¿.,;!]{0,60}?)${STOP}`, 'i').exec(text);
  if (byWord) return cleanPlace(byWord[1]);
  // Nombre propio después de "en"/"del": "¿Hay gente en Pucón Centro?"
  const proper = new RegExp(`\\b(?:en|del|al)\\s+(?:el\\s+|la\\s+)?([A-ZÁÉÍÓÚÑ][\\wáéíóúñÁÉÍÓÚÑ]+(?:\\s+(?:de\\s+|del\\s+)?[A-ZÁÉÍÓÚÑ0-9][\\wáéíóúñÁÉÍÓÚÑ]*){0,4})${STOP}`).exec(text);
  return proper ? cleanPlace(proper[1]) : undefined;
}

const NUM: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, diez: 10, quince: 15, veinte: 20, treinta: 30 };
const n = (s: string): number => (/^\d+$/.test(s) ? Number(s) : NUM[s.toLowerCase()] ?? NaN);
const clamp = (m: number): number | undefined => (Number.isFinite(m) ? Math.min(4320, Math.max(10, Math.round(m))) : undefined);
const hhmm = (d: Date): string => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

export function findDeadline(text: string, now = new Date()): Pick<Understood, 'minutes' | 'deadlineLabel'> {
  const t = text.toLowerCase();
  let m: RegExpExecArray | null;
  if (/\b(urgente|ahora ya|ya mismo|lo antes posible)\b/.test(t)) return { minutes: 30, deadlineLabel: 'urgente (30 min)' };
  if (/\ben media hora\b/.test(t)) return { minutes: 30, deadlineLabel: 'en 30 min' };
  if ((m = /\ben (\d+|un|una|dos|tres|cinco|diez|quince|veinte|treinta) ?(min|minutos?)\b/.exec(t))) {
    const v = clamp(n(m[1])); if (v) return { minutes: v, deadlineLabel: `en ${v} min` };
  }
  if ((m = /\ben (\d+|un|una|dos|tres|cuatro|cinco) ?(h|hrs?|horas?)\b/.exec(t))) {
    const v = clamp(n(m[1]) * 60); if (v) return { minutes: v, deadlineLabel: `en ${v / 60} h` };
  }
  if ((m = /\b(?:antes de las|hasta las|a las|para las)\s+(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|hrs?|h)?\b/.exec(t))) {
    let h = Number(m[1]); const min = Number(m[2] ?? 0); const suf = m[3] ?? '';
    if (h > 23 || min > 59) return {};
    if (suf === 'pm' && h < 12) h += 12;
    if (suf === 'am' && h === 12) h = 0;
    const d = new Date(now); d.setSeconds(0, 0); d.setHours(h, min);
    // "a las 3" a media mañana casi siempre es 15:00.
    if (!suf && h <= 12 && d <= now) { const pm = new Date(d); pm.setHours(h + 12); if (h < 12 && pm > now) d.setHours(h + 12); }
    if (d <= now) d.setDate(d.getDate() + 1);
    const v = clamp((d.getTime() - now.getTime()) / 60000);
    if (v) return { minutes: v, deadlineLabel: `hasta las ${hhmm(d)}` };
  }
  return {};
}

export function understand(text: string, now = new Date()): Understood {
  return { place: findPlace(text), ...findDeadline(text, now) };
}
