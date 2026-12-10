# Browser acceptance results

**Date:** 2026-12-03 · **Branch:** `sandesh-pariyar` at `bc2f727` plus the uncommitted working tree

## What this does and does not show

A local walkthrough with two accounts and two groups in a real browser.

- Server: this checkout on `localhost:3100`, `NODE_ENV=development`.
- Database: a throwaway MongoDB on port 27117 with a scratch data folder. The project's own database and data folder were not touched.
- Email: the in-memory adapter with the development code shown on screen. **No real email was sent.**
- Turnstile: Cloudflare's published test keys. **The real widget was not exercised.**
- Two sessions were kept apart by opening the app as `localhost` (account A, coordinator) and `127.0.0.1` (account B, member).

This does **not** certify production email delivery, production Turnstile, or any deployed site.

## Results

| Area | Result | What was checked |
| --- | --- | --- |
| Registration and verification | Pass | Register → pending → verify screen with masked email. Wrong code rejected. Verify page survives a reload. Resend issues a new code after the cooldown and the old code stops working. Verifying signs the user in. |
| Login | Pass | Wrong password shows an error and keeps the email. Correct login with no pending invite lands on Groups. |
| Session restoration | Pass | Session and the open group survive a page reload and a server restart. |
| Invite continuation | Pass | Signed-out invite link → sign-up or sign-in → returns to the join page with the group preview → joins as Student Member. Revoked and invalid links show the right message. A used-up invite no longer redirects later sign-ins. |
| Expired invite message | **Fixed** | Expired links said "Invitation is invalid." about a minute after expiry. Now "Invitation has expired.", re-checked five minutes after expiry. |
| Membership isolation | Pass | Before joining, B got 403 on every route of A's group. A, never a member of B's group, got 403 on every read and write there, including files. Each account lists only its own groups. Switching groups shows only that group's data. |
| Tasks and subtasks | Pass | Empty board, validation messages, create by keyboard with two subtasks, detail view, move between columns. |
| "+ Add subtask" focus | **Fixed** | Focus went to the first subtask row instead of the new one. |
| Simultaneous edits | **Fixed**, then pass | An edit dialog opened before a teammate's change used to save every field and undo that change. Now only changed fields are sent: B's stale dialog sent only the description, and A's status move survived. Same check passed for meetings. |
| Seeing teammates' changes | **Fixed** | A teammate's new task or meeting did not appear until a full reload. Pages now re-read shared data when opened; a failed refresh leaves the screen as it was. |
| Calendar and time zones | Pass | Task deadlines appear date-only. A meeting created at 15:30 Asia/Kathmandu displays with that time and zone for both accounts. |
| Chat | Pass | Send by keyboard, messages appear for the other account within the polling interval, HTML in a message is shown as text. |
| Unread counts | Pass | Own messages are not counted. Badge and dashboard count rise while on another page (2 → 3 live), survive a reload, clear when the messages are actually displayed, and stay cleared after a reload. A background tab does not mark messages read. |
| Attachment upload | Pass | Image with a non-ASCII file name uploads and previews. Rejected: `.exe`, HTML renamed to `.png`, a file over 10 MB (413). |
| Attachment download | Pass | Member download returns the right bytes, type, `nosniff`, and a valid file-name header. |
| Attachment deletion | Pass | Coordinator deleted a member's file from the chat; message shows "Attachment removed"; download returns 404; a second delete returns 404; stored bytes confirmed gone with `attachments:inspect`. |
| Attachment access control | Pass | Non-member: 403. Signed out: 401. Another group's file id through one's own group: 404. Another member's unsent upload cannot be downloaded, deleted, or attached. A member who is not the uploader cannot delete (403). |
| Logout success | Pass | "Signed out", session rejected afterwards, protected pages redirect to sign-in, no group data left on screen. |
| Logout failure | Pass | With the request made to fail (network error, then a 503), the app says so, stays signed in, and the session is still valid. |
| Error states | Pass | A failed task load shows the error with "Try again", which recovers. |
| Keyboard and focus | Pass | Logical tab order, skip link, visible 3 px focus ring on every stop, Escape closes dialogs. |
| Phone width | **Fixed**, then pass | Chat overflowed sideways at 320 px. After the fix, no page or dialog is wider than the screen at 320 px. |
| Reduced motion | Pass (by inspection) | Transitions apply only when the user has not asked for reduced motion. |
| Landing page, WebGL | Not applicable on 2026-12-03 | That checkout had only the app shell. See the 2026-12-05 section below. |

## Small things noticed, not changed

- A disabled move button at either end of the board has an incomplete label ("Move … to").
- Deletes use the browser's built-in confirmation box.
- The Groups page still says new accounts are not added to "the demo Group 6 roster", which reads oddly in a real workspace.
- Task and meeting lists refresh when a page is opened, not continuously. Chat and unread counts poll.

---

# Landing page and frontend/backend split: local walkthrough

**Date:** 2026-12-05 · **Branch:** `landing-vercel-integration` (local, uncommitted working tree on top of `13aa0ca`)

## What this does and does not show

**Local evidence only. Nothing was deployed; Vercel was not involved.**

- Frontend: the static build (`npm run build:web`) served by `scripts/preview-proxy.mjs`, a local stand-in that serves `dist/` and forwards `/api`. It imitates what Vercel documents for forwarded requests; it cannot show Vercel's real limits, caching, TLS, or header handling.
- Backend: this checkout on port 3100, `NODE_ENV=development`, one trusted proxy hop, the proxy secret and allowed origins set.
- Database: a throwaway MongoDB on port 27117, database `groupflow_integration_local`. The application, usability, and test databases were not touched.
- Email: the in-memory adapter with the development code. **No real email was sent.** Turnstile: Cloudflare's published test keys. **The real widget was not exercised.**
- Because the backend ran in development mode, the session cookie was not `Secure` in the browser. `Secure` in production mode is covered by an automated test only.
- Two sessions were kept apart as `localhost:4173` (account A) and `127.0.0.1:4173` (account B).

| Evidence level | Status |
| --- | --- |
| Local, stand-in proxy | The table below |
| Staging on Vercel with a real backend | **None yet** |
| Production | **None yet** |

These are developer checks. They are **not** the five human usability sessions the assignment requires.

## Results

| Area | Result | What was checked |
| --- | --- | --- |
| Landing page, signed out | Pass | Loads at `/` without signing in (the only API traffic is the session check at page load). WebGL2 background at desktop width; CSS fallback at 320 px. Example labels present. No sideways overflow. |
| Calls to action | Pass | "Get started" → registration with the Turnstile widget; "Log in" → login; signed in, "Log in" → dashboard. |
| Registration → verification → workspace | Pass | Through the proxy, ending on Groups. Cookie not readable by page script; nothing in `localStorage` or `sessionStorage` holds a session. |
| Session restoration | Pass | Survives a reload and a backend restart. |
| Invite continuity | Pass | Invite link (built from the frontend origin) opened signed out as B → login page → Home → landing → "Get started" → verify → join page → joined the intended group. |
| Two accounts | Pass | B saw A's task and message; B's message raised A's unread badge to 1. |
| Tasks, subtasks, meetings, chat | Pass | Group created; task with a subtask; meeting; messages both ways. |
| Attachment near the limit | Pass | A 10,484,736-byte file uploaded in the browser and downloaded byte-identical, with `private, no-store` and an attachment disposition. Exactly 10,485,760 bytes up and down, and 413 for one byte more, are covered by an automated test through the same stand-in. |
| Exactly 10 MB | **Fixed** | A file of exactly 10,485,760 bytes was rejected (the upload parser stopped at the limit instead of above it). Now accepted; one byte more is still 413. |
| Leaving for Home | Pass | After going from the app to the landing page: 0 API requests in 12 seconds; an open dialog was closed. After leaving the landing page: 0 animation frames requested by it. |
| No duplicate polling | Pass | After repeated landing ↔ app round trips: one unread request per 3 seconds and one chat request per 3 seconds, never more. |
| Keyboard | Pass | With the landing page shown, focus stays inside it (0 focusable workspace controls) with a visible 3 px outline. |
| Narrow layout | **Fixed**, then pass | With the new top-bar "Home" link, "Log out" wrapped to two lines at 320 px. After the fix: no overflow on the landing page or 8 app pages at 320 px. |
| Reduced motion | Pass (script path only) | With the reduced-motion preference reported to the page's script: no motion class, CSS background, static story. The CSS media-query rules were read, not emulated. |
| Logout | Pass | After logout and a reload: login view; `/api/auth/me` and `/api/groups` return 401. |
| Backend unavailable | Pass | Backend stopped: the proxy's plain-text 502 produced "GroupFlow can't reach its server"; "Try again" reported it was still down; the landing page still loaded. Backend restarted: "Try again" recovered, still signed in. |
| Health and client address | Pass | `/api/health` through the proxy: `databaseReady: true`; `clientAddress` stayed the real address when a made-up `X-Forwarded-For` was sent. |
| Direct backend access | Pass | API calls to the backend's own address without the proxy secret: 403. A cross-origin page could not read API answers (no CORS headers). |
| Production start-up check | Pass | With production mode, the in-memory email adapter, and a database named `groupflow_usability`, the server printed the configuration errors and exited without listening. |

## Not shown by this walkthrough

- Anything on Vercel: forwarded body size, the 120-second limit, cookie and `Set-Cookie` pass-through, replacement of the proxy secret header, caching, the 502 page, and that no Function is created.
- The right `TRUST_PROXY_HOPS` for a real host.
- Real email, real Turnstile, HTTPS, a phone, Safari, a screen reader.

## Small things noticed, not changed

- On phone widths a signed-in page has two links named "Home" (top bar → landing page, tab bar → dashboard). The top-bar link has the accessible name "GroupFlow home page".
- A signed-in visitor opening the bare address sees the landing page first.

---

# Final release walkthrough

**Date:** 2026-12-09 · **Branch:** `brandon/final-release`

Local only: the app on `localhost:3001` against a throwaway database (`groupflow_final`) seeded with four accounts and one group. Chrome driven by a script (puppeteer), desktop width 1440 px and phone width 390 px. `npm test`: 220 passing.

| Area | Result | What was checked |
| --- | --- | --- |
| Notifications (FR-11) | Pass | Bell and sidebar badge showed 6 new items for a member. Opening Notifications listed them with "New" markers, the badge went to 0, and the markers stayed while the page was open. Own actions and other people's tasks were not listed. A task due tomorrow appeared under "Coming due". Outsider: 403. |
| Shared notes (FR-15) | Pass | Created a note, edited its text (only the changed field was sent), empty title rejected with a message. Member cannot delete another member's note (403); coordinator can. |
| Files list (FR-15) | Pass | A file shared in chat appears once with size, uploader, and time. An upload not yet sent is not listed. Outsider: 403. |
| Peer feedback (FR-16) | Pass | Submitting with no ratings shows "Choose a rating for each question." Saved 4/4/4 with a comment; the button changed to "Update feedback" and the Peer Feedback page showed the teammate as "Rated". Self-rating refused. Comments carry no author. |
| Meeting date (usability #1) | Pass | Empty or partial date shows the new message; no request is sent. |
| Time zones (usability #3) | Pass | Created a 14:30 meeting in America/New_York; shown as "2:30 PM EST" beside "3:00 PM CST" for a Chicago meeting. |
| Task dialog label (usability #5) | Pass | "Create task" for new, "Save changes" for existing. |
| Sidebar highlight (usability #8) | Pass | Groups is highlighted on the Groups page. |
| Sign-in destination (usability #9) | Pass | Sign-in with one group lands on that group's dashboard. |
| Phone width | Pass | Files & Notes and Notifications at 390 px: no sideways scrolling. |
| Console | Pass | No script errors. The only failed request was the expected 401 from the signed-out session check before login. |
