// Prueba extremo a extremo con dos usuarios en dos "teléfonos" (Chrome móvil):
// A crea, B acepta y entrega foto + texto, A aprueba; ambos ven historial;
// los datos persisten al recargar; un tercero no puede ver la solicitud.
// También: rechazo con motivo y aceptación simultánea desde la interfaz.
import puppeteer from 'puppeteer-core';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { startStack, signJwt } from './stack.mjs';
import { installFakeMercadoPago } from './fake-mp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHOTS = path.join(root, 'tests/e2e/screens');
const APP_PORT = 5173;
const results = [];
const consoleErrors = [];

function check(name, cond, detail = '') {
  results.push({ name, ok: !!cond, detail });
  console.log(`${cond ? '✔' : '✖'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) throw new Error(`Falló: ${name} ${detail}`);
}

const stack = await startStack();
const fakeMp = installFakeMercadoPago(stack, {
  serviceKey: signJwt({ role: 'service_role', iss: 'supabase', iat: 1700000000, exp: 2100000000 }),
  webUrl: `http://127.0.0.1:${APP_PORT}/`,
});
let browser; let server;
try {
  // 1) Compilación de producción apuntando al entorno local.
  execFileSync('npx', ['vite', 'build', '--outDir', 'dist-e2e', '--emptyOutDir'], {
    cwd: root, stdio: 'pipe',
    env: { ...process.env, VITE_SUPABASE_URL: stack.url, VITE_SUPABASE_ANON_KEY: stack.anonKey, VITE_PUBLIC_WEB_URL: `http://127.0.0.1:${APP_PORT}/`, VITE_SUPPORT_EMAIL: 'soporte@ejemplo.cl', VITE_AUTH_PROVIDERS: 'google', VITE_MP_ENABLED: 'true', VITE_MP_MODE: 'test' },
  });
  const dist = path.join(root, 'dist-e2e');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
  server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const f = path.join(dist, p === '/' ? 'index.html' : p);
    if (!f.startsWith(dist) || !existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream' });
    res.end(readFileSync(f));
  });
  await new Promise((r) => server.listen(APP_PORT, '127.0.0.1', r));
  const APP = `http://127.0.0.1:${APP_PORT}/`;

  // Foto de prueba (JPEG real 2400x1800 para probar la compresión).
  const photo = '/tmp/mtigo-e2e-photo.jpg';
  await sharp({ create: { width: 2400, height: 1800, channels: 3, background: '#90caf9' } })
    .composite([{ input: Buffer.from(`<svg width="2400" height="1800"><rect x="200" y="900" width="2000" height="700" fill="#8d6e63"/>
      <text x="300" y="600" font-size="220" font-family="DejaVu Sans" fill="#1b5e20">Fila: 3 personas</text></svg>`) }])
    .jpeg({ quality: 92 }).toFile(photo);

  rmSync(SHOTS, { recursive: true, force: true });
  mkdirSync(SHOTS, { recursive: true });
  browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--lang=es-CL', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });

  async function phone(label) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: 360, height: 720, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`[${label}] ${m.text()}`); });
    page.on('pageerror', (e) => consoleErrors.push(`[${label}] ${e.message}`));
    page.on('dialog', (d) => { consoleErrors.push(`[${label}] diálogo nativo inesperado: ${d.message()}`); void d.dismiss(); });
    const ph = { ctx, page, label };
    (globalThis.__phones ??= []).push(ph);
    return ph;
  }
  // Abre una pantalla; si ya está en esa ruta, recarga (como volver a abrir la app).
  async function open(p, hash) {
    const cur = await p.page.evaluate(() => location.hash).catch(() => '');
    if (cur === hash) await p.page.reload({ waitUntil: 'networkidle0' });
    else await p.page.goto(`${APP}${hash}`, { waitUntil: 'networkidle0' });
  }
  const shot = (p, name) => p.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  const text = (p) => p.page.evaluate(() => document.body.innerText);
  async function waitText(p, s, timeout = 15000) {
    await p.page.waitForFunction((x) => document.body.innerText.includes(x), { timeout }, s);
  }
  // Centra el elemento antes de tocarlo (como haría una persona): evita tocar la barra inferior fija.
  async function click(p, sel) {
    // Reintenta si la pantalla se redibujó justo entre buscar y tocar (elemento "desconectado").
    for (let i = 0; ; i++) {
      try {
        await p.page.waitForSelector(sel, { visible: true });
        await p.page.$eval(sel, (el) => el.scrollIntoView({ block: 'center' }));
        await p.page.click(sel);
        return;
      } catch (e) {
        if (i >= 3 || !/detached|not clickable|Node is either not visible/i.test(String(e?.message))) throw e;
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  }
  async function confirmDialog(p) { await click(p, '.modal [data-r="ok"]'); await p.page.waitForSelector('.modal', { hidden: true }); }
  async function signup(p, name, email) {
    await p.page.goto(APP, { waitUntil: 'networkidle0' });
    await waitText(p, 'Crear cuenta');
    await click(p, 'a[href="#/registro"]');
    await p.page.waitForSelector('#name');
    await p.page.type('#name', name); await p.page.type('#email', email);
    await p.page.type('#pw', 'clave-segura-1'); await p.page.type('#pw2', 'clave-segura-1');
    await p.page.click('#terms');
    await p.page.click('form button[type="submit"]');
    await p.page.waitForFunction(() => location.hash === '#/explorar', { timeout: 15000 });
  }
  async function createRequest(p, title, evidence = 'foto_texto') {
    await open(p, `#/pedir`);
    await p.page.waitForSelector('#ask');
    await p.page.type('#ask', `${title} Quiero saber cuántas personas hay antes de ir.`);
    await p.page.$eval('#addr', (el) => { el.value = ''; });
    await p.page.type('#addr', 'BancoEstado, Pedro de Valdivia 640');
    await p.page.click('[data-action="reward"][data-v="otro"]');
    await p.page.type('#reward', '1500');
    if (evidence !== 'foto_texto') {
      await p.page.click('details.more > summary');
      await p.page.click(`input[name="ev"][value="${evidence}"]`);
    }
    return async () => {
      await p.page.click('form button[type="submit"]');
      await p.page.waitForFunction(() => /#\/solicitud\//.test(location.hash), { timeout: 15000 });
      return p.page.evaluate(() => location.hash.split('/').pop());
    };
  }

  const A = await phone('A'); const B = await phone('B'); const C = await phone('C');

  // ---- Bienvenida y registro ----
  await A.page.goto(APP, { waitUntil: 'networkidle0' });
  await waitText(A, 'Información real del lugar');
  await shot(A, '01-bienvenida');
  await A.page.click('a[href="#/historia"]');
  await waitText(A, 'Así nació MtiGo!');
  check('"Nuestra historia" visible desde la bienvenida', (await text(A)).includes('por Mati y por ir'));
  await shot(A, '00-nuestra-historia');
  await A.page.goto(APP, { waitUntil: 'networkidle0' });
  await A.page.goto(`${APP}#/ingresar`, { waitUntil: 'networkidle0' });
  await A.page.waitForSelector('#email');
  await shot(A, '01b-ingresar');
  await A.page.goto(APP, { waitUntil: 'networkidle0' });
  await waitText(A, 'Información real del lugar');
  // Botón de Google: inicia el flujo OAuth real de Supabase Auth.
  check('Botón "Continuar con Google" visible (proveedor configurado)', (await text(A)).includes('Continuar con Google'));
  const [authReq] = await Promise.all([
    A.page.waitForRequest((r) => r.url().includes('/auth/v1/authorize') && r.url().includes('provider=google'), { timeout: 10000 }),
    A.page.click('[data-action="oauth"][data-provider="google"]'),
  ]);
  check('Google redirige al endpoint OAuth de Supabase', /redirect_to=/.test(authReq.url()), authReq.url().split('?')[0]);
  await A.page.goto(APP, { waitUntil: 'networkidle0' });

  await signup(A, 'Ana', `ana-${Date.now()}@test.cl`);
  await waitText(A, 'No hay solicitudes disponibles');
  check('Registro de A y explorar sin datos ficticios', (await text(A)).includes('No hay solicitudes disponibles'));
  check('Aviso de pagos visible (modo prueba, sin dinero real)', (await text(A)).includes('modo prueba: aún no se mueve dinero real'));

  // Validación de formulario en el cliente.
  await open(A, `#/pedir`);
  await A.page.waitForSelector('#ask');
  await A.page.click('form button[type="submit"]');
  await waitText(A, 'Cuéntanos un poco más');
  check('Formulario vacío muestra errores por campo', true);

  // ---- 1. A crea una solicitud ----
  // "La app entiende lo que escribes" (lugar y plazo) — antes de usar el ayudante normal.
  await open(A, '#/pedir');
  await A.page.waitForSelector('#ask');
  await A.page.type('#ask', '¿Está abierta la farmacia de la plaza? lo necesito en una hora');
  await waitText(A, 'Entendí:');
  const und = await A.page.evaluate(() => ({ addr: document.querySelector('#addr').value, exp: document.querySelector('#exp').value, txt: document.querySelector('#understood').textContent }));
  check('La app entiende lugar, plazo y tema de la pregunta', und.addr === 'Farmacia de la plaza' && und.exp === '60' && /Salud/.test(und.txt), JSON.stringify(und));
  await shot(A, '02b-entiende');
  const submitA = await createRequest(A, '¿Hay fila en BancoEstado?');
  await shot(A, '02-crear-solicitud');
  const reqId = await submitA();
  {
    const [q] = (await stack.admin.query(`select title, category_slug, evidence_type, expires_at - created_at > interval '115 minutes' as two_h from public.requests where id = $1`, [reqId])).rows;
    check('Pedir en 3 toques: título y tema salen solos de la pregunta', q.title === '¿Hay fila en BancoEstado?' && q.category_slug === 'banco' && q.evidence_type === 'foto_texto' && q.two_h, JSON.stringify(q));
  }
  await waitText(A, 'Esperando que un colaborador acepte');
  await shot(A, '03-detalle-solicitante');
  check('1. A crea la solicitud', /^[0-9a-f-]{36}$/.test(reqId), reqId);

  // ---- 2-3. B inicia sesión y encuentra la solicitud ----
  await signup(B, 'Benja', `benja-${Date.now()}@test.cl`);
  await waitText(B, '¿Hay fila en BancoEstado?');
  await shot(B, '04-explorar-colaborador');
  check('2-3. B se registra y ve la solicitud real en Explorar', true);
  // Filtros.
  const fwdDisabled = await B.page.$eval('[data-hist="fwd"]', (b) => b.disabled);
  await B.page.evaluate((id) => { location.hash = `#/solicitud/${id}`; }, reqId);
  await waitText(B, 'Lo hago yo');
  await click(B, '[data-hist="back"]');
  await B.page.waitForFunction(() => location.hash === '#/explorar', { timeout: 10000 });
  await waitText(B, '¿Hay fila en BancoEstado?');
  await click(B, '[data-hist="fwd"]');
  await B.page.waitForFunction((id) => location.hash === `#/solicitud/${id}`, { timeout: 10000 }, reqId);
  await waitText(B, 'Lo hago yo');
  await click(B, '[data-hist="back"]');
  await B.page.waitForFunction(() => location.hash === '#/explorar', { timeout: 10000 });
  check('Botones ← Atrás y Adelante → funcionan como un navegador', fwdDisabled === true);
  const noCats = await B.page.$('[data-action="cat"]');
  check('Explorar ya no muestra la fila de categorías', noCats === null);
  await B.page.type('#q', 'farmacia');
  await waitText(B, 'No hay solicitudes disponibles');
  await B.page.$eval('#q', (el) => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await waitText(B, '¿Hay fila en BancoEstado?');
  check('Búsqueda por texto', true);

  // ---- 4. B acepta ----
  await click(B, `a[href="#/solicitud/${reqId}"]`);
  await click(B, '[data-action="accept"]');
  await waitText(B, 'Entregar evidencia');
  check('4. B acepta la solicitud', true);

  // ---- 5. B entrega foto y texto ----
  await B.page.click('[data-action="submit"]');
  await waitText(B, 'requiere al menos una foto');
  check('Validación: sin foto no permite enviar', true);
  check('No hay selector de galería ni de archivos en la entrega', (await B.page.$$('.deliver input[type="file"]')).length === 0);
  await B.ctx.overridePermissions(APP, ['camera']);
  await B.page.$eval('[data-action="camera"]', (el) => el.scrollIntoView({ block: 'center' }));
  const hit = await B.page.$eval('[data-action="camera"]', (el) => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return top === el || el.contains(top) ? 'ok' : (top?.outerHTML ?? 'null').slice(0, 200); });
  if (hit !== 'ok') console.log('Botón cámara tapado por:', hit);
  await B.page.click('[data-action="camera"]');
  await B.page.waitForSelector('.camera video');
  await B.page.waitForFunction(() => { const v = document.querySelector('.camera video'); return v && v.videoWidth > 0; }, { timeout: 15000 });
  await shot(B, '05a-camara');
  await B.page.click('.camera [data-c="shot"]');
  await B.page.waitForSelector('.camera', { hidden: true });
  await B.page.waitForFunction(() => document.querySelector('.photo.ok') !== null, { timeout: 20000 });
  check('Foto tomada con la cámara en vivo de la app', true);
  await B.page.type('#ev-text', 'Hay solo 3 personas en la fila y 2 cajas atendiendo.');
  await shot(B, '05-entregar-evidencia');
  await B.page.click('[data-action="submit"]');
  await waitText(B, 'Esperando revisión del solicitante');
  check('5. B entrega fotografía y texto', true);
  const [obj] = (await stack.admin.query(`select name, metadata from storage.objects where name like $1`, [`${reqId}/%`])).rows;
  check('La foto quedó en Storage privado y comprimida', obj && obj.metadata.size < 1_000_000, `${obj?.metadata.size} bytes`);
  {
    // Marca de agua: franja inferior con borde naranja a la izquierda y texto blanco.
    const file = path.join('/tmp/mtigo-e2e/storage', 'evidence', obj.name);
    await sharp(file).toFile(path.join(SHOTS, '05b-foto-con-marca.jpg'));
    const meta = await sharp(file).metadata();
    const size = Math.max(16, Math.round(meta.width / 38));
    const bandH = size * 2 + Math.round(size * 0.6) * 3;
    const region = async (r) => sharp(await sharp(file).extract(r).png().toBuffer()).stats();
    const stripe = await region({ left: 0, top: meta.height - bandH + 4, width: 3, height: bandH - 8 });
    const [r, g, b] = stripe.channels.map((c) => c.mean);
    const text = await region({ left: size, top: meta.height - bandH, width: Math.round(meta.width * 0.6), height: bandH });
    const top = await region({ left: size, top: 0, width: Math.round(meta.width * 0.6), height: bandH });
    const noTextOnTop = top.channels.slice(0, 3).some((c) => c.max < 235);
    const whiteText = text.channels.slice(0, 3).every((c) => c.max >= 235);
    check('La foto tiene la marca de agua (borde naranja y texto)', r > 180 && b < 110 && g > 90 && whiteText && noTextOnTop, `rgb=${r.toFixed(0)},${g.toFixed(0)},${b.toFixed(0)} textoBlanco=${whiteText}`);
  }

  // ---- 6. A revisa ----
  await open(A, `#/avisos`);
  await waitText(A, 'Evidencia entregada');
  await shot(A, '06-avisos');
  check('Aviso interno "Evidencia entregada" para A', true);
  await open(A, `#/solicitud/${reqId}`);
  await waitText(A, 'Hay solo 3 personas');
  await A.page.waitForFunction(() => [...document.querySelectorAll('.photo img')].some((i) => i.complete && i.naturalWidth > 0), { timeout: 15000 });
  const imgW = await A.page.$eval('.photo img', (i) => i.naturalWidth);
  await shot(A, '07-revisar-evidencia');
  check('6. A ve el texto y la foto (URL firmada)', imgW > 0 && imgW <= 1600, `ancho ${imgW}px`);

  // ---- 7. A aprueba ----
  await click(A, '[data-action="approve"]');
  await confirmDialog(A);
  await waitText(A, 'Aprobada');
  check('7. A aprueba la evidencia', true);

  // ---- 7b. Pago directo (MtiGo! no mueve dinero) ----
  await waitText(A, 'Paga $1.500 a Benja');
  await waitText(A, 'No dejó un link de pago');
  // B agrega su link de pago en el perfil.
  await open(B, '#/perfil');
  await waitText(B, 'Cómo te pagan');
  await B.page.type('#paylink', 'http://no-seguro.cl');
  await click(B, '[data-action="pay-save"]');
  await waitText(B, 'debe empezar con https://');
  await B.page.$eval('#paylink', (el) => { el.value = ''; });
  await B.page.type('#paylink', 'https://link.mercadopago.cl/benja-e2e');
  await B.page.type('#paynote', 'También acepto efectivo');
  await click(B, '[data-action="pay-save"]');
  await waitText(B, 'Forma de pago guardada');
  await open(A, `#/solicitud/${reqId}`);
  await waitText(A, 'Abrir link de pago');
  await waitText(A, 'link.mercadopago.cl');
  await waitText(A, 'También acepto efectivo');
  await shot(A, '07b-pagar');
  check('Al aprobar, A ve el link de pago de B (solo https)', true);
  await click(A, '[data-action="pay-sent"]');
  await confirmDialog(A);
  await waitText(A, 'Esperando que Benja lo confirme');
  await open(B, `#/solicitud/${reqId}`);
  await waitText(B, 'Ana dice que ya te pagó');
  await click(B, '[data-action="pay-received"]');
  await confirmDialog(B);
  await waitText(B, 'Confirmaste que recibiste el pago');
  await open(A, `#/solicitud/${reqId}`);
  await waitText(A, 'Benja confirmó que recibió tu pago');
  check('"Ya pagué" → "Recibí el pago" con avisos para ambos', true);

  // ---- 7c. "Aprobar y pagar" con Mercado Pago (simulado, modo prueba) ----
  await stack.admin.query(`update public.requests set status = 'cancelada' where status = 'disponible' and requester_id = (select id from public.profiles where display_name = 'Ana')`);
  await open(B, '#/perfil');
  await waitText(B, 'Conectar Mercado Pago');
  await click(B, '[data-action="mp-on"]');
  await B.page.waitForFunction(() => location.hash === '#/perfil' && /Mercado Pago conectado/.test(document.body.innerText), { timeout: 20000 });
  check('B conecta su Mercado Pago (OAuth) y vuelve a su perfil', true);
  const submitMp = await createRequest(A, '¿Cuánta gente hay en la feria?', 'texto');
  const reqMp = await submitMp();
  await open(B, `#/solicitud/${reqMp}`);
  await click(B, '[data-action="accept"]');
  await B.page.waitForSelector('#ev-text');
  await click(B, '[data-action="qa"][data-q="👍 Poca gente"]');
  await B.page.type('#ev-text', ' · unas 20 personas');
  await B.page.click('[data-action="submit"]');
  await waitText(B, 'Esperando revisión');
  await open(A, `#/solicitud/${reqMp}`);
  await waitText(A, 'Aprobar y pagar $1.500');
  await waitText(A, 'Modo prueba');
  await shot(A, '07c-aprobar-y-pagar');
  await click(A, '[data-action="pay-mp"]');
  await A.page.waitForFunction((id) => location.hash === `#/solicitud/${id}`, { timeout: 20000 }, reqMp);
  await waitText(A, 'Pagado con Mercado Pago', 20000);
  await shot(A, '07d-pagado-mp');
  const [mpRow] = (await stack.admin.query(`select status, amount_clp, fee_clp from public.mp_payments where request_id = $1 and status = 'aprobado'`, [reqMp])).rows;
  const [rqMp] = (await stack.admin.query(`select status from public.requests where id = $1`, [reqMp])).rows;
  const pref = fakeMp.log.preferences.at(-1);
  check('A paga en Mercado Pago y la solicitud se aprueba sola', rqMp.status === 'aprobada' && mpRow?.amount_clp === 1500, JSON.stringify({ rqMp, mpRow }));
  check('Comisión de MtiGo! (10%) va en marketplace_fee; el dinero va al colaborador', pref.marketplace_fee === 150 && mpRow.fee_clp === 150);
  await open(B, `#/solicitud/${reqMp}`);
  await waitText(B, 'Ana te pagó $1.500');
  const [evq] = (await stack.admin.query(`select body_text from public.evidence_submissions where request_id = $1`, [reqMp])).rows;
  check('Respuesta rápida en 2 toques llega tal cual', evq.body_text === '👍 Poca gente · unas 20 personas', evq.body_text);
  // Modo oscuro automático (según el sistema).
  await A.page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await open(A, '#/explorar');
  await new Promise((r) => setTimeout(r, 800));
  const bg = await A.page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  check('Modo oscuro automático de noche', bg === 'rgb(20, 17, 15)', bg);
  await shot(A, '16-oscuro-explorar');
  await open(A, '#/pedir');
  await A.page.waitForSelector('#ask');
  await shot(A, '17-oscuro-pedir');
  await A.page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  const payId = [...fakeMp.payments.keys()].at(-1);
  const wh = await fetch(`${stack.url}/functions/v1/mp-webhook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'payment', data: { id: payId }, user_id: fakeMp.SELLER_ID }) }).then((r) => r.json());
  check('Aviso repetido de Mercado Pago no paga dos veces', wh.r === 'ya_pagado', wh.r);

  // ---- 8. Historial para ambos ----
  for (const p of [A, B]) {
    await open(p, `#/solicitud/${reqId}`);
    await waitText(p, 'Historial');
    await p.page.click('details.card > summary');
    const t = await text(p);
    const ok = ['Disponible', 'Aceptada', 'En proceso', 'Evidencia entregada', 'Aprobada'].every((s) => t.includes(s));
    check(`8. ${p.label} consulta el historial completo`, ok, ok ? '' : t.slice(t.indexOf('Historial')));
  }
  await shot(A, '08-historial');
  await open(B, `#/actividad`);
  await B.page.click('[data-t="collab"]');
  await waitText(B, '¿Hay fila en BancoEstado?');
  await shot(B, '09-actividad-colaborador');
  check('Historial de colaboraciones de B', true);

  // ---- 9. Persistencia al cerrar y abrir la app ----
  const pageA2 = await A.ctx.newPage();
  await A.page.close();
  await pageA2.setViewport({ width: 360, height: 720, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await pageA2.goto(`${APP}#/actividad`, { waitUntil: 'networkidle0' });
  await pageA2.waitForFunction(() => document.body.innerText.includes('¿Hay fila en BancoEstado?') && document.body.innerText.includes('Aprobada'), { timeout: 15000 });
  A.page = pageA2;
  check('9. Sesión y datos persisten al cerrar y volver a abrir', true);

  // ---- Cuenta social (Google): aceptación explícita de términos ----
  const gEmail = `gabi-${Date.now()}@gmail.com`;
  await fetch(`${stack.url}/auth/v1/signup`, { method: 'POST', headers: { apikey: stack.anonKey, 'content-type': 'application/json' },
    body: JSON.stringify({ email: gEmail, password: 'clave-segura-1', data: { full_name: 'Gabriela Soto' } }) });
  const G = await phone('G');
  await G.page.goto(`${APP}#/ingresar`, { waitUntil: 'networkidle0' });
  await G.page.type('#email', gEmail); await G.page.type('#pw', 'clave-segura-1');
  await G.page.click('form button[type="submit"]');
  await waitText(G, 'Antes de comenzar');
  check('Cuenta sin términos aceptados ve la pantalla de aceptación', (await text(G)).includes('¡Hola, Gabriela Soto!'));
  await shot(G, '13-aceptar-terminos');
  await G.page.click('[data-action="accept"]');
  await waitText(G, 'Debes aceptar');
  await G.page.click('#terms');
  await G.page.click('[data-action="accept"]');
  await G.page.waitForFunction(() => location.hash === '#/explorar', { timeout: 10000 });
  check('Tras aceptar términos entra a Explorar', true);
  await G.ctx.close();

  // ---- Usuario no autorizado ----
  await signup(C, 'Carla', `carla-${Date.now()}@test.cl`);
  await open(C, `#/solicitud/${reqId}`);
  await waitText(C, 'no existe o no tienes acceso');
  check('Tercero no puede ver la solicitud ni la evidencia', true);
  const photoPath = obj.name;
  const leaked = await C.page.evaluate(async (url, key, p) => {
    const token = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.includes('auth-token')))).access_token;
    const r = await fetch(`${url}/storage/v1/object/sign/evidence`, { method: 'POST', headers: { apikey: key, authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ expiresIn: 60, paths: [p] }) });
    return (await r.json())[0].signedURL;
  }, stack.url, stack.anonKey, photoPath);
  check('Tercero no obtiene URL de la foto privada', leaked === null);
  const direct = await C.page.evaluate(async (url, key) => {
    const token = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.includes('auth-token')))).access_token;
    const r = await fetch(`${url}/rest/v1/requests?select=id,status`, { method: 'PATCH', headers: { apikey: key, authorization: `Bearer ${token}`, 'content-type': 'application/json', prefer: 'return=representation' }, body: JSON.stringify({ status: 'cancelada' }) });
    return r.status;
  }, stack.url, stack.anonKey);
  check('Escritura directa a la API rechazada (permiso denegado)', direct === 401 || direct === 403, `HTTP ${direct}`);

  // ---- Rechazo con motivo ----
  const submit2 = await createRequest(A, '¿Está abierta la farmacia?', 'texto');
  const req2 = await submit2();
  await open(B, `#/solicitud/${req2}`);
  await click(B, '[data-action="accept"]');
  await B.page.waitForSelector('#ev-text');
  await B.page.type('#ev-text', 'No pude ver bien.');
  await B.page.click('[data-action="submit"]');
  await waitText(B, 'Esperando revisión');
  await open(A, `#/solicitud/${req2}`);
  await click(A, '[data-action="reject"]');
  await A.page.click('.modal [data-r="ok"]');
  await waitText(A, 'Mínimo 5 caracteres');
  await A.page.type('.modal textarea', 'La respuesta no confirma si está abierta');
  await confirmDialog(A);
  await waitText(A, 'Motivo del rechazo');
  check('Rechazo exige motivo y queda visible', (await text(A)).includes('La respuesta no confirma si está abierta'));
  await open(B, `#/solicitud/${req2}`);
  await waitText(B, 'La respuesta no confirma si está abierta');
  check('El colaborador ve el motivo del rechazo', true);

  // ---- Aceptación simultánea desde dos teléfonos ----
  const submit3 = await createRequest(A, '¿Hay estacionamiento en el supermercado?', 'texto');
  const req3 = await submit3();
  await Promise.all([B, C].map((p) => open(p, `#/solicitud/${req3}`)));
  await Promise.all([B, C].map((p) => p.page.waitForSelector('[data-action="accept"]')));
  await Promise.all([B, C].map((p) => p.page.click('[data-action="accept"]')));
  await new Promise((r) => setTimeout(r, 2500));
  const winners = (await stack.admin.query(`select count(*)::int n from public.request_assignments where request_id = $1`, [req3])).rows[0].n;
  const tB = await text(B); const tC = await text(C);
  const lostMsg = [tB, tC].filter((t) => t.includes('Otro colaborador aceptó')).length;
  const wonUi = [tB, tC].filter((t) => t.includes('Entregar evidencia')).length;
  check('Aceptación simultánea: una sola asignación', winners === 1, `asignaciones=${winners}`);
  check('Aceptación simultánea: un ganador y un aviso al perdedor en la interfaz', wonUi === 1 && lostMsg >= 1, `ganador=${wonUi} avisos=${lostMsg}`);

  // ---- Solicitud gratis (solidaria) ----
  const submitFree = await createRequest(A, '¿Está abierta la biblioteca?', 'texto');
  await A.page.click('[data-action="reward"][data-v="0"]');
  const reqFree = await submitFree();
  await waitText(A, 'solicitud solidaria');
  await open(B, '#/explorar');
  await B.page.select('#reward', 'free');
  await waitText(B, '¿Está abierta la biblioteca?');
  check('Solicitud gratis: se crea y aparece con el filtro "Solo gratis"', (await text(B)).includes('Gratis'));
  await shot(B, '14-gratis');
  await B.page.select('#reward', '');
  void reqFree;

  // ---- Solicitud vencida ----
  const submit4 = await createRequest(A, 'Solicitud que vencerá pronto', 'texto');
  const req4 = await submit4();
  await stack.admin.query(`update public.requests set created_at = now() - interval '2 hours', expires_at = now() - interval '1 minute' where id = $1`, [req4]);
  await open(B, `#/explorar`);
  await new Promise((r) => setTimeout(r, 800));
  check('Solicitud vencida no aparece en Explorar', !(await text(B)).includes('Solicitud que vencerá pronto'));
  await open(A, `#/solicitud/${req4}`);
  await waitText(A, 'Vencida');
  check('El solicitante la ve como Vencida', true);

  // ---- Perfil, avisos de red y capturas extra ----
  await open(B, `#/perfil`);
  await waitText(B, 'Eliminar mi cuenta');
  await shot(B, '10-perfil');
  // Geolocalización real del navegador (permiso concedido) + mapa.
  await A.ctx.overridePermissions(APP, ['geolocation']);
  await A.page.setGeolocation({ latitude: -39.2795, longitude: -72.2280, accuracy: 15 });
  const submit5 = await createRequest(A, '¿Cuánta gente hay en la costanera?', 'foto');
  await click(A, '[data-action="loc"]');
  await waitText(A, 'Ubicación agregada');
  await A.page.select('#radius', '1000');
  await shot(A, '11-crear-con-ubicacion');
  const req5 = await submit5();
  const [r5] = (await stack.admin.query(`select lat, lng, radius_m from public.requests where id = $1`, [req5])).rows;
  check('Ubicación del dispositivo guardada solo al publicar', Number(r5.lat) === -39.2795 && r5.radius_m === 1000, JSON.stringify(r5));
  await open(B, `#/explorar`);
  await waitText(B, '¿Cuánta gente hay en la costanera?');
  await B.page.click('[data-action="view"][data-v="map"]');
  await B.page.waitForSelector('#map .pin-inner', { timeout: 15000 });
  await shot(B, '12-mapa');
  check('Mapa OpenStreetMap con marcador de la solicitud real', true);
  await B.ctx.overridePermissions(APP, ['geolocation']);
  await B.page.setGeolocation({ latitude: -39.2826, longitude: -72.2272, accuracy: 20 });
  await B.page.click('[data-action="view"][data-v="list"]');
  await B.page.click('[data-action="near"]');
  await waitText(B, 'A menos de 5 km');
  await B.page.waitForFunction(() => /· \d{3} m/.test(document.body.innerText), { timeout: 15000 });
  const distM = await B.page.evaluate(() => /· (\d{3}) m/.exec(document.body.innerText)[1]);
  check('"Cerca de mí" calcula la distancia real', Number(distM) >= 330 && Number(distM) <= 370, `${distM} m`);

  // ---- Avisos cerca de ti (como Uber) + envío push ----
  await open(B, '#/explorar');
  await waitText(B, '¿Te avisamos cuando alguien pida algo cerca de ti?');
  check('Explorar invita a activar avisos cercanos', true);
  await open(B, '#/perfil');
  await waitText(B, 'Avisos cerca de ti');
  await click(B, '[data-action="zone"]');
  await waitText(B, 'Zona guardada');
  const [zb] = (await stack.admin.query(`select pp.alert_lat::text lat, pp.alert_lng::text lng from public.profile_private pp join public.profiles p on p.id = pp.user_id where p.display_name = 'Benja'`)).rows;
  check('La zona de B se guarda aproximada (~100 m)', zb.lat === '-39.2830' && zb.lng === '-72.2270', JSON.stringify(zb));
  await waitText(B, 'Tu zona se actualiza sola');
  await click(B, '[data-action="radius"][data-m="1000"]');
  await waitText(B, 'Te avisaremos hasta 1 km');
  await shot(B, '15-avisos-cerca');
  const bId = (await stack.admin.query(`select id from public.profiles where display_name = 'Benja'`)).rows[0].id;
  const fakeToken = 'e2e-fcm-token-benja-' + 'k'.repeat(40);
  await stack.admin.query(`insert into public.push_devices (token, user_id) values ($1, $2) on conflict do nothing`, [fakeToken, bId]);
  const submit6 = await createRequest(A, '¿Hay mesas en el café de la costanera?', 'texto');
  await click(A, '[data-action="loc"]');
  await waitText(A, 'Ubicación agregada');
  const req6 = await submit6();
  const [n6] = (await stack.admin.query(`select title, push_state from public.notifications where user_id = $1 and request_id = $2`, [bId, req6])).rows;
  check('B recibe "📍 A … m de ti" al publicarse cerca', !!n6 && /^📍 A \d+ m de ti · \$1\.500$/.test(n6.title), n6?.title);
  await open(B, '#/avisos');
  await waitText(B, 'm de ti · $1.500');
  check('El aviso cercano aparece en la campana de la app', true);
  // Envío push real contra la API (PostgREST) con Firebase simulado.
  const { generateKeyPairSync } = await import('node:crypto');
  const { runPush } = await import('../../supabase/functions/push-send/push.ts');
  const fcmSent = [];
  const realFetch = globalThis.fetch;
  const fakeFetch = async (url, init) => {
    if (url === 'https://oauth.e2e/token') return new Response(JSON.stringify({ access_token: 'ya29.e2e' }));
    if (String(url).startsWith('https://fcm.googleapis.com/')) { fcmSent.push(JSON.parse(init.body).message); return new Response('{"name":"ok"}'); }
    return realFetch(url, init);
  };
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pushResult = await runPush({
    supabaseUrl: stack.url, serviceKey: signJwt({ role: 'service_role', iss: 'supabase', iat: 1700000000, exp: 2100000000 }),
    serviceAccount: { project_id: 'mtigo-e2e', client_email: 'push@e2e', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), token_uri: 'https://oauth.e2e/token' },
    fetch: fakeFetch,
  });
  const toB = fcmSent.find((m) => m.token === fakeToken && m.data.request_id === req6);
  check('Push enviado al celular de B (Firebase) y abre la solicitud', !!toB && toB.data.url === `#/solicitud/${req6}` && toB.notification.title === n6.title, JSON.stringify(pushResult));
  const [st6] = (await stack.admin.query(`select push_state from public.notifications where user_id = $1 and request_id = $2`, [bId, req6])).rows;
  check('La notificación queda marcada como enviada', st6.push_state === 'enviada', st6.push_state);

  // ---- Eliminación de cuenta ----
  await open(C, `#/perfil`);
  await click(C, '[data-action="delete"]');
  await C.page.type('.modal input', 'ELIMINAR');
  await confirmDialog(C);
  await C.page.waitForFunction(() => location.hash === '#/bienvenida', { timeout: 15000 });
  const left = (await stack.admin.query(`select count(*)::int n from auth.users where raw_user_meta_data->>'display_name' = 'Carla'`)).rows[0].n;
  check('Eliminación de cuenta desde la app borra el usuario', left === 0);

  const relevantErrors = consoleErrors.filter((e) => !/tile\.openstreetmap\.org|ERR_NAME_NOT_RESOLVED|ERR_TUNNEL|ERR_CONNECTION|Failed to load resource/.test(e));
  check('Sin errores de JavaScript en consola', relevantErrors.length === 0, relevantErrors.join(' | '));
} catch (e) {
  console.error('ERROR:', e.message);
  for (const p of (globalThis.__phones ?? [])) {
    try { console.error(`--- Pantalla ${p.label} (${await p.page.evaluate(() => location.hash)}):\n`, (await p.page.evaluate(() => document.body.innerText)).slice(0, 600)); } catch { /* cerrada */ }
  }
  if (consoleErrors.length) console.error('Consola:', consoleErrors.join('\n'));
  process.exitCode = 1;
} finally {
  await browser?.close();
  server?.close();
  await stack.stop();
  rmSync(path.join(root, 'dist-e2e'), { recursive: true, force: true });
  const ok = results.filter((r) => r.ok).length;
  console.log(`\nResultado E2E: ${ok}/${results.length} verificaciones correctas`);
}
