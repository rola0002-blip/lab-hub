# Changelog

All notable changes to LabHub (the self-hosted lab platform) are documented in
this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.36.2] - 2026-12-03

### Fixed
- **macOS server updates and rollbacks now set the boot pin.**
  `scripts/macos/update.sh` and `rollback.sh` build the release as
  `ghcr.io/rola0002-blip/lab-hub:<tag>`, start it the way the boot path does,
  and set `LABHUB_VERSION` in `.env` once `/api/health` reports the version.
  Before, they started an untagged build and left the pin unchanged, so the
  next restart started the previously pinned version. `update.sh` also removes
  older local LabHub images (about 3 GB each) and keeps the version it
  replaced, which `rollback.sh` now starts without a rebuild.
- **Phone notifications now reach iPhones and iPads.** LabHub signed every web
  push with a placeholder sender address (`mailto:admin@labhub.local`). Apple's
  push service rejects a sender address that is not public (`403
  BadJwtToken`), so no iPhone or iPad ever received a push — and the server
  discarded the rejection, so nothing showed it. The sender address now comes
  from `APP_URL` (the server's public https address) or from the new optional
  `VAPID_SUBJECT` setting. The VAPID keys do not change, so a device that is
  already set up keeps its registration. Android and desktop browsers were not
  affected: Google and Mozilla accept the old address.
- **Pushes ask for immediate delivery.** Every push is sent with `high`
  urgency (Apple attempts immediate delivery only then; the default was
  `normal`) and with a 10-second limit per request. The devices of one member
  are sent to at the same time, and chat fan-out no longer waits for a push
  service, so a slow one cannot delay another device or another member.
- **"Send test notification" reports the real result.** It showed "Sent!" in
  every case, even when the push service had rejected the push. It now
  reports what the push service answered for this device, renews a
  registration that the server lost or that expired, and names the error when
  the server setup is wrong. A device with notifications on keeps a "Send a
  test notification" row in the bell, and can reset its registration from the
  wizard — the cure for a registration that was made for other VAPID keys.
- **Chrome, Edge and Android alert for each new message.** A newer push
  replaced the notification of the same conversation without a sound, so only
  the first message alerted. The service worker also shows a notification for
  a push it cannot read (Safari revokes the permission of a site that shows
  nothing), and a corrected service worker now takes over at once.
- Rejected and unanswered pushes are written to the server log with the
  service, status and reason (at most one line per kind per hour; never the
  device endpoint).
- **Keyboard focus stays in a dialog in two more cases.** Shift+Tab pressed
  right after a dialog opened (the focus is then on the dialog title) moved
  the focus to the page behind the dialog, and so did Tab from a status line
  at the end of a dialog. Both now wrap to the last and the first control of
  the dialog. After a test notification, the result line takes the focus when
  the pressed button no longer holds it.

## [0.36.1] - 2026-11-21

### Fixed
- **The notification bell no longer re-badges on every refresh.** The bell
  counted every unread notification but, when opened, marked as read only the
  20 rows it showed — anything older stayed unread and came back in the badge
  after each reload. Opening the bell now reads everything up to its newest
  row. Reading a conversation in chat also clears that conversation's
  direct-message and mention notifications (thread replies stay in the bell
  until you open it), so the badge no longer counts messages you have already
  read in chat.
- **Chat follows the newest message.** Sending a message now always scrolls the
  conversation to it, from any scroll position. An incoming message keeps you
  at the bottom when you were at the bottom — previously anything taller than
  about two lines (the first message of a new day, a long message, an image)
  stopped the scroll and showed "Jump to latest" instead. An image that
  finishes loading, or a composer that grows while you type, no longer pushes
  the newest message out of view.
- **macOS server boot falls back to the local image.** `scripts/macos/stack-up.sh`
  (the boot LaunchAgent) starts the image named by `.env` `LABHUB_VERSION`.
  When that tag could not be pulled — not yet published, or no network at
  boot — Compose started nothing at all; the script now boots the local image
  of the same tag. Keep `LABHUB_VERSION` equal to the deployed version (see the
  dogfooding section of `docs/ops/distribution.md`): a stale pin boots the older
  release at the next restart.

## [0.36.0] - 2026-10-17

### Added
- **Pinned projects in the sidebar** — projects you pin (from the project
  page's ⋯ menu, now "Pin to sidebar") appear as rows under Projects in the
  left panel, in the order you pinned them, one click from any page. The
  pinned chips on My issues stay.

### Changed
- **Training requests are decided by the instrument's managers.** Only an
  instrument's managers can grant or decline a training request for it, get
  its notification, and see it under Certifications → Requests and in the
  badge count. Admins decide only for an instrument that has no managers (a
  banned or guest manager does not count). The certification matrix is
  unchanged: admins can still grant and revoke there directly.
- **RA records export to Excel.** The admin "Export CSV" on `/ra` is now
  "Export Excel": a workbook with a bold, frozen header row, a filter on
  every column, sized columns, rows sorted by name then RA, and the
  acknowledgment time as a real date in the lab's timezone (named in the
  column header), so it sorts and filters correctly. The CSV export is
  removed.

### Fixed
- A deleted project no longer holds one of your 8 pin slots; the next pin
  drops it.

## [0.35.0] - 2026-10-09

### Added
- **Mobile PWA foreground pop-outs** — new-message alerts in an installed
  home-screen app (iOS 16.4+, Android) raise an OS notification through the
  service worker, the only surface those platforms allow; browser-tab and
  desktop-shell behavior is unchanged.
- **Push subscription self-healing** — rotated or silently revoked push
  endpoints are re-minted automatically (`pushsubscriptionchange` in the
  service worker plus a launch-time check), so mobile notifications survive
  OS-side churn instead of dying until the wizard is re-run.
- **Every bell notification pops out** — booking requests and decisions,
  reminders, issue assignments, mentions and comments, training requests,
  feedback and channel invites now raise the same alert a chat message
  does: an OS popup (or the desktop app's native toast) plus the chime
  while LabHub is open, and a web push to your phone once you have been
  idle for two minutes. Each notification alerts exactly once; a burst of
  the same kind replaces the last popup instead of stacking, and at most
  three pop out at once after a reconnect (the rest wait in the bell).
- **Pending badges on Approvals and Certifications** — the sidebar shows
  how many booking requests and training requests are waiting on you. The
  count updates live and clears when the request is decided, not when the
  bell is opened.

### Changed
- **Booking reminders arrive 15 minutes before the slot** (was about an
  hour), the moment log-on opens, and say so: "you can log on now".
- **LabHub Bot posts no longer pop out.** A bot DM that carries a
  notification (reminders, approvals, training requests, due dates) alerts
  once through its bell notification, and #lab-updates announcements stay
  quiet. Browsers now follow the documented rule that bot posts never
  alert, which push notifications already followed.
- You are no longer notified about your own requests: an admin or manager
  who books an approval-required instrument, or requests training on one
  they manage, no longer gets the "needs your approval" notification and
  bot DM for it. The request still appears in their Approvals or Requests
  queue and in the badge count.
- The dashboard's approvals banner counts a recurring booking series as
  one request, matching the Approvals queue and its new badge.
- The profile page's "Message popups" switch is now "Notification popups",
  and the popup and sound settings describe both messages and notifications.

### Fixed
- **Chat date pills no longer stack.** Scrolling a long conversation, the
  floating date now belongs to its own day, so the next day's pill pushes
  it away instead of overlapping it.

## [0.34.0] - 2026-09-28

### Added
- **RA acknowledgments** — tick multiple risk assessments and record them all in one
  submit (matric number entered once); already-acknowledged RAs show as ticked and locked.
- **Files** — drag the Name column wider to read long file names (desktop pointers);
  the width is remembered per browser and double-click resets it. File names also show
  a full-name tooltip.

## [0.33.0] - 2026-09-25

### Added
- Sortable Files columns. Every column of the /files listing — name, folder,
  size, uploader, created — now sorts: a first click sorts ascending, a
  second descending, and a third returns to the default newest-first order
  (the sort is client-side and ephemeral, never persisted).
- Bulk zip export from Files. Ticking rows arms an `Export (n)` button that
  downloads the selection as one zip; entries keep their folder structure
  (`folder/name.ext`, duplicate names deduplicated with a ` (2)` suffix),
  each file ships its current version only, any signed-in role can export
  (guests included — the same read posture as downloads), and an export is
  capped at 100 files or 1 GB.

## [0.32.0] - 2026-09-20

### Added
- Per-equipment daily access windows. Each instrument names the hours it
  is bookable in the lab's timezone (admin form: half-hour "Bookable
  from/until" selects plus a 24 hours checkbox; new instruments default
  to the full day). The schedule grid and booking dialog follow the
  window, an off-window slot is blocked with the window named, and a
  24-hour window admits overnight runs — a booking may cross midnight,
  the grid opens to the full day, and the run's tail renders on its end
  day. Legacy bookings stored outside a since-narrowed window are never
  invisible: the rendered band expands to include them.
- File versioning in Files. "Upload new version…" on a row appends to a
  strictly linear history (restore also appends — nothing is ever
  rewound), a History drawer lists every version newest-first with
  uploader and org-time date, each version's bytes download through the
  normal uploads gate, rows past v1 wear a version chip, the bot
  announces each update crediting the acting uploader, and deleting a
  file removes every version's bytes (the confirmation names the count).
  Existing files were backfilled with a v1 snapshot.
- Training requests. An uncertified member can ask for training right
  where the certification rule bites: a Request training button on the
  instrument page and catalogue card, and inside the booking dialog when
  certification is what blocks the slot (optional note; one open request
  per person per instrument; guests must talk to a manager). Managers
  and admins get a bell row and a silent bot DM and decide under
  Certifications → Requests — Grant flows through the same certification
  grant as the matrix (trainer + training date land in the ledger), a
  decline requires a reason, and the requester is notified either way.
- Every-message browser alerts with OS popups. Every qualifying message
  in an unmuted conversation alerts the moment it lands — no burst
  throttle — with the realtime SSE stream as the single sound source
  (the bell's poll only refreshes the badge). Browser tabs and the PWA
  can also raise a native OS popup per message via the Notification API:
  a "Browser popups" step in the setup wizard grants the permission, a
  per-device "Message popups" switch on the profile page opts one
  browser out, popups are tagged per conversation so a burst replaces
  instead of stacking, they stay silent (the chime is the sound in
  browsers), and clicking one opens the conversation. The desktop shell
  is unchanged — its native toast carries the OS sound.
- Route skeletons and in-shell error/not-found boundaries: loading
  skeletons for the core surfaces, authed error and not-found pages that
  render inside the app shell, and proper not-found pages for unknown
  issues and projects.
- A unified ConfirmDialog and PageHeader across surfaces, replacing the
  per-surface ad-hoc copies.
- A menu keyboard model: menus focus the first enabled item on open and
  answer ArrowUp/ArrowDown (wrapping), Home, and End — deliberately no
  typeahead.
- My bookings' past list pages through a "Load more" link instead of
  arriving in full.
- The offline page renders light mode too, following the OS color
  scheme.

### Changed
- Chat notifications are no longer burst-throttled: the 3-second
  grouping is gone, so two qualifying messages a moment apart both
  alert.
- ConfirmDialog always closes after the action, success or failure —
  failures surface as toasts instead of pinning the dialog open.

## [0.31.1] - 2026-09-19

### Security
- Chat attachments are now bound to the uploader at send time via an
  ownership record: a sender can no longer attach a file someone else
  uploaded, and deleting a message no longer unlinks files the deleter
  doesn't own. Attachments uploaded before this version that were never
  sent must be re-attached.
- Invitation signup now requires the invitation link — the signup form no
  longer accepts a bare email match for pending invitations.
- Admins can no longer edit or delete messages in channels they are not a
  member of; the admin delete override now applies only inside the admin's
  own conversations.

### Fixed
- Correctness batch: booking decision/sweep/maintenance-window races;
  maintenance-dialog timezone handling; approvals keep a per-row rejection
  reason; setup-wizard timezone validation with the full IANA list;
  membership/banned/isSystem authorization hardening; honest chat read-state
  after message actions; digest and notification delivery fixes; CSV formula
  injection guard; one SSE stream per browser tab.

## [0.31.0] - 2026-09-11

### Fixed
- Equipment-manager assignment: the admin equipment form's native
  multi-select never registered mouse clicks under the app's webfont
  (verified in both Chromium and WebKit — keyboard was the only path
  in). It is now an accessible checkbox list that submits through the
  same `managers` field; checking, saving, and clearing managers all
  round-trip (e2e-pinned).
### Changed
- Issue rows (`/issues`, `/issues/me`, project detail) show the issue's
  project as a small eyebrow line under the `LAB-…` identifier + title,
  at every width — previously the project was invisible on phones and a
  far-right desktop-only column (now removed). Long project names
  truncate; project-less issues render no second line.

## [0.30.0] - 2026-09-09

### Added
- Service API keys: headless `Authorization: Bearer labhub_…` auth that acts
  as the LabHub Bot, minted/revoked via `npm run mint-service-key`
  (`scripts/mint-service-key.mjs`). Keys are stored sha256-hashed, can be
  revoked, and stamp `lastUsedAt`.
- Operations REST endpoints for integrations: `GET /api/equipment`,
  `GET /api/bookings` (overlap window, `mine=`, `status=` filter; defaults to
  live PENDING/CONFIRMED like the schedule view), `GET/POST /api/projects`,
  and `PATCH /api/issues/[id]`.
- `services/mcp` — a stdio MCP server (`labhub-mcp`) exposing 20 tools
  (chat/auto-reply, DMs, projects, issues, equipment availability, bookings,
  document search) over the REST API for AI agents.

## [0.29.0] - 2026-09-09

### Added
- Booking purposes now appear on the equipment calendar — inline on each
  block (`Name · purpose`, clipped like a long name), and as a quoted line in
  the block's details dialog.

## [0.28.0] - 2026-09-08

### Added
- Revoking a certification now asks for a reason and keeps an audit trail: the
  certification matrix uncheck opens a confirm dialog, and the Training history
  table becomes a unified ledger showing training records (active and revoked,
  with who annulled, when, and why) alongside certification revocations.
  Equipment managers can also revoke a training record outright — if the person
  is still certified, the certification is revoked with the same reason
  (recorded in error → both go). The equipment records export gains Revoked and
  Reason columns on its Training records sheet, and "Last trained" tooltips
  ignore annulled records.
- Creating an issue from a project page now defaults the assignee to the
  project's lead (Unassigned when the project has no effective lead; switching
  projects in the composer never re-defaults).

## [0.27.1] - 2026-09-06

### Fixed
- Chat images sent through a Cloudflare-tunneled LabHub now appear reliably.
  Sending a pasted image used to render its preview a split second before the
  server committed the attachment record; the (correct) 404 for that instant
  was error-cached by the CDN for hours, leaving the sent image broken behind
  the tunnel ("sent, but not visible"). Upload denials now forbid shared
  caching, and the optimistic message shows the attachment as a chip until the
  send is confirmed — the image renders once it truly exists.

## [0.27.0] - 2026-09-06

### Added
- Equipment records export. Each instrument's page now carries an "Export
  records" button for admins and that instrument's managers, downloading a
  three-sheet Excel workbook of the instrument's full history — every booking
  (all statuses) with log-on/log-off times and session notes, the training
  history, and who is certified, with approver and trainer names resolved and
  dates rendered in the lab's timezone.

## [0.26.0] - 2026-09-05

### Added
- Training records. Granting a certification now records a training entry —
  who was trained, on which instrument, by whom, and on what date — in an
  append-only history shown beneath the certification matrix. Checking a cell
  opens a small dialog so the granting manager can name the trainer and date
  (both default to themselves and today); re-checking an existing grant stays a
  no-op, and revoke → re-grant appends a fresh entry. Future training dates are
  rejected.
- Equipment session logging. A confirmed booking can now be "logged on" from
  15 minutes before its slot until the slot ends, and "logged off" until 30
  minutes after it ends, capturing actual usage against booked time. While a
  session is running you can keep a free-text note — anything odd with the
  instrument, observed in the moment — which is saved with the booking. An
  open session keeps its row under Upcoming until it is closed, even if the
  booking itself was cancelled mid-session. Managers and admins are exempt
  from the time windows so a forgotten log-off can always be corrected.

### Fixed
- The notifications tray now keeps its "Set up notifications" and "Install app"
  rows pinned below the list instead of hiding them at the bottom of a long,
  scrolling pile of notifications.

## [0.25.1] - 2026-09-01

### Fixed
- The desktop app now accepts files dragged into it. A drag-and-drop onto the
  chat pane was silently ignored by the desktop shell: the embedded webview
  claimed every file drag before the page could see it, so attaching by
  dragging — the natural gesture on a laptop — did nothing, while the attach
  button and paste kept working. Drags now reach the app like any browser.

## [0.25.0] - 2026-09-01

### Added
- Slack-like chat notifications. Every message in an unmuted conversation
  now alerts: an in-app chime while you are at a keyboard, and — once you
  have been idle for two minutes — a Web Push to every subscribed phone and
  a sounded native toast on the desktop app, even with a browser tab open or
  the app sitting in the tray (an open tab no longer silences the phone). A
  direct @mention still pierces mute; bot posts never alert. Bursts collapse
  to one buzz per conversation per minute.
- "Set up notifications" wizard in the bell tray: walks a member through
  install (Add to Home Screen on iOS), notification permission, and push
  subscription, then sends a real test notification to confirm sound works.
  An amber dot on the bell marks devices that have not finished setup.
- "Notification delivery" panel in admin settings listing which members
  have push enabled.
- Desktop: toasts now carry the OS notification sound (with a dock bounce
  or taskbar flash when the window is hidden or unfocused), fresh installs
  default to keep-running-in-background on close, and the rail gains a
  Launch at Login toggle — a quit app cannot alert.

### Changed
- Push delivery is gated on real activity (focus, typing, scrolling) rather
  than connection presence, so being "online" no longer suppresses phone
  notifications while you are away from the desk. Notification emails and
  the in-app bell list are unchanged.

## [0.24.0] - 2026-08-28

### Added
- RA acknowledgements can now be revoked. A wrongly-added submission is
  corrected by the person who made it (a Revoke action on each of "My
  acknowledgments"), and admins can revoke any row in the records table.
  Revocation is a hard delete: the record disappears from the table and the
  CSV export, and the person can acknowledge the same RA again afterwards.
- The desktop app now downloads files. Attachment downloads (e.g. the admin
  Export CSV on `/ra`) were silently dropped by the embedded webview; they now
  save to your Downloads folder under the suggested filename — with
  ` (n)` suffixes instead of overwriting — and a silent completion
  notification confirms where the file landed.

## [0.23.0] - 2026-08-26

### Added
- Risk-assessment acknowledgments. A `/ra` page (nav row "RA", Workspace section)
  where members and guests record that they have read a risk assessment — their
  name is locked from their account, they type their matric number, and they pick
  the RA from the Files folder named exactly "RA". Admins see every record and
  export CSV (`/api/ra/acknowledgments/csv`); one acknowledgment per person per
  document, and the record survives the document's deletion (a name snapshot, no
  dangling reference).
- A Slack-like notification ping, on by default for everyone (existing users are
  flipped along with it). A soft two-tap synthesized ping now plays for every new
  message in unmuted conversations — it was mentions and DMs only, and opt-in. At
  most one ping lands per burst (a ~3 s window, so no backlog ever plays
  catch-up), and none sounds for the conversation open in a focused window. Push
  notifications collapse per conversation by tag, and desktop toasts stay
  mention/DM-shaped and silent — the in-app ping is the sound on every platform.
- The desktop server rail auto-hides when exactly one server is configured
  (visible at zero and two or more; hidden is zero-width, so the lab's webview
  takes the full window), and the tray menu gains "Add server…", which reveals
  and focuses the rail. A reveal is cleared by the next add, remove, or switch —
  a cancelled reveal persists until then — and the tray now reads servers →
  Add server… → Check for Updates → Show LabHub → Quit.

### Fixed
- The chat jump-to-latest arrow survives SSE-reconnect refetches, floats above a
  composer grown tall, and no longer yanks the view while the arrow is still
  visible (the stick threshold is aligned with exactly that) — and it resets per
  conversation, so it never carries over from the last one.

## [0.22.0] - 2026-08-21

### Added
- Desktop app (SP11): native macOS (universal, 14+) and Windows shells over
  the web app — multi-server workspace switcher with isolated sessions,
  unread badges on dock/rail, native mention/DM notifications, tray with
  close-to-tray, and minisign-signed auto-updates from GitHub Releases.

## [0.21.0] - 2026-08-20

### Added
- Public distribution (SP10): multi-arch images on GHCR, one-line installer
  with `labhub` management wrapper, GitHub Actions CI (lint / contrast /
  coverage / e2e) and release automation, MIT license, public docs.

## [0.20.0] - 2026-08-20

### Added
- Labels can be assigned when creating an issue, not just afterwards. The "New issue" composer gains a Labels picker matching the issue page's: it offers workspace labels plus the chosen project's own, switching projects drops the labels that wouldn't survive the move, and "New label…" mints one on the spot in the selected project's scope (or the workspace's, if no project is chosen) and applies it immediately.

## [0.19.2] - 2026-08-20

### Fixed
- Pasting a screenshot into chat now falls back to reading the clipboard directly when the paste event arrives without usable image data — the approach Slack uses — so a paste that would have degraded to the literal "image.png" text attaches the image instead. When even the direct read finds nothing readable, the junk filename insert is blocked and a message points at the attach button. Chrome may ask once for permission to read the clipboard image ("see what you copy"); allowing it makes the fallback instant.

## [0.19.1] - 2026-08-20

### Fixed
- Pasting a screenshot into chat no longer degrades to the literal text "image.png". On macOS the paste event can arrive with its file list empty even though the image is on the clipboard; the browser's fallback then typed the synthesized filename into the message instead of attaching. Paste now reads every clipboard channel — the file list, the file items, and images copied from web pages as data URLs — and when a file is claimed but nothing readable arrives, the junk insert is blocked with a message pointing at the attach button instead of failing silently.

## [0.19.0] - 2026-08-20

### Fixed
- Zip files can be attached in chat from Chrome. Chromium's file picker labels a `.zip` as `application/x-zip-compressed`, which both the client and server attachment gates rejected — Firefox and Safari users could send archives, Chrome users got "file type not allowed". Both gates now accept the Chrome MIME alongside `application/zip` (the Files library and issue/project-update attachments share the same allowlist, so they gain the fix too).

### Added
- Images pasted into chat work the Slack way, from anywhere in the pane. A paste carrying files used to attach only when the composer textarea itself held focus — after clicking a message, Cmd+V silently did nothing. Now any file paste on the message pane routes into the same validated intake the composer uses.
- Images sent in chat can be viewed full-size: clicking the inline thumbnail opens a viewer with the image at natural size (viewport-capped), closed by Escape or clicking the backdrop. The viewer is driven by a global store, so it stays open even while the just-sent message settles from its optimistic placeholder into the delivered row.

## [0.18.0] - 2026-08-19

### Fixed
- Copying selected text in a chat no longer opens the issue composer. The single-key shortcuts treated any press of their letter as theirs — including the one in Ctrl/Cmd+C — and in claiming it they also blocked the copy itself. Single-key shortcuts now respond only to bare keypresses, which quietly un-blocks Cmd+R (refresh) in a conversation too.

### Added
- The browser tab title now counts unread chat messages, Teams-style: "(3) LabHub" while you're elsewhere in the app, back to plain "LabHub" once caught up. It always agrees with the sidebar Chat badge — same count, same mute rules. For the Slack-style pop-in-the-corner experience that already exists, opt in once from the bell tray's "Enable desktop notifications".

## [0.17.1] - 2026-08-19

### Fixed
- Hovering a grouped chat message no longer makes the history jump. The per-message clock that appears in the left gutter was taking up space when revealed — two wrapped lines taller than the row itself — so every message below shifted down the moment you hovered. The clock now floats over the gutter without affecting layout, on mouse hover and on touch focus alike.

## [0.17.0] - 2026-08-19

### Added
- Chat messages can be pinned. Any member or admin pins a message from its hover toolbar, and the conversation header gains a "Pinned (n)" button that opens the list — author, when it was pinned, a preview of the text — where clicking a row jumps straight to the message with the usual deep link to share, and Unpin sits on the row for quick removal. Guests see the list but get no pin affordance anywhere: viewing is as far as a visitor goes. Deleting a message clears its pin, and the header count moves live in every open window.
- Conversations can be favorited. Star a channel or a direct message from its row in the sidebar — or from the header menu of the one you are in — and it floats to the top of its section, marked with a filled star; unstar it and the ordinary order returns. Favorites never jump sections: a starred direct message rises within direct messages rather than muscling into the channels. Guests can favorite too — it is your own rail, like mute.

### Changed
- The chat composer grows with what you are writing. It starts at one line and follows the text down to a 200-pixel cap, then scrolls inside itself instead of pushing the message pane taller. There is no animation to it, which keeps it calm under reduced motion, and the thread composer — the same body — grows the same way.
- Rename and move in Files now follow delete: the uploader of a file, or any admin, can rename or move it, so a member can no longer rename an admin's upload. Uploading and creating folders are unchanged, open to members and admins alike.
- One hand-written, additive database migration (`20260819000000_wave4_pins_favorites`) adds the message pin timestamp and the per-person conversation favorite. Every statement is guarded so the migration is re-runnable, and nothing is renamed or dropped — rolling back to the previous release stays data-safe.

## [0.16.0] - 2026-08-18

### Added
- Chat takes files the way the rest of the lab does. Drop attachments anywhere on the message pane, or paste a screenshot straight into the composer — dragged, pasted and picked files all pass through one shared validator, so the limits are the same whichever way a file arrives.
- The conversation list does more than list. Mute or leave a conversation from its own row, without opening it; chat and Files each offer "Open in new window" for when you want them beside your work; and a file dropped somewhere without a dropzone no longer navigates the tab away.
- My issues can pin projects. Pin the handful you actually work in — eight at most, remembered per person — and they sit as chips above the list; one tap on a chip filters the list to that project, with the usual `?project=` link to share.
- A project page carries a milestone strip under its description: dated milestones you complete by hand, with the overdue ones marked as such. Milestones go when the project goes.
- The first labels. Issues can carry labels picked per project — a picker on the issue with quick-create beside it, a label filter on the list, and per-project management of the vocabulary. Labels belong to their project: move an issue to another project and its project-scoped labels let go rather than clinging where they no longer mean anything, while global labels travel with it.
- Project updates can carry files — up to five, 25 MB each — served workspace-wide under their original filenames.
- The landing page remembers the conversation you had open last, checks you still belong to it and that it is not archived, and takes you back there. Notification sounds are opt-in: a soft two-tone chime for mentions and direct messages, remembered per device, with one cross-device default behind it.
- Thread replies ring the bell for everyone in the thread, not just the named: a mention still wins, a muted conversation stays quiet, and a direct message rings once no matter how many threads it has. When you are away, a digest email gathers unread chat — at most one an hour per person, and never a pile-in from the bot or the senders already flagged for immediate email.

### Changed
- The e2e harness is driven by its environment: `TEST_DATABASE_URL` overrides the database, and the wizard token, uploads directory and trusted IP header are shielded from local settings for a clean run.

## [0.15.0] - 2026-08-12

### Added
- The instrument catalogue reads as what you can actually book. `/booking` now opens in up to three bands — Available to you, Needs certification, and Retired — each shown only when it holds something, so an instrument you are blocked from reserving no longer sits beside one you could book this afternoon. The split follows the booking rules themselves rather than a second guess about them: an instrument that needs approval is still available to you, because requesting approval is a booking you can make, and certification blocks everyone equally, so an admin who is not certified on an instrument lands under Needs certification with everybody else. Every card in that band now names the instrument's equipment managers, and so does the Policy panel on the instrument's own page — until now "Ask an equipment manager to certify you" named nobody, and for a guest, who cannot open the certifications page at all, that one red chip was the only sign anything was missing. An instrument with no managers assigned names none.
- A project can point at a folder in Files. Choose one in the new "Files folder" field when you create or edit a project and the project page lists that folder's contents below the header — file name, size, who uploaded it, when — each name opening or downloading the file, with "Open in Files →" for uploading anything new or renaming what is there. A project with no folder linked shows no section at all, so nothing changes for the projects that do not want one. Linking is a shortcut, not a permission: folders stay shared workspace-wide and readable by everyone including guests, as the field says in as many words, and the same folder can back more than one project.
- Project updates can be corrected and retracted. Whoever wrote an update can edit it — the wording and the health call, with no time limit — and the row carries "(edited)" afterwards. The author, or any admin, can delete one, and the feed keeps that row in place as an empty note rather than closing the gap, because a retracted update is part of a project's record too. From then on it stops counting as the project's latest: "updated N days ago", the health chip, the projects grid and the weekly prompt's digest all fall back to the update before it. The announcement already posted to `#lab-updates` stays as it was written — a line the lab has already read cannot honestly be unsent.

## [0.14.1] - 2026-08-11

### Fixed
- Chat messages on a phone or tablet no longer wear their action toolbar permanently. Every message on screen was showing its own row of icons — reply, react, more — stacked over the conversation. The toolbar now appears on the message you tap, one at a time, and goes away when you tap elsewhere; the hover behaviour on a desktop is unchanged, and so is reaching it with the keyboard. The time stamp on a follow-up message in a run is reachable by tap for the same reason.
- The sidebar and the top bar stay put while a long page scrolls. On the dashboard, a long issue list or a busy channel, the sidebar's footer — your name, "Give feedback" and the version — used to slide off the bottom of the screen, and the search bar off the top. Both are now pinned to the window on desktop and tablet, and the navigation list scrolls within the sidebar when it does not fit. The phone drawer is unaffected.
- Project descriptions render their formatting. Bold, italics, lists, quotes, links, code and `@` mentions were printed as raw text on the project page — the one long-form field in the app that was not rendered — while issue descriptions, chat messages and project updates had always been formatted.

## [0.14.0] - 2026-08-07

### Added
- Booking equipment from a phone, end to end. Below tablet width the equipment schedule becomes one full-width day column with touch-sized half-hour rows and its own day bar — ‹ Tue 12 Aug › — which steps through the week a day at a time and carries on into the next or previous week when you step off either end. Tap an empty slot and a one-hour draft block appears; drag the handle at its top or bottom edge to set the start or end time, drag the block itself to move it, then press Book. The usual booking dialog opens with that range already filled in. Closing the dialog keeps the draft, so you can adjust it and try again; a booking that goes through clears it. On a desktop the seven-day week grid and its mouse drag are exactly as they were.
- A **New booking** button on every equipment page, at every width. It opens the booking dialog on the next free half hour, so making a reservation no longer requires a drag at all: it is the first way to book with only a keyboard or a screen reader, and the dependable fallback on touch.
- The booking dialog is now one editable form, whichever way you reached it. Date, start and end are yours to change — half-hour steps between 07:00 and 23:00, as the schedule has always used — an end at or before the start is not offerable, and the duration and the instant-or-approval verdict update as you edit. A drag or a draft block simply arrives with the range pre-filled.
- Bookings on the schedule are tappable, on every device. They were decoration; now each one is a real button that opens its details — who booked it, the time, and its status — with **Cancel booking** where you could already cancel it: your own future booking, or anyone's if you manage that instrument, behind a confirmation. Maintenance windows open read-only. Every block is keyboard-focusable, so the week's bookings can be read without a mouse at all.

### Changed
- A mobile pass over the whole app. Issue rows fold to two lines below tablet width (priority, status, identifier and title on the first, assignee and the stalled chip on the second), with labels, project and due date left to the wider layout. The certifications matrix freezes its person column and its header row, so you always know which person and which instrument a checkbox belongs to, and each checkbox now sits in a proper tap target; the matrix scrolls within its own bounded pane, on desktop as well as on a phone. The day view across all instruments freezes its time gutter for the same reason. People rows, invite rows and the approvals decision rows wrap onto a second line instead of squeezing — and the approvals rejection box, which had only its placeholder to go on, now carries a real label for screen readers. The file listing's folder rail becomes a horizontal chip strip below desktop width (renaming and deleting a folder stay on the wide rail), and the text actions on People, My bookings and Files — Copy link, Resend, Revoke, Cancel, Cancel series, the file name itself — are all big enough to hit with a thumb and all show a focus ring, which several of them never did.
- Form fields render at 16px on touch devices. Below that size iOS Safari zooms the page in whenever you focus a field and does not zoom back out; the size bump is the standard cure. Controls the design already sets larger — the issue title, for one — keep their own size, and pinch zoom is never disabled anywhere.
- The equipment page stacks its policy panel below the schedule on a phone rather than squeezing the schedule beside it, and the week Prev/Next controls give way to the day bar at that width.
- The app now declares the viewport it wants and pads its fixed chrome for device safe areas, so on a notched phone the header clears the status bar and the page bottom clears the home indicator. Nothing moves in an ordinary browser window, where those insets are zero. The sign-in screen sizes itself to the visible viewport instead of the largest one, so the card is no longer parked under the browser's own chrome.

### Fixed
- Drag-and-drop now works by touch. The grips on issue board cards and on project cards were unreachable on a touchscreen — the browser claimed the gesture as a scroll before the card ever moved. The board grip is also large enough to hit reliably now. Keyboard reordering and mouse feel are unchanged, and the per-card Move menu remains the no-dragging path.
- The chat pane is the right height, and the composer stays above the on-screen keyboard. Its height allowance was a flat guess that over-subtracted at every width; it is now the actual chrome above and below it, plus the safe-area insets, and on a phone the pane resizes to what the keyboard leaves rather than sitting under it.
- The dashboard no longer scrolls sideways at phone width: a long project name in the "needs attention" row was stretching the whole page.

## [0.13.0] - 2026-08-06

### Added
- Feedback from inside the app. "Give feedback" sits at the foot of the sidebar and in the ⌘K palette on every page: say whether it is a bug or an idea, describe it, optionally attach a screenshot, and send. The page you were on, the app version and your browser are recorded with it — listed on the form before you send, so nothing goes along invisibly. Everyone can send feedback, guests included; unlike filing an issue, it needs no permission and no triage vocabulary.
- A review queue on the new Feedback page. Admins see every report newest-first, filter it by status and by bug-versus-idea, and move an item through New → Reviewed → Planned → Done → Declined from the chip on the row. Everyone else — members and guests — sees the same page with their own submissions only, and never receives anyone else's. New items land under the New filter, so triaging one clears it from view.
- Notifications close the loop. Admins are alerted when feedback arrives; the person who sent it is alerted when it is decided — Planned, Done or Declined — and the alert opens the Feedback page with the new status showing. Marking something Reviewed is bookkeeping and stays silent, and no feedback is ever announced in `#lab-updates` or emailed.
- You can delete your own report while it is still New — a correction path, since feedback cannot be edited. Once review has started the item is part of the record and only an admin can remove it. Deleting also removes the attached screenshot from disk.

### Fixed
- Amber status chips are readable again, everywhere they appear. The ink on the light-theme warning chip sat just under the AA contrast bar for text against its own fill (4.43:1); it is now the same hue one step darker, at 4.76:1. The chip is the "New" marker on the feedback queue, and the same repair carries to the pending-approval chips on a booking, the bookings list and the dashboard, and to the certification chips on the approvals page.

### Security
- Feedback screenshots are session-gated. The image bytes are served only to a signed-in session and always with `private, no-store`, so a shared or proxy cache can never retain one and a leaked link is worthless to a signed-out reader. A report can only ever reference a file uploaded as a screenshot — an attachment from chat, an issue or the file library cannot be attached to one.

## [0.12.0] - 2026-08-06

### Added
- Projects can be arranged by hand. `/projects` is now the lab's shelf: drag a card by its grip, move it with the keyboard alone (focus the grip, space to lift, arrows to move, space to drop, escape to cancel), or use the per-card Move menu — Move to front, earlier, later, or to end — which is the reliable path on touch and needs no dragging at all. The arrangement is one shared lab-wide order, not a per-person view: what you arrange is what everyone sees. Every control names its project ("Reorder Memristor array", "Move Memristor array"), and the drag announcements read as names and positions rather than raw ids.
- Guests see the same arrangement, read-only — no grip, no Move menu, and a forged move request is refused. The controls are also hidden whenever a Health or "Needs attention" filter is active, because dropping a card between two neighbours you cannot see would put it somewhere you did not choose.

### Changed
- The `/projects` review grid no longer re-sorts itself worst-first on every render; it renders in the manual arrangement. Health is untouched everywhere else — chips, glyphs, the `?health=` and `?attention=1` filters, and the weekly update prompts all behave exactly as before, and the dashboard's "Projects needing attention" section keeps the worst-first ordering, which is where the review instrument now lives (superseding the grid half of SP8's worst-first decision, by product decision).
- Project dropdowns follow the arrangement instead of newest-first: the create-issue composer, the issue filter bar, the issue-detail Project property, and the project-update composer all list projects in the same order as the grid, so a dropdown can never contradict the shelf.
- A newly created project lands at the front of the arrangement rather than being sorted in by date — the place you look first for work you just set up. Completed and cancelled projects keep their own newest-first section below the grid and are unaffected by arranging.
- The starting arrangement is newest first — the order the project dropdowns and the closed section already used. Because the grid itself was previously ordered worst-first by health, the first render after the upgrade will not match the last one before it: everyone's grid reshuffles once, before anybody has arranged anything. That is the intended baseline to arrange from, and it settles the moment you do.
- One hand-written, additive database migration (`20260805000000_project_manual_order`) adds `Project.rank`, a base-62 fractional index stored `COLLATE "C"` with its own index. Existing projects are backfilled into that newest-first baseline, every statement is guarded so the migration is re-runnable, and nothing is renamed or dropped — rolling back to the previous release stays data-safe. The column carries a database-level default (`'zz'`, the end of the arrangement) that the app itself never uses, purely so that a rollback to a pre-0.12 build can still create projects instead of failing on a column it does not know about.

## [0.11.0] - 2026-08-04

### Added
- Issues can be deleted, by whoever filed them or by any admin. The confirmation names what goes: the issue, how many comments it has, its full activity history, and how many attachments — when it has any. Deletion is permanent and silent: the comments, the activity history and the attachment files all go, the files are unlinked from disk, and nothing is posted to `#lab-updates`. The identifier is never reissued, so an old `LAB-n` link is always a clean 404 and never a different issue, and historical `#lab-updates` mentions of it stay readable as plain text instead of turning into broken links.
- A back button in the top bar, plus `⌘[` / `Ctrl+[`. It appears only when there is somewhere in the app to go back to, so it can never drop you out of an installed PWA or off the end of a notification link, and it stays out of the way on a page you arrived at directly.
- The Project property on an issue now links to that project, for every role including guests; changing the project is a separate control beside it.

### Fixed
- The sidebar Chat badge is now live: opening a conversation clears it immediately, with no page reload, and its value always equals the sum of the rail's own per-conversation counts. A muted conversation no longer contributes to it, so a muted noisy channel can't leave a permanent count you have no way to clear.
- Filing an issue, uploading a file, creating or editing a project, or posting a project update no longer makes your own Chat badge tick up. If you were already behind in `#lab-updates`, nothing changes — the announcement joins the pile you have yet to read, rather than quietly marking other people's messages read.

## [0.10.2] - 2026-08-02

### Fixed
- Creating or relabelling an issue with a label id that no longer exists — or with the same id twice — now returns a clear validation error instead of an unhandled 500, matching how a missing assignee or project already behaves.
- Project updates now read in one stable, total order everywhere they appear — the project card, the project header, and the update feed — so two updates posted in the same millisecond can no longer name three different "latest" rows on a single page load. The detail page's feed is also bounded to the newest 50 updates, so its payload no longer grows with a project's entire update history.

### Changed
- Internal deduplication, with no behaviour change: the started-status set and the per-issue "last touched" derivation are now shared between the issue list and the weekly update-prompt job, so the Stalled chip and the prompt digest's untouched count cannot drift apart; the "needs attention" predicate is shared between `/projects?attention=1` and the dashboard, so their counts always agree; and chat's token renderer moved into its own module, which drops the emoji picker out of the project and issue route bundles.

## [0.10.1] - 2026-08-01

### Fixed
- Row menus on Files and My bookings no longer open as an unclickable sliver: a file row's ⋯ menu and an upcoming booking's "Add to calendar" menu now open at their full height with every option clickable. Both listings clipped their contents, and the row popover is positioned inside the list rather than portaled out of it, so on a short list — one or two rows, the common case — the menu was capped to a few pixels and clicks fell through to the page behind it. The defect got worse the shorter the list, which is how it went unnoticed.
- Removing the clip is visually inert on Files, whose rows carry no fill of their own; on My bookings the first- and last-row corner rounding is now applied explicitly, so the row hover fill still follows the list's rounded corners. Both pages gain an end-to-end guard that clicks a menu option at its real on-screen position, so a re-introduced clip fails the suite instead of shipping.

## [0.10.0] - 2026-07-28

### Added
- Weekly project updates: every project page gains an Updates section and a "Post update" composer. Pick a health call — On track, At risk, or Off track — and write the one-liner that says what actually moved. Updates are permanent and reverse-chronological, render `@mentions` and `LAB-<n>` references the same way chat does, and each one is announced to `#lab-updates` by the LabHub Bot.
- Project health is now visible everywhere a project is: a chip carrying a distinct glyph *and* the word (never colour alone) on project cards, the project header, and the dashboard. A project that has been silent for three weeks derives a "No update" state automatically — silence is displayed, never stored.
- "Post as project update" on any chat message's ⋯ menu: the message is quoted into the composer with its author's attribution, and the resulting update carries a backlink chip ("From a message in #channel"). The chip links back only for people still in that conversation and stays unlinked for everyone else, so capturing a message never widens who can read it.
- `/projects` is now a review screen, ordered worst-first — off track, then at risk, then unowned, then silent, then on track — with "updated N days ago", the open-overdue count, and progress on every card. Completed and cancelled projects move into their own section below. A Health filter and a "Needs attention" checkbox round-trip through the URL, and an unknown value degrades to no filter rather than erroring.
- A stalled signal on issues: an issue that is In progress or In review with no activity or comment for 14 days shows a muted "Stalled" chip on its list row and board card, and the filter bar gains an Activity → "Stalled only" quick filter that composes with every other filter. Staleness is derived from real activity and comments, so a drag-reorder or a board rebalance never clears it and a new comment always does.
- A weekly update prompt: a background job runs on the organisation's chosen day and hour — new settings under Settings → Organisation, defaulting to Tuesday 16:00 in the org timezone — and sends one direct message per active project, once per prompt window, unless that project's prompts are snoozed. It goes to the project lead, or to the people with open work in the project, or to the admins if there is no one else, and carries a short digest of what closed, what is overdue, and what has stalled. The prompt is latched per project per window, so a restart never double-pings. Each project's menu gains "Skip the next prompt", "Pause updates for 4 weeks", and "Resume update prompts".
- The dashboard is rebuilt as "Lab today": five fixed sections in a fixed order — My issues, Today in the lab, Projects needing attention, Latest in #lab-updates, Recent files — above the existing approvals banner, so it is a stable place to look rather than a layout that reshuffles as content appears. The attention section's four counts always agree with what `/projects?attention=1` lists, and the `#lab-updates` digest renders only for channel members and shows only real posts, never join or add event lines.

### Fixed
- The unscoped file listing now spans every folder instead of silently returning only root-level files, which also fixes the dashboard's "Recent files" section and the default folder offered by the Files Move dialog.
- Assigning an issue to a person who no longer exists, filing it against a deleted project, or naming a missing project lead now returns a clear message instead of an unhandled 500 — including the empty-string ids a stale form can submit. Guests stay assignable and can still be stored as a project lead.

### Changed
- Project health glyphs use four new `--health-*` tokens, defined for both themes and gated by `npm run contrast` at the 3:1 non-text bar. They tint glyphs only, are never accent-themed, and never carry meaning on their own.
- Removed the unused `canManageProjects` permission helper; `assertCanMutate` is now the single project-mutation gate.
- One hand-written, additive database migration (`20260727000000_sp8_progress_loop`) adds the project-health enum, the project-update table, the per-project prompt latch and snooze columns, two project indexes, and the organisation's update-prompt day and hour. Nothing is renamed or dropped, so rolling back to the previous release stays data-safe.

## [0.9.5] - 2026-07-18

### Added
- My issues is now the landing screen: signing in, accepting an invite, and the root redirect all arrive on your personal task list (`/issues/me`) instead of the dashboard, which stays in the sidebar and fully reachable.
- Overdue and due-today dates are colour-coded on issue list rows and board cards — a red "Overdue" or amber "Today" chip, bucketed by the org-timezone day so a due-today issue never reads as overdue and completed work is never flagged. Board cards, which previously hid due dates, now show them.
- The LabHub Bot now direct-messages an issue's assignee once when its due day has fully passed, re-arming if the due date is later changed.
- Issue lists gain a "Due" quick filter ("Due this week" / "Overdue") and a one-click "Clear filters" that appears only when a filter is active and clears just the filter bar's own parameters, preserving any other query key.
- Quick capture pre-fills the assignee: opening the composer with `c`, the ⌘K "Create issue" action, or create-from-chat sets you as the assignee (still editable to anyone or unassigned); the "New issue" buttons leave it unset.
- New issues default to the Todo status in the composer, with Backlog still selectable; the storage-level default is unchanged.
- The `c` quick-capture shortcut now opens the composer from any page, not only the issues and projects views, while still ignoring keypresses inside text fields, selects, and open dialogs.

### Fixed
- Chat reaction, edit, and delete failures now surface a toast instead of failing silently, and a failed action no longer leaves the message row's buttons stuck disabled.
- Every notification row in the bell tray is now clickable and navigates to its target — direct messages, mentions, channel adds, and booking notifications, not just issue notifications (those rows were previously inert).
- Issue list, board, and detail views now refetch after an SSE reconnect, so an issue change broadcast during a network blip is no longer missed and the view can no longer stay stale.
- The global `c` shortcut no longer opens the composer while a native `<select>` (such as a filter dropdown) has focus.

## [0.9.4] - 2026-07-18

### Removed
- Issue labels can no longer be added or assigned from the interface: the create-issue composer's label picker, the issue-detail Labels editor, and the list/board "Any label" filter are gone. The `Label`/`IssueLabel` models, their migrations, and the service layer are untouched — this removes the label entry points only, so existing label data is preserved and old `?label=` links still filter gracefully.

### Fixed
- The inline issue status and priority menus on list rows and board cards no longer clip off-screen at narrow (phone) widths. The shared `Menu` now auto-flips horizontally to the side with available room, mirroring its existing vertical flip, so left-anchored triggers stay fully within the viewport while menus that already fit are unchanged.
- The mobile navigation drawer now closes automatically on navigation — whether the route changes or the current tab is re-tapped — instead of remaining open over the new page, and no longer leaves the app content stuck `inert` (an accessibility trap).
- Closing the mobile navigation drawer now returns focus to the hamburger toggle instead of dropping it to `<body>`. Reordering the `inert` and focus-trap cleanups so the app content is interactive before focus is restored fixes the focus loss on every close path (Esc, backdrop, route change, and nav-link tap).

## [0.9.3] - 2026-07-18

### Changed
- Issue identifiers now render and announce with the `LAB-` prefix (for example `LAB-42`) instead of `COL-`, completing the LabHub rebrand across issue pages, chat autolinks, search excerpts, and bot announcements. `formatIdentifier` remains the single source of truth, so every server-side render and notification emits the canonical `LAB-` form.
- The legacy `COL-<n>` identifier is kept as a read-only alias: existing references (including archived bot posts) still parse and resolve to the same issue and re-render as `LAB-<n>`. Stored issue numbers and the `issue_number_seq` sequence are unchanged — this is a display/parse change only, with no database migration.

## [0.9.2] - 2026-07-17

### Changed
- The workspace brand and display name are now LabHub throughout: the app UI and setup wizard, the PWA manifest and page metadata, the outgoing email templates and `SMTP_FROM` defaults, the ICS calendar feeds, and the bot ("COLOSSUS Bot" -> "LabHub Bot", applied by an additive, guarded, re-runnable migration).
- Internal identifiers are deliberately unchanged: the `colossus-bot` and `colossus-lab-updates` database ids, the bot's `bot@colossus.local` address, and the `colossus:*` localStorage keys. They are primary keys seeded by a sealed migration; renaming them would orphan the bot, its channel and every message it has posted.
- macOS ops naming follows the brand: launchd labels `com.colossus.*` -> `com.labhub.*` (plist filenames included), the clone path is `$HOME/labhub`, and the docs example hostname is `labhub.<domain>`. Runbooks, README and CLAUDE.md updated to match.
- The retired Windows-laptop runbook keeps its original `C:\colossus` paths and `colossus-lab` hostname as a historical record, so a restore matches the machine as it was actually built.

## [0.9.1] - 2026-07-17

### Added
- Internet-facing deployment: LabHub served over HTTPS by a Cloudflare Tunnel (`cloudflared`, pinned tag) on a Mac Studio under Colima (SP7).
- macOS operator tooling: `scripts/macos/{init-env,update,rollback,stack-up}.sh` and two launchd agents (boot stack-up + nightly 03:00 backup); macOS-first ops runbook and operator card.
- Web Push / PWA activated under HTTPS: the compose passthrough now delivers minted VAPID keys to the container.

### Changed
- Host binds are loopback-only (`127.0.0.1`); ingress is exclusively the outbound tunnel (nothing is published off-box).
- Auth rate limiting is genuinely per-client behind the tunnel via `AUTH_TRUSTED_IP_HEADER` (`cf-connecting-ip`); `AUTH_RATE_LIMIT_MAX` returns to the code default of 10.
- The database host publish is parameterized as `127.0.0.1:${DB_PORT:-5432}:5432` so a shared host can move it off a busy 5432.

### Security
- Security headers via `next.config.ts`: HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, and a report-only CSP; explicit `nosniff` on the uploads route.
- Container runs as the non-root `node` user with a `HEALTHCHECK` gating the tunnel.
- Optional `SETUP_TOKEN` gate protects first-admin provisioning so an un-invited party cannot seize workspace admin over the public tunnel during setup.
- Web Push subscription endpoints are validated against a push-service allowlist (rejects http/loopback/private/arbitrary hosts), closing a member-triggerable SSRF sink.

## [0.9.0-beta] - 2026-07-14

### Added
- Equipment booking with per-instrument approval policies, certification gating, approvals, recurring bookings, and maintenance windows (SP1).
- Team messaging: public/private channels and DMs, threaded replies, @mentions and @channel, emoji reactions, file attachments, full-text search, realtime over SSE + Postgres LISTEN/NOTIFY, and opt-in Web Push (SP2).
- LabHub workspace redesign: semantic design-token theming (light/dark), ten accent presets, grouped sidebar, command palette, and a gated accessibility baseline (SP3).
- Project management: issues and projects with a fractional-index board, statuses, labels, comments, and activity, guarded by a single issue-policy choke point (SP4).
- Read-only calendar sync (per-user `.ics` feed, per-booking downloads, Google/Outlook quick-add), the LabHub Bot posting lab activity to `#lab-updates`, booking-policy exposure for recurring bookings, and a workspace-wide Files document library (SP5).
