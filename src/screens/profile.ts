import { t } from '../i18n';
import { html, mount, $, onAction, busy, inputValue, raw } from '../lib/dom';
import { confirmAction, dialog, errorState, screenHeader, spinner, toast } from '../lib/ui';
import * as api from '../lib/api';
import { friendlyError } from '../lib/errors';
import { formatDateTime } from '../lib/format';
import { sb } from '../supabase';
import { go } from '../lib/router';
import { config } from '../config';
import { RADIUS_OPTIONS, forgetZoneTimestamp, refreshAlertZone } from '../lib/alerts';
import { enablePush, forgetThisDevice, pushPermission } from '../lib/push';
import { connectMp, disconnectMp, mpAvailable, mpStatus } from '../lib/mercadopago';
import { state, userId, cityName } from '../state';

export function renderProfile(root: HTMLElement): void {
  mount(root, html`${screenHeader(t('profileTitle'))}<div class="content" id="body">${spinner()}</div>`);
  const body = $('#body', root);

  async function load(): Promise<void> {
    try {
      const me = userId();
      const { profile, phone } = await api.getMyProfile(me);
      state.profile = profile; state.phone = phone;
      const [blocks, alerts, perm, payInfo, mp] = await Promise.all([api.myBlocks(), api.myAlertSettings(), pushPermission(), api.myPaymentInfo(),
        mpAvailable() ? mpStatus().catch(() => null) : Promise.resolve(null)]);
      const email = state.session?.user.email ?? '';
      mount(body, html`
        <section class="card">
          <div class="avatar">${profile.display_name.slice(0, 1).toUpperCase()}</div>
          <p class="center"><b>${profile.display_name}</b><br><span class="muted small">${email}</span><br>
          <span class="muted small">Miembro desde ${formatDateTime(profile.created_at)}</span></p>
        </section>
        <section class="card stack alerts" id="alerts">
          <h3>🔔 ${t('alertsTitle')}</h3>
          <p class="muted small">${t('alertsIntro')}</p>
          <label class="check"><input type="checkbox" id="al-on" ${alerts.enabled ? raw('checked') : ''} /><span>${t('alertsOn')}</span></label>
          <div class="stack" id="al-more" ${alerts.enabled ? '' : raw('hidden')}>
            <span class="label">${t('alertsRadius')}</span>
            <div class="chips wrap-chips" role="radiogroup">
              ${RADIUS_OPTIONS.map(([m, l]) => html`<button type="button" class="chip-btn ${m === alerts.radius_m ? 'on' : ''}" data-action="radius" data-m="${m}">${l}</button>`)}
            </div>
            <p class="small">${alerts.has_location
              ? html`📍 ${t('alertsZoneOk')} <span class="muted">(${formatDateTime(alerts.located_at ?? '')})</span>`
              : html`🏙️ ${t('alertsZoneNone')} ${cityName(profile.city_slug)}.`}</p>
            <div class="row wrap">
              <button type="button" class="btn btn-secondary btn-sm" data-action="zone">📍 ${t('alertsUseLocation')}</button>
              ${alerts.has_location ? html`<button type="button" class="btn btn-ghost btn-sm" data-action="forget-zone">${t('alertsForget')}</button>` : ''}
            </div>
            ${perm === 'unavailable'
              ? html`<p class="muted small">📱 ${t('alertsInAppOnly')}</p>`
              : perm === 'granted'
                ? html`<p class="small ok-text">📱 ${t('alertsPhoneOn')}</p>`
                : perm === 'denied'
                  ? html`<p class="small">📵 ${t('alertsPhoneBlocked')}</p>`
                  : html`<button type="button" class="btn btn-primary block" data-action="push-on">📱 ${t('alertsPhoneEnable')}</button>`}
          </div>
        </section>
        <section class="card stack" id="payinfo">
          <h3>💸 ${t('payInfoTitle')}</h3>
          ${mp ? html`<div class="mp-box stack">
            <b>💳 ${t('mpTitle')}</b>
            ${mp.connected
              ? html`<p class="ok-text">✅ ${t('mpConnected')}${config.mpMode === 'test' ? html` <span class="muted small">${t('mpTestMode')}</span>` : ''}</p>
                <button type="button" class="btn btn-ghost btn-sm" data-action="mp-off">${t('mpDisconnect')}</button>`
              : html`<p class="small">${t('mpConnectIntro')}</p>
                <button type="button" class="btn btn-primary block" data-action="mp-on">💳 ${t('mpConnect')}</button>`}
          </div>
          <p class="label">${t('mpOtherWay')}</p>` : ''}
          <p class="muted small">${t('payInfoIntro')}</p>
          <label class="label" for="paylink">${t('payLinkLabel')}</label>
          <input class="input" id="paylink" type="url" inputmode="url" maxlength="300" placeholder="${t('payLinkPh')}" value="${payInfo.payment_link ?? ''}" />
          <p class="muted small">${t('payLinkHelp')}</p>
          <label class="label" for="paynote">${t('payNoteLabel')}</label>
          <input class="input" id="paynote" maxlength="140" placeholder="${t('payNotePh')}" value="${payInfo.payment_note ?? ''}" />
          <button type="button" class="btn btn-secondary" data-action="pay-save">💾 ${t('save')}</button>
        </section>
        <form id="f" class="card stack" novalidate>
          <label class="label" for="name">${t('displayName')}</label>
          <input class="input" id="name" maxlength="40" value="${profile.display_name}" />
          <label class="label" for="phone">${t('phone')}</label>
          <input class="input" id="phone" type="tel" inputmode="tel" placeholder="+56 9 1234 5678" value="${phone ?? ''}" />
          <label class="label" for="city">${t('city')}</label>
          <select class="input" id="city">${state.cities.filter((c) => c.active).map((c) => html`<option value="${c.slug}" ${c.slug === profile.city_slug ? raw('selected') : ''}>${c.name}</option>`)}</select>
          <p class="field-error" id="err" role="alert" hidden></p>
          <button class="btn btn-primary" type="submit">${t('save')}</button>
        </form>
        <section class="card">
          <h3>${t('blockedUsers')}</h3>
          ${blocks.length ? html`<ul class="plain">${blocks.map((b) => html`<li class="row between"><span>${b.name}</span>
            <button class="btn btn-ghost btn-sm" data-action="unblock" data-id="${b.blocked_id}">${t('unblock')}</button></li>`)}</ul>`
            : html`<p class="muted small">${t('noBlocked')}</p>`}
        </section>
        <section class="card stack">
          <a href="#/historia">💚 Nuestra historia</a>
          <a href="#/legal/terminos">📄 ${t('terms')}</a>
          <a href="#/legal/privacidad">🔒 ${t('privacy')}</a>
          ${config.supportEmail ? html`<a href="mailto:${config.supportEmail}">✉️ ${t('contact')}: ${config.supportEmail}</a>` : ''}
          <p class="muted small">${t('userId')}: <code>${me}</code><br>${t('version')}: ${config.appVersion}</p>
        </section>
        <button class="btn btn-secondary block" data-action="logout">${t('logout')}</button>
        <button class="btn btn-danger-ghost block" data-action="delete">${t('deleteAccount')}</button>`);

      ($('#al-on', body) as HTMLInputElement).addEventListener('change', (ev) => {
        const on = (ev.target as HTMLInputElement).checked;
        void api.setAlertSettings(on, currentRadius).then(async () => {
          if (state.profile) state.profile.notify_new_requests = on;
          toast(on ? t('alertsSavedOn') : t('alertsSavedOff'), 'ok');
          await load();
        }).catch((e) => toast(friendlyError(e), 'error'));
      });
      currentRadius = alerts.radius_m;

      const form = $('#f', body) as HTMLFormElement;
      form.addEventListener('submit', (ev) => {
        ev.preventDefault();
        void busy(form.querySelector('button'), async () => {
          const err = $('#err', body);
          try {
            state.profile = await api.updateMyProfile({
              displayName: inputValue('#name', body).trim(), citySlug: inputValue('#city', body),
              phone: inputValue('#phone', body).trim(), notify: state.profile?.notify_new_requests ?? true,
            });
            err.hidden = true; toast(t('profileSaved'), 'ok');
          } catch (e) { err.hidden = false; err.textContent = friendlyError(e); }
        });
      });
    } catch (e) {
      mount(body, errorState(friendlyError(e)));
    }
  }

  let currentRadius = 3000;
  onAction(body, {
    retry: () => void load(),
    'mp-on': (btn) => void busy(btn, async () => {
      try { await connectMp(); } catch (e) { toast(friendlyError(e), 'error'); }
    }),
    'mp-off': (btn) => void busy(btn, async () => {
      if (!(await confirmAction(t('mpDisconnect'), t('mpDisconnectConfirm'), true))) return;
      try { await disconnectMp(); toast(t('mpDisconnected'), 'ok'); await load(); } catch (e) { toast(friendlyError(e), 'error'); }
    }),
    'pay-save': (btn) => void busy(btn, async () => {
      try {
        await api.updatePaymentInfo(inputValue('#paylink', body).trim(), inputValue('#paynote', body).trim());
        toast(t('payInfoSaved'), 'ok');
      } catch (e) { toast(friendlyError(e), 'error'); }
    }),
    radius: (btn) => {
      const m = Number(btn.dataset.m);
      void api.setAlertSettings(true, m).then(() => {
        currentRadius = m;
        body.querySelectorAll('[data-action="radius"]').forEach((b) => b.classList.toggle('on', b === btn));
        toast(`${t('alertsRadiusSaved')} ${btn.textContent?.trim()}`, 'ok');
      }).catch((e) => toast(friendlyError(e), 'error'));
    },
    zone: (btn) => void busy(btn, async () => {
      try { await refreshAlertZone(true); toast(t('alertsZoneSaved'), 'ok'); await load(); }
      catch (e) { toast(e instanceof Error ? e.message : friendlyError(e), 'error'); }
    }),
    'forget-zone': (btn) => void busy(btn, async () => {
      try { await api.forgetAlertLocation(); forgetZoneTimestamp(); toast(t('alertsZoneForgotten'), 'ok'); await load(); }
      catch (e) { toast(friendlyError(e), 'error'); }
    }),
    'push-on': (btn) => void busy(btn, async () => {
      const ok = await enablePush().catch(() => false);
      if (ok) { await refreshAlertZone(true).catch(() => undefined); toast(t('alertsPhoneOnToast'), 'ok'); }
      else toast(t('alertsPhoneBlocked'), 'error');
      window.setTimeout(() => void load(), 1500);
    }),
    unblock: (btn) => void busy(btn, async () => {
      try { await api.unblockUser(btn.dataset.id ?? ''); await load(); } catch (e) { toast(friendlyError(e), 'error'); }
    }),
    logout: async (btn) => {
      if (!(await confirmAction(t('logout'), '¿Cerrar sesión en este dispositivo?'))) return;
      await busy(btn, async () => { await forgetThisDevice(); forgetZoneTimestamp(); await sb().auth.signOut(); go('/bienvenida', true); });
    },
    delete: async (btn) => {
      const res = await dialog({
        title: t('deleteAccount'), message: t('deleteAccountWarn'), danger: true, confirmText: t('deleteAccount'),
        input: { placeholder: t('deleteAccountType'), required: true, mustEqual: 'ELIMINAR' },
      });
      if (!res) return;
      await busy(btn, async () => {
        try {
          // 1) Marca la eliminación en curso (habilita borrar las fotos entregadas) y
          //    borra las fotos de Storage (la base de datos no puede borrar archivos).
          await api.requestAccountDeletion();
          const paths = await api.myEvidencePaths();
          for (let i = 0; i < paths.length; i += 100) await api.deleteEvidenceObjects(paths.slice(i, i + 100));
          // 2) Borra la cuenta y todos sus datos en cascada.
          await api.deleteMyAccount();
          await sb().auth.signOut({ scope: 'local' }).catch(() => undefined);
          toast(t('accountDeleted'), 'ok');
          go('/bienvenida', true);
        } catch (e) { toast(friendlyError(e), 'error'); }
      });
    },
  });
  void load();
}
