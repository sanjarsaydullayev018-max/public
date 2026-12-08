# Planner

Your planner as an installable app: to-dos, goals, timeline, journal, moods and weekly reviews, with a two-way sync to Google Calendar. It runs in the browser, installs on your phone and laptop, and works offline.

**How it works, in one paragraph.** GitHub Pages serves the app's files for free. Nothing runs on a server. Your planner lives on each device, and a copy sits in a private app folder in your Google Drive, which is how your phone and laptop share it. Google Calendar is reached directly from your browser. This repository only holds code: your data never goes into it.

Address once set up: **https://sanjarsaydullayev018-max.github.io/planner/**

---

## 1. Put the app on GitHub (about 5 minutes)

1. On github.com, click **New repository**. Name it `planner`, set it to **Public** (free Pages needs that), and click **Create repository**.
2. On the empty repository page, click **uploading an existing file**. Drag in **everything inside** the unzipped folder: the folders `app`, `docs`, `icons`, `tests`, `tools`, `vendor` and all the files beside them. Then click **Commit changes**.
   - `.nojekyll` and `.gitignore` are hidden files. If your computer hides them they can stay behind: the app works without them.
   - **Never upload `planner-backup-….json`.** It holds your whole planner, journal included, and this repository is public.
3. Go to **Settings › Pages**. Under *Build and deployment*, set **Source** to *Deploy from a branch*, **Branch** to `main` and folder `/ (root)`, then click **Save**.
4. Wait a minute. Open https://sanjarsaydullayev018-max.github.io/planner/ and you should see an empty planner.

## 2. Let the app use your Google account (about 10 minutes, once)

Google only lets an app read your calendar if the app is registered. You register your own copy, so nobody else is involved.

1. Open https://console.cloud.google.com and create a project called **Planner** (project menu at the top › *New project*).
2. **APIs & Services › Library**: search for and **Enable** both **Google Calendar API** and **Google Drive API**.
3. **Google Auth Platform** (called *OAuth consent screen* in older menus) › **Get started**:
   - App name `Planner`, your Gmail as support email.
   - Audience: **External**.
   - Contact email: your Gmail. Accept and **Create**.
4. **Audience › Test users › Add users**: add your own Gmail. The app stays in *Testing* mode, so only the people listed here can sign in.
5. **Data access › Add or remove scopes**: tick `…/auth/calendar.events` and `…/auth/drive.appdata` (paste them into *Manually add scopes* if they are not listed), then **Update** and **Save**.
6. **Clients › Create client**:
   - Application type: **Web application**, name `Planner web`.
   - **Authorized JavaScript origins**: `https://sanjarsaydullayev018-max.github.io` (no slash at the end).
   - **Authorized redirect URIs**: `https://sanjarsaydullayev018-max.github.io/planner/` (with the slash at the end).
   - **Create**, then copy the **Client ID** (it ends in `.apps.googleusercontent.com`). It is not a secret, so no client secret is needed.

## 3. First start on your laptop

Do these steps in this order. Loading the backup **before** connecting tells the app which Google events already belong to your to-dos, so it does not create about 160 duplicates.

1. Open the app in Chrome or Edge and click the **gear** (Settings) next to Search.
2. Paste the Client ID into the *OAuth client ID* field.
3. Click **Load backup…**, pick `planner-backup-2026-12-07.json`, then click **Load backup**.
4. Click **Connect** and choose your Google account.
   - Google warns *"Google hasn't verified this app"*. That is your own app: click **Continue**.
   - Tick **both** boxes (Calendar events and the app's own Drive data), then continue.
5. The first sync runs. The header shows *Google Calendar synced …*.
6. Install it: use the install icon in the address bar, or the **Install app** button in Settings.

From now on, stop asking Claude to "sync" the old planner. Two syncs running side by side would create duplicate events.

## 4. Your phone

1. Open the address on your phone: **Safari** on iPhone, **Chrome** on Android.
2. Install it:
   - iPhone: **Share › Add to Home Screen**.
   - Android: **⋮ › Install app**.
3. Open the installed app, tap the gear, paste the same Client ID and tap **Connect**. **Do not load the backup on the phone**: the phone takes the planner from your Drive.

## Everyday use

- **Sync** sends your to-dos to Google Calendar and saves the planner to Drive.
  - Move, resize or rename an event in Google Calendar and its to-do follows.
  - Delete an event there and the to-do stays, but it gets no new event.
  - The app also syncs by itself when it opens, when you come back to it, and every 15 minutes while it is open.
- **Signing in again.** Google's sign-in lasts about an hour. After that the header says *Tap Sync to sign in*, and one tap renews it (a Google window flashes briefly). Edits made in the meantime are kept on the device and merged at the next sync.
- **Using two devices.** If the phone and the laptop both changed things between syncs, both sets of changes are kept. A true clash on the same field goes to the device that syncs second.
- **Weekly review.** In the Review tab, click **Analyse** › **Copy prompt** › **Open Claude**. Paste the prompt into Claude, copy its answer back into the box, and click **Save review**. The prompt includes your journal only while *Let reviews read my journal* is on and the journal is unlocked.
- **Backups.** Use Settings › **Download backup** now and then. Keep these files private.
- **Offline.** The app opens and works without a connection. Changes go to Google at the next sync.

## If something goes wrong

| what you see | fix |
|---|---|
| `Error 400: redirect_uri_mismatch` or `origin_mismatch` | Check step 2.6 character by character: the origin has **no** trailing slash, the redirect URI **has** one. Changes take a few minutes to apply. |
| `Access blocked: Planner has not completed the Google verification process` | Add your Gmail under Audience › Test users (step 2.4). |
| The sign-in window does not open, or it opens and nothing happens | The app switches to signing in on the same page. If it keeps failing, tap Sync once more. |
| *Google Drive: …* or *Google Calendar: … has not been used in project …* | Enable both APIs (step 2.2), wait a minute and press Sync. |
| A new version is ready | A notice appears at the top with **Reload**. Settings › *Check for updates* checks now. |

## Changing the app

- The page itself is `planner.dc.html`, the same template-plus-logic file the planner used inside Claude, running on a small runtime (`app/dc-lite.js`).
- `app/bridge.js` answers the page's file reads and saves with Google Drive and Calendar.
- `app/calsync.js` holds the calendar sync rules, and `app/merge.js` merges versions from two devices.
- `tools/build_page.py` rebuilds `planner.dc.html` from a page exported from Claude.
- After changing any file, raise `VERSION` in `sw.js` and `PLANNER_APP_VERSION` in `index.html`, so installed copies pick up the update.
- Tests:
  - `node tests/unit.js` runs the unit tests.
  - `node tests/e2e.js <screenshot-folder> <backup.json>` runs the full end-to-end test with a fake Google. It needs Playwright and the site served at `http://localhost:8765/`.

React 18.3.1 (MIT licence, see `vendor/REACT-LICENSE.txt`) is included in `vendor/`.
