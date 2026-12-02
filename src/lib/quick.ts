// Ayudas para "pedir en 3 toques": a partir de una sola pregunta se
// obtiene el título y el tema, sin que la persona llene más campos.
import { LIMITS } from './validation';

/** Título corto a partir de la pregunta: primera frase, máximo 80 caracteres. */
export function titleFromAsk(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const firstLine = text.trim().split(/\n/)[0].replace(/\s+/g, ' ').trim();
  const m = /^(.+?[?!.])(\s|$)/.exec(firstLine);
  let t = m && m[1].length >= LIMITS.titleMin ? m[1] : firstLine.length >= LIMITS.titleMin ? firstLine : clean;
  if (t.length > LIMITS.titleMax) {
    const cut = t.slice(0, LIMITS.titleMax - 1);
    const sp = cut.lastIndexOf(' ');
    t = `${(sp > 40 ? cut.slice(0, sp) : cut).trim()}…`;
  }
  return t;
}

const TOPICS: [string, RegExp][] = [
  ['banco', /\b(banco|bancoestado|fila|caja vecina|cajero|sucursal)\b/i],
  ['salud', /\b(farmacia|hospital|cesfam|urgencia|consultorio|cl[ií]nica|sapu|m[eé]dico)\b/i],
  ['tramites', /\b(municipalidad|muni|registro civil|notar[ií]a|tr[aá]mite|correos|sii|ips|chileatiende)\b/i],
  ['transporte', /\b(bus|buses|micro|colectivo|tr[aá]nsito|taco|ruta|camino|estacionamiento|terminal|bencinera|calle)\b/i],
  ['gastronomia', /\b(restaurant|restor[aá]n|caf[eé]|cafeter[ií]a|mesa|comida|sushi|pizza|completos|helader[ií]a)\b/i],
  ['turismo', /\b(playa|lago|costanera|evento|feria|concierto|volc[aá]n|termas|mirador|parque)\b/i],
  ['comercio', /\b(tienda|supermercado|super|abierto|abierta|stock|precio|local|negocio|ferreter[ií]a|panader[ií]a|botiller[ií]a)\b/i],
];

/** Tema sugerido según las palabras de la pregunta (o 'otro'). */
export function guessCategory(text: string, available: string[]): string {
  for (const [slug, re] of TOPICS) if (available.includes(slug) && re.test(text)) return slug;
  return available.includes('otro') ? 'otro' : available[0] ?? '';
}

/** Ideas rápidas: texto inicial + tema. */
export const IDEAS: { icon: string; label: string; text: string; cat: string }[] = [
  { icon: '🏦', label: '¿Hay fila?', text: '¿Hay mucha fila en ', cat: 'banco' },
  { icon: '🏪', label: '¿Está abierto?', text: '¿Está abierto ', cat: 'comercio' },
  { icon: '🚌', label: '¿Cómo está el tránsito?', text: '¿Cómo está el tránsito en ', cat: 'transporte' },
  { icon: '🍽️', label: '¿Hay mesas?', text: '¿Hay mesas disponibles en ', cat: 'gastronomia' },
  { icon: '🏖️', label: '¿Cuánta gente hay?', text: '¿Cuánta gente hay en ', cat: 'turismo' },
];
