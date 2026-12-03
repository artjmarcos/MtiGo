// Historial propio para los botones "← Atrás" y "Adelante →".
// Cada entrada del navegador guarda su posición (mtigoIdx) para saber si se
// puede ir hacia atrás o hacia adelante, igual que en un navegador.
let cur = 0;
let max = 0;

interface HistState { mtigoIdx?: number }

/** Llamar en cada cambio de pantalla, antes de dibujarla. */
export function trackNavigation(initial = false): void {
  const st = history.state as HistState | null;
  if (st && typeof st.mtigoIdx === 'number') {
    cur = st.mtigoIdx;
    if (initial) max = cur;
    if (cur > max) max = cur;
    return;
  }
  cur = initial ? 0 : cur + 1;
  max = cur; // una pantalla nueva borra el "adelante"
  history.replaceState({ mtigoIdx: cur } satisfies HistState, '', location.hash || '#/');
}

export function currentIndex(): number { return cur; }
export const canGoBack = (): boolean => cur > 0;
export const canGoForward = (): boolean => cur < max;
