import { t } from '../i18n';
import { html, mount, $, $opt, onAction, busy, inputValue, raw } from '../lib/dom';
import { screenHeader, toast } from '../lib/ui';
import { IDEAS, guessCategory, titleFromAsk } from '../lib/quick';
import { understand } from '../lib/understand';
import { listenOnce, voiceAvailable } from '../lib/voice';
import { createRequest } from '../lib/api';
import { friendlyError } from '../lib/errors';
import { getCurrentPosition, round6 } from '../lib/geo';
import { createMap, pinIcon, type MtigoMap } from '../lib/map';
import { validateRequestDraft, type RequestDraft, LIMITS } from '../lib/validation';
import { EVIDENCE_LABEL, formatClp, type EvidenceType } from '../lib/format';
import { go } from '../lib/router';
import { config } from '../config';
import { state, cityName } from '../state';

const EXPIRY_OPTIONS: [number, string][] = [
  [30, '30 minutos'], [60, '1 hora'], [120, '2 horas'], [240, '4 horas'],
  [720, '12 horas'], [1440, '24 horas'], [4320, '3 días'],
];
const RADIUS_OPTIONS = [200, 500, 1000, 2000, 5000];

export function renderCreate(root: HTMLElement): () => void {
  // Identificador único por formulario: un doble toque nunca crea dos solicitudes.
  const clientRequestId = crypto.randomUUID();
  const city = state.profile?.city_slug ?? config.defaultCity;
  let coords: { lat: number; lng: number; accuracy: number | null } | null = null;

  let catManual = false;
  const slugs = state.categories.map((c) => c.slug);

  mount(root, html`
    ${screenHeader(t('createTitle'), '#/explorar')}
    <div class="content">
      <form id="f" novalidate class="stack quick">
        <label class="ask-label" for="ask">${t('askLabel')}</label>
        <div class="ask-wrap">
          <textarea class="input ask" id="ask" rows="3" maxlength="${LIMITS.descriptionMax}" placeholder="${t('askPh')}"></textarea>
          <button type="button" class="mic-btn" data-action="mic" aria-label="${t('voiceAsk')}" title="${t('voiceAsk')}" hidden>🎤</button>
        </div>
        <p class="understood small" id="understood" hidden></p>
        <div class="chips" role="group" aria-label="Ideas rápidas">
          ${IDEAS.map((i, n) => html`<button type="button" class="chip-btn" data-action="idea" data-i="${n}">${i.icon} ${i.label}</button>`)}
        </div>
        <p class="field-error" data-err="ask" hidden></p>

        <label class="label" for="addr">${t('whereLabel')} · ${cityName(city)}</label>
        <input class="input" id="addr" maxlength="${LIMITS.addressMax}" placeholder="${t('addressPh')}" />
        <div id="loc"></div>
        <p class="field-error" data-err="address" hidden></p>

        <span class="label">${t('rewardClp')}</span>
        <div class="chips wrap-chips reward-chips" role="radiogroup">
          <button type="button" class="chip-btn chip-free" data-action="reward" data-v="0">💚 Gratis</button>
          ${[200, 500, 1000].map((v) => html`<button type="button" class="chip-btn ${v === 500 ? 'on' : ''}" data-action="reward" data-v="${v}">${formatClp(v)}</button>`)}
          <button type="button" class="chip-btn" data-action="reward" data-v="otro">Otro monto</button>
        </div>
        <input class="input" id="reward" type="number" inputmode="numeric" min="0" max="${LIMITS.rewardMax}" step="50" value="500" hidden aria-label="${t('rewardClp')}" />
        <p class="field-error" data-err="rewardClp" hidden></p>

        <details class="more">
          <summary>${t('moreOptions')} <span class="muted small" id="more-sum"></span></summary>
          <div class="stack">
            <span class="label">${t('category')}</span>
            <div class="chips wrap-chips" role="radiogroup" aria-label="${t('category')}">
              ${state.categories.map((c) => html`<button type="button" class="chip-btn" data-action="cat" data-slug="${c.slug}">${c.icon} ${c.name_es}</button>`)}
            </div>
            <input type="hidden" id="cat" value="" />
            <p class="field-error" data-err="category" hidden></p>

            <span class="label">${t('evidenceType')}</span>
            <div class="seg seg-full" role="radiogroup">
              ${(['foto', 'texto', 'foto_texto'] as EvidenceType[]).map((v) => html`
                <label><input type="radio" name="ev" value="${v}" ${v === 'foto_texto' ? raw('checked') : ''} /><span>${EVIDENCE_LABEL[v]}</span></label>`)}
            </div>

            <label class="label" for="exp">${t('expiresIn')}</label>
            <select class="input" id="exp">
              ${EXPIRY_OPTIONS.map(([m, l]) => html`<option value="${m}" ${m === 120 ? raw('selected') : ''}>${l}</option>`)}
            </select>
            <p class="field-error" data-err="expiresInMinutes" hidden></p>
          </div>
        </details>

        <p class="field-error" id="err" role="alert" hidden></p>
        <button class="btn btn-primary btn-lg block" type="submit">🚀 ${t('publishNow')}</button>
        <p class="muted small center">${t('paymentsShort')}</p>
      </form>
    </div>`);

  function setCategory(slug: string): void {
    ($('#cat', root) as HTMLInputElement).value = slug;
    root.querySelectorAll<HTMLElement>('[data-action="cat"]').forEach((b) => b.classList.toggle('on', b.dataset.slug === slug));
    const c = state.categories.find((x) => x.slug === slug);
    const ex = root.querySelector<HTMLSelectElement>('#exp');
    const exLabel = ex?.selectedOptions[0]?.textContent ?? '2 horas';
    $('#more-sum', root).textContent = c ? `· ${c.icon} ${c.name_es} · ${exLabel}` : '';
  }
  setCategory(guessCategory('', slugs));
  const ask = $('#ask', root) as HTMLTextAreaElement;
  const addrInput = $('#addr', root) as HTMLInputElement;
  const expSelect = $('#exp', root) as HTMLSelectElement;
  let addrManual = false;
  let expManual = false;
  let autoAddr = '';
  addrInput.addEventListener('input', () => { addrManual = addrInput.value.trim() !== '' && addrInput.value !== autoAddr; });
  expSelect.addEventListener('change', () => { expManual = true; setCategory(($('#cat', root) as HTMLInputElement).value); });

  // "La app entiende lo que escribes": lugar y plazo salen de la pregunta.
  function applyUnderstanding(): void {
    const u = understand(ask.value);
    const bits: string[] = [];
    if (u.place && !addrManual) { addrInput.value = u.place; autoAddr = u.place; bits.push(`📍 ${u.place}`); }
    else if (!addrManual && autoAddr && addrInput.value === autoAddr) { addrInput.value = ''; autoAddr = ''; }
    if (u.minutes && !expManual) {
      let opt = [...expSelect.options].find((o) => Number(o.value) === u.minutes);
      if (!opt) { opt = new Option(u.deadlineLabel ?? `${u.minutes} min`, String(u.minutes)); opt.dataset.auto = '1'; expSelect.add(opt, 0); }
      expSelect.value = String(u.minutes);
      setCategory(($('#cat', root) as HTMLInputElement).value);
      bits.push(`⏰ ${u.deadlineLabel}`);
    }
    const c = state.categories.find((x) => x.slug === ($('#cat', root) as HTMLInputElement).value);
    if (c && c.slug !== 'otro' && ask.value.trim()) bits.unshift(`${c.icon} ${c.name_es}`);
    const box = $('#understood', root);
    box.hidden = bits.length === 0 || ask.value.trim().length < 6;
    box.textContent = `✨ ${t('understood')} ${bits.join(' · ')}`;
  }
  ask.addEventListener('input', () => {
    if (!catManual) setCategory(guessCategory(ask.value, slugs));
    applyUnderstanding();
  });
  void voiceAvailable().then((ok) => { const b = root.querySelector<HTMLElement>('[data-action="mic"]'); if (b) b.hidden = !ok; });

  const locBox = $('#loc', root);
  let picker: MtigoMap | null = null;
  let marker: import('leaflet').Marker | null = null;

  function setCoords(c: { lat: number; lng: number; accuracy: number | null } | null): void {
    coords = c;
    const info = $opt('#loc-info', locBox);
    const radius = $opt('#radius-box', locBox);
    if (info) info.innerHTML = c
      ? html`✅ ${t('locationAdded')}${c.accuracy ? ` (±${c.accuracy} m)` : ''} · <button type="button" class="link" data-action="noloc">${t('removeLocation')}</button>`.value
      : html`<span class="muted small">Toca el mapa para marcar el lugar exacto (opcional).</span>`.value;
    if (radius) radius.hidden = !c;
    if (picker) {
      if (c && !marker) {
        marker = picker.L.marker([c.lat, c.lng], { draggable: true, icon: pinIcon(picker.L) }).addTo(picker.map);
        marker.on('dragend', () => { const p = marker!.getLatLng(); coords = { lat: round6(p.lat), lng: round6(p.lng), accuracy: null }; setCoords(coords); });
      } else if (c && marker) marker.setLatLng([c.lat, c.lng]);
      else if (!c && marker) { marker.remove(); marker = null; }
    }
  }

  mount(locBox, html`
    <div class="row gap wrap">
      <button type="button" class="btn btn-secondary btn-sm" data-action="openmap">🛰️ Marcar en el mapa</button>
      <button type="button" class="btn btn-secondary btn-sm" data-action="loc">📍 ${t('useMyLocation')}</button>
    </div>
    <div id="pick-map" class="map map-sm" hidden></div>
    <p id="loc-info" class="small"></p>
    <div id="radius-box" hidden>
      <label class="label" for="radius">${t('radius')}</label>
      <select class="input" id="radius">${RADIUS_OPTIONS.map((r) => html`<option value="${r}" ${r === 500 ? raw('selected') : ''}>${r < 1000 ? `${r} m` : `${r / 1000} km`}</option>`)}</select>
    </div>`);
  setCoords(null);

  async function openMap(center?: { lat: number; lng: number }): Promise<void> {
    const el = $('#pick-map', locBox);
    el.hidden = false;
    if (!picker) {
      picker = await createMap(el, center ?? state.lastCoords ?? config.defaultCenter, 16);
      picker.map.on('click', (e: import('leaflet').LeafletMouseEvent) => setCoords({ lat: round6(e.latlng.lat), lng: round6(e.latlng.lng), accuracy: null }));
      if (coords) { const c = coords; marker = null; setCoords(c); }
    } else if (center) picker.map.setView([center.lat, center.lng], 17, { animate: false });
  }

  onAction(root, {
    reward: (el) => {
      const input = $('#reward', root) as HTMLInputElement;
      root.querySelectorAll('[data-action="reward"]').forEach((b) => b.classList.toggle('on', b === el));
      if (el.dataset.v === 'otro') { input.hidden = false; input.value = ''; input.focus(); return; }
      input.hidden = true;
      input.value = el.dataset.v ?? '500';
    },
    mic: (btn) => void (async () => {
      btn.classList.add('listening');
      try {
        const said = await listenOnce(t('voicePrompt'));
        if (said) {
          ask.value = ask.value.trim() ? `${ask.value.trim()} ${said}` : said.charAt(0).toUpperCase() + said.slice(1);
          ask.dispatchEvent(new Event('input'));
        }
      } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
      finally { btn.classList.remove('listening'); }
    })(),
    idea: (el) => {
      const idea = IDEAS[Number(el.dataset.i)];
      if (!idea) return;
      ask.value = idea.text;
      if (slugs.includes(idea.cat)) { setCategory(idea.cat); catManual = false; }
      ask.focus();
      ask.setSelectionRange(ask.value.length, ask.value.length);
    },
    cat: (el) => { catManual = true; setCategory(el.dataset.slug ?? 'otro'); },
    openmap: () => void openMap(),
    loc: async (el) => {
      const label = el.textContent;
      el.textContent = '📍 …';
      try {
        const c = await getCurrentPosition();
        state.lastCoords = c;
        await openMap(c);
        setCoords(c);
      } catch { toast(t('locationDenied'), 'error'); }
      el.textContent = label;
    },
    noloc: () => setCoords(null),
  });

  const form = $('#f', root) as HTMLFormElement;
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const radiusEl = root.querySelector('#radius') as HTMLSelectElement | null;
    const question = ask.value.trim();
    const address = inputValue('#addr', root).trim() || (coords ? t('pinnedPlace') : '');
    const draft: RequestDraft = {
      title: titleFromAsk(question),
      description: question,
      category: inputValue('#cat', root),
      evidenceType: ((root.querySelector('input[name="ev"]:checked') as HTMLInputElement | null)?.value ?? '') as EvidenceType | '',
      // Campo vacío ≠ gratis: para gratis hay que elegirlo (0).
      rewardClp: inputValue('#reward', root).trim() === '' ? Number.NaN : Number(inputValue('#reward', root)),
      address,
      expiresInMinutes: Number(inputValue('#exp', root)),
      lat: coords?.lat ?? null,
      lng: coords?.lng ?? null,
      radiusM: coords && radiusEl ? Number(radiusEl.value) : null,
    };
    const errors: Record<string, string | undefined> = { ...validateRequestDraft(draft) };
    if (errors.title || errors.description) errors.ask = question.length < LIMITS.descriptionMin ? t('askTooShort') : (errors.description ?? errors.title);
    if (errors.address) errors.address = t('whereMissing');
    if (errors.category || errors.evidenceType || errors.expiresInMinutes) (root.querySelector('details.more') as HTMLDetailsElement).open = true;
    root.querySelectorAll<HTMLElement>('[data-err]').forEach((p) => {
      const msg = errors[p.dataset.err as string];
      p.hidden = !msg; p.textContent = msg ?? '';
    });
    if (Object.keys(errors).length) { root.querySelector<HTMLElement>('[data-err]:not([hidden])')?.scrollIntoView({ block: 'center' }); return; }

    void busy(form.querySelector('button[type="submit"]'), async () => {
      try {
        const r = await createRequest({
          clientRequestId, title: draft.title.trim(), description: draft.description.trim(), category: draft.category,
          evidenceType: draft.evidenceType as EvidenceType, rewardClp: draft.rewardClp, address: draft.address.trim(),
          citySlug: city, expiresAt: new Date(Date.now() + draft.expiresInMinutes * 60000).toISOString(),
          lat: draft.lat, lng: draft.lng, radiusM: draft.radiusM,
        });
        toast(t('published'), 'ok');
        go(`/solicitud/${r.id}`, true);
      } catch (e) {
        const err = $('#err', root); err.hidden = false; err.textContent = friendlyError(e);
      }
    });
  });
  return () => picker?.destroy();
}
