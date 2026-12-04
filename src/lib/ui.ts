import { config } from '../config';
// Componentes de interfaz: avisos breves, diálogos de confirmación y estados.
import { canGoForward } from './history';
import { html, raw, escapeHtml, type Raw } from './dom';
import { t } from '../i18n';
import { STATUS_LABEL, STATUS_TONE, type RequestStatus } from './format';

export function toast(message: string, kind: 'ok' | 'error' | 'info' = 'info'): void {
  let host = document.getElementById('toasts');
  if (!host) {
    host = document.createElement('div');
    host.id = 'toasts';
    host.setAttribute('role', 'status');
    host.setAttribute('aria-live', 'polite');
    document.body.appendChild(host);
  }
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.textContent = message;
  host.appendChild(el);
  setTimeout(() => el.classList.add('out'), kind === 'error' ? 4500 : 2800);
  setTimeout(() => el.remove(), kind === 'error' ? 5000 : 3300);
}

interface DialogOptions {
  title: string;
  message?: string;
  confirmText?: string;
  danger?: boolean;
  input?: { placeholder: string; required?: boolean; minLength?: number; multiline?: boolean; mustEqual?: string };
  select?: { label: string; options: [string, string][] };
}

/** Diálogo modal. Devuelve null si se cancela; si hay campo, devuelve su texto. */
export function dialog(opts: DialogOptions): Promise<{ text: string; choice: string } | null> {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    const field = opts.input
      ? (opts.input.multiline
        ? html`<textarea class="input" rows="3" maxlength="500" placeholder="${opts.input.placeholder}"></textarea>`
        : html`<input class="input" maxlength="100" placeholder="${opts.input.placeholder}" />`)
      : raw('');
    const select = opts.select
      ? html`<label class="label">${opts.select.label}</label><select class="input">${opts.select.options.map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select>`
      : raw('');
    wrap.innerHTML = html`
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
        <h2 id="dlg-title">${opts.title}</h2>
        ${opts.message ? html`<p class="muted">${opts.message}</p>` : ''}
        ${select}${field}
        <p class="field-error" hidden></p>
        <div class="row gap end">
          <button class="btn btn-ghost" data-r="cancel">${t('cancel')}</button>
          <button class="btn ${opts.danger ? 'btn-danger' : 'btn-primary'}" data-r="ok">${opts.confirmText ?? t('confirm')}</button>
        </div>
      </div>`.value;
    document.body.appendChild(wrap);
    const input = wrap.querySelector('input, textarea') as HTMLInputElement | null;
    const sel = wrap.querySelector('select') as HTMLSelectElement | null;
    const err = wrap.querySelector('.field-error') as HTMLElement;
    (input ?? (wrap.querySelector('[data-r="ok"]') as HTMLElement)).focus();
    const close = (v: { text: string; choice: string } | null) => { wrap.remove(); resolve(v); };
    wrap.addEventListener('click', (ev) => {
      const r = (ev.target as HTMLElement).closest('[data-r]') as HTMLElement | null;
      if (ev.target === wrap || r?.dataset.r === 'cancel') return close(null);
      if (r?.dataset.r === 'ok') {
        const text = (input?.value ?? '').trim();
        const i = opts.input;
        if (i?.required && text.length < (i.minLength ?? 1)) {
          err.hidden = false;
          err.textContent = i.minLength ? `Mínimo ${i.minLength} caracteres.` : 'Campo obligatorio.';
          return;
        }
        if (i?.mustEqual !== undefined && text !== i.mustEqual) {
          err.hidden = false; err.textContent = `Escribe exactamente: ${i.mustEqual}`; return;
        }
        close({ text, choice: sel?.value ?? '' });
      }
    });
  });
}

export async function confirmAction(title: string, message?: string, danger = false, confirmText?: string): Promise<boolean> {
  return (await dialog({ title, message, danger, confirmText })) !== null;
}

export function statusBadge(status: RequestStatus): Raw {
  return html`<span class="badge badge-${STATUS_TONE[status]}">${STATUS_LABEL[status]}</span>`;
}

export function spinner(label = t('loading')): Raw {
  return html`<div class="center pad"><div class="spinner" aria-hidden="true"></div><p class="muted">${label}</p></div>`;
}

export function errorState(message: string): Raw {
  return html`<div class="empty"><p>⚠️ ${message}</p><button class="btn btn-secondary" data-action="retry">${t('retry')}</button></div>`;
}

export function emptyState(message: string, icon = '🔎'): Raw {
  return html`<div class="empty"><div class="empty-icon">${icon}</div><p>${message}</p></div>`;
}

const PAY_KEY = 'mtigo.payNoticeHidden';
// La política de seguridad (CSP) no permite onclick en línea: se delega aquí.
document.addEventListener('click', (ev) => {
  const b = (ev.target as HTMLElement).closest?.('[data-hide-pay]');
  if (!b) return;
  try { localStorage.setItem(PAY_KEY, '1'); } catch { /* sin almacenamiento */ }
  b.parentElement?.remove();
});

export function paymentsNotice(opts: { dismissible?: boolean } = {}): Raw {
  const KEY = PAY_KEY;
  if (opts.dismissible) {
    let hidden = false;
    try { hidden = localStorage.getItem(KEY) === '1'; } catch { /* sin almacenamiento */ }
    if (hidden) return raw('');
  }
  const msg = config.mpEnabled
    ? (config.mpMode === 'test' ? '💳 Pagos con Mercado Pago en modo prueba: aún no se mueve dinero real.' : '💳 Puedes pagar con Mercado Pago al aprobar, o directo a quien te ayudó.')
    : '💳 Pagos aún no habilitados: la recompensa es referencial.';
  return html`<div class="notice-pay" role="note"><span>${msg}</span>
    ${opts.dismissible ? html`<button type="button" class="x" aria-label="Ocultar aviso" data-hide-pay>✕</button>` : ''}</div>`;
}

/** Celebración breve al aprobar (responde a la acción de la persona). */
export function celebrate(): void {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const el = document.createElement('div');
  el.className = 'celebrate';
  const pin = 'M512 210c-150 0-262 112-262 258 0 190 262 412 262 412s262-222 262-412c0-146-112-258-262-258z';
  let hearts = '';
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    hearts += `<svg class="h" viewBox="0 0 24 24" style="--dx:${Math.round(Math.cos(a) * 160)}px;--dy:${Math.round(Math.sin(a) * 200)}px;animation-delay:${0.25 + (i % 3) * 0.05}s"><path d="M12 21s-7-4.5-9.5-9C.8 8.6 3 5 6.5 5c2 0 3.5 1.2 5.5 3 2-1.8 3.5-3 5.5-3C21 5 23.2 8.6 21.5 12 19 16.5 12 21 12 21z" fill="${i % 2 ? '#E8735A' : '#2F7D5B'}"/></svg>`;
  }
  el.innerHTML = `<svg class="big" viewBox="60 150 904 770"><path d="${pin}" fill="#2F7D5B" transform="rotate(-26 512 880)"/><path d="${pin}" fill="#E8735A" opacity=".9" transform="rotate(26 512 880)"/><circle cx="512" cy="560" r="46" fill="#fff"/></svg>${hearts}`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1500);
}

/** Botones "← Atrás" y "Adelante →" (como en un navegador). */
export function histNav(fallback = '#/explorar'): Raw {
  return html`<div class="histnav">
    <button type="button" class="icon-btn" data-hist="back" data-fallback="${fallback}" aria-label="${t('back')}" title="${t('back')}">←</button>
    <button type="button" class="icon-btn" data-hist="fwd" aria-label="${t('forward')}" title="${t('forward')}" ${canGoForward() ? '' : raw('disabled')}>→</button>
  </div>`;
}

export function screenHeader(title: string, backHref?: string, extra: Raw = raw('')): Raw {
  return html`<header class="topbar">${histNav(backHref ?? '#/explorar')}
    <h1>${title}</h1><div class="spacer"></div>${extra}</header>`;
}

export function textToHtml(s: string): Raw {
  return raw(escapeHtml(s).replace(/\n/g, '<br>'));
}
