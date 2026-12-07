# Public landing page

The public page is served at `/` and `/#/home`. Existing hash routes, including `/#/login`, `/#/register`, and `/#/dashboard`, continue to use the existing application shell. The page itself needs no backend or database change.

It was designed in a separate, older checkout and ported into this branch on 2026-12-05: the landing markup in `index.html` and the three `src/landing*` files were taken unchanged; everything else in this branch (server, application modules, tests) was kept as it was and not replaced by the older copies.

## How it connects to the app

| From the landing page | Goes to |
| --- | --- |
| "Get started", "Find your team's flow", "Get started with GroupFlow" | `#/register` (Turnstile, then email verification; or the slider puzzle when `SIGNUP_MODE=puzzle`) |
| "Log in", "Open your workspace" | `#/login`; a visitor who is already signed in is sent on to their dashboard or groups by the existing routing |
| GroupFlow logo | `#/home` |

| From the app | Goes to |
| --- | --- |
| "Home" in the top bar (label for assistive technology: "GroupFlow home page") | `#/home`, the landing page |
| "Home" in the phone tab bar, "GroupFlow" in the top bar | `#/dashboard`, as before |

- An invite link opened while signed out is remembered through the landing page: invite link → "Log in" or "Get started" → verify → the join page for that group.
- A signed-in visitor who opens the bare address sees the landing page and reaches the workspace with one click. This is the landing design's behavior and was kept.
- While the landing page is shown the workspace is hidden from keyboard and assistive technology, chat and unread polling are stopped, open dialogs are closed, and no further API requests are made (the one session check at page load aside). Returning to an app view restarts one unread poll.
- If the server cannot be reached when the session is checked, app routes show "GroupFlow can't reach its server" with a retry button instead of a sign-in form or raw error text. The landing page still loads.

## Run

From the repository root, follow the existing README to configure `.env` and MongoDB, then:

```sh
npm install
npm start
```

Open `http://localhost:3000/`. For live server reloads, use `npm run dev` instead. The public page renders without a working database; account and workspace operations still need MongoDB.

`npm run build:web` writes the files a frontend host serves to `dist/`, and `npm run preview:web` serves them with `/api` forwarded to a running backend (see the repository README and the [deployment runbook](deployment-runbook.md)).

## Implementation

- `index.html`: static, semantic landing content, illustrative product preview, and existing app shell. All examples are labeled; they never read or write account data. CTAs use the existing login and registration hash routes.
- `src/landing.css`: scoped public styles, optical glass navigation, system typography, indigo brand color, responsive layouts, and reduced-motion alternatives. The app's signed-out grid alignment and heading color are explicitly isolated.
- `src/landing.js`: route mount/unmount, one animation scheduler, pointer depth, reversible task-assembly story, and local task/chat/calendar demonstrations. Completing the example task updates its example progress ring. Event listeners, observers, frames, and GPU resources are released on exit.
- `src/landing-shader.js`: original WebGL2 noise/blending shader, one full-screen triangle, low-power context, capped pixel ratio, and resource cleanup. The scheduler limits ambient drawing to approximately 30 fps. DOM scroll updates use animation frames. The ambient field pauses offscreen and when hidden; unsupported WebGL, small screens, and reduced motion use CSS gradients. Context loss falls back to CSS and restoration reinitializes the surface.
- `src/app.js`: recognizes the public route, suspends workspace polling and closes dialogs there, and resumes unread polling when returning to an app view. It no longer rewrites an empty address to `#/dashboard` at start-up. Existing auth/session/API logic is otherwise preserved.

The dimensional preview is a composed illustration of implemented product concepts, not an exact screenshot or live dashboard. Activity records actions, not effort or work quality. No external integrations, testimonials, or live usage metrics are claimed.

## Design and dependencies

“Flow, Not Scroll”: an inviting light hero, a dark organizing story, hands-on feature examples, a quiet editorial moment, and a final invitation. Existing indigo identity and system fonts are retained. The main signature is scattered task cards settling into a shared plan with owners, conversation, and completion.

Installed UIUXPRO and Scrollcraft guidance informed the design. The supplied Liquid Glass source was inspected: it captures the document using html2canvas and creates per-component rendering resources. This page uses original CSS optical glass with opaque fallback instead. ShaderGradient's visual principles informed the original shader; its React package is not imported. REA is not needed to inspect this fully available source repository. No library code, external fonts, build system, bundler, or new application dependency was added.

## Checks

```sh
npm run check
npm run test:safety
npm test
```

`npm test` requires `MONGODB_URI_TEST` pointing to a separate database whose name ends in `_test`. Never use application data for this command. Static asset tests include all landing modules.

Manual browser checklist:

1. Load `/` and `/#/home`; exercise both auth CTAs.
2. Scroll the dark story forward and backward. Pinning requires at least 901px width and 900px height; shorter/mobile viewports and reduced motion use a static vertical story so content remains accessible.
3. Advance the example task twice; verify 100% example progress, then reset. Test the chat and date controls.
4. Register a disposable account, create a group, visit app views, return Home, then reopen the workspace. Check unread polling resumes.
5. Check 320, 390, 768, 1024, and 1440px widths, keyboard focus, reduced motion, and WebGL fallback.
6. Verify no animation frames continue while away from the landing page, and no shader draws occur with the hero offscreen or tab hidden.

Chrome automation, screenshots, and results for the original design work were saved outside the repository in that workspace's `landing-evidence/` directory; they describe the older checkout, not this branch. The checks run on this branch after the port are in [acceptance-results.md](acceptance-results.md) (2026-12-05, local only). That tooling is not an application dependency. Automated accessibility checks do not establish complete WCAG compliance; real-device Safari, real mobile GPU performance, screen-reader testing, and production Core Web Vitals require follow-up.
