// Avisos de solicitudes cercanas (como Uber) y cola de notificaciones push.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { TestDb, requestInput, expectError } from './harness.mjs';

const db = new TestDb();
const AT = { lat: -39.2826, lng: -72.2272 }; // centro de Villarrica
let A, Cerca, Lejos, SinZona, OtraCiudad, Apagado, Bloqueado;
let sa, sCerca, sLejos, sSinZona, sOtra, sApagado, sBloq, svc;

before(async () => {
  await db.start();
  [A, Cerca, Lejos, SinZona, OtraCiudad, Apagado, Bloqueado] = await Promise.all(
    ['Ana', 'Cerca', 'Lejos', 'SinZona', 'Temuco', 'Apagado', 'Bloqueado'].map((n) => db.createUser(n)));
  [sa, sCerca, sLejos, sSinZona, sOtra, sApagado, sBloq] = await Promise.all(
    [A, Cerca, Lejos, SinZona, OtraCiudad, Apagado, Bloqueado].map((u) => db.session(u)));
  svc = await db.session(null, 'service_role');
  await sCerca.rpc('update_alert_location', { p_lat: AT.lat + 0.0045, p_lng: AT.lng });       // ~500 m
  await sLejos.rpc('update_alert_location', { p_lat: AT.lat + 0.09, p_lng: AT.lng });          // ~10 km
  await sApagado.rpc('update_alert_location', { p_lat: AT.lat, p_lng: AT.lng });
  await sApagado.rpc('set_alert_settings', { p_enabled: false, p_radius_m: 3000 });
  await sBloq.rpc('update_alert_location', { p_lat: AT.lat, p_lng: AT.lng });
  await sa.rpc('block_user', { p_user_id: Bloqueado });
  const admin = await db.admin();
  await admin.query(`update public.profiles set city_slug = 'temuco' where id = $1`, [OtraCiudad]);
});
after(async () => { await db.stop(); });

const nearbyOf = async (s, reqId) =>
  s.query(`select title, body from public.notifications where kind = 'nueva_solicitud' and request_id = $1`, [reqId]);

let reqId;
test('Avisa a quien está dentro de su radio, con la distancia', async () => {
  const [req] = await sa.rpc('create_request', requestInput({ p_lat: AT.lat, p_lng: AT.lng, p_reward_clp: 500 }));
  reqId = req.id;
  const [n] = await nearbyOf(sCerca, reqId);
  assert.ok(n, 'la persona cercana recibe aviso');
  assert.equal(n.title, '📍 A 500 m de ti · $500');
  assert.equal(n.body, req.title);
});

test('No avisa a quien está fuera de su radio', async () => {
  assert.equal((await nearbyOf(sLejos, reqId)).length, 0);
});

test('Con radio mayor sí le llega a quien está lejos', async () => {
  await sLejos.rpc('set_alert_settings', { p_enabled: true, p_radius_m: 15000 });
  const [req] = await sa.rpc('create_request', requestInput({ p_lat: AT.lat, p_lng: AT.lng, p_reward_clp: 0 }));
  const [n] = await nearbyOf(sLejos, req.id);
  assert.match(n.title, /^📍 A 10,0 km de ti · 💚 Gratis$/);
});

test('Sin zona guardada avisa por ciudad; otras ciudades no', async () => {
  assert.equal((await nearbyOf(sSinZona, reqId)).length, 1);
  assert.match((await nearbyOf(sSinZona, reqId))[0].title, /^🆕 Nueva solicitud en Villarrica/);
  assert.equal((await nearbyOf(sOtra, reqId)).length, 0);
});

test('Respeta avisos apagados, bloqueos y no se avisa a sí mismo', async () => {
  assert.equal((await nearbyOf(sApagado, reqId)).length, 0);
  assert.equal((await nearbyOf(sBloq, reqId)).length, 0);
  assert.equal((await nearbyOf(sa, reqId)).length, 0);
});

test('La zona se guarda redondeada (~100 m) y nadie más puede leerla', async () => {
  await sCerca.rpc('update_alert_location', { p_lat: -39.282611, p_lng: -72.227299 });
  const admin = await db.admin();
  const [z] = (await admin.query(`select alert_lat::text, alert_lng::text from public.profile_private where user_id = $1`, [Cerca])).rows;
  assert.deepEqual(z, { alert_lat: '-39.2830', alert_lng: '-72.2270' });
  const visible = await sLejos.query(`select user_id from public.profile_private`);
  assert.ok(visible.every((r) => r.user_id === Lejos), 'cada uno ve solo su propia fila');
  const [mine] = await sCerca.rpc('my_alert_settings');
  assert.equal(mine.has_location, true);
  await sCerca.rpc('forget_alert_location');
  assert.equal((await sCerca.rpc('my_alert_settings'))[0].has_location, false);
  await sCerca.rpc('update_alert_location', { p_lat: AT.lat + 0.0045, p_lng: AT.lng });
});

test('Radio fuera de rango se rechaza', async () => {
  await expectError(sCerca.rpc('set_alert_settings', { p_enabled: true, p_radius_m: 100000 }), 'INVALID_RADIUS');
});

test('Push: lote solo para el servidor; marca enviadas y limpia tokens inválidos', async () => {
  const token = 'fcm-token-cerca-' + 'x'.repeat(40);
  const bad = 'fcm-token-viejo-' + 'y'.repeat(40);
  await sCerca.rpc('register_push_token', { p_token: token, p_platform: 'android' });
  await sCerca.rpc('register_push_token', { p_token: bad, p_platform: 'android' });
  await expectError(sCerca.rpc('claim_push_batch', { p_limit: 10 }), 'permission denied');
  await expectError(sCerca.query(`select * from public.push_devices`), 'permission denied');

  const [req] = await sa.rpc('create_request', requestInput({ p_lat: AT.lat, p_lng: AT.lng }));
  const batch = await svc.rpc('claim_push_batch', { p_limit: 500 });
  const mine = batch.filter((b) => b.request_id === req.id);
  assert.equal(mine.length, 1, 'solo quien tiene celular registrado entra al lote');
  assert.equal(mine[0].user_id, Cerca);
  assert.deepEqual([...mine[0].tokens].sort(), [bad, token].sort());

  // Quien no tiene celular queda "sin_dispositivo" (sigue viendo el aviso en la app).
  const admin = await db.admin();
  const [sz] = (await admin.query(`select push_state from public.notifications where user_id = $1 and request_id = $2`, [SinZona, req.id])).rows;
  assert.equal(sz.push_state, 'sin_dispositivo');

  await svc.rpc('finish_push', { p_sent: [mine[0].notification_id], p_failed: [], p_bad_tokens: [bad] });
  const [st] = (await admin.query(`select push_state from public.notifications where id = $1`, [mine[0].notification_id])).rows;
  assert.equal(st.push_state, 'enviada');
  const toks = (await admin.query(`select token from public.push_devices where user_id = $1`, [Cerca])).rows.map((r) => r.token);
  assert.deepEqual(toks, [token]);
  assert.equal((await svc.rpc('claim_push_batch', { p_limit: 500 })).filter((b) => b.request_id === req.id).length, 0, 'no se envía dos veces');
});

test('Push: otros avisos (aceptada, evidencia...) también llegan al celular', async () => {
  const token = 'fcm-token-ana-' + 'z'.repeat(40);
  await sa.rpc('register_push_token', { p_token: token });
  await svc.rpc('claim_push_batch', { p_limit: 500 });
  const [req] = await sa.rpc('create_request', requestInput());
  await svc.rpc('claim_push_batch', { p_limit: 500 });
  await sCerca.rpc('accept_request', { p_request_id: req.id });
  const batch = await svc.rpc('claim_push_batch', { p_limit: 500 });
  const forAna = batch.find((b) => b.user_id === A && b.kind === 'solicitud_aceptada');
  assert.ok(forAna, 'Ana recibe push de "solicitud aceptada"');
  assert.deepEqual(forAna.tokens, [token]);
});

test('Un celular pasa a la cuenta que inicia sesión en él', async () => {
  const token = 'fcm-token-compartido-' + 'w'.repeat(40);
  await sLejos.rpc('register_push_token', { p_token: token });
  await sSinZona.rpc('register_push_token', { p_token: token });
  const admin = await db.admin();
  const [d] = (await admin.query(`select user_id from public.push_devices where token = $1`, [token])).rows;
  assert.equal(d.user_id, SinZona);
  await sLejos.rpc('unregister_push_token', { p_token: token });
  assert.equal((await admin.query(`select 1 from public.push_devices where token = $1`, [token])).rows.length, 1, 'otro usuario no puede borrar el token ajeno');
});
