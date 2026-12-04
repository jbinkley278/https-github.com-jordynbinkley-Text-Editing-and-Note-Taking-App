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
| Landing page, WebGL | Not applicable | This checkout has only the app shell. |

## Small things noticed, not changed

- A disabled move button at either end of the board has an incomplete label ("Move … to").
- Deletes use the browser's built-in confirmation box.
- The Groups page still says new accounts are not added to "the demo Group 6 roster", which reads oddly in a real workspace.
- Task and meeting lists refresh when a page is opened, not continuously. Chat and unread counts poll.
