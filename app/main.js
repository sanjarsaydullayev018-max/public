/* Start-up: offline support, then the planner page. */
(function () {
  'use strict';
  const G = window.plannerGoogle, App = window.plannerApp, B = window.plannerBridge;
  const root = document.getElementById('root');

  const err = G.takeAuthError();
  if (err) setTimeout(() => App.toast(err), 600);
  G.preload();
  // ask the browser to keep this app's storage even when the phone is low on space
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}

  const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || local)) {
    navigator.serviceWorker.register('sw.js').then(reg => App.watchSW(reg)).catch(e => console.warn('planner: offline mode unavailable', e));
  }

  window.dcLite.mount('planner.dc.html', root).catch(e => {
    root.textContent = '';
    const box = document.createElement('div'); box.className = 'pa-boot';
    const p1 = document.createElement('p'); p1.textContent = 'The planner could not open.';
    const p2 = document.createElement('p'); p2.textContent = String((e && e.message) || e);
    const b = document.createElement('button'); b.className = 'btn btn-primary'; b.textContent = 'Reload'; b.onclick = () => location.reload();
    box.append(p1, p2, b); root.appendChild(box);
  });

  /* sync again when you come back to the app after a while, and every 15 minutes while it is open.
   * Only while signed in, so it never opens a Google window by itself. */
  let last = Date.now();
  B.onStatus(s => { if (s.lastSync) last = s.lastSync.at.getTime(); });
  const maybeSync = gap => { if (document.visibilityState === 'visible' && G.tokenValid() && !B.status.busy && Date.now() - last > gap) { last = Date.now(); App.clickSync(); } };
  document.addEventListener('visibilitychange', () => maybeSync(5 * 60000));
  setInterval(() => maybeSync(15 * 60000), 60000);
})();
