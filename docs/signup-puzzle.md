# Sign-up puzzle (study mode)

GroupFlow has two ways to create an account, chosen by the backend variable `SIGNUP_MODE`:

| `SIGNUP_MODE` | What a visitor does | Needs |
| --- | --- | --- |
| `email` (default) | Cloudflare Turnstile, then a 6-digit code sent by email | Turnstile keys, Resend, `REGISTRATION_CODE_PEPPER` |
| `puzzle` | Slides a jigsaw piece into place (or answers a question), then "Create account" | `CAPTCHA_SECRET_KEY` only |

Puzzle mode was added for the usability study, where no sending domain or Turnstile widget exists. It uses no outside service and no extra package: the pictures are drawn by the server with `node:crypto` and `node:zlib`, and everything is stored in MongoDB.

**Puzzle mode does not confirm that the visitor owns the email address they typed, and it does not prove the visitor is a person.** It slows down simple scripts. Use `email` mode wherever address ownership matters.

## Turning it on

Set two variables on the backend only (a host's environment settings, or `.env` locally):

```
SIGNUP_MODE=puzzle
CAPTCHA_SECRET_KEY=<64 hex characters>
```

Generate the key on your own machine and paste it straight into the host's settings. Do not commit it, log it, or put it in a chat or ticket:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

On macOS, this copies a new key to the clipboard without showing it:

```bash
node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))" | pbcopy
```

- The key must decode to at least 32 bytes (64 hex characters, or 44 base64 characters).
- It signs puzzle tokens and proofs. Changing it invalidates puzzles that are open at that moment and nothing else; accounts and sessions are unaffected.
- It is read only by the server. The static frontend build (`npm run build:web`) contains no key, and Vercel needs no new variable.
- In puzzle mode the server starts, and `GET /api/auth/registration-config` answers, without `TURNSTILE_*`, `RESEND_API_KEY`, `EMAIL_FROM`, or `REGISTRATION_CODE_PEPPER`.
- `EMAIL_ADAPTER=memory` and `EXPOSE_DEV_VERIFICATION_CODE` stay unset on a public host, as before.

If the key is missing or too short, sign-up fails closed: the form shows "Sign-up is not available right now. Please try again later." with no puzzle, the puzzle and register endpoints answer 503, and the reason is written once to the server log and listed in the start-up check. Signing in keeps working.

Optional tuning, with defaults: `CAPTCHA_CHALLENGE_TTL_MS=120000`, `CAPTCHA_PROOF_TTL_MS=300000`, `CAPTCHA_COOKIE_TTL_MS=1200000`, `CAPTCHA_MIN_SOLVE_MS=350`, `CAPTCHA_MAX_ISSUED_PER_IP_PER_HOUR=120`, `CAPTCHA_MAX_QUESTIONS_PER_IP_PER_HOUR=40`, `CAPTCHA_MAX_VERIFY_PER_IP_PER_HOUR=120`, `CAPTCHA_COOKIE_NAME=gf.puzzle`.

## How it works

```
browser                                   server                              MongoDB
GET  /api/captcha/new          ──►  pick random X and Y, draw 2 PNGs   ──►  captcha_challenges {targetX, state: open}
     ◄── token, expiry, canvas size, piece Y, background, piece image
POST /api/captcha/verify {token, x}  ──►  check, then flip open → used  ──►  captcha_proofs {state: open}
     ◄── proof (5 minutes, one use)
POST /api/auth/register {name, email, password, captchaProof}
                               ──►  validate form, flip proof open → used, insert user, create session
     ◄── 201 + HttpOnly session cookie
```

**Generation.** The cut-out's horizontal position, the piece's height on the canvas, the challenge ID and every colour and shape come from the operating system's random source. The browser receives two flattened PNG pictures (the scene with a darkened gap, and the piece), the piece's vertical position, the logical canvas size (300 × 160), an expiry time and a signed token. The horizontal answer exists only in MongoDB. The piece starts at x = 0 and the gap is always fully inside the picture.

**Tokens.** A token is `<version>.<id>.<expiry>.<HMAC-SHA256>` signed with `CAPTCHA_SECRET_KEY`. It carries no answer. A forged or altered token is rejected before the database is read.

**Browser binding.** The first puzzle request sets an anonymous cookie (`gf.puzzle`: HttpOnly, SameSite=Lax, Secure in production, path `/api`, 20 minutes). Only its SHA-256 hash is stored with each challenge and proof. A token or proof presented without the matching cookie is refused, so a proof solved in one browser cannot be spent from another. The cookie identifies nobody and is cleared after a successful sign-up.

**Expiry.** Challenges last two minutes, proofs five. Each has a TTL index on `expiresAt`, and the code also compares the time itself, because MongoDB's TTL sweep runs about once a minute.

**One attempt, one use.** Verification flips the challenge from `open` to `used` in a single `findOneAndUpdate`, so of any number of simultaneous submissions exactly one is checked; the rest get "already used". A wrong answer spends the challenge and the page loads a new one. A malformed request or a wrong-browser request does not spend it. The slider answer is accepted within ±5 logical pixels.

**Registration.** `POST /api/auth/register` requires the proof. The order is: validate name, email and password; check the proof's signature, expiry and browser; apply the existing per-email and per-address sign-up limits; refuse an email that already has an account (without spending the proof, so the visitor can correct the address); hash the password; flip the proof to `used`; insert the user. The unique index on the normalized email is the final guard. A double click or a retry after a lost response is answered as the same sign-up when the email and password match the account that proof created, and never creates a second account. Password hashing, session creation, the request-origin check and the proxy-secret check are the same code paths as before.

**Rate limits.** Issuing puzzles, issuing questions and checking answers are counted per network address in the existing `registration_rate_limits` collection, alongside the existing sign-up limits. See "Known limits" for how this behaves behind a proxy.

**Caching.** Every response is `Cache-Control: no-store`.

## The form

- Canvas with the slider directly underneath. The canvas scales with the page; pointer positions are converted from CSS pixels to the 300-unit logical width using the element's measured size, so the same answer is sent at any screen width or pixel density.
- Mouse, pen and touch use Pointer Events on the picture, or the slider can be dragged. Vertical swipes on the picture still scroll the page.
- Keyboard: Tab to the slider, arrow keys move one unit (Shift+arrow moves ten), Enter or the Check button submits the attempt. Focus is visible on every control.
- Feedback is text in a live region, never colour alone. Success says "Puzzle complete."; a failure says why and loads a new puzzle.
- The Refresh button loads a new puzzle. Refreshing, failing or expiring never clears Name, Email or Password.
- With `prefers-reduced-motion`, the piece is placed without animation.

### The question alternative

"Answer a question instead" replaces the picture with a short arithmetic question issued by the server (for example "What is seven plus eleven? Answer with digits."). It has a visible label, works with a screen reader, and follows the same rules as the picture: two-minute expiry, browser binding, one attempt, the same proof.

**It is much weaker against automation than the picture.** The question is plain text with a small set of possible answers, and a script can read and solve it trivially. It is there so that people who cannot use the picture can still sign up. To limit abuse it has its own, lower hourly limit per address (40 by default). Do not treat a question-solved proof as evidence of a human visitor.

## Movement data

The browser sends a small summary with a slider attempt: the input type, how long the drag took, and at most 60 position samples. The server uses it only as a weak signal:

- It compares the timing with the puzzle's age on the server's own clock.
- It notes unusual speed, a perfectly straight drag, or perfectly even speed as flags.
- **Nobody is refused for a straight or fast drag alone.** The only refusal is an answer that arrives less than `CAPTCHA_MIN_SOLVE_MS` (350 ms) after the puzzle was issued with no believable drag to go with it. Keyboard and question answers are held to the same minimum time.
- The samples are discarded after the check. Only the input type, the flag names and the puzzle's age are stored with the proof, and the proof document expires on its own.

A script that sends plausible movement passes this check. It is not a bot detector.

## Unverified email addresses

Accounts created in puzzle mode are stored with `emailVerified: false` and `signupMethod: "puzzle"`. Accounts created earlier keep whatever was recorded for them.

Audit of features that could depend on address ownership (December 2026):

| Feature | Present? | Effect of an unverified address |
| --- | --- | --- |
| Password reset or account recovery by email | No | None today. **Before adding one, require `emailVerified: true`**, or anyone could register someone else's address and later claim it. |
| Invitations sent to an email address | No (invitations are links and codes) | None |
| Account linking or sign-in with another provider | No | None |
| Email address shown to group members | Yes (member list, profile) | A member could display an address they do not own. Groups are joined by invitation link, so this is visible only to people who shared a group with them. |
| `emailVerified` in `/api/auth/me` | Yes | Reports `false` for these accounts. Nothing in the interface is gated on it. |

Someone can register an address that belongs to another person, which would stop that person registering the same address later. That is acceptable for a short study with invited participants; it is the main reason `email` remains the default mode.

## Known limits

- **Not proof of a human.** A program that reads the picture can find the gap. The puzzle raises the cost of bulk sign-ups; it does not remove the risk.
- **Shared rate-limit address behind a proxy.** When the backend sees every visitor at the same address (the split deploy with `TRUST_PROXY_HOPS=0` does), the per-address limits are shared by everyone: 120 puzzles, 40 questions and 120 checks an hour in total, plus the existing sign-up limit. That is ample for a handful of study participants and too low for a public launch. Set `TRUST_PROXY_HOPS` correctly (see [deploy-prep.md](deploy-prep.md)) before relying on these limits.
- **The picture needs sight and a pointer or keyboard.** The question alternative covers other visitors at the cost described above.
- **One server draws the pictures.** A puzzle takes roughly a tenth of a second of CPU and about 30 KB of response. The issue limit keeps this bounded.

## Checks still to do on a hosted staging site

These cannot be shown on a local machine:

1. With `NODE_ENV=production`, the `gf.puzzle` cookie arrives through the frontend proxy with `Secure`, and is sent back on `/api/captcha/verify` and `/api/auth/register`.
2. The start-up log shows the puzzle line as ready and no missing-key warning; `/api/auth/registration-config` returns `"mode":"puzzle","registrationReady":true`.
3. Sign-up on a real phone (touch drag at the phone's real pixel density) and with a real screen reader on the question alternative.
4. The browser's network log shows requests to the site's own host only.
5. The backend host has not been asked to send any email (provider dashboard shows no new messages).
6. What address the backend sees for visitors, and therefore whether the hourly limits are shared.

## Files

| File | Role |
| --- | --- |
| `server/captcha/image.js` | Draws the scene, the gap and the piece; PNG encoder |
| `server/captcha/service.js` | Tokens, challenges, verification, proofs, movement signal, limits, indexes |
| `server/captcha/routes.js` | `GET /api/captcha/new`, `POST /api/captcha/verify`, the anonymous cookie |
| `server/auth/puzzleRegistration.js` | Account creation from a proof; duplicate and retry handling |
| `server/auth/routes.js` | Mode switch in `registration-config` and `register` |
| `src/puzzleCaptcha.js` | The puzzle component (canvas, slider, question, announcements) |
| `test/captcha.test.mjs` | Tests for all of the above |
