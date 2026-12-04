// "Pedir hablando": dictado por voz. En Android usa el reconocedor de Google
// (ventana del sistema); en el navegador, la Web Speech API si existe.
import { Capacitor } from '@capacitor/core';
import { SpeechRecognition } from '@capacitor-community/speech-recognition';

type WebRec = { lang: string; interimResults: boolean; maxAlternatives: number; start(): void; abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null };

function webRecognizer(): (new () => WebRec) | null {
  const w = window as unknown as { SpeechRecognition?: new () => WebRec; webkitSpeechRecognition?: new () => WebRec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export async function voiceAvailable(): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    try { return (await SpeechRecognition.available()).available; } catch { return false; }
  }
  return webRecognizer() !== null;
}

/** Escucha una frase y devuelve el texto (o null si se canceló). Lanza Error con mensaje amable. */
export async function listenOnce(prompt: string): Promise<string | null> {
  if (Capacitor.isNativePlatform()) {
    let perm = await SpeechRecognition.checkPermissions();
    if (perm.speechRecognition !== 'granted') perm = await SpeechRecognition.requestPermissions();
    if (perm.speechRecognition !== 'granted') throw new Error('Para dictar, permite el uso del micrófono a MtiGo! en los ajustes de Android.');
    try {
      const r = await SpeechRecognition.start({ language: 'es-CL', maxResults: 1, prompt, popup: true, partialResults: false });
      return r.matches?.[0]?.trim() || null;
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      if (/no match|didn't understand|cancel/i.test(msg)) return null;
      throw new Error('No pudimos escucharte. Intenta de nuevo o escribe tu pedido.');
    }
  }
  const Rec = webRecognizer();
  if (!Rec) throw new Error('Tu navegador no permite dictar. Usa el micrófono del teclado.');
  return new Promise((resolve, reject) => {
    const rec = new Rec();
    rec.lang = 'es-CL'; rec.interimResults = false; rec.maxAlternatives = 1;
    let done = false;
    rec.onresult = (e) => { done = true; resolve(e.results[0]?.[0]?.transcript?.trim() || null); };
    rec.onerror = (e) => { done = true; if (e.error === 'no-speech' || e.error === 'aborted') resolve(null); else reject(new Error('No pudimos escucharte. Revisa el permiso del micrófono.')); };
    rec.onend = () => { if (!done) resolve(null); };
    rec.start();
  });
}
