# Checkpoint

## 2026-12-05: landing page integration and Vercel preparation

**Branch:** `landing-vercel-integration` (local only), based on `13aa0ca`, the tip of `sandesh-pariyar` and of its draft pull request.
**Committed locally on this branch only. Not pushed, merged, or deployed.**

### State

- The public landing page (from the separate landing checkout) is part of this branch: `/` and `/#/home` show it; registration, login, invites, and the workspace use the existing routes. See `landing-page.md`.
- Hosting is prepared as: static build on Vercel, `/api` forwarded to this Express server on a persistent host, MongoDB Atlas, Resend, Turnstile. See `deployment-runbook.md`. No account, project, domain, or service was created.
- `npm run check` pass · `npm run test:safety` 10/10 · `npm test` 184/184 (was 149 at the previous checkpoint), against a throwaway database ending in `_test`.
- Two-account browser walkthrough through a local stand-in proxy done. See `acceptance-results.md`, second section.

### Changes

1. Landing markup, styles, script, and shader ported unchanged; `src/app.js` gained only the route/lifecycle handling (suspend polling and dialogs on the landing page, resume one unread poll afterwards) and a "Home" link in the top bar.
2. Static build (`scripts/build-static.mjs`, `npm run build:web`): `dist/` holds `index.html` and `src/` only.
3. `vercel.json` and `.vercelignore`: static output, no framework or install step, `/api` forwarded to an address taken from a Vercel variable, proxy secret header, proxy caching off for `/api`.
4. Local stand-in for the frontend host (`scripts/preview-proxy.mjs`, `npm run preview:web`).
5. Backend guards (`server/middleware/requestGuards.js`): every API answer is `private, no-store`; requests that change data must come from the site's own origin (`ALLOWED_ORIGINS`); optional proxy secret (`PROXY_SHARED_SECRET`) so only the frontend host reaches the API; unknown `/api` paths answer JSON 404.
6. Production start-up check (`server/productionChecks.js`): refuses a test, usability, or local database and the in-memory email adapter.
7. Frontend: a non-JSON answer to an API call is treated as "server not responding"; a failed session check shows a retry screen instead of the login form.
8. Attachments of exactly 10 MB are accepted (were rejected by one byte); the limit itself is unchanged.

### Not verified

- Anything on Vercel or a backend host. In particular Vercel's documentation gives no body-size limit for forwarded requests, so the 10 MB attachment limit through the proxy is unproven until a staging deployment (runbook, section 4).
- `TRUST_PROXY_HOPS` on a real host; real email; the real Turnstile widget; `Secure` cookies over real HTTPS (automated test only).
- The five human usability sessions. Developer walkthroughs do not count toward them.

### Open decisions (team)

1. Authorization to push this branch, open a pull request, and deploy a staging environment.
2. Vercel account and the frontend hostname (custom domain or the assigned `vercel.app` name).
3. Backend host and plan.
4. Atlas databases for staging and production; Resend sending domain; two Turnstile widgets; who holds the secrets; backups.
5. Whether signed-in visitors opening the bare address should go straight to the workspace (today they see the landing page).

### Next action

Review the commit on `landing-vercel-integration` and decide the items above. Then follow `deployment-runbook.md`, staging first.

---

## 2026-12-03: completion pass (historical; since pushed, with a draft pull request open)

**Date:** 2026-12-03 · **Branch:** `sandesh-pariyar` · **Base:** `bc2f727` (equal to `origin/sandesh-pariyar`)
**Committed:** the changes below are in local commit `22afc36` on `sandesh-pariyar`. Not pushed, merged, or deployed.

### State

- 18 of 18 SRS requirements complete as of 2026-12-09 (FR-11, FR-15, FR-16 finished on `brandon/final-release`). See `requirements-matrix.md`.
- `npm run test:safety` 10/10 · `npm run check` pass · `npm test` 149/149 (was 112 at the start of this pass).
- Two-account browser walkthrough done locally. See `acceptance-results.md`.
- Deployment is blocked. See `deploy-prep.md`.

### Changes in this pass

Earlier in this pass (already present, reviewed and kept):

1. Atomic unread cursor (`server/messages/readPosition.js`)
2. Field-level task and meeting updates (`server/tasks/service.js`, `server/events/service.js`)
3. Stale-response guards (`src/asyncScope.js`, `src/app.js`)
4. Truthful logout; invite link continuity (`src/sessionContinuity.js`)
5. Test database name portability (`test/dbReady.test.mjs`)

Added after review and browser testing:

6. Edit dialogs send only changed fields (`src/patchDiff.js`); a stale dialog no longer undoes a teammate's change
7. Guards for late responses after a group switch (read marks, chat send, group selection); polling no longer overlaps itself
8. Pages re-read shared data when opened; failed refreshes keep the current view
9. Attachment lifecycle and cleanup (`server/messages/attachments.js`, `attachmentCleanup.js`, `scripts/attachment-cleanup.js`). See `attachment-storage.md`
10. Upload rate limit counted atomically (30 per hour could be exceeded in parallel)
11. Non-ASCII file names: stored correctly and downloadable
12. Email verification: attempt counter and sign-up rate limits counted atomically (parallel wrong guesses were not all counted)
13. Expired invitations keep saying "expired" (kept 30 days via a `purgeAt` field; rollback-safe)
14. Dead invite links no longer redirect later sign-ins
15. "+ Add subtask" focuses the new row; no sideways overflow at phone width (`src/styles.css`)
16. Per-network sign-up limits no longer trust a client-supplied `X-Forwarded-For` value (the limits could be bypassed). The address comes from the connection unless `TRUST_PROXY_HOPS` is set; `/api/health` reports `clientAddress` so the setting can be checked

### Decisions made

- Simultaneous edits: last write wins per field; the subtask list is one field. Documented, not locked.
- Cleanup deletes only what is provably abandoned; anything unclear is preserved and reported. Orphan sweep is off by default.
- Index changes are made so the previous release can still start (tested).
- No role restrictions, member removal, Google sign-in, settings, notifications, files page, or peer feedback were added. They need a team decision.

### Not verified

- Real email delivery (Resend) and the real Turnstile widget
- The right `TRUST_PROXY_HOPS` value for any real host
- Anything on a deployed host, including the old Render address
- Response-time target; a full accessibility audit
- Subtask focus and page-open refresh have browser evidence only (no automated test; the UI module has no test harness)

### How the checks were run

- MongoDB on the default port was not running, so a throwaway `mongod` (port 27117, scratch data folder) was used for tests and the browser walkthrough. The project's `.mongo-data/` and application database were not touched.
- `.env` selects the real Resend adapter. Local runs set `EMAIL_ADAPTER=memory` so no email could be sent.

### Open decisions (team)

1. Task permissions: keep any-member editing, or restrict to the coordinator?
2. FR-11: are in-app indicators enough?
3. FR-15: Files page only, or notes as well?
4. FR-16: build or defer?
5. Host and plan; who owns the database, email domain, and Turnstile accounts.
6. Whether `docs/reference/Group6_GroupFlow_UI_Design.pdf` and `docs/reference/GroupFlow_Cursor_Setup_and_Master_Prompt.md` belong in the repository. Only `GroupFlow_SRS_Context.md` is cited by the docs.

### Next action

Push `sandesh-pariyar` and open a pull request when the team is ready; neither has been done. Deployment waits on the items in `deploy-prep.md`.
