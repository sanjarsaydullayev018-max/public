#!/usr/bin/env python3
"""Turn the planner page exported from Claude into the app's planner.dc.html.

Usage: python3 tools/build_page.py "To-do and Goals.dc.html" planner.dc.html

Only small, checked edits: every edit must match exactly once, so a changed source fails loudly
instead of producing a half-patched page."""
import re, sys

src, dst = sys.argv[1], sys.argv[2]
s = open(src, encoding='utf-8').read()

def sub(old, new, regex=False):
    global s
    n = len(re.findall(old, s)) if regex else s.count(old)
    if n != 1:
        sys.exit('build_page: expected one match, found %d for: %s' % (n, old[:90]))
    s = re.sub(old, lambda m: new, s) if regex else s.replace(old, new)

# 1. styles come from app/classical.css (loaded by index.html); the design tool's bundle is not needed
sub(r'\n\s*<link rel="stylesheet" href="_ds/[^"]+/styles\.css">', '', regex=True)
sub(r'\n\s*<script src="_ds/[^"]+/_ds_bundle\.js"></script>', '', regex=True)

# 2. a Settings button next to Search
GEAR = ('<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">'
        '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"></path>'
        '<circle cx="12" cy="12" r="3"></circle></svg>')
sub('<div class="pl-srch" style="display:flex;padding-bottom:var(--space-2)">',
    '<div class="pl-srch" style="display:flex;gap:var(--space-2);padding-bottom:var(--space-2)">')
m = re.search(r'(<div class="pl-srch"[^>]*>\s*<button[^>]*search\.toggle[\s\S]*?</button>)', s)
if not m:
    sys.exit('build_page: search button not found')
sub(m.group(1), m.group(1) + '\n      <button class="btn btn-secondary btn-icon" onClick="{{ cs.settings }}" aria-label="Settings" title="Settings: Google account, backup, install">' + GEAR + '</button>')

# 3. Sync: let Google's sign-in open from the tap; Settings opens the app's settings
sub("sync: () => { if (!C.busy) this.loadSync().then(() => this.saveState()); },",
    "sync: () => { if (window.plannerApp) window.plannerApp.syncTap(); if (!C.busy) this.loadSync().then(() => this.saveState()); },\n      settings: () => { if (window.plannerApp) window.plannerApp.openSettings(); },")
sub("tip: 'Loads the latest sync: your Google Calendar events and the list Claude copied from your other device. To refresh it, ask Claude: sync my calendar.',",
    "tip: 'Sync with Google: sends your to-dos to Google Calendar, brings back events moved or renamed there, and saves the planner to your Google Drive for your other devices.',")
sub("'Ask Claude: “sync my calendar”'", "'Press Sync'")
sub("'Ask Claude: “sync”'", "'Press Sync'")
# the status lines under Sync say when Google needs attention (a sign-in, the setup)
for key, short in (('l2', 'false'), ('m2', 'true')):
    m = re.search(r'^(\s*' + key + r': )(C\.error \?.*?)(,?)$', s, re.M)
    if not m:
        sys.exit('build_page: status line %s not found' % key)
    sub(m.group(0), m.group(1) + '(window.plannerApp && window.plannerApp.hint(' + short + ')) || (' + m.group(2) + ')' + m.group(3))

# 4. the weekly review: copy-paste to Claude instead of a built-in call
sub("Claude also writes one automatically on Sundays at 21:00.", "Analyse copies a prompt for Claude; paste Claude’s answer back here.")
sub("      const m = String((e && e.message) || e);\n      this.setState({ rvw: { busy: false, error: /not_granted",
    "      const m = String((e && e.message) || e);\n      if (/^cancelled$/.test(m)) { this.setState({ rvw: { busy: false, error: '' } }); return; }\n      this.setState({ rvw: { busy: false, error: /not_granted")

open(dst, 'w', encoding='utf-8').write(s)
print('build_page: wrote', dst, len(s), 'bytes')
