/* The app's own windows: Settings (Google account, backup, install) and the copy-paste weekly review.
 * Plain DOM on purpose: they sit outside the planner page and use the same Classical styles. */
(function () {
  'use strict';
  const G = window.plannerGoogle, B = window.plannerBridge;
  const VERSION = window.PLANNER_APP_VERSION || 'dev';
  const $ = (tag, attrs, kids) => {
    const n = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (v == null || v === false) return;
      if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(c => { if (c != null && c !== false) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  };
  const pad = n => String(n).padStart(2, '0');
  const hm = d => pad(d.getHours()) + ':' + pad(d.getMinutes());

  /* ---------- a modal window ---------- */
  function modal(title, build, opts) {
    opts = opts || {};
    const prevFocus = document.activeElement;
    const box = $('div', { class: 'dialog pa-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
    const back = $('div', { class: 'dialog-backdrop pa-backdrop' }, [box]);
    const close = () => { back.remove(); document.removeEventListener('keydown', onKey, true); if (prevFocus && prevFocus.focus) try { prevFocus.focus(); } catch (e) {} if (opts.onClose) opts.onClose(); };
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } else e.stopPropagation(); };
    back.addEventListener('mousedown', e => { if (e.target === back && !opts.sticky) close(); });
    document.addEventListener('keydown', onKey, true);
    const head = $('div', { class: 'pa-head' }, [
      $('div', { class: 'dialog-title', text: title }),
      $('button', { class: 'btn btn-ghost btn-icon', 'aria-label': 'Close', title: 'Close', onclick: close }, [svg('M18 6 6 18M6 6l12 12')])
    ]);
    box.appendChild(head);
    build(box, close);
    document.body.appendChild(back);
    const f = box.querySelector('[data-autofocus]') || box.querySelector('button.btn-primary') || box.querySelector('button');
    if (f) setTimeout(() => f.focus(), 0);
    return { close, box };
  }
  function svg(d, size) {
    const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg');
    s.setAttribute('width', size || 16); s.setAttribute('height', size || 16); s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.5');
    s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); s.appendChild(p);
    return s;
  }

  /* ---------- small notices at the top ---------- */
  let toastEl = null, toastT = null;
  function toast(msg, action) {
    if (toastEl) toastEl.remove();
    clearTimeout(toastT);
    toastEl = $('div', { class: 'pa-toast', role: 'status' }, [
      $('span', { text: msg }),
      action ? $('button', { class: 'btn btn-secondary pa-toast-btn', text: action.label, onclick: () => { toastEl.remove(); action.run(); } }) : null,
      $('button', { class: 'btn btn-ghost btn-icon pa-toast-x', 'aria-label': 'Dismiss', onclick: () => toastEl.remove() }, [svg('M18 6 6 18M6 6l12 12', 14)])
    ]);
    document.body.appendChild(toastEl);
    if (!action) toastT = setTimeout(() => toastEl && toastEl.remove(), 7000);
  }
  let lastShown = '';
  B.onStatus(s => { if (s.lastError && s.lastError !== lastShown) toast(s.lastError); lastShown = s.lastError; });

  /* ---------- running a sync from outside the page ---------- */
  let autoTap = false;
  function clickSync() {
    const b = document.querySelector('.pl-sync .btn');
    if (!b) return;
    autoTap = true; try { b.click(); } finally { autoTap = false; }
  }

  /* ---------- Settings ---------- */
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; });
  window.addEventListener('appinstalled', () => { installEvt = null; toast('Planner installed.'); });
  const standalone = () => navigator.standalone === true || !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  function openSettings() {
    let off = () => {};
    modal('Settings', (box, close) => {
      const body = $('div', { class: 'pa-body' });
      box.appendChild(body);
      const render = () => {
        body.textContent = '';
        const hasId = !!G.clientId(), linked = G.linked(), signed = G.tokenValid(), t = B.LS.get('pa.token', null);
        const st = !hasId ? 'Not set up yet. Paste your client ID below, then press Connect.' : !linked ? 'Not connected.' :
          signed ? 'Connected · signed in until ' + hm(new Date(t.expires_at)) + '.' : 'Connected · sign-in expired. Press Sync (or Sign in) to renew it.';
        const idIn = $('input', { class: 'input', id: 'pa-cid', value: G.clientId(), placeholder: '1234…apps.googleusercontent.com', autocomplete: 'off', spellcheck: 'false',
          onchange: () => { const v = idIn.value.trim(); if (/\.apps\.googleusercontent\.com$/.test(v) && v !== G.clientId()) { G.setClientId(v); G.preload(); } } });
        const ls = B.status.lastSync;
        body.append(
          $('section', { class: 'pa-sec' }, [
            $('h3', { class: 'pa-h', text: 'Google Calendar and Drive' }),
            $('p', { class: 'pa-p', text: st }),
            ls ? $('p', { class: 'pa-p pa-muted', text: 'Last sync ' + hm(ls.at) + ': ' + ls.created + ' sent, ' + ls.updated + ' updated, ' + ls.deleted + ' removed, ' + ls.fromGoogle + ' changed in Google' + (ls.dup ? ', ' + ls.dup + ' duplicate' + (ls.dup === 1 ? '' : 's') + ' removed' : '') + '.' }) : null,
            B.status.lastError ? $('p', { class: 'pa-p pa-err', text: B.status.lastError }) : null,
            $('div', { class: 'field' }, [$('label', { for: 'pa-cid', text: 'OAuth client ID' }), idIn]),
            $('p', { class: 'pa-p pa-muted', text: 'From Google Cloud › APIs & Services › Credentials. The setup guide shows where. It is not a secret.' }),
            $('div', { class: 'pa-row' }, [
              $('button', { class: 'btn btn-primary', 'data-autofocus': hasId && !signed ? true : null, text: linked && !signed ? 'Sign in' : signed ? 'Sync now' : 'Connect', onclick: () => {
                const v = idIn.value.trim();
                if (!/\.apps\.googleusercontent\.com$/.test(v)) { toast('That does not look like a client ID. It ends in .apps.googleusercontent.com'); idIn.focus(); return; }
                if (v !== G.clientId()) G.setClientId(v);
                if (signed) { close(); clickSync(); return; }
                B.allowSignIn();
                G.token(true).then(() => { render(); toast('Connected to Google. Syncing…'); clickSync(); }, e => { toast(e.message); render(); });
              } }),
              linked ? $('button', { class: 'btn btn-secondary', text: 'Disconnect', onclick: () => { G.disconnect(); render(); toast('Disconnected. Your planner stays on this device.'); } }) : null
            ])
          ]),
          $('section', { class: 'pa-sec' }, [
            $('h3', { class: 'pa-h', text: 'Backup' }),
            $('p', { class: 'pa-p pa-muted', text: 'A backup file holds your whole planner, journal included. Keep it private: never put it in GitHub.' }),
            $('div', { class: 'pa-row' }, [
              $('button', { class: 'btn btn-secondary', text: 'Download backup', onclick: exportBackup }),
              $('button', { class: 'btn btn-secondary', text: 'Load backup…', onclick: () => importBackup(render) })
            ])
          ]),
          $('section', { class: 'pa-sec' }, [
            $('h3', { class: 'pa-h', text: 'App' }),
            $('p', { class: 'pa-p pa-muted', text: standalone() ? 'Running as an installed app.' : installEvt ? 'Install it to open it like any other app, also offline.' : isIOS ? 'To install on iPhone or iPad: open this page in Safari, tap Share, then Add to Home Screen.' : 'To install: use your browser menu › Install app (or Add to Home screen).' }),
            $('div', { class: 'pa-row' }, [
              installEvt && !standalone() ? $('button', { class: 'btn btn-primary', text: 'Install app', onclick: async () => { const e = installEvt; installEvt = null; e.prompt(); try { await e.userChoice; } catch (x) {} render(); } }) : null,
              $('button', { class: 'btn btn-secondary', text: 'Check for updates', onclick: checkUpdate })
            ]),
            $('p', { class: 'pa-p pa-muted', text: 'Version ' + VERSION })
          ])
        );
      };
      render();
      off = B.onStatus(() => { if (document.body.contains(box)) render(); });
    }, { onClose: () => off() });
  }

  function download(name, text) {
    const a = $('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: name });
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function exportBackup() {
    const b = B.exportAll(), d = new Date();
    download('planner-backup-' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '.json', JSON.stringify(b, null, 1));
  }
  function importBackup(after) {
    const inp = $('input', { type: 'file', accept: 'application/json,.json', style: 'display:none' });
    inp.addEventListener('change', async () => {
      const f = inp.files && inp.files[0];
      inp.remove();
      if (!f) return;
      let b;
      try { b = JSON.parse(await f.text()); } catch (e) { toast('That file is not a planner backup.'); return; }
      if (!b || b.kind !== 'planner-backup') { toast('That file is not a planner backup.'); return; }
      const n = (b.planner && b.planner.data && b.planner.data.todos || []).length;
      modal('Load this backup?', (box, close) => {
        box.append(
          $('p', { class: 'dialog-body', text: 'Backup from ' + String(b.exportedAt || '').slice(0, 10) + ' with ' + n + ' to-dos. It replaces the planner on this device, and the copy in your Google Drive at the next sync. Your Google Calendar events are kept and linked again.' }),
          $('div', { class: 'dialog-actions' }, [
            $('button', { class: 'btn btn-secondary', text: 'Cancel', onclick: close }),
            $('button', { class: 'btn btn-primary', text: 'Load backup', onclick: () => {
              try { B.importAll(b); close(); toast('Backup loaded.' + (G.linked() ? ' Press Sync to send it to Google Drive.' : '')); if (after) after(); }
              catch (e) { toast(e.message); }
            } })
          ])
        );
      });
    });
    document.body.appendChild(inp);
    inp.click();
  }

  /* ---------- updates ---------- */
  let waitingSW = null;
  function offerReload(sw) {
    waitingSW = sw;
    toast('A new version of the planner is ready.', { label: 'Reload', run: () => { wantReload = true; if (waitingSW) waitingSW.postMessage('skip-waiting'); else location.reload(); } });
  }
  function watchSW(reg) {
    if (reg.waiting && navigator.serviceWorker.controller) offerReload(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      if (nw) nw.addEventListener('statechange', () => { if (nw.state === 'installed' && navigator.serviceWorker.controller) offerReload(nw); });
    });
  }
  /* reload only when you pressed Reload (the first install also changes the controller, and must not reload) */
  let reloading = false, wantReload = false;
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('controllerchange', () => { if (wantReload && !reloading) { reloading = true; location.reload(); } });
  async function checkUpdate() {
    if (!('serviceWorker' in navigator)) { location.reload(); return; }
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) { location.reload(); return; }
    try { await reg.update(); } catch (e) { toast('Could not check for updates (offline?).'); return; }
    if (!reg.installing && !reg.waiting) toast('You have the latest version.');
  }

  /* ---------- the weekly review, copy-paste style ----------
   * The page asks window.claude.complete() for a review. Here that opens a window: copy the prompt,
   * paste it into Claude, paste Claude's answer back. Nothing is sent anywhere by the app itself. */
  function complete(req) {
    const prompt = String((((req || {}).messages || [])[0] || {}).content || '');
    return new Promise((resolve, reject) => {
      let done = false;
      modal('Weekly review with Claude', (box, close) => {
        const withJournal = /\nMY JOURNAL THIS WEEK/.test(prompt);
        const pre = $('textarea', { class: 'input pa-prompt', readonly: true, 'aria-label': 'Prompt for Claude' });
        pre.value = prompt;
        const copyBtn = $('button', { class: 'btn btn-primary', 'data-autofocus': true, text: 'Copy prompt', onclick: async () => {
          let okC = false;
          try { await navigator.clipboard.writeText(prompt); okC = true; } catch (e) {
            pre.parentNode.open = true; pre.focus(); pre.select();
            try { okC = document.execCommand('copy'); } catch (x) {}
          }
          copyBtn.textContent = okC ? 'Copied ✓' : 'Select and copy it below';
        } });
        const ans = $('textarea', { class: 'input pa-answer', id: 'pa-ans', placeholder: 'Paste Claude’s answer here' });
        const save = $('button', { class: 'btn btn-primary', text: 'Save review', onclick: () => {
          const v = ans.value.trim();
          if (!v) { ans.focus(); return; }
          done = true; close(); resolve(v);
        } });
        box.append(
          $('ol', { class: 'pa-steps' }, [
            $('li', {}, [$('span', { text: 'Copy the prompt. It holds this week’s figures' + (withJournal ? ' and your journal (switch that off under “Let reviews read my journal”).' : '.') }), $('div', { class: 'pa-row' }, [copyBtn])]),
            $('li', {}, [$('span', { text: 'Paste it into a new chat with Claude.' }), $('div', { class: 'pa-row' }, [$('a', { class: 'btn btn-secondary', href: 'https://claude.ai/new', target: '_blank', rel: 'noopener', text: 'Open Claude ↗' })])]),
            $('li', {}, [$('label', { for: 'pa-ans', text: 'Paste Claude’s answer here and save it.' }), ans])
          ]),
          $('details', { class: 'pa-details' }, [$('summary', { text: 'Show the prompt' }), pre]),
          $('div', { class: 'dialog-actions' }, [$('button', { class: 'btn btn-secondary', text: 'Cancel', onclick: close }), save])
        );
      }, { sticky: true, onClose: () => { if (!done) reject(new Error('cancelled')); } });
    });
  }

  /* ---------- what the page calls ---------- */
  window.claude = { complete };
  window.plannerApp = {
    openSettings, toast, clickSync, offerReload, watchSW,
    /* the Sync button: let Google's sign-in open if needed (only for a real tap) */
    syncTap() {
      if (autoTap) return;
      if (!G.clientId()) { openSettings(); return; }
      if (G.canPrompt()) B.allowSignIn();
    },
    /* a line for the header when Google needs attention ('' = nothing to add) */
    hint(short) {
      if (!G.clientId()) return short ? 'Google not set up' : 'Google not connected · open Settings';
      if (!G.linked()) return short ? 'Tap Sync to connect' : 'Tap Sync to connect Google';
      if (!G.tokenValid()) return short ? 'Tap Sync to sign in' : 'Tap Sync to sign in to Google';
      if (B.status.lastError) return short ? 'Sync problem · see Settings' : B.status.lastError;
      return '';
    }
  };
})();
