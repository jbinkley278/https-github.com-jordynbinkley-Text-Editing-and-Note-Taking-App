# Project Information Sheet

## Project

**Name:** GroupFlow (Smart Collaboration Hub)

**Description:** A web app for student project teams. A group gets one place for its task board, calendar, group chat, file sharing and progress tracking, so everyone can see who is doing what and when it's due.

**Course:** CSCE 3444 Software Engineering

**Project group:** Group 6

**Team:** Tobi Akere (team lead), Brandon Clair, Sandesh Pariyar, Jordyn Binkley

## A note on the repository name

The repo is still called "Text-Editing-and-Note-Taking-App". At the start of the semester we planned a note-taking app called Noteworthy, and the first commits were a starter for that. Once the SRS was approved (September 2026) the project became GroupFlow. In October the note-app starter was replaced with the GroupFlow app (PR #3), and everything since then is GroupFlow. We kept the repo name so existing links wouldn't break.

## Project links

| Resource | Link |
| --- | --- |
| GitHub repository | [jbinkley278/https-github.com-jordynbinkley-Text-Editing-and-Note-Taking-App](https://github.com/jbinkley278/https-github.com-jordynbinkley-Text-Editing-and-Note-Taking-App) |
| Production plan | [production-plan.md](production-plan.md) |
| Requirements status | [requirements-matrix.md](requirements-matrix.md) |
| SRS (text export) | [reference/GroupFlow_SRS_Context.md](reference/GroupFlow_SRS_Context.md) |
| Setup and run instructions | [README](../README.md) |
| Trello board | [Group 6 Production Board](https://trello.com/b/z3LbdeiB/group-6-production-board) |

## Who works on what

| Member | Area |
| --- | --- |
| Tobi Akere | Team lead; team collaboration, requirements input, testing |
| Brandon Clair | Frontend and UX, task workflow, accessibility, code review |
| Sandesh Pariyar | Backend (Express and MongoDB), sign-up and email verification, chat attachments, tests, deployment prep |
| Jordyn Binkley | Documentation, interface requirements, traceability, testing |

## Where things stand (December 7, 2026)

- The app runs locally end to end: sign-up with email verification, groups and invite links, task board, calendar and meetings, group chat with file attachments, progress, member profiles, and logout.
- All 18 SRS requirements are complete as of December 9: notifications (FR-11), the Files & Notes page (FR-15), and peer feedback (FR-16) were the last three. Notifications are in-app only.
- The fixes from our five-person usability study are in [usability-changes.md](usability-changes.md).
- The automated test suite runs on every pull request through GitHub Actions.
- It isn't deployed yet. Hosting, a production database, an email sending domain and real captcha keys still need to be set up. See [deploy-prep.md](deploy-prep.md).
