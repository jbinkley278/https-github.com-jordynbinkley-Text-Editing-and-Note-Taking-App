# GroupFlow – Smart Collaboration Hub

CSCE 3444 Group 6. GroupFlow keeps a student team’s tasks, deadlines, chat, and progress in one place.

**Team:** Tobi Akere, Brandon Clair, Sandesh Pariyar, Jordyn Binkley

## Quick start for graders (no setup)

You need [Node.js 18 or newer](https://nodejs.org). No database, accounts, or `.env` file.

```bash
git clone https://github.com/jbinkley278/https-github.com-jordynbinkley-Text-Editing-and-Note-Taking-App.git groupflow
cd groupflow
npm install
npm run demo
```

Then open <http://localhost:3000>. The first run downloads a temporary copy of MongoDB (about 600 MB), so it can take a few minutes; later runs start in seconds.

| Email | Role |
| --- | --- |
| `brandon@groupflow.demo` | Team Coordinator (can create invite links) |
| `tobi@groupflow.demo` | Student Member |
| `sandesh@groupflow.demo` | Student Member |
| `jordyn@groupflow.demo` | Student Member |

Password for all four: `GroupFlow2026!`

The demo group already has tasks, meetings, chat messages with a shared file, a note, and some peer feedback. To see two people working together, sign in as two of them, one in a normal browser window and one in a private window. **Create an account** also works (sign-up uses a slider puzzle, and no email is sent).

Everything is kept in memory and is deleted when you stop the demo with Ctrl+C. If port 3000 is busy, run `PORT=3010 npm run demo` (PowerShell: `$env:PORT=3010; npm run demo`).

The rest of this README covers a full setup with your own MongoDB.

## Architecture

| Layer | Stack |
| --- | --- |
| UI | Vanilla HTML, CSS, and JavaScript (`index.html`, `src/`) — public landing page and the app in one page, hash router, no bundler |
| API | Express (`server/`) — JSON routes under `/api/*`; also serves the UI from the repo root for local development |
| Data | MongoDB via the official Node driver — shared groups, tasks, chat, events, activity, sessions |

React / Tailwind migration is deferred. Auth uses email/password with bcrypt hashing and HttpOnly session cookies (`gf.sid`). By default (`SIGNUP_MODE=email`) new accounts require Cloudflare Turnstile on registration and a 6-digit email verification code before a session is created. For the usability study, `SIGNUP_MODE=puzzle` replaces both with a self-hosted slider puzzle and creates the account straight away with `emailVerified: false`; see [docs/signup-puzzle.md](docs/signup-puzzle.md).

The site opens on a public landing page (`/` and `/#/home`); "Get started" and "Log in" lead to the existing registration and login views, and the workspace routes (`/#/dashboard`, `/#/tasks`, …) are unchanged. See [docs/landing-page.md](docs/landing-page.md).

For hosting, the intended arrangement is a static build of the UI on Vercel that forwards `/api` to this Express server on a persistent Node host, so the browser sees one origin. It is prepared and tested locally only; see the [deployment runbook](docs/deployment-runbook.md).

Shared group data is **not** stored in `localStorage`. The browser store is limited to UI preferences and a separate prototype seed path that is not used as a silent fallback for API-backed groups.

## Setup

### Prerequisites

- Node.js 18+ (npm included)
- MongoDB reachable at the URIs in `.env` (local server or Atlas)

### Environment

```bash
cp .env.example .env
```

Configure **two separate databases**:

| Variable | Purpose | Example |
| --- | --- | --- |
| `MONGODB_URI` | App data for `npm start` / `npm run dev` | `mongodb://127.0.0.1:27017/groupflow` |
| `MONGODB_URI_TEST` | Integration tests only (**required**) | `mongodb://127.0.0.1:27017/groupflow_test` |

Rules:

- Tests **never** fall back to `MONGODB_URI` or the `groupflow` database.
- The test database name must end with `_test` (for example `groupflow_test`).
- `npm test` clears collections only inside that validated test database.
- Never point `MONGODB_URI_TEST` at `groupflow`, `admin`, `local`, or `config`.
- Do not commit `.env` (it is gitignored).

Registration in the default `email` mode also needs:

| Variable | Purpose |
| --- | --- |
| `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` | Cloudflare Turnstile widget (dummy keys OK in development) |
| `REGISTRATION_CODE_PEPPER` | HMAC secret for verification codes at rest |
| `RESEND_API_KEY` + `EMAIL_FROM` | Real email delivery via Resend |

For local UI without Resend, set `EMAIL_ADAPTER=memory` and `EXPOSE_DEV_VERIFICATION_CODE=1` so the verify screen can show the code. **Dev-code / memory-adapter verification does not prove email ownership** — it only exercises the pending→verify flow. Real ownership checks require configured Resend (`RESEND_API_KEY` + `EMAIL_FROM`, `EMAIL_ADAPTER` unset or `resend`). Dummy Turnstile keys are rejected when `NODE_ENV=production`.

To use the slider puzzle instead (no Turnstile, no email, nothing external), set these two and leave the three rows above empty:

| Variable | Purpose |
| --- | --- |
| `SIGNUP_MODE=puzzle` | Switches registration to the self-hosted puzzle |
| `CAPTCHA_SECRET_KEY` | Backend-only signing key, at least 32 random bytes (generate with the command in `.env.example`) |

Puzzle mode does not confirm email ownership and is not proof of a human visitor. Limits, the accessible question alternative, and the hosted checks still to do are in [docs/signup-puzzle.md](docs/signup-puzzle.md).

### Install and run

```bash
npm install
npm start
```

Open <http://localhost:3000>.

- Health: <http://localhost:3000/api/health>  
  - `server: "ok"` — Express is up  
  - `database: "connected" | "disconnected"` and `databaseReady: true | false` — MongoDB status (process stays up if MongoDB is down)
  - `clientAddress` — your own address as the server sees it (used to check `TRUST_PROXY_HOPS` on a host)
- App startup uses `MONGODB_URI` only.

Watch mode:

```bash
npm run dev
```

### Checks

```bash
npm run test:safety   # URI validation only; no MongoDB connection
npm run check         # syntax checks for server and client modules
npm test              # safety + unit + integration tests (needs MONGODB_URI_TEST)
```

Integration tests fail fast if `MONGODB_URI_TEST` is missing or unsafe — before connecting or deleting anything.

### Static build and local frontend/backend split

```bash
npm run build:web     # copies index.html and src/ into dist/ (the only files a frontend host serves)
```

To try the deployed arrangement on one machine, run the backend as usual and, in a second terminal, a local stand-in for the frontend host (it serves `dist/` and forwards `/api`; it is **not** Vercel):

```bash
GROUPFLOW_BACKEND_ORIGIN=http://127.0.0.1:3000 npm run preview:web
```

Then open <http://localhost:4173/>. To also exercise the proxy secret, start both sides with the same value (`PROXY_SHARED_SECRET` for the backend, `GROUPFLOW_PROXY_SECRET` for the stand-in) and set `TRUST_PROXY_HOPS=1` and `ALLOWED_ORIGINS=http://localhost:4173` on the backend.

### Attachment storage housekeeping

```bash
npm run attachments:inspect   # dry run: reports what would be removed, changes nothing
npm run attachments:cleanup   # removes expired abandoned uploads
```

Both use `MONGODB_URI` and print the target host and database first. Add `-- --orphans` to include stored files that have no metadata row. The server also runs the cleanup hourly on its own (`ATTACHMENT_CLEANUP_INTERVAL_MINUTES`, `0` to disable). Details: [docs/attachment-storage.md](docs/attachment-storage.md).

## Feature status (local vs deployed)

**This branch is not deployed.** Deployment is blocked on the items in [docs/deploy-prep.md](docs/deploy-prep.md); the procedure for when it is authorized is in [docs/deployment-runbook.md](docs/deployment-runbook.md). Do not assume <https://groupflow-demo.onrender.com> is live or matches this branch; the right-hand column is from an earlier probe and was not re-checked on 2026-12-03.

| Surface | Locally implemented & tested (this branch) | Old Render deploy (earlier probe, unverified now) |
| --- | --- | --- |
| Auth | Turnstile + pending registration + email code verify/resend + session after verify; or, with `SIGNUP_MODE=puzzle`, slider puzzle + immediate account (`emailVerified: false`) | Immediate `POST /api/auth/register` → user + `gf.sid` (no Turnstile/OTP routes) |
| Chat attachments | GridFS upload/download/delete (membership-gated) | Attachment routes not present |
| Groups / tasks / calendar / unread / activity | As in the table below | Present on the prior release |

### Locally implemented features

| Area | Behavior | SRS (approx.) |
| --- | --- | --- |
| Auth | Register + Turnstile → pending account → email code → activate session; login/logout/`/api/auth/me` | FR-01, FR-02, FR-18 |
| Auth (study mode) | `SIGNUP_MODE=puzzle`: slider puzzle or a question alternative → one-use proof → account and session, no email sent | FR-01 |
| Groups | Create/join groups, invitation links (no email delivery), member list, roles; expired links say "expired" for 30 days after expiry | FR-03 |
| Tasks | Group-scoped board: create/edit/delete, status, assignee, priority, due date, subtasks; All / My tasks filter; edits send only the fields that changed | FR-05–FR-08, FR-17 |
| Calendar | Month view: task due dates (date-only) + team meetings (MongoDB; optional time + IANA zone) | FR-09 |
| Chat | Group messages in MongoDB; open chat polls ~every 3s | FR-10 |
| Chat attachments | One file per message via GridFS (≤10 MB; JPEG/PNG/WebP/PDF/TXT/DOCX/XLSX/PPTX); authenticated download; delete by uploader or coordinator; abandoned uploads cleaned up | FR-10, FR-15 |
| Files & Notes | Every file shared in chat listed in one place, plus shared notes any member can write and edit | FR-15 |
| Notifications | Bell and Notifications page: assignments, changes to your tasks, meetings, notes, your tasks due within two days; per-user "new" markers (in-app only) | FR-11 |
| Peer feedback | Rate each teammate 1–5 on teamwork, communication, and meeting deadlines, with a comment; the person rated and the coordinator see anonymous averages | FR-16 |
| Unread | Per-user read cursor; unread counts on dashboard / nav | FR-04, FR-11 |
| Activity | Contribution feed/summary recorded after each change (best-effort; totals may under-count) | FR-13 |
| Logout | Ends the server session; a failed logout is reported and does not pretend to sign out | FR-18 |
| Profiles | Member profile views (no password hashes exposed) | FR-14 |
| Dashboard / progress | Open tasks, due this week, progress, unread, upcoming deadlines, recent activity | — |
| Health | `/api/health` + static hosting of the UI | — |
| Landing page | Public page at `/` and `/#/home` with labeled, illustrative examples (no account data); WebGL background with a CSS fallback; workspace polling stops while it is shown | — |
| Request safety | API answers are never cacheable; requests that change data must come from the site's own origin; optional proxy secret so only the frontend host can reach the API; a non-JSON answer to an API call is shown as "server not responding" | — |

### Remaining blockers and limitations

Requirement status is in the [requirements matrix](docs/requirements-matrix.md): all 18 complete locally (FR-11 in-app only). Changes made after the usability study are in [docs/usability-changes.md](docs/usability-changes.md).

**Blocking deployment** (see [docs/deploy-prep.md](docs/deploy-prep.md)):

- No production or staging database, no verified Resend sending domain, no real Turnstile widget, no Vercel project or backend host, no team authorization. Until then use `EMAIL_ADAPTER=memory` locally only (it does **not** prove email ownership). Dummy Turnstile keys are rejected when `NODE_ENV=production`.
- No backups configured.

**Not verified** (local testing cannot show these): real email delivery through Resend, the real Turnstile widget, behavior on any deployed host, response times, and backups. For the Vercel arrangement specifically: whether a 10 MB attachment passes through Vercel's proxy (its documentation gives no limit for forwarded requests), cookie and header pass-through, and that no server code is deployed there. The frontend/backend split was exercised only with a local stand-in proxy.

**Must be set per host:** `TRUST_PROXY_HOPS` (how many proxies sit in front of the server). It decides which address the sign-up limits count against, defaults to 0, and has not been verified on any host. With a frontend proxy also set `ALLOWED_ORIGINS` and `PROXY_SHARED_SECRET`. See [docs/deploy-prep.md](docs/deploy-prep.md).

**Production start-up check:** with `NODE_ENV=production` the server refuses to start without `MONGODB_URI`, on a database whose name ends in `_test`, `_usability`, or `_local`, or with `EMAIL_ADAPTER=memory`, and logs a warning for each other missing setting.

**Limitations:**

- No malware scanning for chat attachments (type, size, and file-signature checks only), and no per-group storage quota.
- No Google / OAuth sign-in. Invitation links are copied, not emailed. No email or push notifications.
- No text search (the board has an All / My tasks filter). Notifications are in-app only.
- Any group member can create, edit, assign, and delete tasks; there is no coordinator-only restriction and no member removal.
- Chat and unread counts poll (about every 3 seconds); task and meeting lists refresh when a page is opened. No WebSockets.
- Two people editing the **same field** of a task or meeting: the last save wins. A task's subtask list counts as one field.
- Contribution totals are recorded best-effort and can under-count.
- Prefer a single local server on port 3000; a second `npm start` fails with `EADDRINUSE`.
- A signed-in visitor who opens the bare address sees the landing page; "Log in" there goes straight to their dashboard. On phone widths a signed-in page has two links named "Home": the top bar's leads to the landing page, the tab bar's to the dashboard.
- Attachments of exactly 10 MB are now accepted (the limit used to reject a file of exactly 10,485,760 bytes); one byte more is still refused.

## Code layout

```
index.html          Public landing page + app shell (signed-in workspace + auth screens)
src/landing.js      Landing page mount/unmount, animation scheduler, local examples
src/landing-shader.js  WebGL2 background for the landing page (CSS fallback otherwise)
src/landing.css     Landing page styles
src/api.js          Fetch helpers (cookie credentials, relative /api paths)
src/apiResponse.js  Tells an API answer from a proxy/host error page
src/app.js          Hash router and UI event handling
src/views.js        Page renderers
src/asyncScope.js   Generation gates for stale async UI responses
src/patchDiff.js    Works out which fields an edit actually changed
src/sessionContinuity.js  Pending invite continuity across auth
src/puzzleCaptcha.js  Sign-up slider puzzle and its question alternative (puzzle mode)
src/store.js        Local UI/prototype store (not shared group persistence)
src/styles.css      Layout and responsive styles
server/             Express app, MongoDB, auth, groups, tasks, messages, events, activity, profiles
server/captcha/     Sign-up puzzle: picture drawing, challenges, one-use proofs (puzzle mode)
server/middleware/requestGuards.js  no-store, origin check, proxy secret check
server/productionChecks.js  Start-up configuration check for production
scripts/            attachment-cleanup.js (inspect / clean attachment storage),
                    build-static.mjs (dist/ for a frontend host), preview-proxy.mjs (local stand-in)
vercel.json         Frontend host configuration: static dist/, /api forwarded to the backend
.vercelignore       Keeps server code, tests, and docs out of frontend uploads
test/               Safety URI tests + API/integration suites (isolated test DB)
.env.example        Non-secret configuration placeholders
docs/               Course docs, requirements matrix, acceptance results, deploy readiness, checkpoint
```

## Documentation

- [Requirements matrix (Draft — pending team confirmation)](docs/requirements-matrix.md)
- [Browser acceptance results](docs/acceptance-results.md)
- [Deployment readiness (blocked)](docs/deploy-prep.md)
- [Deployment runbook (Vercel frontend + persistent backend; not deployed)](docs/deployment-runbook.md)
- [Public landing page](docs/landing-page.md)
- [Sign-up puzzle (study mode)](docs/signup-puzzle.md)
- [Attachment storage and cleanup](docs/attachment-storage.md)
- [Checkpoint / resume notes](docs/checkpoint.md)
- [Project Information Sheet](docs/information-sheet.md) (course template; may lag the current GroupFlow stack)
- [Production Plan](docs/production-plan.md)
- [Reference materials](docs/reference/) — includes the SRS text export; the DOCX the team approves is the authoritative source
