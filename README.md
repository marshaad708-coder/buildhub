# BuildHub by Arshaad

BuildHub is a private project hub: projects are uploaded once, approved testers
download and test them, every feature gets a Working / Error review, and the
admin sees downloads, online users, messages and a per-user calendar.
Nothing is deleted automatically — records stay until the admin removes
something manually.

## Run it locally

```
cd ~/workspace/buildhub/web
python3 -m http.server 8765
```

Then open:

- User app:  http://localhost:8765/index.html
- Admin:     http://localhost:8765/admin.html

Sign in with Google. The first Google sign-in creates an account with status
`pending`; an admin approves / rejects / keeps it waiting from the admin page.
Admin accounts are the emails listed in `ADMIN_EMAILS` in `firebase-config.js`.

Offline check: open either page and press **Demo preview** — the whole UI runs
on sample data stored in the browser (localStorage) and is labelled DEMO MODE.

## What is in Phase 1

- Premium dark/gold web design. Desktop gets a sidebar + wide grid;
  phones get stacked cards + a bottom navigation bar.
- Google sign-in with admin approval (pending / approved / rejected / waiting).
- Presence: online flag + last-active time, refreshed every minute.
- Project list with search, project detail page with an in-app project link.
- Upload any file. The file is analysed in the browser:
  APK/ZIP packages are opened and their contents are used to guess features
  (Android structure, Firebase login, web interface, media, data storage...).
  The feature list can be edited before saving.
- Review page per project: Working / Error boxes per feature, plus a free
  comment in any language.
- Discussion box: a user's message goes only to the admin inbox.
- Download statistics: who downloaded a project and which approved users
  have not.
- Admin page (`admin.html`, not linked from the user app): Requests
  (approve/reject/waiting, add a WhatsApp number, remove a user), Users,
  Online Now, Projects & downloads, Reviews, Discussion inbox, Calendar
  (pick a date: per user — project, action, time, duration).
- WhatsApp notify: per project, ready wa.me links with the message
  "New project is uploaded, please check it".

## Pending / known limits

- **Cloud file hosting is not connected.** Firebase Storage on this project
  requires the Blaze billing plan, which is not enabled. In Phase 1 an
  uploaded file is kept in the uploader's browser (IndexedDB) and its full
  record is saved in Firestore; the Download button returns the real file on
  that same device and shows the project record on other devices. Connecting
  a separate cloud file host is the next step — the download link shared in
  this phase is the in-app project page link.
- **WhatsApp automatic sending is not connected.** The admin page prepares
  wa.me links and the message text. The official WhatsApp Business API hook
  is the empty `WHATSAPP_API` stub in `firebase-config.js`.
- **Android APK and PC wrappers are not in this phase.** The web platform is
  built so the user app and the admin page can later be wrapped for Android
  and PC without changing the data.
- Firestore rules currently allow signed-in users to read/write (published
  during setup). Tightening rules per collection is a hardening step before
  wider use.

## Files

- `index.html` / `app.js` — user app
- `admin.html` / `admin.js` — admin dashboard
- `app.css` — shared premium theme (desktop + mobile layouts)
- `firebase-config.js` — Firebase web config, admin emails, WhatsApp stub
