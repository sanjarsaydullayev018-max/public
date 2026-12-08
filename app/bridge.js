/* The bridge between the planner page and the outside world.
 *
 * Inside Claude the page read four files next to itself and saved through window.omelette.
 * Here the same calls are answered by this app, so the page code stays almost unchanged:
 *   planner.state.json   -> your planner in your Google Drive (a private app folder only this app can see)
 *   planner-data.json    -> not used any more (answers "not found")
 *   gcal-events.json     -> runs the two-way Google Calendar sync and returns its result
 *   weekly-reviews.json  -> the reviews Claude wrote before the move (from your backup import)
 *   window.omelette.writeFile('planner.state.json') -> saves to Google Drive
 *   window.claude.complete(...) -> the copy-paste review window (ui.js)
 *
 * The planner always lives on this device first (localStorage, written by the page on every edit),
 * so it works offline. Google is reached only with a valid sign-in; a new sign-in is asked for only
 * after you tap Sync or Connect, because browsers block sign-in windows nobody asked for. */
(function () {
  'use strict';
  const G = window.plannerGoogle, CS = window.calSync, MG = window.plannerMerge;
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { if (v === undefined) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };
  const DOC = 'classical-planner-v1', FILE = 'planner.json', MAPFILE = 'gcal.json';
  const rawFetch = window.__plannerRawFetch || window.fetch.bind(window);
  window.__plannerRawFetch = rawFetch;
  const json = obj => new Response(obj == null ? 'null' : JSON.stringify(obj), { status: obj == null ? 404 : 200, headers: { 'Content-Type': 'application/json' } });
  const status = { lastError: '', lastSync: null, busy: false, listeners: new Set() };
  const emit = () => status.listeners.forEach(f => { try { f(status); } catch (e) {} });
  const fail = msg => { status.lastError = msg; emit(); };
  const ok = () => { if (status.lastError) { status.lastError = ''; emit(); } };

  let promptUntil = 0;
  async function token() {
    if (G.tokenValid()) return G.token(false);
    if (!G.clientId() || Date.now() > promptUntil) return null;
    try { return await G.token(true); } catch (e) { fail(e.message); return null; }
  }
  /* called inside the tap on Sync / Connect, so Google's sign-in window is allowed to open */
  function allowSignIn() {
    if (!G.clientId()) return false;
    promptUntil = Date.now() + 60000;
    if (!G.tokenValid()) G.token(true).catch(e => fail(e.message));
    return true;
  }

  /* ---------- the planner document ----------
   * pa.base: the last version this device and Drive agreed on. If both changed since then, they are merged. */
  const now = () => new Date().toISOString();
  const Remote = {
    lastRead: null,
    local() { return LS.get(DOC, null); },
    base() { return LS.get('pa.base', null); },
    dirty(local, base) { return !!local && (!base || (local.updatedAt || '') !== base.savedAt); },
    changedSince(theirs, base) { return !!theirs && (!base || theirs.savedAt !== base.savedAt); },
    async read(tk) {
      const v = await G.drive.read(tk, FILE);
      Remote.lastRead = { at: Date.now(), val: v };
      return v;
    },
    async write(tk, obj) { await G.drive.write(tk, FILE, obj); LS.set('pa.base', obj); Remote.lastRead = null; },
    async merge(tk, mine, theirs) {
      const data = MG.doc(Remote.base() && Remote.base().data, mine, theirs.data);
      const out = { savedAt: now(), data };
      data.updatedAt = out.savedAt;
      await Remote.write(tk, out);
      return out;
    },
    /* what the page reads before loading or saving */
    async get() {
      const tk = await token();
      if (!tk) return null; // offline or signed out: the page keeps what this device has
      if (LS.get('pa.forcePush', false)) return null; // a backup was just imported: it replaces what Drive has
      try {
        const theirs = await Remote.read(tk), local = Remote.local(), base = Remote.base();
        ok();
        if (!theirs) return null;
        if (Remote.dirty(local, base) && Remote.changedSince(theirs, base) && (local.updatedAt || '') !== theirs.savedAt) {
          return await Remote.merge(tk, local, theirs); // newer than this device's copy, so the page loads it
        }
        if (!local || theirs.savedAt >= (local.updatedAt || '')) LS.set('pa.base', theirs); // the page will load it
        return theirs;
      } catch (e) { fail('Google Drive: ' + e.message); return null; }
    },
    /* what the page saves */
    async put(obj) {
      const tk = G.tokenValid() ? await token() : null;
      if (!tk) return; // kept on this device; merged into Drive at the next sync
      try {
        if (LS.get('pa.forcePush', false)) { await Remote.write(tk, obj); LS.set('pa.forcePush', undefined); ok(); return; }
        const fresh = Remote.lastRead && Date.now() - Remote.lastRead.at < 5000;
        const theirs = fresh ? Remote.lastRead.val : await Remote.read(tk);
        if (Remote.changedSince(theirs, Remote.base()) && theirs.savedAt !== obj.savedAt) {
          const out = await Remote.merge(tk, obj.data, theirs);
          adopt(obj.data, out.data);
        } else await Remote.write(tk, obj);
        ok();
      } catch (e) { fail('Google Drive: ' + e.message); }
    }
  };
  /* show a merged version in the page, without losing an edit made while it was being merged */
  function adopt(before, merged) {
    const cur = Remote.local();
    let next = merged;
    if (cur && (cur.updatedAt || '') !== (before.updatedAt || '')) { next = MG.doc(before, cur, merged); next.updatedAt = now(); }
    LS.set(DOC, next);
    window.dispatchEvent(new CustomEvent('planner-sync', { detail: 'bridge' }));
  }

  /* ---------- Google Calendar ---------- */
  let calRun = null;
  function calCache() { return LS.get('pa.gcal', null) || { synced: null, events: [], pushed: {} }; }
  function calendarSync() {
    if (calRun) return calRun;
    calRun = (async () => {
      const cache = calCache();
      const tk = await token();
      const doc = Remote.local();
      if (!tk || !doc) return cache;
      status.busy = true; emit();
      try {
        // the to-do -> event map is shared by your devices, so it lives in Drive too
        const shared = await G.drive.read(tk, MAPFILE);
        const pushed = Object.assign({}, cache.pushed || {}, (shared && shared.pushed) || {});
        const before = JSON.parse(JSON.stringify(doc));
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
        const res = await CS.run(doc, pushed, G.calendarApi(tk), { tz });
        const d = new Date(), p = n => String(n).padStart(2, '0');
        const synced = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
        const out = { synced, events: res.events, pushed };
        LS.set('pa.gcal', out);
        await G.drive.write(tk, MAPFILE, { synced, pushed });
        if (res.docChanged) {
          // events moved or renamed in Google: put the change into the planner
          doc.updatedAt = now();
          adopt(before, doc);
          const cur = Remote.local();
          await Remote.put({ savedAt: cur.updatedAt, data: cur });
        }
        status.lastSync = { at: d, created: res.created.length, updated: res.updated.length, deleted: res.deleted.length, fromGoogle: res.fromGoogle.length, gone: res.goneInGoogle.length, dup: res.duplicatesRemoved || 0 };
        status.lastError = '';
        return out;
      } catch (e) {
        status.lastError = 'Google Calendar: ' + e.message;
        return cache;
      } finally { status.busy = false; emit(); }
    })().finally(() => { calRun = null; });
    return calRun;
  }

  /* ---------- the page's file calls ---------- */
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (/^[a-z]+:/i.test(url) && !url.startsWith(location.origin)) return rawFetch(input, init);
    const name = url.split('?')[0].split('#')[0].split('/').pop();
    switch (name) {
      case 'planner.state.json': return Remote.get().then(json);
      case 'planner-data.json': return Promise.resolve(json(null));
      case 'gcal-events.json': return calendarSync().then(json);
      case 'weekly-reviews.json': return Promise.resolve(json({ reviews: LS.get('pa.sched', {}) || {} }));
      default: return rawFetch(input, init);
    }
  };
  window.omelette = {
    async writeFile(name, text) {
      if (name !== 'planner.state.json') throw new Error('unknown file ' + name);
      await Remote.put(JSON.parse(text));
    }
  };

  window.plannerBridge = {
    status, LS, DOC, Remote, calendarSync, calCache, allowSignIn,
    onStatus(f) { status.listeners.add(f); return () => status.listeners.delete(f); },
    signedIn: () => G.tokenValid(),
    /* everything this device holds, as one backup file */
    exportAll() {
      const d = Remote.local();
      return {
        kind: 'planner-backup', version: 1, exportedAt: now(),
        planner: d ? { savedAt: d.updatedAt || now(), data: d } : null,
        gcal: calCache(), reviews: LS.get('pa.sched', {}) || {}
      };
    },
    /* a backup replaces this device's planner, and Drive's at the next save */
    importAll(b) {
      if (!b || b.kind !== 'planner-backup' || !b.planner || !b.planner.data || !Array.isArray(b.planner.data.todos)) throw new Error('This is not a planner backup file.');
      const d = JSON.parse(JSON.stringify(b.planner.data));
      d.updatedAt = now();
      LS.set(DOC, d);
      LS.set('pa.forcePush', true);
      if (b.gcal) LS.set('pa.gcal', { synced: b.gcal.synced || null, events: b.gcal.events || [], pushed: b.gcal.pushed || {} });
      if (b.reviews) LS.set('pa.sched', b.reviews);
      window.dispatchEvent(new CustomEvent('planner-sync', { detail: 'bridge' }));
    }
  };
})();
