/* Google sign-in (Google Identity Services, token model), Drive app-data storage and the Calendar API.
 * No server and no secret: the OAuth client ID is public by design and is entered in Settings.
 * Access tokens last about an hour; a new one is asked for only after a tap (Sync or Connect),
 * because browsers block sign-in pop-ups that are not started by the user. */
(function () {
  'use strict';
  const SCOPES = 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/drive.appdata';
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { if (v === undefined) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };
  const rawFetch = window.__plannerRawFetch || window.fetch.bind(window);

  /* An iPhone app added to the home screen cannot use Google's sign-in pop-up reliably, so there
   * (and whenever a pop-up is blocked) sign-in happens in this window instead: Google sends you
   * back to the app with the access token in the address, which is read here and removed. */
  const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = navigator.standalone === true || !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  const redirectUri = () => location.origin + location.pathname.replace(/[^/]*$/, '');
  const useRedirect = () => !!LS.get('pa.redirect', false) || (isIOS && standalone);
  function redirectSignIn() {
    const st = Math.random().toString(36).slice(2) + Date.now().toString(36);
    LS.set('pa.oauthState', st);
    const q = new URLSearchParams({ client_id: LS.get('pa.clientId', ''), redirect_uri: redirectUri(), response_type: 'token', scope: SCOPES, include_granted_scopes: 'true', state: st });
    if (!LS.get('pa.linked', false)) q.set('prompt', 'consent');
    location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + q.toString());
    return new Promise(() => {}); // the page is leaving
  }
  (function backFromRedirect() {
    if (!/(^|[#&])(access_token|error)=/.test(location.hash)) return;
    const p = new URLSearchParams(location.hash.slice(1)), st = LS.get('pa.oauthState', null);
    if (!st || p.get('state') !== st) return;
    LS.set('pa.oauthState', undefined);
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    if (p.get('error')) { LS.set('pa.authError', p.get('error') === 'access_denied' ? 'Google sign-in was cancelled.' : 'Google sign-in failed (' + p.get('error') + ').'); return; }
    const granted = (p.get('scope') || '').split(/\s+/);
    if (!SCOPES.split(' ').every(s => granted.indexOf(s) >= 0)) { LS.set('pa.authError', 'Please allow both Calendar and Drive access when Google asks.'); return; }
    LS.set('pa.token', { access_token: p.get('access_token'), expires_at: Date.now() + (Number(p.get('expires_in')) || 3600) * 1000 });
    LS.set('pa.linked', true); LS.set('pa.authError', undefined);
  })();

  let gisPromise = null, tokenClient = null, pending = null;
  function loadGis() {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) return Promise.resolve();
    if (gisPromise) return gisPromise;
    gisPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
      s.onload = () => resolve(); s.onerror = () => { gisPromise = null; reject(new Error('Could not load Google sign-in (offline?)')); };
      document.head.appendChild(s);
    });
    return gisPromise;
  }

  const G = {
    clientId() { return LS.get('pa.clientId', '') || ''; },
    setClientId(id) { LS.set('pa.clientId', String(id || '').trim() || undefined); tokenClient = null; },
    linked() { return !!LS.get('pa.linked', false) && !!G.clientId(); },
    tokenValid() { const t = LS.get('pa.token', null); return !!(t && t.access_token && t.expires_at > Date.now() + 60000); },
    canPrompt() { return !!(navigator.userActivation ? navigator.userActivation.isActive : true); },

    /* a valid access token, or null. interactive: allowed to open Google's sign-in window */
    async token(interactive) {
      if (G.tokenValid()) return LS.get('pa.token').access_token;
      if (!interactive || !G.clientId()) return null;
      if (pending) return pending;
      if (useRedirect()) return redirectSignIn();
      // the sign-in window must open in the same tap: start it before awaiting anything else
      const start = () => new Promise((resolve, reject) => {
        try {
          if (!tokenClient) {
            tokenClient = window.google.accounts.oauth2.initTokenClient({
              client_id: G.clientId(), scope: SCOPES, callback: () => {},
              error_callback: err => {
                // pop-up blocked: sign in in this window instead (and from now on)
                if (err && err.type === 'popup_failed_to_open') { LS.set('pa.redirect', true); redirectSignIn(); return; }
                if (tokenClient && tokenClient.__reject) tokenClient.__reject(new Error(err && err.type === 'popup_closed' ? 'Sign-in window closed.' : (err && (err.message || err.type)) || 'Sign-in closed'));
              }
            });
          }
          tokenClient.__reject = reject;
          tokenClient.callback = resp => {
            if (!resp || resp.error) { reject(new Error((resp && (resp.error_description || resp.error)) || 'Sign-in failed')); return; }
            if (!window.google.accounts.oauth2.hasGrantedAllScopes(resp, ...SCOPES.split(' '))) {
              reject(new Error('Please allow both Calendar and Drive access when Google asks.')); return;
            }
            LS.set('pa.token', { access_token: resp.access_token, expires_at: Date.now() + (Number(resp.expires_in) || 3600) * 1000 });
            LS.set('pa.linked', true);
            resolve(resp.access_token);
          };
          tokenClient.requestAccessToken({ prompt: LS.get('pa.linked', false) ? '' : 'consent' });
        } catch (e) { reject(e); }
      });
      pending = (window.google && window.google.accounts && window.google.accounts.oauth2 ? start() : loadGis().then(start))
        .finally(() => { pending = null; });
      return pending;
    },
    disconnect() {
      const t = LS.get('pa.token', null);
      try { if (t && window.google && window.google.accounts) window.google.accounts.oauth2.revoke(t.access_token, () => {}); } catch (e) {}
      LS.set('pa.token', undefined); LS.set('pa.linked', undefined); LS.set('pa.driveIds', undefined); LS.set('pa.redirect', undefined);
    },
    preload() { if (G.clientId() && !useRedirect()) loadGis().catch(() => {}); },
    takeAuthError() { const e = LS.get('pa.authError', ''); LS.set('pa.authError', undefined); return e; },
    redirectUri, useRedirect,

    async call(token, method, url, body, raw) {
      const headers = { Authorization: 'Bearer ' + token };
      let payload;
      if (raw) { payload = raw.body; headers['Content-Type'] = raw.type; }
      else if (body !== undefined) { payload = JSON.stringify(body); headers['Content-Type'] = 'application/json'; }
      const r = await rawFetch(url, { method, headers, body: payload, cache: 'no-store' });
      if (r.status === 401) { LS.set('pa.token', undefined); const e = new Error('Google sign-in expired. Press Sync to sign in again.'); e.status = 401; throw e; }
      if (!r.ok) {
        let msg = r.status + '';
        try { const j = await r.json(); msg = (j.error && (j.error.message || j.error.status)) || msg; } catch (e) {}
        const e = new Error(msg); e.status = r.status; throw e;
      }
      if (r.status === 204) return null;
      const ct = r.headers.get('content-type') || '';
      return ct.includes('json') ? r.json() : r.text();
    },

    /* ---- Drive: small JSON files in the app's private folder ---- */
    drive: {
      async find(token, name) {
        const ids = LS.get('pa.driveIds', {}) || {};
        if (ids[name]) return ids[name];
        const q = encodeURIComponent("name='" + name + "'");
        const j = await G.call(token, 'GET', 'https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&fields=files(id,name)&q=' + q);
        const f = j && j.files && j.files[0];
        if (f) { ids[name] = f.id; LS.set('pa.driveIds', ids); }
        return f ? f.id : null;
      },
      async read(token, name) {
        const id = await G.drive.find(token, name);
        if (!id) return null;
        try { const t = await G.call(token, 'GET', 'https://www.googleapis.com/drive/v3/files/' + id + '?alt=media');
          return typeof t === 'string' ? JSON.parse(t) : t; }
        catch (e) { if (e.status === 404) { const ids = LS.get('pa.driveIds', {}) || {}; delete ids[name]; LS.set('pa.driveIds', ids); return null; } throw e; }
      },
      async write(token, name, obj) {
        const text = JSON.stringify(obj);
        const id = await G.drive.find(token, name);
        if (id) {
          try { await G.call(token, 'PATCH', 'https://www.googleapis.com/upload/drive/v3/files/' + id + '?uploadType=media', undefined, { body: text, type: 'application/json' }); return; }
          catch (e) { if (e.status !== 404) throw e; const ids = LS.get('pa.driveIds', {}) || {}; delete ids[name]; LS.set('pa.driveIds', ids); }
        }
        const b = 'planner' + Math.random().toString(36).slice(2);
        const body = '--' + b + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify({ name, parents: ['appDataFolder'] }) +
          '\r\n--' + b + '\r\nContent-Type: application/json\r\n\r\n' + text + '\r\n--' + b + '--';
        const f = await G.call(token, 'POST', 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', undefined, { body, type: 'multipart/related; boundary=' + b });
        const ids = LS.get('pa.driveIds', {}) || {}; ids[name] = f.id; LS.set('pa.driveIds', ids);
      }
    },

    /* ---- Calendar (primary calendar) ---- */
    calendarApi(token) {
      const base = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
      return {
        async list(timeMin, timeMax) {
          let all = [], pageToken = '';
          do {
            const u = base + '?singleEvents=true&orderBy=startTime&maxResults=2500&timeMin=' + encodeURIComponent(timeMin) + '&timeMax=' + encodeURIComponent(timeMax) + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '');
            const j = await G.call(token, 'GET', u);
            all = all.concat(j.items || []); pageToken = j.nextPageToken || '';
          } while (pageToken);
          return all;
        },
        create: body => G.call(token, 'POST', base + '?sendUpdates=none', body),
        patch: (id, body) => G.call(token, 'PATCH', base + '/' + encodeURIComponent(id) + '?sendUpdates=none', body),
        remove: id => G.call(token, 'DELETE', base + '/' + encodeURIComponent(id) + '?sendUpdates=none')
      };
    }
  };
  window.plannerGoogle = G;
})();
