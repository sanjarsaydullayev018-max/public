/* Three-way merge of two planner versions.
 *
 * Why: the planner is one document saved whole. When your phone and your laptop both change it
 * between two syncs, saving one would wipe the other's changes. With the last version both
 * devices agreed on (the "base"), each change can be traced to the side that made it and kept:
 *   - an item only one side changed takes that side's version
 *   - an item both sides changed is merged field by field; a true clash goes to "mine" (this device)
 *   - an item one side deleted stays deleted, unless the other side edited it meanwhile
 *   - new items from both sides are kept
 * Lists of objects with an "id" (to-dos, goals, milestones, steps, routines) merge by id;
 * maps (journal, moods, reviews, settings) merge by key. */
(function (root) {
  'use strict';
  const S = v => JSON.stringify(v === undefined ? null : v);
  const same = (a, b) => S(a) === S(b);
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const isIdList = v => Array.isArray(v) && v.every(x => isObj(x) && (typeof x.id === 'string' || typeof x.id === 'number'));

  function value(b, m, t) {
    if (same(m, t)) return m;
    if (same(m, b)) return t;
    if (same(t, b)) return m;
    if (isObj(m) && isObj(t) && 'ct' in m && 'ct' in t) return m; // an encrypted entry is one piece: never mix two
    if (isIdList(m) && isIdList(t) && (b == null || isIdList(b))) return list(b, m, t);
    if (isObj(m) && isObj(t)) return obj(isObj(b) ? b : null, m, t);
    return m;
  }
  function obj(b, m, t) {
    const out = {}, keys = new Set(Object.keys(m).concat(Object.keys(t)));
    keys.forEach(k => {
      const inM = Object.prototype.hasOwnProperty.call(m, k), inT = Object.prototype.hasOwnProperty.call(t, k);
      const inB = !!b && Object.prototype.hasOwnProperty.call(b, k);
      if (inM && inT) out[k] = value(inB ? b[k] : undefined, m[k], t[k]);
      else if (inM) { if (!(inB && same(m[k], b[k]))) out[k] = m[k]; }      // the other side deleted it, unless I changed it
      else { if (!(inB && same(t[k], b[k]))) out[k] = t[k]; }
    });
    return out;
  }
  function list(b, m, t) {
    const B = new Map((b || []).map(x => [x.id, x])), M = new Map(m.map(x => [x.id, x])), T = new Map(t.map(x => [x.id, x]));
    const decide = id => {
      const bi = B.get(id), mi = M.get(id), ti = T.get(id);
      if (mi && ti) return value(bi, mi, ti);
      if (mi) return bi && same(mi, bi) ? undefined : mi;
      return bi && same(ti, bi) ? undefined : ti;
    };
    const out = [], seen = new Set();
    // keep this device's order, and put the other side's new items where they sit in its list
    const tIndex = new Map(t.map((x, i) => [x.id, i]));
    m.forEach(x => { seen.add(x.id); const v = decide(x.id); if (v !== undefined) out.push(v); });
    t.forEach(x => {
      if (seen.has(x.id)) return;
      seen.add(x.id);
      const v = decide(x.id);
      if (v === undefined) return;
      // after the nearest earlier item of theirs that is already placed
      let at = out.length;
      for (let i = tIndex.get(x.id) - 1; i >= 0; i--) { const j = out.findIndex(y => y.id === t[i].id); if (j >= 0) { at = j + 1; break; } }
      if (tIndex.get(x.id) === 0) at = 0;
      out.splice(at, 0, v);
    });
    return out;
  }
  /* b: base document (or null), m: this device's document, t: the other device's document */
  function doc(b, m, t) {
    if (!t) return m;
    if (!m) return t;
    const out = obj(b || null, m, t);
    // a locked journal is encrypted as a whole: never mix entries from a locked and an unlocked side
    if (!same(m.jlock, t.jlock)) {
      const src = b && same(m.jlock, b.jlock) ? t : m;
      if (src.jlock === undefined) delete out.jlock; else out.jlock = src.jlock;
      ['journal', 'journalEnc'].forEach(k => { if (src[k] === undefined) delete out[k]; else out[k] = src[k]; });
    }
    return out;
  }
  const api = { doc, value, same };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.plannerMerge = api;
})(typeof window !== 'undefined' ? window : globalThis);
