/* End-to-end test of the planner app with a fake Google (sign-in, Drive app folder, Calendar) in memory.
 * Prints counts and checks only: it never prints planner content.
 * Usage: serve this folder at http://localhost:8765/ (python3 -m http.server 8765), then
 *   node tests/e2e.js <screenshot-folder> <planner-backup.json>   (needs Playwright with Chromium) */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const BASE = 'http://localhost:8765/';
const OUT = process.argv[2] || '/tmp/shots';
const BACKUP = process.argv[3];
fs.mkdirSync(OUT, { recursive: true });
const fails = [];
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) fails.push(msg); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---- fake Google ---- */
const G = { files: new Map(), cal: new Map(), n: 0, log: [] };
const backup = JSON.parse(fs.readFileSync(BACKUP, 'utf8'));
const todos = new Map(backup.planner.data.todos.map(t => [t.id, t]));
const pad = n => String(n).padStart(2, '0');
function evFromSig(tid, p) {
  const t = todos.get(tid); if (!t || !p || p.gone || !p.eventId) return null;
  const [date, time, dur] = p.sig.split('|');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const e = { id: p.eventId, summary: t.text, description: 'From Planner · id ' + tid, status: 'confirmed' };
  if (!time) { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); e.start = { date }; e.end = { date: d.toISOString().slice(0, 10) }; }
  else {
    const [h, m] = time.split(':').map(Number), mins = h * 60 + m + (Number(dur) || 30);
    e.start = { dateTime: date + 'T' + time + ':00+01:00' }; e.end = { dateTime: date + 'T' + pad(Math.floor(mins / 60) % 24) + ':' + pad(mins % 60) + ':00+01:00' };
  }
  return e;
}
Object.entries(backup.gcal.pushed).forEach(([tid, p]) => { const e = evFromSig(tid, p); if (e) G.cal.set(e.id, e); });
G.cal.set('ext1', { id: 'ext1', summary: 'Fake seminar', status: 'confirmed', start: { dateTime: '2026-12-09T14:00:00+01:00' }, end: { dateTime: '2026-12-09T16:00:00+01:00' }, htmlLink: 'https://calendar.google.com/x' });
const startMs = e => new Date(e.start.dateTime || e.start.date + 'T00:00:00+01:00').getTime();
const count = (re) => G.log.filter(l => re.test(l)).length;

async function google(route) {
  const req = route.request(), url = new URL(req.url()), m = req.method(), p = url.pathname;
  G.log.push(m + ' ' + p);
  if (!/^Bearer tok-/.test(req.headers()['authorization'] || '')) return route.fulfill({ status: 401, json: { error: { message: 'no auth' } } });
  const json = (o, s) => route.fulfill({ status: s || 200, contentType: 'application/json', body: JSON.stringify(o) });
  if (p === '/drive/v3/files' && m === 'GET') {
    const name = /name='([^']+)'/.exec(url.searchParams.get('q'))[1];
    return json({ files: [...G.files.entries()].filter(([, f]) => f.name === name).map(([id, f]) => ({ id, name: f.name })) });
  }
  let x;
  if ((x = /^\/drive\/v3\/files\/([^/]+)$/.exec(p)) && m === 'GET') { const f = G.files.get(x[1]); return f ? route.fulfill({ status: 200, contentType: 'application/json', body: f.text }) : json({ error: { message: 'nf' } }, 404); }
  if ((x = /^\/upload\/drive\/v3\/files\/([^/]+)$/.exec(p)) && m === 'PATCH') { const f = G.files.get(x[1]); if (!f) return json({ error: {} }, 404); f.text = req.postData(); f.writes++; return json({ id: x[1] }); }
  if (p === '/upload/drive/v3/files' && m === 'POST') {
    const body = req.postData(), parts = body.split(/--planner[a-z0-9]+/).filter(s => s.includes('Content-Type'));
    const meta = JSON.parse(parts[0].split('\r\n\r\n')[1].trim()), text = parts[1].split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, '');
    const id = 'f' + (++G.n); G.files.set(id, { name: meta.name, text, writes: 1 }); return json({ id });
  }
  const base = '/calendar/v3/calendars/primary/events';
  if (p === base && m === 'GET') {
    const a = new Date(url.searchParams.get('timeMin')).getTime(), b = new Date(url.searchParams.get('timeMax')).getTime();
    return json({ items: [...G.cal.values()].filter(e => { const s = startMs(e); return s >= a && s < b; }) });
  }
  if (p === base && m === 'POST') { const e = Object.assign({ id: 'new' + (++G.n), status: 'confirmed', htmlLink: 'https://calendar.google.com/e' }, JSON.parse(req.postData())); G.cal.set(e.id, e); return json(e); }
  if ((x = new RegExp('^' + base + '/([^/]+)$').exec(p))) {
    const id = decodeURIComponent(x[1]), e = G.cal.get(id);
    if (!e) return json({ error: { message: 'Not Found' } }, 404);
    if (m === 'PATCH') { Object.assign(e, JSON.parse(req.postData())); return json(e); }
    if (m === 'DELETE') { G.cal.delete(id); return route.fulfill({ status: 204, body: '' }); }
  }
  return json({ error: { message: 'unhandled ' + m + ' ' + p } }, 400);
}
const GIS = `window.google={accounts:{oauth2:{
  initTokenClient(cfg){const c={callback:cfg.callback,requestAccessToken(o){window.__gis=(window.__gis||0)+1;setTimeout(()=>c.callback({access_token:'tok-'+Date.now(),expires_in:3599,scope:cfg.scope}),40);}};return c;},
  hasGrantedAllScopes(){return true;},revoke(t,cb){cb&&cb();}}}};`;

async function setup(ctx) {
  await ctx.route('https://accounts.google.com/gsi/client', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: GIS }));
  await ctx.route('https://www.googleapis.com/**', google);
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
}
function watch(page, tag) {
  const errs = [];
  page.on('pageerror', e => errs.push(tag + ' pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push(tag + ' console: ' + m.text()); });
  return errs;
}
const drivePlanner = () => { const f = [...G.files.values()].find(f => f.name === 'planner.json'); return f ? JSON.parse(f.text) : null; };
async function waitFor(fn, ms, what) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(150); } console.log('  (timed out waiting for ' + what + ')'); return false; }

(async () => {
  const browser = await chromium.launch();
  const common = { timezoneId: 'Europe/Luxembourg', locale: 'en-GB', serviceWorkers: 'block' };

  /* ===== laptop ===== */
  const A = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 860 }, permissions: ['clipboard-read', 'clipboard-write'] }, common));
  await setup(A);
  const pa = await A.newPage(); const errA = watch(pa, 'laptop');
  await pa.goto(BASE); await pa.waitForSelector('.pl-title');
  check(await pa.isVisible('[aria-label="Settings"]'), 'settings button shows in the header');
  check(/Google not connected/.test(await pa.textContent('.pl-status')), 'header says Google is not connected yet');
  await pa.screenshot({ path: OUT + '/1-empty.png' });

  await pa.click('[aria-label="Settings"]');
  await pa.waitForSelector('.pa-dialog');
  await pa.screenshot({ path: OUT + '/2-settings.png' });
  const [fc] = await Promise.all([pa.waitForEvent('filechooser'), pa.click('text=Load backup…')]);
  await fc.setFiles(BACKUP);
  await pa.getByRole('button', { name: 'Load backup', exact: true }).click();
  await sleep(300);
  const nTodos = await pa.evaluate(() => JSON.parse(localStorage.getItem('classical-planner-v1')).todos.length);
  check(nTodos === backup.planner.data.todos.length, 'backup loaded: ' + nTodos + ' to-dos on this device');

  await pa.fill('#pa-cid', 'test-123.apps.googleusercontent.com');
  await pa.click('.pa-dialog button:has-text("Connect")');
  await waitFor(() => G.files.size >= 2 && drivePlanner(), 15000, 'first sync');
  await sleep(4500);
  const dp = drivePlanner();
  check(dp && dp.data.todos.length >= nTodos, 'planner saved to Drive (' + (dp && dp.data.todos.length) + ' to-dos)');
  const gmap = JSON.parse([...G.files.values()].find(f => f.name === 'gcal.json').text);
  check(Object.keys(gmap.pushed).length >= 160, 'event map saved to Drive (' + Object.keys(gmap.pushed).length + ' entries)');
  const c1 = { create: count(/^POST \/calendar/), patch: count(/^PATCH \/calendar/), del: count(/^DELETE \/calendar/) };
  console.log('  first sync calendar calls:', JSON.stringify(c1));
  check(c1.create <= 10 && c1.patch <= 40, 'first sync did not recreate or rewrite the existing events');
  await pa.keyboard.press('Escape');
  await pa.waitForTimeout(500);
  const st = await pa.textContent('.pl-status');
  check(/synced/i.test(st) && !/not connected|sign in/i.test(st), 'header shows a fresh sync');
  await pa.screenshot({ path: OUT + '/3-laptop-synced.png' });

  // weekly review: cancel, then copy-paste
  await pa.click('[role=tab]:has-text("Review")');
  await pa.click('button:has-text("Analyse")');
  await pa.waitForSelector('.pa-dialog');
  await pa.screenshot({ path: OUT + '/4-review-dialog.png' });
  await pa.click('.pa-dialog button:has-text("Cancel")');
  await sleep(300);
  check(!(await pa.isVisible('.pa-dialog')) && !(await pa.locator('text=didn’t come through').count()), 'cancelling the review shows no error');
  await pa.click('button:has-text("Analyse")');
  await pa.click('.pa-dialog button:has-text("Copy prompt")');
  const clip = await pa.evaluate(() => navigator.clipboard.readText());
  check(/accountability coach/.test(clip), 'prompt copied to the clipboard (' + clip.length + ' chars)');
  await pa.fill('#pa-ans', 'MOOD OF THE WEEK\n• Test review saved from the app.');
  await pa.click('.pa-dialog button:has-text("Save review")');
  await pa.waitForSelector('text=Test review saved from the app.');
  check(true, 'pasted review is shown in the Review tab');
  await pa.screenshot({ path: OUT + '/5-review-saved.png' });

  // add a to-do on the laptop
  await pa.click('[role=tab]:has-text("Day")');
  await pa.fill('input[data-new-todo]', 'Laptop task one'); await pa.press('input[data-new-todo]', 'Enter');
  await waitFor(() => { const d = drivePlanner(); return d && d.data.todos.some(t => t.text === 'Laptop task one'); }, 10000, 'laptop autosave');
  check(drivePlanner().data.todos.some(t => t.text === 'Laptop task one'), 'laptop edit autosaved to Drive');

  /* ===== phone, already signed in ===== */
  const B = await browser.newContext(Object.assign({}, require('playwright').devices['iPhone 13'], common));
  await setup(B);
  await B.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return; sessionStorage.setItem('seeded', '1');
    localStorage.setItem('pa.clientId', JSON.stringify('test-123.apps.googleusercontent.com'));
    localStorage.setItem('pa.linked', 'true');
    localStorage.setItem('pa.token', JSON.stringify({ access_token: 'tok-phone', expires_at: Date.now() + 3500e3 }));
  });
  const pb = await B.newPage(); const errB = watch(pb, 'phone');
  const before = count(/^POST \/calendar/);
  await pb.goto(BASE); await pb.waitForSelector('.pl-title');
  await waitFor(async () => (await pb.locator('text=Laptop task one').count()) > 0, 10000, 'phone pull');
  check(await pb.locator('text=Laptop task one').count() > 0, 'phone shows the laptop’s to-do after opening');
  await sleep(1500);
  check(count(/^POST \/calendar/) - before === 1, 'phone sync sent only the laptop’s unsent to-do (' + (count(/^POST \/calendar/) - before) + ' new events)');
  const sw = await pb.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(sw <= 0, 'phone layout has no sideways scroll (' + sw + 'px)');
  await pb.screenshot({ path: OUT + '/6-phone-day.png' });

  // both devices edit before syncing: both edits must survive
  await pb.fill('input[data-new-todo]', 'Phone task'); await pb.press('input[data-new-todo]', 'Enter');
  await waitFor(() => { const d = drivePlanner(); return d && d.data.todos.some(t => t.text === 'Phone task'); }, 10000, 'phone autosave');
  await pa.fill('input[data-new-todo]', 'Laptop task two'); await pa.press('input[data-new-todo]', 'Enter');
  await waitFor(() => { const d = drivePlanner(); return d && d.data.todos.some(t => t.text === 'Laptop task two'); }, 10000, 'laptop merge');
  const d2 = drivePlanner();
  check(d2.data.todos.some(t => t.text === 'Phone task') && d2.data.todos.some(t => t.text === 'Laptop task two') && d2.data.todos.some(t => t.text === 'Laptop task one'), 'both devices’ edits kept in Drive after a clash');
  await waitFor(async () => (await pa.locator('text=Phone task').count()) > 0, 5000, 'laptop shows merge');
  check(await pa.locator('text=Phone task').count() > 0, 'laptop shows the phone’s to-do after the merge');
  await pb.click('.pl-sync .btn');
  await waitFor(async () => (await pb.locator('text=Laptop task two').count()) > 0, 8000, 'phone sync');
  check(await pb.locator('text=Laptop task two').count() > 0, 'Sync on the phone brings the laptop’s new to-do');
  const evTexts = [...G.cal.values()].map(e => e.summary);
  check(['Laptop task one', 'Laptop task two', 'Phone task'].every(t => evTexts.filter(x => x === t).length === 1), 'each new to-do has exactly one Google event');
  await pb.click('[aria-label="Settings"]'); await pb.waitForSelector('.pa-dialog');
  await pb.screenshot({ path: OUT + '/7-phone-settings.png' });
  await pb.keyboard.press('Escape');

  // an event moved in Google comes back to the planner
  const tid = d2.data.todos.find(t => t.text === 'Phone task').id;
  const ev = G.cal.get(gmap.pushed[tid] ? gmap.pushed[tid].eventId : JSON.parse([...G.files.values()].find(f => f.name === 'gcal.json').text).pushed[tid].eventId);
  const day = ev.start.date || ev.start.dateTime.slice(0, 10);
  ev.start = { dateTime: day + 'T18:00:00+01:00' }; ev.end = { dateTime: day + 'T19:00:00+01:00' }; ev.summary = 'Phone task (moved in Google)';
  // a tap while a sync is already running is ignored by the page, so tap again until the change arrives
  for (let i = 0; i < 4; i++) {
    await pa.click('.pl-sync .btn');
    if (await waitFor(() => { const d = drivePlanner(); const t = d && d.data.todos.find(x => x.id === tid); return t && t.time === '18:00'; }, 5000, 'google edit')) break;
  }
  const t3 = drivePlanner().data.todos.find(x => x.id === tid);
  check(t3.time === '18:00' && t3.dur === 60 && t3.text === 'Phone task (moved in Google)', 'event moved and renamed in Google updates the to-do');

  /* ===== offline and install (service worker on) ===== */
  const C = await browser.newContext({ viewport: { width: 1000, height: 800 }, timezoneId: 'Europe/Luxembourg' });
  await C.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  const pc = await C.newPage(); const errC = watch(pc, 'offline');
  await pc.goto(BASE); await pc.waitForSelector('.pl-title');
  await pc.evaluate(() => navigator.serviceWorker.ready);
  await pc.reload(); await pc.waitForSelector('.pl-title');
  check(await pc.evaluate(() => !!navigator.serviceWorker.controller), 'service worker controls the page');
  const cdp = await C.newCDPSession(pc);
  const inst = await cdp.send('Page.getInstallabilityErrors').catch(e => ({ err: e.message }));
  check(inst.installabilityErrors && inst.installabilityErrors.length === 0, 'Chrome sees it as installable ' + JSON.stringify(inst.installabilityErrors || inst));
  await C.setOffline(true);
  await pc.reload(); await pc.waitForSelector('.pl-title', { timeout: 8000 }).catch(() => {});
  check(await pc.isVisible('.pl-title'), 'opens with no connection');
  await C.setOffline(false);

  const errs = errA.concat(errB, errC).filter(e => !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(e));
  check(errs.length === 0, 'no script errors' + (errs.length ? ': ' + errs.slice(0, 5).join(' | ') : ''));
  await browser.close();
  console.log(fails.length ? '\n' + fails.length + ' FAILED' : '\nALL PASSED');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(2); });
