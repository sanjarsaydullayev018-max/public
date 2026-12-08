const assert = require('assert');
const M = require('../app/merge.js'), CS = require('../app/calsync.js');
const T = (id, o) => Object.assign({ id, text: id, scope: 'day', date: '2026-12-10', key: '2026-12-10', done: false }, o);
const D = todos => ({ schema: 2, todos, journal: {}, mood: {}, goals: [], milestones: [], routines: { week: [], month: [] }, routineDone: {}, settings: {} });

// merge: independent edits on both sides survive
{
  const b = D([T('a'), T('b'), T('c')]);
  const m = D([T('a', { done: true }), T('b'), T('c'), T('m1')]); m.mood = { '2026-12-07': 'calm' };
  const t = D([T('a', { time: '09:00' }), T('c'), T('t1')]); t.journal = { '2026-12-07': 'x' };
  const r = M.doc(b, m, t);
  const ids = r.todos.map(x => x.id);
  assert.deepStrictEqual(ids.sort(), ['a', 'c', 'm1', 't1']);         // b deleted by them, both adds kept
  const a = r.todos.find(x => x.id === 'a');
  assert.strictEqual(a.done, true); assert.strictEqual(a.time, '09:00'); // field-level merge
  assert.strictEqual(r.mood['2026-12-07'], 'calm'); assert.strictEqual(r.journal['2026-12-07'], 'x');
}
// merge: deleted on one side but edited on the other -> kept
{
  const b = D([T('a')]), m = D([]), t = D([T('a', { text: 'renamed' })]);
  assert.strictEqual(M.doc(b, m, t).todos[0].text, 'renamed');
}
// merge: true clash -> mine
{
  const b = D([T('a')]), m = D([T('a', { text: 'mine' })]), t = D([T('a', { text: 'theirs' })]);
  assert.strictEqual(M.doc(b, m, t).todos[0].text, 'mine');
}
// merge: no base -> union
{
  const r = M.doc(null, D([T('a')]), D([T('b')]));
  assert.deepStrictEqual(r.todos.map(x => x.id).sort(), ['a', 'b']);
}
// merge: journal locked on one side is taken whole
{
  const b = D([]); b.journal = { d1: 'plain' };
  const m = D([]); m.journal = { d1: 'plain', d2: 'new plain' };
  const t = D([]); t.jlock = { salt: 's' }; t.journal = { d1: 'CIPHER' };
  const r = M.doc(b, m, t);
  assert.deepStrictEqual(r.journal, { d1: 'CIPHER' }); assert.deepStrictEqual(r.jlock, { salt: 's' });
}
// merge: encrypted entries are never mixed, and lock + encrypted journal travel together
{
  const L = { v: 1, salt: 's' };
  const b = D([]); b.jlock = L; b.journalEnc = { d1: { iv: 'i0', ct: 'c0' } };
  const m = D([]); m.jlock = L; m.journalEnc = { d1: { iv: 'i1', ct: 'c1' } };
  const t = D([]); t.jlock = L; t.journalEnc = { d1: { iv: 'i2', ct: 'c2' }, d2: { iv: 'x', ct: 'y' } };
  const r = M.doc(b, m, t);
  assert.deepStrictEqual(r.journalEnc, { d1: { iv: 'i1', ct: 'c1' }, d2: { iv: 'x', ct: 'y' } });
  const u = D([]); u.journal = { d1: 'plain' };
  const r2 = M.doc(D([]), u, t);
  assert.deepStrictEqual(r2.jlock, L); assert.deepStrictEqual(r2.journalEnc, t.journalEnc); assert.deepStrictEqual(r2.journal, {});
}
// merge: order keeps their new item near its neighbour
{
  const b = D([T('a'), T('b')]), m = D([T('a'), T('b')]), t = D([T('a'), T('x'), T('b')]);
  assert.deepStrictEqual(M.doc(b, m, t).todos.map(x => x.id), ['a', 'x', 'b']);
}

// calsync against an in-memory calendar
/* like Google: times come back with their UTC offset (Luxembourg is +01:00 in December) */
function fix(b) {
  const o = JSON.parse(JSON.stringify(b));
  ['start', 'end'].forEach(k => { if (o[k] && o[k].dateTime && !/[+-]\d\d:\d\d$|Z$/.test(o[k].dateTime)) o[k].dateTime += o[k].timeZone === 'Europe/Luxembourg' ? '+01:00' : 'Z'; });
  return o;
}
function fakeCal(events) {
  let n = 0; const ev = new Map(events.map(e => [e.id, e])), log = [];
  return { ev, log,
    async list() { return [...ev.values()]; },
    async create(b) { const e = Object.assign({ id: 'g' + (++n), htmlLink: 'L', created: new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString() }, fix(b)); ev.set(e.id, e); log.push(['create', e.id]); return e; },
    async patch(id, b) { if (!ev.has(id)) { const x = new Error('nf'); x.status = 404; throw x; } Object.assign(ev.get(id), fix(b)); log.push(['patch', id]); return ev.get(id); },
    async remove(id) { if (!ev.delete(id)) { const x = new Error('nf'); x.status = 410; throw x; } log.push(['remove', id]); } };
}
(async () => {
  process.env.TZ = 'Europe/Luxembourg';
  const now = new Date(2026, 11, 7, 12, 0);
  const doc = D([T('a', { time: '09:00', dur: 60 }), T('b', { date: '2026-12-11', key: '2026-12-11' }), T('u', { date: '', key: '2026-12' , scope: 'month'})]);
  const other = { id: 'o1', summary: 'Dentist', start: { dateTime: '2026-12-09T10:00:00+01:00' }, end: { dateTime: '2026-12-09T11:00:00+01:00' }, htmlLink: 'H' };
  const cal = fakeCal([other]), pushed = {};
  let r = await CS.run(doc, pushed, cal, { now, tz: 'Europe/Luxembourg' });
  assert.strictEqual(r.created.length, 2); assert.strictEqual(r.events.length, 1); assert.strictEqual(r.events[0].title, 'Dentist · 10:00–11:00');
  const ea = cal.ev.get(pushed.a.eventId);
  assert.strictEqual(ea.start.dateTime, '2026-12-10T09:00:00+01:00'); assert.strictEqual(ea.end.dateTime, '2026-12-10T10:00:00+01:00');
  assert.deepStrictEqual(cal.ev.get(pushed.b.eventId).end, { date: '2026-12-12' });
  // nothing changed -> no calls
  cal.log.length = 0; r = await CS.run(doc, pushed, cal, { now, tz: 'Europe/Luxembourg' });
  assert.strictEqual(cal.log.length, 0); assert.strictEqual(r.docChanged, false);
  // moved in Google -> to-do follows
  ea.start = { dateTime: '2026-12-12T14:00:00+01:00' }; ea.end = { dateTime: '2026-12-12T14:30:00+01:00' }; ea.summary = 'A renamed';
  r = await CS.run(doc, pushed, cal, { now, tz: 'Europe/Luxembourg' });
  const a = doc.todos.find(x => x.id === 'a');
  assert.strictEqual(a.date, '2026-12-12'); assert.strictEqual(a.time, '14:00'); assert.strictEqual(a.dur, undefined); assert.strictEqual(a.key, '2026-12-12'); assert.strictEqual(a.text, 'A renamed');
  assert.ok(r.docChanged); assert.strictEqual(cal.log.length, 0);
  // planner edit -> patch
  a.time = '16:00'; r = await CS.run(doc, pushed, cal, { now, tz: 'Europe/Luxembourg' });
  assert.deepStrictEqual(cal.log, [['patch', pushed.a.eventId]]); assert.strictEqual(cal.ev.get(pushed.a.eventId).start.dateTime, '2026-12-12T16:00:00+01:00');
  // done + carried over -> event stays
  const b = doc.todos.find(x => x.id === 'b'); b.from = '2026-12-11'; b.date = '2026-12-13'; b.done = true; cal.log.length = 0;
  await CS.run(doc, pushed, cal, { now, tz: 'Europe/Luxembourg' });
  assert.strictEqual(cal.log.length, 0); assert.deepStrictEqual(cal.ev.get(pushed.b.eventId).start, { date: '2026-12-11' });
  // deleted in Google -> gone, never recreated
  const gid = pushed.a.eventId; cal.ev.delete(gid); cal.log.length = 0;
  r = await CS.run(doc, pushed, cal, { now, tz: 'Europe/Luxembourg' });
  assert.ok(pushed.a.gone); assert.strictEqual(cal.log.length, 0);
  a.time = '17:00'; await CS.run(doc, pushed, cal, { now, tz: 'Europe/Luxembourg' }); assert.strictEqual(cal.log.length, 0);
  // to-do deleted in planner -> event removed
  doc.todos = doc.todos.filter(x => x.id !== 'b'); const bid = pushed.b.eventId;
  await CS.run(doc, pushed, cal, { now, tz: 'Europe/Luxembourg' });
  assert.ok(!cal.ev.has(bid)); assert.ok(!pushed.b);
  // travelling: the device switches to Tashkent time; nothing may look "moved in Google"
  {
    process.env.TZ = 'Europe/Luxembourg';
    const d2 = D([T('x', { time: '09:00', dur: 90 }), T('y', { date: '2026-12-15', key: '2026-12-15', time: '23:30' })]), c2 = fakeCal([]), m2 = {};
    await CS.run(d2, m2, c2, { now, tz: 'Europe/Luxembourg' });
    process.env.TZ = 'Asia/Tashkent'; c2.log.length = 0;
    const r2 = await CS.run(d2, m2, c2, { now, tz: 'Asia/Tashkent' });
    assert.strictEqual(r2.docChanged, false); assert.strictEqual(c2.log.length, 0);
    assert.strictEqual(d2.todos[0].time, '09:00'); assert.strictEqual(d2.todos[1].date, '2026-12-15');
    process.env.TZ = 'Europe/Luxembourg';
  }
  // the event map was lost (or another device made the event): link it, never make a second one
  {
    const d3 = D([T('k', { time: '10:00' })]), c3 = fakeCal([]), m3 = {};
    await CS.run(d3, m3, c3, { now, tz: 'Europe/Luxembourg' });
    const lost = {}; c3.log.length = 0;
    const r3 = await CS.run(d3, lost, c3, { now, tz: 'Europe/Luxembourg' });
    assert.strictEqual(c3.log.filter(l => l[0] === 'create').length, 0); assert.strictEqual(r3.relinked, 1); assert.strictEqual(lost.k.eventId, m3.k.eventId);
  }
  // two devices synced at the same moment and both made an event: the extra one is removed
  {
    const d4 = D([T('q', { time: '11:00' })]), c4 = fakeCal([]), mA = {};
    await CS.run(d4, mA, c4, { now, tz: 'Europe/Luxembourg' });
    const extra = await c4.create(CS.eventBody(d4.todos[0], 'Europe/Luxembourg'));
    assert.strictEqual(c4.ev.size, 2);
    const r4 = await CS.run(d4, mA, c4, { now, tz: 'Europe/Luxembourg' });
    assert.strictEqual(r4.duplicatesRemoved, 1); assert.strictEqual(c4.ev.size, 1); assert.ok(c4.ev.has(mA.q.eventId)); assert.ok(!c4.ev.has(extra.id));
    assert.strictEqual(r4.events.length, 0);
  }
  console.log('unit tests: all passed');
})().catch(e => { console.error(e); process.exit(1); });
