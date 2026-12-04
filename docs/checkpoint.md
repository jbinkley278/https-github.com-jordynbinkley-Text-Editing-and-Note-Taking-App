# Checkpoint — GroupFlow completion pass

**Date:** 2026-12-03 · **Branch:** `sandesh-pariyar` · **Base:** `bc2f727` (equal to `origin/sandesh-pariyar`)
**Working tree:** all changes below are uncommitted. Nothing was committed, pushed, merged, or deployed.

## State

- 15 of 18 SRS requirements complete; FR-11 and FR-15 partial; FR-16 missing (all three R2). See `requirements-matrix.md` (draft).
- `npm run test:safety` 10/10 · `npm run check` pass · `npm test` 149/149 (was 112 at the start of this pass).
- Two-account browser walkthrough done locally. See `acceptance-results.md`.
- Deployment is blocked. See `deploy-prep.md`.

## Changes in the working tree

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

## Decisions made

- Simultaneous edits: last write wins per field; the subtask list is one field. Documented, not locked.
- Cleanup deletes only what is provably abandoned; anything unclear is preserved and reported. Orphan sweep is off by default.
- Index changes are made so the previous release can still start (tested).
- No role restrictions, member removal, Google sign-in, settings, notifications, files page, or peer feedback were added. They need a team decision.

## Not verified

- Real email delivery (Resend) and the real Turnstile widget
- The right `TRUST_PROXY_HOPS` value for any real host
- Anything on a deployed host, including the old Render address
- Response-time target; a full accessibility audit
- Subtask focus and page-open refresh have browser evidence only (no automated test; the UI module has no test harness)

## How the checks were run

- MongoDB on the default port was not running, so a throwaway `mongod` (port 27117, scratch data folder) was used for tests and the browser walkthrough. The project's `.mongo-data/` and application database were not touched.
- `.env` selects the real Resend adapter. Local runs set `EMAIL_ADAPTER=memory` so no email could be sent.

## Open decisions (team)

1. Task permissions: keep any-member editing, or restrict to the coordinator?
2. FR-11: are in-app indicators enough?
3. FR-15: Files page only, or notes as well?
4. FR-16: build or defer?
5. Host and plan; who owns the database, email domain, and Turnstile accounts.
6. Whether `docs/reference/Group6_GroupFlow_UI_Design.pdf` and `docs/reference/GroupFlow_Cursor_Setup_and_Master_Prompt.md` belong in the repository. Only `GroupFlow_SRS_Context.md` is cited by the docs.

## Next action

Review the diff. If it is acceptable, authorize a commit on `sandesh-pariyar` (draft message is in the handoff reply). Deployment waits on the items in `deploy-prep.md`.
