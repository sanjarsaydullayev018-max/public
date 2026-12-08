/* Two-way sync between the planner's to-dos and Google Calendar.
 *
 * Same rules the planner used while Claude ran the sync:
 * - every to-do with a date becomes its own Google event (length = dur minutes,
 *   30 when absent; all-day when it has no time), described "From Planner · id <id>"
 * - "pushed" maps a to-do id to { eventId, sig, text }; sig = "date|time" plus "|dur" when dur is set and is not 30
 * - a to-do that changed date, time, length or name updates its event; a deleted
 *   or undated to-do deletes its event
 * - a done to-do that was carried over (it has "from") keeps its event on the original day
 * - an event moved, resized or renamed in Google updates its to-do
 * - an event deleted in Google is marked gone and never recreated
 * - Google events that did not come from the planner are listed for display
 *
 * The module is pure: Google is reached only through the `api` object passed in,
 * so the same code runs in the app and in tests.
 */
(function (root) {
  'use strict';
  const pad = n => String(n).padStart(2, '0');
  const isoDay = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const hhmm = d => pad(d.getHours()) + ':' + pad(d.getMinutes());
  const okDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && v > '1900';
  const addDays = (iso, n) => { const p = iso.split('-').map(Number), d = new Date(p[0], p[1] - 1, p[2]); d.setDate(d.getDate() + n); return isoDay(d); };
  const norm = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

  function sig(t) {
    let s = (t.date || '') + '|' + (t.time || '');
    if (t.dur && t.dur !== 30) s += '|' + t.dur;
    return s;
  }
  function eventBody(t, tz) {
    const body = { summary: t.text || '(untitled)', description: 'From Planner · id ' + t.id };
    if (!t.time) {
      body.start = { date: t.date };
      body.end = { date: addDays(t.date, 1) };
    } else {
      const p = t.date.split('-').map(Number), q = t.time.split(':').map(Number);
      const s = new Date(p[0], p[1] - 1, p[2], q[0], q[1]);
      const e = new Date(s.getTime() + (t.dur || 30) * 60000);
      body.start = { dateTime: isoDay(s) + 'T' + hhmm(s) + ':00', timeZone: tz };
      body.end = { dateTime: isoDay(e) + 'T' + hhmm(e) + ':00', timeZone: tz };
    }
    return body;
  }
  /* date, time, end and length of a Google event, in this device's time zone */
  function eventParts(ev) {
    const s = ev.start || {}, e = ev.end || {};
    if (s.date) return { date: s.date, time: '', end: '', dur: 0, allDay: true };
    const a = new Date(s.dateTime), b = new Date(e.dateTime || s.dateTime);
    return { date: isoDay(a), time: hhmm(a), end: hhmm(b), dur: Math.max(0, Math.round((b - a) / 60000)), allDay: false };
  }
  function eventSig(ev) {
    const x = eventParts(ev);
    let s = x.date + '|' + x.time;
    if (!x.allDay && x.dur && x.dur !== 30) s += '|' + x.dur;
    return s;
  }
  function windowFor(now) {
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    const last = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 57);
    return { timeMin: first.toISOString(), timeMax: last.toISOString(), minDay: isoDay(first), maxDay: isoDay(last) };
  }

  /* doc: the planner document (mutated in place); pushed: the id map (mutated in place)
   * api: { list(timeMin, timeMax) -> events[], create(body) -> event, patch(id, body) -> event, remove(id) }
   * Returns a summary of what changed. */
  async function run(doc, pushed, api, opts) {
    opts = opts || {};
    const now = opts.now || new Date(), tz = opts.tz || 'UTC';
    const W = windowFor(now);
    const todos = new Map((doc.todos || []).map(t => [t.id, t]));
    const out = { created: [], updated: [], deleted: [], fromGoogle: [], goneInGoogle: [], docChanged: false, events: [] };

    const listed = await api.list(W.timeMin, W.timeMax);
    const byId = new Map(listed.map(e => [e.id, e]));

    // 1. Google -> planner: edits and deletions made in Google
    for (const [tid, p] of Object.entries(pushed)) {
      if (!p || p.gone) continue;
      const t = todos.get(tid);
      if (!t) continue;
      const ev = byId.get(p.eventId);
      const day = String(p.sig || '').slice(0, 10);
      if (!ev) {
        if (day >= W.minDay && day < W.maxDay) { p.gone = true; p.eventId = null; out.goneInGoogle.push(t.text); }
        continue;
      }
      const gs = eventSig(ev);
      if (gs !== p.sig && sig(t) === p.sig) {
        const x = eventParts(ev);
        t.date = x.date; t.time = x.time;
        if (x.allDay || x.dur === 30) delete t.dur; else t.dur = x.dur;
        if (t.scope === 'day' || !t.scope) t.key = x.date;
        p.sig = gs; out.fromGoogle.push(t.text); out.docChanged = true;
      }
      const gt = norm(ev.summary);
      if (p.text == null) p.text = gt || norm(t.text);
      else if (gt && gt !== p.text && norm(t.text) === p.text) {
        t.text = gt; p.text = gt; out.fromGoogle.push(gt); out.docChanged = true;
      }
    }

    // 2. planner -> Google
    for (const t of doc.todos || []) {
      if (!okDate(t.date)) continue;
      const p = pushed[t.id];
      if (!p) {
        const ev = await api.create(eventBody(t, tz));
        pushed[t.id] = { eventId: ev.id, sig: sig(t), text: norm(t.text) };
        out.created.push(t.text);
        continue;
      }
      if (p.gone) continue;
      if (p.text == null) p.text = norm(t.text); // entries made before names were tracked
      const moved = sig(t) !== p.sig, renamed = norm(t.text) !== p.text;
      if (!moved && !renamed) continue;
      if (moved && t.done && t.from) {
        // carried over and then ticked: the event stays on the day it was planned for
        if (renamed) { await api.patch(p.eventId, { summary: t.text }); p.text = norm(t.text); out.updated.push(t.text); }
        continue;
      }
      try {
        await api.patch(p.eventId, eventBody(t, tz));
        p.sig = sig(t); p.text = norm(t.text); out.updated.push(t.text);
      } catch (e) {
        if (e && (e.status === 404 || e.status === 410)) { p.gone = true; p.eventId = null; out.goneInGoogle.push(t.text); }
        else throw e;
      }
    }
    for (const [tid, p] of Object.entries(pushed)) {
      const t = todos.get(tid);
      if (t && okDate(t.date)) continue;
      if (p && !p.gone && p.eventId) {
        try { await api.remove(p.eventId); } catch (e) { if (!(e && (e.status === 404 || e.status === 410))) throw e; }
        out.deleted.push(t ? t.text : tid);
      }
      delete pushed[tid];
    }

    // 3. events that did not come from the planner, for display
    const mine = new Set(Object.values(pushed).map(p => p && p.eventId).filter(Boolean));
    out.events = listed.filter(e => e.status !== 'cancelled' && !mine.has(e.id) && !/^From Planner · id /.test(e.description || '')).map(e => {
      const x = eventParts(e), text = norm(e.summary) || '(no title)';
      return { id: e.id, date: x.date, time: x.time, end: x.end, text, title: x.time ? text + ' · ' + x.time + '–' + x.end : text + ' · all day', link: e.htmlLink || '' };
    }).sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1));
    return out;
  }

  const api = { run, sig, eventBody, eventParts, eventSig, windowFor };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.calSync = api;
})(typeof window !== 'undefined' ? window : globalThis);
