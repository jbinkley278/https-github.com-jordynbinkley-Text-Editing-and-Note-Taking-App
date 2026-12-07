# Deployment runbook: Vercel frontend, persistent backend

**Status: NOT DEPLOYED. Nothing here has run on Vercel or on any backend host.**
The configuration is prepared and was exercised on one machine with a local stand-in for the frontend host (2026-12-05). Every step that touches an account, a domain, DNS, or a paid service needs the team's explicit go-ahead first.

Related: [deployment readiness](deploy-prep.md) (blockers, provider limits), [attachment storage](attachment-storage.md), [acceptance results](acceptance-results.md).

## 1. Architecture

```
Browser ──HTTPS──> Vercel project (one hostname)
                     ├─ /            static files from dist/ (landing page + app)
                     └─ /api/*       forwarded to the backend, with a shared secret header
                                        │
                                        v
                                  Persistent Node host: Express (npm start)
                                        ├─ MongoDB Atlas (data, sessions, attachments in GridFS)
                                        ├─ Resend (verification email)
                                        └─ Cloudflare Turnstile (sign-up check)
```

- The browser only ever talks to the Vercel hostname. API calls are relative (`/api/...`), so there is no cross-origin request and no CORS configuration.
- The session cookie is `HttpOnly`, `SameSite=Lax`, `Secure` (when `NODE_ENV=production`), `Path=/`, with no `Domain`. Because the browser receives it from the Vercel hostname, it belongs to that hostname.
- The backend stays a long-running process: database reconnect, hourly attachment cleanup, 10 MB uploads, and streamed downloads are unchanged.
- No secrets live in the Vercel build output or in the repository. The two Vercel variables are a backend address and a shared secret that only Vercel's router and the backend see.

## 2. What is in the repository

| File | Purpose |
| --- | --- |
| `scripts/build-static.mjs` (`npm run build:web`) | Copies `index.html` and `src/` (browser JS/CSS only) to `dist/`. Fails if `src/` holds any other file type or the page refers to a missing file. |
| `vercel.json` | Static output from `dist/`, no framework, no install step, `/api` forwarded to `${GROUPFLOW_BACKEND_ORIGIN}`, proxy secret header, proxy caching switched off for `/api`. |
| `.vercelignore` | Uploads only `index.html`, `src/`, `vercel.json`, and the build script. The Express server, tests, docs, and package files are not uploaded. |
| `scripts/preview-proxy.mjs` (`npm run preview:web`) | Local stand-in for the frontend host. Not Vercel; for local checks only. |
| `server/middleware/requestGuards.js` | `Cache-Control: private, no-store` on every API answer; origin check for state-changing requests; proxy secret check. |
| `server/productionChecks.js` | With `NODE_ENV=production` the server refuses to start on a test/usability/local database or the in-memory email adapter, and logs warnings for other gaps. |

## 3. Evidence so far

| Check | Local (stand-in proxy) | Staging on Vercel | Production |
| --- | --- | --- | --- |
| Landing page loads signed out; CTAs reach register / login | Done | Pending | Pending |
| Register, verify, login, session after refresh, logout | Done (in-memory email, Turnstile test keys) | Pending (real email, real widget) | Pending |
| Invite link → sign-up → intended group | Done | Pending | Pending |
| Two accounts: group, task + subtask, meeting, chat | Done | Pending | Pending |
| Attachment near 10 MB up and down, byte-identical | Done (10,484,736 bytes in the browser; exactly 10,485,760 in tests) | **Pending: Vercel's limit for forwarded bodies is not documented** | Pending |
| Cookie attributes through the proxy | Done (tests) | Pending (`Secure`, real HTTPS) | Pending |
| Spoofed `X-Forwarded-For` ignored; direct backend access refused | Done (tests, hop count 1) | Pending (real hop count) | Pending |
| API answers never cached | Done (header present on all answers) | Pending (confirm no `x-vercel-cache: HIT` on `/api`) | Pending |
| Backend down → readable message, retry recovers | Done | Pending | Pending |
| Express server not deployed as a Vercel Function | Not applicable | Pending (deployment summary shows 0 Functions) | Pending |

Automated checks and this walkthrough are **not** the five human usability sessions the assignment requires.

## 4. What Vercel's documentation says (read 2026-12-05)

Documented:

- A route with an external destination forwards the request to that origin. `routes` entries may expand project environment variables listed in `env` (`"dest": "${BACKEND}/api/$1"`), and may set request headers with `transforms`. Vercel documents exactly this for a shared origin secret. An unset variable is left as the literal text `$NAME`, so the request fails instead of going somewhere else. ([rewrites](https://vercel.com/docs/routing/rewrites), [vercel.json](https://vercel.com/docs/project-configuration/vercel-json))
- Vercel **replaces** any `X-Forwarded-For` a visitor sends and forwards `x-forwarded-for`, `x-real-ip`, `x-forwarded-host`, and `x-forwarded-proto` to the origin. ([request headers](https://vercel.com/docs/headers/request-headers))
- Forwarded requests time out after 120 seconds and fail with HTTP 502 (`ROUTER_EXTERNAL_TARGET_ERROR`, `ROUTER_EXTERNAL_TARGET_CONNECTION_ERROR`). ([limits](https://vercel.com/docs/limits))
- For projects created on or after 2026-04-06, Vercel's CDN honors cache headers from the external origin. A response with `private`, `no-store`, or `Set-Cookie` is not cached, and `x-vercel-enable-rewrite-caching: 0` switches proxy caching off for a path. This project does both.
- `"framework": null` selects the "Other" preset; only the Output Directory is served. Functions come from an `api/` directory, middleware, or explicit config; this repository has none.
- Environment variables are scoped to Production, Preview (all branches or one branch), and Development.

**Not documented, so it must be tested on a real preview deployment before relying on it:**

1. Whether any body-size limit applies to forwarded requests. The 4.5 MB limit is documented for Vercel Functions only. A 10 MB upload and download must be tried.
2. Whether the 120-second limit is time to first byte or total transfer time (matters for a slow 10 MB upload).
3. That `Cookie`, `Origin`, and `Set-Cookie` pass through unchanged, and that redirects are passed to the browser.
4. That the `transforms` `set` operation replaces a header the visitor sent (the docs word this two ways).
5. That `framework: null` alone stops Vercel from treating `src/app.js` (browser code) as a server entry point. `.vercelignore` removes `package.json` and `server/` from uploads as a second guard, but the docs do not say whether `.vercelignore` applies to Git-triggered builds.
6. Whether changing a project environment variable takes effect without a redeploy. Assume it does not: redeploy after every change.
7. The format of Vercel's 502 body. The app treats any non-JSON answer to an `/api` request as "server not responding".

Usage on the Hobby plan: every proxied byte counts as Fast Data Transfer (100 GB included), and Vercel's fair-use page lists "proxies" as not allowed while its rewrites page documents this pattern. Ask Vercel or check the current plan terms before a public launch.

## 5. Decisions and accounts still needed

1. Which Vercel account/team owns the project, and which Git branch is Production.
2. Whether a custom domain is used. If so: who controls DNS, and the exact hostname. If not, the `*.vercel.app` name Vercel assigns.
3. Which backend host and plan (see `deploy-prep.md`; a free instance that sleeps takes about a minute to wake, close to Vercel's 120-second limit).
4. Atlas project, cluster, and database names for production and for staging.
5. A Resend sending domain (DNS access needed) and sender address.
6. Two Turnstile widgets (production, staging) with the frontend hostnames.
7. Who holds the credentials, and where they are stored outside the repository.
8. A backup schedule (none exists).

## 6. Two environments, nothing shared

| | Production | Staging (preview) |
| --- | --- | --- |
| Frontend | Vercel Production deployment | Vercel Preview deployment of one named branch (for example `staging`) |
| Backend service | Its own service | Its own service |
| Database | Its own database (for example `groupflow`) | Its own database (for example `groupflow_staging`), never `_test`, never `groupflow_usability` |
| `PROXY_SHARED_SECRET` / `GROUPFLOW_PROXY_SECRET` | Value P | Different value S |
| `ALLOWED_ORIGINS` | `https://<production-frontend-host>` | `https://<staging-branch-frontend-host>` |
| Turnstile widget | Production widget | Staging widget |
| Resend | Production API key | Separate API key |

Other preview branches get **no** backend: `GROUPFLOW_BACKEND_ORIGIN` is set only for Production and for the staging branch, so any other preview shows the landing page and "server not responding" for everything else. A preview pointed at the production backend by mistake still could not change data, because its origin is not in production's `ALLOWED_ORIGINS` and its secret is wrong.

## 7. Backend host settings

| Setting | Value |
| --- | --- |
| Build command | `npm ci` |
| Start command | `npm start` |
| Health check path | `/api/health` (stays reachable without the proxy secret) |
| Node version | 24 (the version the tests run on) |

The health check returns 200 whenever the process is up. **A healthy deploy is one where `/api/health` shows `"databaseReady": true`.**

Environment variables (secrets go in the host's settings only):

| Variable | Secret | Value |
| --- | --- | --- |
| `NODE_ENV` | No | `production` (staging too, so the cookie is `Secure`) |
| `MONGODB_URI` | **Yes** | `mongodb+srv://<user>:<password>@<cluster>/<database>` |
| `REGISTRATION_CODE_PEPPER` | **Yes** | 64 random hex characters (command in `.env.example`) |
| `RESEND_API_KEY` | **Yes** | From Resend |
| `TURNSTILE_SECRET_KEY` | **Yes** | From the Turnstile widget |
| `PROXY_SHARED_SECRET` | **Yes** | Long random value; the same value as `GROUPFLOW_PROXY_SECRET` in Vercel for this environment |
| `TURNSTILE_SITE_KEY` | No (sent to browsers) | From the Turnstile widget |
| `TURNSTILE_ALLOWED_HOSTNAMES` | No | `<frontend-host>` (no `https://`) |
| `EMAIL_FROM` | No | `GroupFlow <no-reply@<verified-domain>>` |
| `ALLOWED_ORIGINS` | No | `https://<frontend-host>` (comma-separated if more than one; never `*`) |
| `TRUST_PROXY_HOPS` | No | Found in step 9.6 |
| `EMAIL_ADAPTER`, `EXPOSE_DEV_VERIFICATION_CODE`, `MONGODB_URI_TEST` | — | **Must be unset** |

**Study sign-up without Turnstile or email.** Set `SIGNUP_MODE=puzzle` and `CAPTCHA_SECRET_KEY` (**secret**, 64 random hex characters, same command as the pepper) instead of the `REGISTRATION_CODE_PEPPER`, `RESEND_API_KEY`, `TURNSTILE_*` and `EMAIL_FROM` rows, which may then stay unset. Vercel needs no new variable. Accounts are created without confirming the email address; read [signup-puzzle.md](signup-puzzle.md) before choosing this, and run its hosted checks after the deploy.

With `NODE_ENV=production` the server exits at startup if `MONGODB_URI` is missing, names a database ending in `_test`, `_usability`, or `_local`, or if `EMAIL_ADAPTER=memory`. Cloudflare's test keys are refused and exposed verification codes are ignored. Read the first log lines after every deploy: each remaining gap is printed as `Configuration warning:`.

## 8. Vercel project settings

Import the Git repository as a new project, then:

| Where | Setting | Value |
| --- | --- | --- |
| Settings → Build and Deployment → Framework Settings | Framework Preset | Other |
| | Build Command | `node scripts/build-static.mjs` |
| | Output Directory | `dist` |
| | Install Command | (override on, left empty) |
| Settings → Build and Deployment | Root Directory | (empty: repository root) |
| Settings → Environment Variables | `GROUPFLOW_BACKEND_ORIGIN` | Production: `https://<production-backend-host>`. Preview, staging branch only: `https://<staging-backend-host>`. No trailing slash, no `/api`. |
| | `GROUPFLOW_PROXY_SECRET` | Production: value P. Preview, staging branch only: value S. Mark as sensitive. |
| Settings → Deployment Protection | Vercel Authentication | Leave on for previews (the default) |

`vercel.json` already sets the framework, commands, and output directory, and its values override the dashboard. The dashboard values are listed so both agree.

Do not add an `api/` directory, a `middleware` file, or a `functions` entry to this repository: each would create server code on Vercel.

## 9. Order of operations

Do staging completely before production. Stop at the first failed check.

1. **Database.** Create the Atlas database and user (one database, read/write). Allow the backend host's outbound addresses.
2. **Email and Turnstile.** Verify the Resend domain; create the widget with the frontend hostname you expect.
3. **Backend.** Deploy the backend with every variable from section 7 except `TRUST_PROXY_HOPS` (leave unset for now) and with `ALLOWED_ORIGINS` set to the expected frontend origin. Check the log has no `Configuration error`, then open `https://<backend-host>/api/health` and confirm `"databaseReady": true`.
4. **Direct access is closed.** This must answer 403 with "not open to visitors":
   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" https://<backend-host>/api/auth/me
   ```
5. **Frontend.** Set the two Vercel variables, deploy, and confirm in the deployment summary: 0 Functions, output is `index.html` and `src/`. Then:
   ```bash
   curl -s https://<frontend-host>/api/health
   ```
   Expect JSON with `"databaseReady": true`. HTML or a 502 means the backend address or secret is wrong.
6. **Proxy hop count.** Set `TRUST_PROXY_HOPS=1` on the backend, redeploy, and open `https://<frontend-host>/api/health` in a browser. `clientAddress` must be your own public address. If it is another address, add one and repeat. Then confirm it cannot be chosen:
   ```bash
   curl -s -H "X-Forwarded-For: 203.0.113.99" https://<frontend-host>/api/health
   ```
   `clientAddress` must not be `203.0.113.99`. Too high is the dangerous direction; too low only makes visitors share an allowance.
7. **Nothing private is public.** Each of these must be 404 on the frontend host: `/package.json`, `/server/app.js`, `/.env`, `/vercel.json`, `/docs/deploy-prep.md`, `/dashboard`.
8. **Critical journey on the real hostname** (section 10).
9. Only then repeat for production. Change `ALLOWED_ORIGINS`, `TURNSTILE_ALLOWED_HOSTNAMES`, and the widget's hostname list whenever the frontend hostname changes (for example when a custom domain is added), and redeploy both sides.

## 10. Checks on the real HTTPS hostname

1. Landing page loads signed out; "Get started" and "Log in" open the right views.
2. Registration shows the real Turnstile widget; a real mailbox (not the Resend account owner's) receives the code; verifying signs in. In puzzle mode instead: the puzzle loads, solving it and pressing "Create account" signs in, and the checks in [signup-puzzle.md](signup-puzzle.md) pass.
3. In browser dev tools, the `gf.sid` cookie is `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, for the frontend hostname only. Reload: still signed in.
4. Second account: invite link → sign-up → lands in the invited group. Create and move a task, add a meeting, exchange chat messages.
5. Attach a file of about 10 MB, send it, download it from the other account, and compare checksums. Repeat on a phone connection. **If the upload fails before reaching GroupFlow, stop: the 10 MB limit cannot be kept through this proxy and the team must choose a product change.** Do not lower the limit quietly.
6. Response headers on `/api/groups` and on an attachment download include `cache-control: private, no-store`, and `x-vercel-cache` is never `HIT`.
7. Open an attachment link signed out: 401, no file.
8. Log out, reload: sign-in page; `/api/auth/me` is 401.
9. Stop the backend briefly: the app shows "GroupFlow can't reach its server"; start it; "Try again" recovers.
10. `npm run attachments:inspect -- --orphans` against the environment's database reports nothing unexpected.

## 11. Rollback

- **Frontend:** in Vercel's Deployments list, promote or roll back to the previous production deployment. The static files have no database dependency.
- **Backend:** redeploy the previous revision from the host.
- **Compatibility:** this change adds no index and rewrites no data, so either side can be rolled back alone. The previous backend revision (`13aa0ca`) does not check the origin or the proxy secret, and sends `no-store` only on attachment downloads. After rolling the backend back, keep the frontend on a deployment whose `vercel.json` still switches proxy caching off for `/api`, and treat the direct backend address as open until rolled forward.
- **Secret rotation:** set the new value on the backend and in Vercel, redeploy both. There is a short window where requests are refused with 403; do it at a quiet time.
- **Full retreat:** the backend still serves the whole app from its own address. Unset `PROXY_SHARED_SECRET` and `ALLOWED_ORIGINS`, set `TRUST_PROXY_HOPS` for that host alone, add its hostname to Turnstile, and the single-host arrangement in `deploy-prep.md` works as before.

## 12. If the backend must also run on Vercel

Not done, and not started. It is a larger change that alters product behavior. It would need, at least:

| Area | Today | Needed on Vercel Functions |
| --- | --- | --- |
| Database readiness | One reconnect loop started at boot; routes answer 503 until indexes exist | Connect on first request and reuse the client across invocations; move index creation to a deploy-time script |
| Connection reuse | One process, one pool | Cached client per function instance with a small pool; watch Atlas's connection limit |
| Scheduled cleanup | In-process hourly timer | A cron-triggered, authenticated endpoint (Hobby cron runs at most daily) or an external scheduler running `npm run attachments:cleanup` |
| Uploads | 10 MB multipart buffered by Express | Functions accept 4.5 MB request bodies: the 10 MB limit cannot be kept without uploading from the browser straight to object storage |
| Downloads | Streamed from GridFS | Responses over 4.5 MB must be streamed, or served from object storage |
| Storage | GridFS in MongoDB | Probably object storage, with a data migration and new cleanup code |
| Static files | `express.static` | Served by Vercel from the build output (already true here) |
| Entry point | `app.listen` in `server/index.js` | Export the app; no listener, no shutdown hooks |

Each row needs its own tests and a rollback plan, and the upload change needs the team's approval as a product decision.

## 13. Known limits carried into a deploy

- Vercel's handling of 10 MB bodies through the proxy is unverified (section 4).
- A sleeping backend can exceed Vercel's 120-second limit on the first request; the app shows a retry screen.
- The backend's own address still serves the page shell, but every API call there is refused while `PROXY_SHARED_SECRET` is set.
- `/api/health` is reachable directly on the backend and reports an address that is only meaningful through the frontend.
- No Content-Security-Policy or HSTS header is configured by this project. `vercel.json` adds `X-Content-Type-Options` and `Referrer-Policy` only.
- No malware scanning, no storage quota, no backups (see `deploy-prep.md`).
- Signed-in visitors who open the bare site address see the landing page; "Log in" or "Open your workspace" takes them straight to their dashboard.
