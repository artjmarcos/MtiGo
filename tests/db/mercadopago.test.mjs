// "Aprobar y pagar" con Mercado Pago: lógica del servidor (sin llamar a Mercado Pago).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { TestDb, requestInput, expectError } from './harness.mjs';

const db = new TestDb();
let A, B, C, sa, sb, sc, svc;

before(async () => {
  await db.start();
  [A, B, C] = await Promise.all(['Ana', 'Benja', 'Carla'].map((n) => db.createUser(n)));
  [sa, sb, sc] = await Promise.all([A, B, C].map((u) => db.session(u)));
  svc = await db.session(null, 'service_role');
});
after(async () => { await db.stop(); });

async function delivered(by = sb, reward = 1000) {
  const [r] = await sa.rpc('create_request', requestInput({ p_evidence_type: 'texto', p_reward_clp: reward }));
  await by.rpc('accept_request', { p_request_id: r.id });
  const [sub] = await by.rpc('start_submission', { p_request_id: r.id });
  await by.rpc('submit_evidence', { p_submission_id: sub.id, p_body_text: 'Hay 3 personas en la fila.' });
  return r;
}

test('Conectar cuenta: solo el servidor guarda tokens; la app solo ve "conectado"', async () => {
  const [st] = await svc.rpc('mp_new_state', { p_user: B, p_app: false });
  const state = Object.values(st)[0];
  const [u] = await svc.rpc('mp_consume_state', { p_state: state });
  assert.deepEqual(u, { user_id: B, from_app: false });
  const again = await svc.rpc('mp_consume_state', { p_state: state });
  assert.equal(again.length, 0, 'el estado OAuth se usa una sola vez');
  await svc.rpc('mp_save_account', { p_user: B, p_mp_user: 5551, p_access: 'TEST-tok-benja', p_refresh: 'TG-r', p_live: false, p_expires_in: 15552000 });
  const [s] = await sb.rpc('my_mp_status');
  assert.equal(s.connected, true);
  await expectError(sb.query(`select * from public.mp_accounts`), 'permission denied');
  await expectError(sb.rpc('mp_save_account', { p_user: B, p_mp_user: 1, p_access: 'x', p_refresh: null, p_live: true, p_expires_in: 1 }), 'permission denied');
  await expectError(sb.rpc('mp_mark_paid', { p_payment_id: B, p_mp_payment_id: '1', p_amount: 1, p_collector: 1 }), 'permission denied');
});

test('Aprobar y pagar: comisión, pago verificado y aprobación automática', async () => {
  const r = await delivered();
  assert.equal(await sa.rpc('can_pay_with_mp', { p_request_id: r.id }).then((x) => Object.values(x[0])[0]), true);
  assert.equal(await sb.rpc('can_pay_with_mp', { p_request_id: r.id }).then((x) => Object.values(x[0])[0]), false, 'el colaborador no paga');
  await expectError(svc.rpc('mp_prepare_payment', { p_request_id: r.id, p_requester: C, p_fee_percent: 10 }), 'MTIGO_NOT_ALLOWED');
  const [p] = await svc.rpc('mp_prepare_payment', { p_request_id: r.id, p_requester: A, p_fee_percent: 10 });
  assert.equal(p.amount_clp, 1000);
  assert.equal(p.fee_clp, 100);
  assert.equal(p.seller_token, 'TEST-tok-benja');

  // Pago que no coincide (otro monto) no aprueba nada.
  const [bad] = await svc.rpc('mp_mark_paid', { p_payment_id: p.payment_id, p_mp_payment_id: '999', p_amount: 10, p_collector: 5551 });
  assert.equal(Object.values(bad)[0], 'no_coincide');

  const [ok] = await svc.rpc('mp_mark_paid', { p_payment_id: p.payment_id, p_mp_payment_id: '1001', p_amount: 1000, p_collector: 5551 });
  assert.equal(Object.values(ok)[0], 'pagado');
  const [again] = await svc.rpc('mp_mark_paid', { p_payment_id: p.payment_id, p_mp_payment_id: '1001', p_amount: 1000, p_collector: 5551 });
  assert.equal(Object.values(again)[0], 'ya_pagado', 'un aviso repetido no paga dos veces');

  const [req] = await sa.query(`select status from public.requests where id = $1`, [r.id]);
  assert.equal(req.status, 'aprobada');
  const [pay] = await sa.rpc('request_payment', { p_request_id: r.id });
  assert.equal(pay.paid_via, 'mercadopago');
  assert.ok(pay.collaborator_confirmed_at);
  const avisos = await sb.query(`select title from public.notifications where request_id = $1 and kind = 'pago_recibido'`, [r.id]);
  assert.deepEqual(avisos.map((x) => x.title), ['💳 Ana te pagó $900 por Mercado Pago']);
  const [rep] = await sc.rpc('payment_reputation', { p_user: A });
  assert.ok(rep.paid >= 1);
});

test('Sin Mercado Pago conectado no se puede pagar por la app (queda el pago directo)', async () => {
  const r = await delivered(sc);
  assert.equal(await sa.rpc('can_pay_with_mp', { p_request_id: r.id }).then((x) => Object.values(x[0])[0]), false);
  await expectError(svc.rpc('mp_prepare_payment', { p_request_id: r.id, p_requester: A, p_fee_percent: 10 }), 'MTIGO_MP_NOT_CONNECTED');
  await sa.rpc('review_evidence', { p_request_id: r.id, p_approve: true, p_reason: null });
});

test('No se puede rechazar si ya se pagó (carrera entre pagar y rechazar)', async () => {
  const r = await delivered();
  const [p] = await svc.rpc('mp_prepare_payment', { p_request_id: r.id, p_requester: A, p_fee_percent: 10 });
  const admin = await db.admin();
  await admin.query(`update public.mp_payments set status = 'aprobado' where id = $1`, [p.payment_id]);
  await expectError(sa.rpc('review_evidence', { p_request_id: r.id, p_approve: false, p_reason: 'No me sirve la respuesta' }), 'MTIGO_ALREADY_PAID');
});

test('Desconectar Mercado Pago', async () => {
  await sb.rpc('disconnect_mp');
  const [s] = await sb.rpc('my_mp_status');
  assert.equal(s.connected, false);
});
