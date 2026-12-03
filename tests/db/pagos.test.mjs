// Etapa 1 de pagos: pago directo entre personas (MtiGo! no mueve dinero).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { TestDb, requestInput, expectError } from './harness.mjs';

const db = new TestDb();
let A, B, C, sa, sb, sc;

before(async () => {
  await db.start();
  [A, B, C] = await Promise.all(['Ana', 'Benja', 'Carla'].map((n) => db.createUser(n)));
  [sa, sb, sc] = await Promise.all([A, B, C].map((u) => db.session(u)));
});
after(async () => { await db.stop(); });

async function approvedRequest(reward = 500) {
  const [r] = await sa.rpc('create_request', requestInput({ p_evidence_type: 'texto', p_reward_clp: reward }));
  await sb.rpc('accept_request', { p_request_id: r.id });
  const [sub] = await sb.rpc('start_submission', { p_request_id: r.id });
  await sb.rpc('submit_evidence', { p_submission_id: sub.id, p_body_text: 'Hay 3 personas en la fila.' });
  return r;
}

test('El colaborador guarda su link de pago (solo https) y nota', async () => {
  await expectError(sb.rpc('update_payment_info', { p_link: 'http://inseguro.cl/pago', p_note: null }), 'MTIGO_INVALID_PAYMENT_LINK');
  await expectError(sb.rpc('update_payment_info', { p_link: 'javascript:alert(1)', p_note: null }), 'MTIGO_INVALID_PAYMENT_LINK');
  await sb.rpc('update_payment_info', { p_link: ' https://link.mercadopago.cl/benja ', p_note: 'También acepto efectivo' });
  const [mine] = await sb.rpc('my_payment_info');
  assert.deepEqual(mine, { payment_link: 'https://link.mercadopago.cl/benja', payment_note: 'También acepto efectivo' });
});

test('Antes de aprobar no hay datos de pago; tampoco en solicitudes gratis', async () => {
  const r = await approvedRequest();
  await expectError(sa.rpc('request_payment', { p_request_id: r.id }), 'MTIGO_NO_PAYMENT');
  const [free] = await sa.rpc('create_request', requestInput({ p_reward_clp: 0 }));
  await expectError(sa.rpc('request_payment', { p_request_id: free.id }), 'MTIGO_NO_PAYMENT');
});

test('Flujo completo: aprobar → ver link → "Ya pagué" → "Recibí el pago"', async () => {
  const r = await approvedRequest(1500);
  await sa.rpc('review_evidence', { p_request_id: r.id, p_approve: true, p_reason: null });

  const [pa] = await sa.rpc('request_payment', { p_request_id: r.id });
  assert.equal(pa.my_role, 'solicitante');
  assert.equal(pa.amount_clp, 1500);
  assert.equal(pa.collaborator_name, 'Benja');
  assert.equal(pa.payment_link, 'https://link.mercadopago.cl/benja');
  assert.equal(pa.requester_marked_at, null);

  // Un tercero no ve nada.
  await expectError(sc.rpc('request_payment', { p_request_id: r.id }), 'MTIGO_NOT_ALLOWED');
  // Solo el solicitante marca "Ya pagué"; solo el colaborador confirma.
  await expectError(sb.rpc('mark_payment_sent', { p_request_id: r.id }), 'MTIGO_NOT_ALLOWED');
  await expectError(sa.rpc('confirm_payment_received', { p_request_id: r.id }), 'MTIGO_NOT_ALLOWED');

  await sa.rpc('mark_payment_sent', { p_request_id: r.id });
  await sa.rpc('mark_payment_sent', { p_request_id: r.id }); // repetir no duplica
  const avisosB = await sb.query(`select title from public.notifications where kind = 'pago_enviado' and request_id = $1`, [r.id]);
  assert.equal(avisosB.length, 1);
  assert.equal(avisosB[0].title, '💸 Ana dice que te pagó $1.500');

  const [pb] = await sb.rpc('request_payment', { p_request_id: r.id });
  assert.equal(pb.my_role, 'colaborador');
  assert.ok(pb.requester_marked_at);

  await sb.rpc('confirm_payment_received', { p_request_id: r.id });
  const [after1] = await sa.rpc('request_payment', { p_request_id: r.id });
  assert.ok(after1.collaborator_confirmed_at);
  const avisosA = await sa.query(`select title from public.notifications where kind = 'pago_recibido' and request_id = $1`, [r.id]);
  assert.deepEqual(avisosA.map((x) => x.title), ['✅ Benja confirmó tu pago']);

  const [rep] = await sc.rpc('payment_reputation', { p_user: A });
  assert.equal(rep.paid, 1);
});

test('El colaborador puede confirmar aunque el solicitante no haya marcado', async () => {
  const r = await approvedRequest(300);
  await sa.rpc('review_evidence', { p_request_id: r.id, p_approve: true, p_reason: null });
  await sb.rpc('confirm_payment_received', { p_request_id: r.id });
  const [p] = await sa.rpc('request_payment', { p_request_id: r.id });
  assert.ok(p.collaborator_confirmed_at);
  assert.equal(p.requester_marked_at, null);
  await sa.rpc('mark_payment_sent', { p_request_id: r.id }); // ya confirmado: no hace nada
  const n = await sb.query(`select 1 from public.notifications where kind = 'pago_enviado' and request_id = $1`, [r.id]);
  assert.equal(n.length, 0);
});

test('Pagos pendientes de más de 48 h cuentan en la reputación', async () => {
  const r = await approvedRequest(200);
  await sa.rpc('review_evidence', { p_request_id: r.id, p_approve: true, p_reason: null });
  const admin = await db.admin();
  await admin.query(`update public.requests set updated_at = now() - interval '3 days' where id = $1`, [r.id]);
  const [rep] = await sb.rpc('payment_reputation', { p_user: A });
  assert.equal(rep.pending, 1);
});

test('Las tablas de pago no se pueden leer directo desde la app', async () => {
  await expectError(sa.query(`select * from public.request_payments`), 'permission denied');
  const others = await sa.query(`select payment_link from public.profile_private`);
  assert.ok(others.every((x) => x.payment_link == null), 'no se ve el link de otros');
});
