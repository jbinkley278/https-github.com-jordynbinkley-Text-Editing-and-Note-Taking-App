# GroupFlow SRS — text export

**Draft — pending team confirmation.** Source: SRS_GroupFlow_Group6_Ready_to_Submit.docx. This is a text-only export, not a new requirements revision. Check with the team that this is the approved version. Embedded figures and page layout are not reproduced; keep the original document as reference. Requirement IDs in docs use FR-01…FR-18 from section 4 of this export.

Software Requirements
Specification

Project: GroupFlow - Smart Collaboration Hub

Team: Group 6

Tobi Akere  |  Brandon Clair  |  Sandesh Pariyar  |  Jordyn Binkley

Version 1.0  |  September 4, 2026

Revision History

Date | Version | Description | Author
09-04-2026 | 1.0 | Initial GroupFlow SRS based on Group 6 concept sketches and the SRS module example | Group 6

Document Purpose

This document defines the software requirements for GroupFlow - Smart Collaboration Hub. Its organization intentionally follows the structure and level of detail shown in the SRS module example: problem statement, stakeholders and users, system requirements, functional and non-functional requirements, use-case diagram, use-case descriptions, user interface sketches, constraints, glossary, and references.

Contents

1. Introduction

2. System Overview

3. User Requirements

4. Functional Requirements

5. Non-Functional Requirements

6. Use Case Diagram and Scenarios

7. User Interface

8. System Constraints

9. Glossary

10. References

1. Introduction

1.1 Project Overview

GroupFlow - Smart Collaboration Hub is a centralized web and mobile collaboration application designed for college students who work on group assignments. The application brings communication, task assignment, deadline tracking, project progress, activity history, and member participation into one organized location.

1.2 Brief Problem Statement

Student groups often rely on separate group chats, email threads, calendars, and shared files. When information is spread across multiple tools, messages can be missed, task ownership becomes unclear, deadlines may be forgotten, and member contributions are difficult to document. GroupFlow addresses this problem by giving student teams one shared workspace for managing project work and accountability.

1.3 Purpose

The purpose of GroupFlow is to reduce communication gaps and organization problems during group projects. It should help students understand what work is assigned, when it is due, what has been completed, and how the group is progressing. The application also supports fairer peer evaluation by maintaining visible activity and contribution information.

1.4 Scope

Account registration and login.

Group/project workspace creation and membership.

Dashboard summary of tasks, deadlines, messages, and progress.

Kanban task board with To Do, In Progress, and Done states.

Task details including assignee, due date, priority, description, and subtasks.

Shared calendar and deadline view.

Group chat for project communication.

Progress and contribution analytics.

Member profile and activity summary.

Shared project files and notes as part of the centralized collaboration concept.

The current concept does not define advanced institutional administration, grading, learning-management-system features, or automated AI decision making. Those features are outside this release unless the project group later approves them.

1.5 Intended Audience

This SRS is intended for Group 6, the course instructor, project reviewers, developers, testers, and student users who may evaluate or use the GroupFlow prototype.

2. System Overview

2.1 High-Level Features

Secure account access through email/password and a planned Google sign-in option.

A dashboard showing pending tasks, tasks due soon, overall group progress, unread messages, and upcoming deadlines.

A shared Kanban board that visually tracks task status.

Detailed task assignment and subtask checklists.

A calendar that combines deadlines and meetings.

A real-time-style group conversation area.

Progress analytics showing completed, in-progress, and remaining work.

Member profile pages showing task and comment activity.

2.2 Planned Architecture

The Group 6 concept sketches identify the following planned technology stack. These are planning choices rather than completed implementation claims: React and Tailwind CSS for the frontend, Node.js and Express for the backend, MongoDB for data storage, Vercel for web deployment, and app-store distribution for a future mobile version.

2.3 Main System Components

Component | Purpose | Primary Interactions
User Interface | Displays dashboards, task boards, calendars, chat, analytics, and profiles. | Sends user actions to application services and displays returned data.
Application Services | Processes authentication, project, task, messaging, deadline, and analytics actions. | Validates user requests and reads/writes persistent data.
Database | Stores users, projects, tasks, messages, deadlines, and contribution activity. | Used by the application services.
Notification Layer | Supports reminders and alerts for deadlines, task updates, and messages. | Reads task/calendar events and sends in-app or future push/email reminders.

3. User Requirements

3.1 Stakeholders

Stakeholder | Interest / Responsibility
College Student Group Members | Primary end users. Need communication, task ownership, deadlines, progress tracking, and documented participation.
Group 6 Development Team | Defines requirements, designs the interface, builds the prototype, tests the product, and revises features.
Course Instructor / Reviewer | Evaluates whether the project concept and requirements meet course expectations.
Future Student Teams | Potential users who may adopt the product for group work in other classes.

3.2 User Types

The original GroupFlow concept identifies college students as the primary end users. For requirement clarity, this SRS distinguishes two working roles within a student team. These roles describe permissions inside a group project; they do not introduce a separate university administrator role.

User Type | Access | Typical Interaction
Student Member | View group dashboard; create/update assigned tasks where permitted; post messages; view deadlines, files, progress, and member activity. | Logs in, opens a project, checks assignments, communicates with teammates, updates work status, and reviews deadlines.
Team Coordinator | All Student Member functions plus creating a group workspace, inviting/removing members, organizing project-level settings, and coordinating shared milestones. | Creates the project workspace, organizes members and deadlines, then participates in the same collaboration workflow as other students.

3.3 User Assumptions

Users can navigate a modern web or mobile interface.

Users can enter text, manage simple files, and use common task-board controls.

Users have internet access when synchronizing project information.

Users are members of the project workspace before viewing private group content.

4. Functional Requirements

The table below follows the user-story style used in the SRS module example. “Shall” indicates a required behavior. R1 represents core release features; R2 represents features that may be completed after the core workflow is stable.

No. | User Story Name | Description | Release
1 | Registration | The system shall allow a student to create an account using identifying account information and credentials. The concept sketch also shows a planned Google sign-up option. | R1
2 | Login | The system shall allow registered users to sign in and access their GroupFlow dashboard. | R1
3 | Create / Join Group | The system shall allow a team coordinator to create a project workspace and allow invited students to join the workspace. | R1
4 | Dashboard | The system shall display a project overview including pending tasks, tasks due soon, group progress, unread messages, and upcoming deadlines. | R1
5 | Task Board | The system shall display project tasks in To Do, In Progress, and Done columns. | R1
6 | Create Task | The system shall allow authorized members to create a task with a title, description, assignee, due date, priority, and optional subtasks. | R1
7 | Update Task Status | The system shall allow users to move tasks between To Do, In Progress, and Done states. | R1
8 | Task Detail | The system shall display task description, assignee, due date, priority, and subtask completion information. | R1
9 | Calendar / Deadlines | The system shall display project deadlines and team meetings in a shared calendar view. | R1
10 | Group Chat | The system shall allow project members to send and view messages in a shared group conversation. | R1
11 | Notifications | The system shall notify users about unread messages, upcoming deadlines, assigned tasks, and significant task updates. | R2
12 | Progress Analytics | The system shall calculate and display overall project progress and task completion distribution. | R1
13 | Contribution Activity | The system shall record project activity that can be summarized by member to support accountability and peer evaluation. | R1
14 | Member Profile | The system shall display a member profile with basic identity, role, contribution summary, and recent activity. | R1
15 | Shared Files / Notes | The system shall provide a centralized location for project files and shared project information. | R2
16 | Peer Feedback | The system should allow group members to record structured peer feedback tied to project participation. | R2
17 | Search / Filter | The system should allow users to find tasks or project items using simple search or filtering controls. | R2
18 | Logout | The system shall allow users to securely end their session. | R1

5. Non-Functional Requirements

The concept sketches define the product idea and planned technology stack but do not provide numeric performance, availability, or compliance targets. The following are proposed baseline requirements added by this SRS so the assignment covers performance, security, scalability, usability, and legal/privacy considerations.

5.1 Usability

The interface shall use consistent navigation, labels, and visual status indicators across screens.

A new user should be able to understand the dashboard, task board, and calendar without specialized training.

Task state, due date, priority, and assignee shall be visible without requiring unnecessary navigation.

5.2 Accessibility

Text and controls should support keyboard navigation and readable contrast.

Meaningful images and icons should include accessible text alternatives in the implemented interface.

The responsive layout should remain usable on common laptop, tablet, and phone screen sizes.

5.3 Performance

Under normal student-team use, primary dashboard and task-board actions should return within approximately 3 seconds on a typical broadband connection.

The system should avoid full-page reloads for common updates when the selected implementation supports asynchronous updates.

5.4 Reliability and Availability

The system shall preserve committed task, message, deadline, and membership data if a user refreshes or signs in again.

The system should maintain recoverable backups appropriate to the selected hosting and database platform.

5.5 Security and Privacy

Only authenticated project members shall access private group data.

Passwords shall not be displayed or stored in plain text.

Authorization checks shall prevent users outside a project from viewing its private tasks, messages, files, or activity.

The system should collect only the personal information necessary for account and collaboration functions.

5.6 Scalability

The architecture should support multiple independent student groups and projects without mixing their data.

The system should allow future expansion to more users and projects without redesigning the basic data model.

5.7 Legal / Compliance

The project shall avoid collecting unnecessary sensitive personal information.

Any future use of institutional student records or third-party sign-in services shall follow applicable university policies and the terms of those services.

The prototype shall use fictional or team-approved sample data for demonstrations when possible.

6. Use Case Diagram and Scenarios

The use cases below translate the GroupFlow sketches into user-system interactions. The diagram shows the two working roles used in this SRS and the core collaboration functions.

6.1 Use Case Descriptions

Use Case Number | UC-01
Use Case Name | Registration / Login
Overview | A student creates an account or signs in to GroupFlow.
Actor(s) | Student Member, Team Coordinator
Pre-condition(s) | The application is available. For login, the user already has an account.
Scenario Flow | Main success flow: / 1. User opens GroupFlow. / 2. User enters email and password or selects an approved sign-in option. / 3. System validates the account. / 4. System opens the user dashboard.
Alternate Flows | If credentials are invalid, the system displays an error and keeps the user on the sign-in screen.
Post Condition | The authenticated user can access projects for which they are a member.

Use Case Number | UC-02
Use Case Name | Create / Join Project
Overview | A student creates a GroupFlow workspace or joins an invited project.
Actor(s) | Team Coordinator, Student Member
Pre-condition(s) | User is authenticated.
Scenario Flow | Main success flow: / 1. Coordinator selects Create Project. / 2. System requests project name and basic information. / 3. Coordinator saves the project. / 4. Coordinator invites members. / 5. Invited student accepts and becomes a project member.
Alternate Flows | If an invitation is invalid or expired, the system does not add the user and displays an explanation.
Post Condition | The project appears on each authorized member dashboard.

Use Case Number | UC-03
Use Case Name | Manage Task
Overview | Members create, assign, update, and complete project tasks.
Actor(s) | Student Member, Team Coordinator
Pre-condition(s) | User is authenticated and belongs to the project.
Scenario Flow | Main success flow: / 1. User opens Task Board. / 2. User selects Add Task or an existing task. / 3. User enters or updates description, assignee, due date, priority, and subtasks. / 4. User saves the task. / 5. System updates the board and project progress.
Alternate Flows | If required task information is missing, the system explains the missing field and does not save incomplete required data.
Post Condition | The task information and status are visible to authorized group members.

Use Case Number | UC-04
Use Case Name | Update Kanban Status
Overview | A user moves work between To Do, In Progress, and Done.
Actor(s) | Student Member, Team Coordinator
Pre-condition(s) | A task exists in the selected project.
Scenario Flow | Main success flow: / 1. User opens Task Board. / 2. User selects or drags a task to a new status. / 3. System saves the new status. / 4. System refreshes project progress.
Alternate Flows | If the update cannot be saved, the system retains the prior status and informs the user.
Post Condition | Task status and analytics reflect the saved state.

Use Case Number | UC-05
Use Case Name | View Calendar / Deadlines
Overview | A user views due dates and team meetings.
Actor(s) | Student Member, Team Coordinator
Pre-condition(s) | User belongs to a project containing deadlines or meeting events.
Scenario Flow | Main success flow: / 1. User opens Calendar. / 2. System displays month/week information. / 3. User selects a date. / 4. System displays due tasks and meetings for that date.
Alternate Flows | If no events exist, the system displays the selected date with an empty-state message.
Post Condition | The user can identify upcoming project obligations.

Use Case Number | UC-06
Use Case Name | Group Chat
Overview | Project members communicate in one shared conversation.
Actor(s) | Student Member, Team Coordinator
Pre-condition(s) | User is authenticated and belongs to the project.
Scenario Flow | Main success flow: / 1. User opens Group Chat. / 2. System displays recent project messages. / 3. User types a message and selects Send. / 4. System stores and displays the message for project members.
Alternate Flows | If sending fails, the system keeps the message available for retry and indicates the failure.
Post Condition | The message becomes part of the project conversation history.

Use Case Number | UC-07
Use Case Name | View Progress / Contribution
Overview | A user reviews project completion and member activity.
Actor(s) | Student Member, Team Coordinator
Pre-condition(s) | Project contains task/activity data.
Scenario Flow | Main success flow: / 1. User opens Group Progress. / 2. System calculates overall completion and task-state counts. / 3. System displays member activity summaries.
Alternate Flows | If no activity exists, the system displays zero/empty progress rather than an error.
Post Condition | The user can evaluate project status and documented participation.

Use Case Number | UC-08
Use Case Name | View Member Profile
Overview | A user reviews another member’s basic profile and contribution summary.
Actor(s) | Student Member, Team Coordinator
Pre-condition(s) | Both users belong to the same project.
Scenario Flow | Main success flow: / 1. User selects a member. / 2. System displays name, role, contribution counts, and recent activity.
Alternate Flows | If the selected person is no longer a member, the system limits or removes project-specific information.
Post Condition | The user can see project-relevant participation information for the member.

7. User Interface

The following detailed interface sketches were created for the Group 6 GroupFlow concept. They are the visual basis for the SRS user-interface requirements.

7.1 Login, Dashboard, and Task Board

Login / Sign Up: email, password, Log In, Google sign-up, and account creation link.

Dashboard: task count, due-soon count, group-progress percentage, unread messages, and upcoming deadlines.

Kanban Task Board: To Do, In Progress, and Done columns with Add Task and drag/drop status movement.

7.2 Task Detail and Calendar

Task Detail: description, assignee, due date, priority, and subtask checklist.

Calendar / Deadlines: monthly calendar with selected-date deadline and meeting details.

7.3 Group Chat, Progress Analytics, and Member Profile

Group Chat: chronological project messages and a message-entry field.

Group Progress / Analytics: overall progress percentage, task-completion distribution, and per-member activity counts.

Member Profile: user identity, project role, contribution summary, and last-active information.

7.4 UI Behavior Requirements

Navigation labels shall remain consistent across project screens.

Dashboard summary values shall link to the detailed information they summarize when practical.

Task status shall be visually distinguishable by column and text label, not color alone.

Confirmation or error feedback shall appear after important saves, deletes, invitations, or failed actions.

Responsive layouts shall preserve the same core information hierarchy on smaller screens.

8. System Constraints

Constraint Area | Constraint
Project Scope | The current project is a student software-engineering concept/prototype and must prioritize core collaboration functions within the course schedule.
Technology | Planned technologies are React/Tailwind CSS, Node.js/Express, MongoDB, Vercel for web, and future mobile app-store distribution. These may be revised by the team if implementation constraints require it.
Network | Users need internet access to synchronize shared project data and messages.
Device / Browser | The interface must work in current modern browsers and should support responsive mobile-width use.
Authentication | The concept shows email/password and Google sign-up. Final authentication depends on the selected implementation and available third-party configuration.
Privacy | Project activity and contribution tracking must remain scoped to authorized group members and should avoid unnecessary personal data.
Time / Staffing | The system is developed by a student team; advanced integrations and nonessential features may be deferred to later releases.

8.1 Assumptions and Dependencies

Group members have access to the same online GroupFlow project workspace.

The database and hosting services selected by the team remain available for course development.

Users provide accurate task and deadline information.

Progress and contribution summaries depend on activity recorded inside GroupFlow; the system cannot automatically measure work performed entirely outside the application.

9. Glossary

Term | Definition
GroupFlow | The Group 6 Smart Collaboration Hub application described in this SRS.
Kanban Board | A visual task board organized into workflow columns such as To Do, In Progress, and Done.
Task | A unit of project work assigned to a person or team and optionally associated with due date, priority, and subtasks.
Team Coordinator | A student role used in this SRS for creating/organizing the project workspace and membership.
Student Member | A college student who belongs to a GroupFlow project and collaborates through tasks, deadlines, chat, and progress views.
Activity Log | Recorded project actions used to summarize member participation and support accountability.
Dashboard | The overview screen that summarizes tasks, deadlines, messages, and progress.
Release R1 | Core GroupFlow features required for the first working release.
Release R2 | Secondary features that can follow the stable core workflow.

10. References

[1] Group 6. (2026). GroupFlow Project Proposal & Concept Sketches. Course project artifact.

[2] Group 6. (2026). Group 6 Project Proposal and Team Expectations. Course project document.

[3] CSCE 3444 Software Engineering Sprint 2. (2021). Product Requirements - Student Portal, Team Error By Night. SRS module example/template provided for class use.

Source and Requirement Note

Project concept, team membership, primary end-user problem, core feature ideas, interface sketches, Agile approach, and planned technology stack come from the Group 6 project artifacts. The SRS module example was used as the formatting and organization guide. Where the source concept did not specify measurable non-functional requirements, this document explicitly labels them as proposed baseline requirements rather than presenting them as previously approved facts.

Appendix A. Original GroupFlow Concept Board
