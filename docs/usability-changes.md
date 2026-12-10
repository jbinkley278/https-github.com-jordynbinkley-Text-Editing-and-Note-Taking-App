# Usability study: what we changed

**Study:** five participants, five tasks each, December 7, 2026 (full write-up: `GroupFlow_Usability_Testing_Report.docx` in the team folder).
**Fixes:** branch `brandon/final-release`, December 9, 2026.

Average satisfaction was 3.6 of 5. Two tasks missed the plan's goals: scheduling a meeting (80% completion, 60% error-free) and finding out how a classmate joins (60% / 60%).

| # | Finding (severity) | Who hit it | Before | After |
| --- | --- | --- | --- | --- |
| 1 | Meeting date field (1) | P2, P5 | Typing over the prefilled date garbled the year, and the error said "Date must be YYYY-MM-DD" while the box showed MM/DD/YYYY. | The date box limits the year to 2000–2099, a hint under it explains how to pick or type a date, and an incomplete date gets: "That date isn't complete. Click the calendar icon to choose it, or type month, day, and a 4-digit year." |
| 2 | No visible way for a member to invite (1) | P2, P4 | Members page showed no invite option and nothing said only the coordinator can invite. | Members page tells non-coordinators: "Only the Team Coordinator (name) can create invite links. Ask them for one." Coordinators keep the Invite member button. Groups and Join pages explain invite links in plain words. |
| 3 | Time zone typed as text, 24-hour times (2) | P2, P4 | Free-text "America/Chicago"; meetings showed "15:00 America/Chicago". | A dropdown of named zones (your own first, e.g. "Central Standard Time (Chicago)"). Meetings show "3:00 PM CST". Meetings without a time say "All day". |
| 4 | Developer wording (3) | P1, P2, P4 | "Shared group tasks from MongoDB", "best-effort… not atomic", "actual membership from the server", "demo Group 6 roster". | Rewritten in plain language on the board, calendar, chat, progress, members, groups, create-group, join, and invite pages. |
| 5 | "Save changes" on a new task (3) | P1, P5 | Same button label for new and existing tasks. | New task: **Create task**. Existing task: **Save changes**. |
| 6 | Disabled arrows looked active (3) | P3, P5 | Greyed arrows were close to the active color. | Disabled arrows are lighter, on a grey background, with a not-allowed cursor and a tooltip ("Already in the first column"). Screen readers hear "already in the first column" instead of the broken "Move … to". |
| 7 | "Due this week" counted overdue tasks (4) | P4 | Tile said "5 tasks due this week" when all 5 were overdue. | Tile reads "Due in the next 7 days" and counts only those; overdue tasks show as a separate red "N overdue" line. |
| 8 | Sidebar highlight wrong on Groups (4) | P3 | Sidebar kept highlighting "Members" on the Groups page. | The current page is highlighted on every route, including Groups, Join, and Invite. |
| 9 | Landed on "Your groups" after sign-in (3) | P1, P3 | Every sign-in stopped at the groups list. | Sign-in opens the last group you used in this browser, or your only group, straight to its dashboard. |

All nine were re-checked in Chrome on December 9 (see `acceptance-results.md`). We did not run a second round with participants, so we can't yet claim the completion rates improved.
