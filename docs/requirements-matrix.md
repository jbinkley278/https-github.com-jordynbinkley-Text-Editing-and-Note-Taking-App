# GroupFlow requirements matrix

**Status: Final release candidate, 2026-12-09.** FR-11, FR-15, and FR-16 were finished on branch `brandon/final-release`; see "Final release changes" at the end.

**Source.** The 18 functional requirements in section 4 of `GroupFlow_SRS_18_Requirements_Provisional.docx` (supplied with the handoff, itself provisional). Its requirement table was compared with the in-repo text export `docs/reference/GroupFlow_SRS_Context.md` and the wording is identical. The export's header names a different file (`SRS_GroupFlow_Group6_Ready_to_Submit.docx`); the team should confirm which DOCX is the approved one. IDs are FR-01 to FR-18 in table order. Nothing here adds, renumbers, or reinterprets a requirement.

**Checked against.** Branch `sandesh-pariyar` at `bc2f727` plus the uncommitted working tree, on 2026-12-03. "Tests" means the automated suite (`npm test`, 149 passing). "Browser" means the two-account walkthrough in `docs/acceptance-results.md`. Everything was verified locally only; nothing here certifies a deployed site.

**Status words.** Complete: the stated wording is met and verified. Partial: some of the wording is met. Missing: not implemented. Blocked: cannot proceed without something outside the code. Unverified: implemented but not checked.

## Functional requirements

| ID | Requirement (SRS wording, abridged) | Rel. | Status | Evidence | Gap or note |
| --- | --- | --- | --- | --- | --- |
| FR-01 Registration | "shall allow a student to create an account using identifying account information and credentials" | R1 | **Complete** (local) | `test/auth.test.mjs`, `test/turnstile.test.mjs`, `test/captcha.test.mjs`; browser: register, wrong code, resend, verify; puzzle mode: mouse, touch, keyboard, question alternative | Real email delivery and live Turnstile are **unverified** (need production keys). Puzzle mode (`SIGNUP_MODE=puzzle`) is verified locally only and does not confirm email ownership ([signup-puzzle.md](signup-puzzle.md)). Google sign-up is described as "planned" in the SRS, not required. |
| FR-02 Login | "shall allow registered users to sign in and access their GroupFlow dashboard" | R1 | **Complete** | `test/auth.test.mjs`; browser: wrong password, sign-in, session restored after reload and server restart | — |
| FR-03 Create / Join Group | "shall allow a team coordinator to create a project workspace and allow invited students to join" | R1 | **Complete** | `test/groups.test.mjs`; browser: create, invite link, join after sign-up and after sign-in, revoked / expired / invalid links | Invitations are links to copy; the app does not email them (not required by the wording). |
| FR-04 Dashboard | "shall display a project overview including pending tasks, tasks due soon, group progress, unread messages, and upcoming deadlines" | R1 | **Complete** | `test/dashboard.test.mjs`; browser: all five values shown and linked | — |
| FR-05 Task Board | "shall display project tasks in To Do, In Progress, and Done columns" | R1 | **Complete** | `test/tasks.test.mjs`; browser | — |
| FR-06 Create Task | "shall allow authorized members to create a task with a title, description, assignee, due date, priority, and optional subtasks" | R1 | **Complete** | `test/tasks.test.mjs`; browser: created by keyboard with two subtasks | "Authorized members" is implemented as any member of the group. See decision 1. |
| FR-07 Update Task Status | "shall allow users to move tasks between To Do, In Progress, and Done" | R1 | **Complete** | `test/tasks.test.mjs`; browser: move buttons, simultaneous edits | Moves use buttons, not drag and drop. |
| FR-08 Task Detail | "shall display task description, assignee, due date, priority, and subtask completion information" | R1 | **Complete** | `test/tasks.test.mjs`; browser | — |
| FR-09 Calendar / Deadlines | "shall display project deadlines and team meetings in a shared calendar view" | R1 | **Complete** | `test/events.test.mjs`; browser: task deadline and meetings with stored time zone | — |
| FR-10 Group Chat | "shall allow project members to send and view messages in a shared group conversation" | R1 | **Complete** | `test/messages.test.mjs`, `test/attachments.test.mjs`; browser: two accounts | New messages arrive by polling about every 3 seconds. |
| FR-11 Notifications | "shall notify users about unread messages, upcoming deadlines, assigned tasks, and significant task updates" | R2 | **Complete** (in-app) | `test/finalFeatures.test.mjs`, `test/unread.test.mjs`; browser: bell badge counts new items, Notifications page lists them with "New" markers, opening it clears the count | Notifications page and top-bar bell: tasks assigned to you, teammates' changes to your tasks, new or changed meetings, new notes, your open tasks due within two days or overdue, and a link to unread chat. Each user has their own "seen" time. In-app only; email and push stay future work, as the SRS describes them. |
| FR-12 Progress Analytics | "shall calculate and display overall project progress and task completion distribution" | R1 | **Complete** | Browser: Progress page; task tests | — |
| FR-13 Contribution Activity | "shall record project activity that can be summarized by member" | R1 | **Complete** | `test/activity.test.mjs`; browser: per-member totals | Recorded after the main change succeeds, as a separate write. If that write fails the action still succeeds and the total under-counts (logged on the server). The SRS does not require the two to be atomic; the UI says totals may be incomplete. |
| FR-14 Member Profile | "shall display a member profile with basic identity, role, contribution summary, and recent activity" | R1 | **Complete** | `test/profile.test.mjs`; browser | — |
| FR-15 Shared Files / Notes | "shall provide a centralized location for project files and shared project information" | R2 | **Complete** | `test/finalFeatures.test.mjs`, `test/attachments.test.mjs`; browser: create, edit, and delete notes; files list; outsider gets 403 | Files & Notes page: every file shared in chat in one list (download, delete by uploader or coordinator), plus shared notes any member can write and edit. A note can be deleted by its author or the coordinator. |
| FR-16 Peer Feedback | "should allow group members to record structured peer feedback tied to project participation" | R2 | **Complete** | `test/finalFeatures.test.mjs`; browser: rate a teammate, missing-rating error, revise, overview counts | Each member rates each teammate 1–5 on teamwork, communication, and meeting deadlines, with an optional comment, from the teammate's profile (which also shows their assigned tasks and recorded activity). The person rated and the coordinator see averages and comments without names. One entry per pair; saving again replaces it. |
| FR-17 Search / Filter | "should allow users to find tasks or project items using simple search or filtering controls" | R2 | **Complete** (minimal) | `boardFilter` in `src/app.js`; browser: All tasks / My tasks | The wording asks for search **or** filtering; the board has one filter. There is no text search. |
| FR-18 Logout | "shall allow users to securely end their session" | R1 | **Complete** | `test/auth.test.mjs` (old token rejected after logout; failure reported when the database is down); browser: success, simulated network failure, simulated server error | — |

**Count:** 18 of 18 complete (FR-01 with a deployment caveat; FR-11 in-app only; FR-17 minimal).

## Other SRS statements checked

| Statement | Status | Note |
| --- | --- | --- |
| Only authenticated project members access private group data; outsiders cannot view tasks, messages, files, or activity | **Complete** | Tests per area; browser: 403 on every group route for a non-member, both directions, including files |
| Passwords not displayed or stored in plain text | **Complete** | bcrypt hashes; profiles never return them |
| Committed data survives refresh and sign-in | **Complete** | Browser: reloads and a server restart |
| Keyboard navigation; visible focus; text alternatives | **Complete** for what was checked | Browser: tab order, skip link, focus ring on every stop. Not a full WCAG audit. |
| Usable on laptop, tablet, and phone widths | **Complete** after fix | A 320 px overflow was found and fixed in this pass; all pages re-measured |
| Primary actions return within about 3 seconds | **Unverified** | Not measured. A free host that sleeps when idle takes about a minute to wake. |
| Recoverable backups appropriate to the platform | **Blocked** | No database host chosen yet. See `docs/deploy-prep.md`. |
| Confirmation or error feedback after saves, deletes, invitations, failures | **Complete** | Browser: toasts and inline errors on each path tried |

## Not in the 18 requirements

These appear in the SRS as background, a planning sketch, or future work. None is implemented, and none should be built without a team decision.

- Google or other third-party sign-in (SRS: "planned").
- Email or push notifications (SRS describes these as future).
- Removing a member from a group (only in the user-type table, not a numbered requirement).
- Coordinator-only limits on assigning or deleting tasks (a suggestion, not SRS text; today any member can edit any task in their group).
- A settings page.
- React, Tailwind, or Vercel (a planning sketch; the product is vanilla JavaScript with Express and MongoDB).

## Decisions needed from the team

1. **Task permissions.** Keep "any member can create, edit, assign, and delete tasks", or restrict some actions to the coordinator? The SRS says "authorized members" without defining it. Current behavior is the least restrictive reading.
2. **FR-11.** Do the in-app indicators count as "notify", or is something more active required (a notification list, per-user "new" markers, or email)?
3. **FR-15.** Is a Files page that lists a group's existing chat attachments enough, or is a shared notes area also required? The Files page is the smallest change that would give files one central place.
4. **FR-16.** Build peer feedback for this release, or record it as deferred?

## Final release changes (2026-12-09)

Decisions 2–4 above were settled by building the smallest version that meets each requirement's wording:

- **FR-11:** an in-app notification list with per-user "new" markers (not email or push).
- **FR-15:** a Files & Notes page: chat attachments listed in one place, plus shared notes.
- **FR-16:** structured peer feedback on three 1–5 scales with an optional comment, visible without names to the person rated and the coordinator.

Decision 1 (task permissions) is unchanged: any member can edit tasks.

The same branch fixed the issues from the usability study (`docs/usability-changes.md`). Checked with `npm test` (220 passing, 4 new) and a browser walkthrough recorded in `docs/acceptance-results.md`. Local only; nothing was deployed.
