# Production Plan: GroupFlow

**Project group:** Group 6, CSCE 3444 Software Engineering

**Team:** Tobi Akere, Brandon Clair, Sandesh Pariyar, Jordyn Binkley

**Last updated:** December 7, 2026

This plan replaces the September plan for the Noteworthy note-taking app. That was our first idea. After the SRS was approved we switched to GroupFlow, so the schedule below covers the GroupFlow work: what we planned, what's done, and what's left.

## What we're building

GroupFlow is a collaboration hub for student project teams. A team coordinator creates a group and invites teammates with a link. Members share a task board (To Do, In Progress, Done), a calendar with deadlines and meetings, a group chat with file attachments, and a progress page that shows how the work is split across the team.

The 18 functional requirements are in section 4 of the SRS ([text export](reference/GroupFlow_SRS_Context.md)). [requirements-matrix.md](requirements-matrix.md) tracks each requirement's status.

**Release goal:** a signed-in student can create or join a group, manage tasks, see deadlines, chat with the team and check progress, with private group data visible only to that group's members.

## Tech stack

- **Frontend:** plain HTML, CSS and JavaScript (no framework), served by the backend or as a static build
- **Backend:** Node.js with Express
- **Database:** MongoDB (attachments stored in GridFS)
- **Auth:** email and password with bcrypt, httpOnly session cookies, and a 6-digit email verification code at sign-up (Cloudflare Turnstile for bot checks, or a self-hosted slider puzzle for the usability study)
- **Testing:** Node's built-in test runner against a separate `_test` database, run by GitHub Actions on every pull request

## Roles

| Member | Main responsibility | Reviews |
| --- | --- | --- |
| Tobi Akere | Team lead; team collaboration, requirements input, testing | Requirements |
| Brandon Clair | Frontend and UX, task workflow, accessibility | Pull requests, UX acceptance |
| Sandesh Pariyar | Backend, database, sign-up and attachments, tests, deployment prep | Test coverage |
| Jordyn Binkley | Documentation, interface requirements, traceability, testing | Release readiness |

Day-to-day tasks are tracked on the [Group 6 Production Board](https://trello.com/b/z3LbdeiB/group-6-production-board) in Trello. Code work happens on feature branches and goes into `main` through a reviewed pull request.

## Timeline so far

| Date | What happened |
| --- | --- |
| Sep 2 | Concept sketches and team expectations |
| Sep 4 | SRS v1.0 for GroupFlow |
| Sep 18 to 24 | Digital wireframe and UI design |
| Sep 22 | First production plan and a note-app starter (PRs #1 and #2, before the switch) |
| Oct 4 | Sprint 1 design document |
| Oct 14 | Note-app starter replaced with the GroupFlow app shell: dashboard, task board, calendar, chat, progress, members (PR #3) |
| Oct 22 | Express and MongoDB backend merged, with the app now saving to the database (PR #5) |
| Oct 27 | First presentation and narrated demo video |
| Nov 8 | Risk management document |
| Dec 7 | Email-verified sign-up, chat attachments, reliability fixes and CI merged (PR #6); review fixes for sign-up security, logout and loading states (PR #7); landing page, slider-puzzle sign-up and Vercel deployment prep (PR #8) |
| Dec 7 | Usability study with five participants |
| Dec 9 | Notifications, Files & Notes, and peer feedback (FR-11, FR-15, FR-16) plus the nine usability fixes |

## Task status

| ID | Task | Owner | Status |
| --- | --- | --- | --- |
| P-01 | Scope, personas and user stories (SRS) | Team | Done |
| P-02 | Repository, README and ignore rules | Jordyn, Sandesh | Done |
| P-03 | Trello board and assignments | Team | Done; board is public with assigned cards |
| P-04 | Wireframes and UI design | Brandon | Done |
| P-05 | Data model and API design | Sandesh | Done |
| I-01 | App shell, navigation and responsive layout | Brandon | Done |
| I-02 | Task board, task details and subtasks | Brandon | Done |
| I-03 | Calendar, meetings, chat, progress and profiles | Brandon, Sandesh | Done |
| I-04 | REST API and MongoDB storage | Sandesh | Done |
| I-05 | Registration, email verification, login, logout and sessions | Sandesh | Done |
| I-06 | Connect the UI to the API, plus error and offline states | Brandon, Sandesh | Done |
| I-07 | Groups, invite links and roles | Sandesh | Done |
| I-08 | Chat file attachments | Sandesh | Done |
| I-09 | Notifications page and bell (FR-11) | Brandon | Done |
| I-10 | Files & Notes page (FR-15) | Brandon | Done |
| I-11 | Peer feedback (FR-16) | Brandon | Done |
| Q-05 | Usability study and fixes from it | Jordyn, Brandon | Done ([usability-changes.md](usability-changes.md)) |
| Q-01 | Unit and integration tests, plus CI | Sandesh | Done |
| Q-02 | Keyboard, contrast and screen-reader audit | Brandon | In progress; keyboard and focus checked, full audit still to do |
| Q-03 | Browser and phone-width acceptance testing | Sandesh, Brandon | Done locally ([acceptance-results.md](acceptance-results.md)) |
| Q-04 | Security review: validation, authorization, secrets | Brandon, Sandesh | Done for current features (PRs #6 and #7) |
| R-01 | Deployment setup and runbook | Sandesh | Runbook written; deployment blocked on accounts ([deploy-prep.md](deploy-prep.md)) |
| R-02 | User guide, architecture notes and demo script | Jordyn | To do |
| R-03 | Final acceptance test with the whole team | Team | To do |
| R-04 | Release and smoke test | Team | To do |

## What's left

1. ~~Decide the three open requirements.~~ Done on 2026-12-09: FR-11, FR-15, and FR-16 were built (see the [requirements matrix](requirements-matrix.md)).
2. **Finish the accessibility audit** (Q-02).
3. **Decide on deployment.** If the final demo needs a live site, someone has to set up hosting, a MongoDB database, an email sending domain and Turnstile keys. Steps are in [deployment-runbook.md](deployment-runbook.md). If we demo locally, this can be skipped.
4. **Final docs and demo:** user guide, demo script, and a last run-through on a clean machine using the README.
5. **Small fixes found in testing:** on the Invite page the sidebar highlights the wrong item, and the hidden task form keeps the last task's title after logout.

## Risks

| Risk | Likelihood / impact | What we're doing about it | Owner |
| --- | --- | --- | --- |
| Running out of time on the open R2 requirements | Medium / Medium | Agree on the smallest version of each, or defer it and say so in the final report | Team |
| Deployment accounts not set up before the demo | Medium / High | Make sure the local demo works on its own; deployment is a bonus | Sandesh |
| A large pull request goes in without review | Medium / Medium | Every PR gets at least one reviewer before merge; CI must pass | Brandon |
| Something breaks the night before the demo | Low / High | Run the README setup and demo script on a clean machine a few days early | Jordyn |
| Team availability during finals | Medium / Medium | Post blockers in the group chat within a day and hand off work in writing | Tobi |

## Release checklist

- [x] All R1 requirements complete and tested
- [x] Automated tests pass in CI on `main`
- [x] Two-account browser walkthrough done locally
- [x] Secrets kept out of the repo (`.env` is ignored; `.env.example` documents each setting)
- [x] Decision recorded for FR-11, FR-15 and FR-16 (all three built)
- [ ] Accessibility audit finished
- [ ] README setup tested on a clean machine
- [ ] Demo script and user guide written
- [ ] Deployed and smoke tested, if the course requires a live site
