# Planner data model (schema 2)

Written so the planner can later move out of Claude into an installable app without changing its data. Everything the planner knows is ONE JSON document; the page is only a view of it.

## The document

```jsonc
{
  "schema": 2,
  "updatedAt": "2026-11-10T08:30:00.000Z",   // ISO UTC, set on every change; newest wins when two devices differ
  "todos": [ Todo ],
  "goals": [ { "id", "title", "start": "YYYY-MM-DD", "end": "YYYY-MM-DD" } ],
  "milestones": [ { "id", "goalId", "title", "date": "YYYY-MM-DD" | "", "done": false } ],
  "routines": { "week": [ { "id", "text" } ], "month": [ { "id", "text" } ] },
  "routineDone": { "w:<Monday YYYY-MM-DD>": [routineId], "m:<YYYY-MM>": [routineId] },
  "mood": { "YYYY-MM-DD": "happy|calm|productive|grateful|tired|stressed|anxious|sad|depressed|angry" },
  "journal": { "YYYY-MM-DD": "plain text" },          // empty while the journal is locked
  "journalEnc": { "YYYY-MM-DD": { "iv", "ct" } },     // only while locked (base64)
  "jlock": { "v": 1, "kdf": "PBKDF2-SHA256", "cipher": "AES-GCM-256", "salt", "iter", "check": { "iv", "ct" } },
  "reviews": { "<Monday YYYY-MM-DD>": { "text", "at" } },   // reviews made with the button in the Review tab
  "settings": { "reviewJournal": true }
}
```

### Todo

| field | type | meaning |
|---|---|---|
| id | string | random, stable; also the key Google events are matched by |
| text | string | one line |
| done | bool | |
| doneAt | ISO UTC | when it was ticked (absent while open) |
| date | "YYYY-MM-DD" or "" | "" = not scheduled yet |
| time | "HH:MM" or "" | local time; "" = any time that day |
| dur | minutes | length; absent = 30 |
| scope | "day" / "week" / "month" | the list it was added in |
| key | string | day date, week's Monday, or "YYYY-MM"; places an undated item |
| from | "YYYY-MM-DD" | the day it was first planned for, when it was carried over |
| repeat | "daily" / "weekdays" / "weekly" / "monthly" | absent = no repeat |
| next | todo id | the following occurrence, created when this one was ticked |
| goalId | goal id | the goal it works towards |
| steps | [ { id, text, done } ] | checklist inside the to-do |

Rules the page applies:
- Open to-dos dated before today move to today on load and remember the original day in `from`.
- Ticking a repeating to-do creates the next occurrence (same text, time, length, goal, steps unticked) on the next date after today that keeps the rhythm of `from || date`; unticking removes that occurrence if it is still open.
- A clash is two open, timed to-dos (or a to-do and a calendar event) on one day whose [time, time + dur) ranges overlap.

### Journal lock
Passphrase → PBKDF2 (SHA-256, `iter` rounds, `salt`) → AES-GCM 256 key. Each entry is encrypted on its own with a fresh 12-byte iv. `check` is the string `planner-journal` encrypted with the key, used to test a passphrase. The key is kept only in memory. No passphrase, no journal.

## Files beside the page (the sync contract)

| file | written by | content |
|---|---|---|
| planner.state.json | the page | `{ savedAt, data }`: the document above, saved 3 s after each change |
| planner-data.json | Claude at sync | same shape; a copy other devices load with Sync |
| gcal-events.json | Claude at sync | `{ synced, events: [ { id, date, time, end, text, title, link } ], pushed: { todoId: { eventId, sig } } }` |
| weekly-reviews.json | Claude on Sundays | `{ reviews: { "<Monday>": { text, at } } }` |

## Seams to replace in a standalone app

| today (inside Claude) | in the page code | in an app |
|---|---|---|
| localStorage + planner.state.json | `load()`, `mut()`, `saveState()`, `readState()`, `loadSync()` | a database (IndexedDB locally, a server for several devices); keep "newest updatedAt wins" or move to per-item merge |
| Google Calendar through Claude | gcal-events.json, CLAUDE.md | the Google Calendar API with the user's own sign-in; `pushed` becomes the event-id map |
| weekly review text | `runReview()` → `window.claude.complete`, weekly-reviews.json | a call to an AI API from a server, on a schedule |
| reminders | none | notifications at `date` + `time` (needs a service worker or a native shell) |

Everything else (lists, calendars, goals, timeline, search, journal lock, review figures) is plain browser code with no dependency on Claude.

## In the installable app

The app keeps this document exactly as it is. Only where it is stored changed:

| what | where |
|---|---|
| the planner (this document) | this device's browser storage (`classical-planner-v1`), and `planner.json` in your Google Drive's private app folder |
| to-do → Google event map (`pushed`) | `gcal.json` in the same Drive folder, plus a copy on each device (`pa.gcal`) |
| reviews Claude wrote before the move | each device's storage (`pa.sched`), from the backup import |
| sign-in | `pa.clientId`, `pa.linked`, `pa.token` (expires after about an hour) |

When two devices both changed the planner since they last agreed (`pa.base`), the app merges the two versions
instead of letting the newer one win: lists merge by `id`, maps (journal, mood, reviews) by key, and a true clash
on the same field keeps this device's version. See `app/merge.js`.

`pushed` entries are `{ eventId, sig, text }`; `text` was added in the app so renames in Google can flow back.
