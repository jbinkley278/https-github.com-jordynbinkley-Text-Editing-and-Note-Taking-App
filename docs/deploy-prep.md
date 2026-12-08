# Deployment readiness

**Status: BLOCKED. Not deployed, and this document does not authorize a deploy.**

Nothing was provisioned, no real email was sent, and no host was changed while preparing this. Host facts below were read from the providers' official documentation on 2026-12-03; plans and limits change, so re-check before relying on them.

## What is blocking

| # | Blocker | Who |
| --- | --- | --- |
| 1 | Team authorization to deploy, and a decision on the host and plan | Team |
| 2 | A production MongoDB database and its connection string | Account owner |
| 3 | A sending domain verified in Resend, a production API key, and a sender address on that domain | Account owner |
| 4 | A real Cloudflare Turnstile widget with the live hostname added | Account owner |
| 5 | Production secrets entered in the host's settings (never in the repository) | Account owner |
| 6 | A smoke test on the live host after deploy (section below) | Team |
| 7 | Set `TRUST_PROXY_HOPS` for the chosen host and verify it there (section "Per-network sign-up limit") | Developer, once the host is chosen |

The old address `groupflow-demo.onrender.com` was **not** checked in this pass. Do not assume it is live or that it runs this branch.

## What the application needs from a host

- One long-running Node process: `npm start` (`node server/index.js`). Developed and tested on Node 24; `package.json` allows 18 or newer.
- It serves the web UI from the repository root with `express.static`, and the API under `/api`.
- It listens on `PORT` on all interfaces.
- File uploads up to 10 MB in one request; downloads are streamed.
- An hourly in-process timer for attachment cleanup.
- Outbound HTTPS to MongoDB, Resend, and Cloudflare.

## Host comparison

| | Render web service | Vercel |
| --- | --- | --- |
| Runs a long-lived Express server | Yes | No. Express becomes a single function. |
| Serves the UI the way this app does | Yes | No. The docs say `express.static()` will not serve static assets; files must move to `public/`. |
| 10 MB uploads | Yes | No by default. Request bodies are limited to 4.5 MB; a larger limit is a beta option on paid plans. |
| In-process hourly timer | Yes while running | Not supported as such. Hobby cron runs at most once a day. |
| Verdict | **Fits without code changes** | **Does not fit** without restructuring. Not recommended. |

### Render free plan: what the documentation says

- A free web service stops after 15 minutes without inbound traffic and takes about a minute to start again on the next request.
- Render may restart a free service at any time, and states that free instances are not for production use.
- 750 free instance hours per workspace per month. 0.1 CPU and 512 MB RAM.
- Render may suspend a free service with unusually high outbound traffic, and lists reaching an external database as an example.
- Cron jobs are not available on the free plan (minimum 1 USD per month each).
- Rollback is limited to the two most recent previous deploys.

Consequences for GroupFlow on the free plan: the first visitor after an idle period waits about a minute; attachment cleanup runs only while the service is awake (delayed, not lost); 512 MB leaves limited room for several simultaneous 10 MB uploads. Acceptable for a class demonstration if the team accepts those; a paid instance removes the sleep.

### Render settings

| Setting | Value |
| --- | --- |
| Build command | `npm ci` |
| Start command | `npm start` |
| Health check path | `/api/health` |
| Node version | Pin one the tests ran on (24). Check Render's Node version page for how. |

**Health check caveat.** `/api/health` returns 200 whenever the web process is up, even if MongoDB is unreachable (`"status": "degraded"`). Render will therefore mark a deploy healthy with a wrong database address. Always open `/api/health` after a deploy and confirm `"database": "connected"`.

## Setup steps

### 1. MongoDB (Atlas)

1. Create a cluster and a database user with a long random password and read/write access to one database only.
2. Use a database name that does not end in `_test`. Never reuse the test database.
3. Network access: Atlas only accepts connections from its IP access list. Render's outbound addresses are ranges shared by region, shown in the service's Connect → Outbound tab; add those. Allowing `0.0.0.0/0` also works and then relies entirely on the password.
4. Put the connection string in the host as `MONGODB_URI`.

Free cluster limits, from the Atlas documentation: 0.5 GB storage (chat attachments count against it), 500 connections, 100 operations per second, automatic pause after 30 days with no connections, and backups only as a private preview.

### 2. Sessions and cookies

- Set `NODE_ENV=production`. This makes the session cookie `Secure` and makes the app refuse Cloudflare's test keys.
- The cookie is `HttpOnly`, `SameSite=Lax`, 7 days by default (`SESSION_TTL_MS`). Sessions are stored in MongoDB as hashes and removed on logout.
- The site must be served over HTTPS (Render provides this).
- `REGISTRATION_CODE_PEPPER`: generate with the command in `.env.example`. Changing it later invalidates verification codes already sent.

### 3. Email (Resend)

1. Add a domain in Resend (a subdomain is recommended) and create the DNS records it shows: SPF and DKIM, then DMARC once verified. Verification usually takes minutes and can take up to 72 hours.
2. Create a production API key. Set `RESEND_API_KEY` and `EMAIL_FROM` (an address on the verified domain).
3. Leave `EMAIL_ADAPTER` unset. Leave `EXPOSE_DEV_VERIFICATION_CODE` unset.

Without a verified domain, Resend's test sender can only deliver to the Resend account owner's own address, so other people could not register. The free plan allows 100 emails a day and 3,000 a month; each sign-up or resend uses one.

### 4. Turnstile (Cloudflare)

1. Create a widget and add the live hostname. Adding a domain covers its subdomains; schemes, ports, and paths are not accepted.
2. Set `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, and `TURNSTILE_ALLOWED_HOSTNAMES` (the same hostname, no `https://`).

Cloudflare's test keys work on any domain and always pass; the app rejects them when `NODE_ENV=production`. Cloudflare recommends not adding `localhost` to a production widget.

### 5. Attachment cleanup

See `docs/attachment-storage.md`. Defaults are safe: expired abandoned uploads are removed hourly while the service runs; the sweep for older orphaned files is off. On the first deploy over existing data, run the inspection once and read it before applying.

### 6. Backup and restore

No backup exists yet. Before real users depend on the data:

1. Take a dump of the whole database, including `chat_attachments.files` and `chat_attachments.chunks`, on a schedule the team agrees (`mongodump` with the connection string; on Atlas free clusters some `mongodump` options are unsupported).
2. Prove a restore once, into a separate scratch database, and open the app against it.
3. During any restore keep `ATTACHMENT_ORPHAN_SWEEP` unset, then run `npm run attachments:inspect -- --orphans` and check the counts.

## Environment variables

Secrets go in the host's environment settings only.

| Variable | Secret? | Production value |
| --- | --- | --- |
| `NODE_ENV` | No | `production` |
| `PORT` | No | Set by the host |
| `MONGODB_URI` | **Yes** | `mongodb+srv://<user>:<password>@<cluster>/<database>` |
| `REGISTRATION_CODE_PEPPER` | **Yes** | `<64 random hex characters>` |
| `RESEND_API_KEY` | **Yes** | `<resend-api-key>` |
| `TURNSTILE_SECRET_KEY` | **Yes** | `<turnstile-secret>` |
| `TURNSTILE_SITE_KEY` | No (sent to browsers) | `<turnstile-site-key>` |
| `TURNSTILE_ALLOWED_HOSTNAMES` | No | `<your-hostname>` |
| `EMAIL_FROM` | No | `GroupFlow <no-reply@<verified-domain>>` |
| `TRUST_PROXY_HOPS` | No | Number of proxies in front of the server; find it with the steps in "Per-network sign-up limit" |
| `SESSION_COOKIE_NAME` | No | Optional, default `gf.sid` |
| `ATTACHMENT_CLEANUP_INTERVAL_MINUTES` | No | Optional, default `60` |
| `ATTACHMENT_ORPHAN_SWEEP` | No | Optional, default off |
| `EMAIL_ADAPTER` | — | Must be unset |
| `EXPOSE_DEV_VERIFICATION_CODE` | — | Must be unset |
| `MONGODB_URI_TEST` | — | Must not be set on the host |

## Smoke test after an authorized deploy

1. `/api/health` shows `"database": "connected"`, and `clientAddress` is your own public address and cannot be faked with an `X-Forwarded-For` header.
2. The registration page shows the Turnstile widget on the live hostname.
3. Register with a real mailbox that is not the Resend account owner's. The code arrives; verifying signs in.
4. With a second account: create a group, invite, join, create and move a task, add a meeting, send a chat message with an attachment, download it, delete it.
5. Log out; confirm the page no longer loads group data after a reload.
6. `npm run attachments:inspect -- --orphans` against production reports nothing unexpected.

## Rollback

- Redeploy the previous revision from the host (on Render's free plan, one of the two most recent deploys).
- **Database compatibility was tested.** This release changes indexes at first start: it drops the automatic-expiry index on `chat_attachment_meta`, adds three indexes for attachments, and replaces the invitation expiry index with one on a new `purgeAt` field. The previous release (`bc2f727`) was started against a database this release had used and completed its own index setup, so rolling back does not need a manual database step.
- After a rollback the previous behavior returns: abandoned uploads leave stored bytes behind again and expired invitations are deleted at expiry. Rolling forward again and running the cleanup recovers the storage.
- No data migration rewrites existing documents destructively; the only write to existing data is adding `purgeAt` to invitations.

## Per-network sign-up limit and `TRUST_PROXY_HOPS`

Sign-up starts (20 per hour), code resends, and code checks (60 per hour) are limited per network address.

**What was wrong (fixed 2026-12-03).** The address was taken from the first value of the `X-Forwarded-For` request header, which a client can set to anything. A local probe confirmed the bypass: with a different header value on each request, 100 of 100 code checks and 35 of 35 sign-up starts were accepted (limits 60 and 20) and 35 verification emails were queued. After the fix the same probe gives 60 and 20, with 20 emails.

**How it works now.** The address comes from the network connection itself and the header is ignored, unless `TRUST_PROXY_HOPS` says how many reverse proxies sit in front of the server. Express then reads that many hops from the right-hand end of the header, where proxies append; values a client adds on the left are never used. `/api/health` returns `clientAddress`, the caller's own address as the server sees it, so the setting can be checked.

**This must be set on the host and has not been verified on any host.** Behind a proxy with the default of `0`, every visitor appears to come from the proxy, so all visitors share one allowance: safe, but sign-ups stop after 20 in an hour for everyone. The server logs a warning at startup in that case. Render's documentation does not state how many proxies sit in front of a web service, so find the number on the real host:

1. Deploy with `TRUST_PROXY_HOPS=1`.
2. Open `/api/health` from a browser. `clientAddress` should be your own public address. If it is some other address (a proxy's), increase the number by one and repeat.
3. Check that it cannot be faked. `clientAddress` must **not** come back as `203.0.113.99`:

```bash
curl -s -H "X-Forwarded-For: 203.0.113.99" https://<your-hostname>/api/health
```

If it does, the number is too high; lower it. Too high is the dangerous direction (clients can choose their address again); too low only makes visitors share an allowance.

**Still true when working as designed:** everyone on one campus or home network shares one address. A whole class signing up in the same hour would hit the default of 20 sign-up starts per hour. Raise `REGISTRATION_MAX_STARTS_PER_IP_PER_HOUR` and `REGISTRATION_MAX_VERIFY_PER_IP_PER_HOUR` for a demonstration day.

Limits that never depended on the address, and still apply: Turnstile on every sign-up start, 5 starts per email address per hour, the resend cooldown, and 5 attempts per issued code.

## Known risks carried into a deploy

| Risk | Impact |
| --- | --- |
| No malware scanning of attachments | A member can share a harmful file with their own group |
| No storage quota | One group can fill a small database |
| No backups configured | Data loss is unrecoverable until step 6 is done |
| `TRUST_PROXY_HOPS` not yet set or verified on a host | Left at 0 behind a proxy, all visitors share one sign-up allowance. Set too high, clients could choose their address. See the section above. |
| No security headers (Content-Security-Policy, HSTS, frame options) | Hardening gap, not a known exploit |
| Contribution totals are recorded best-effort | Totals can under-count after a database hiccup |
| Task and meeting lists refresh on page open, not live | A teammate's change can be a page-visit behind |
| Performance target (about 3 seconds) | Not measured |
