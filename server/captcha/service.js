/**
 * Sign-up puzzle: issue a challenge, check one attempt, hand out a one-use proof.
 *
 * What the browser holds is never enough on its own:
 * - the challenge token is random and signed (HMAC with CAPTCHA_SECRET_KEY);
 *   the answer lives only in MongoDB;
 * - each challenge and each proof is tied to a short-lived anonymous cookie, so
 *   a token copied to another browser is refused;
 * - a challenge allows exactly one attempt and a proof exactly one sign-up,
 *   both taken with a single atomic update so parallel requests cannot share it.
 *
 * This slows casual automated sign-ups. It does not prove a visitor is human:
 * a script that analyses the picture can solve it. See docs/signup-puzzle.md.
 */
import crypto from "node:crypto";
import { config } from "../config.js";
import { bumpRateLimit, clientIp } from "../auth/pendingRegistrations.js";
import { CANVAS, PIECE, createSliderPuzzle } from "./image.js";

export const CAPTCHA_PURPOSE = "register";
export const SLIDER_TOLERANCE = 5;
const CHALLENGES = "captcha_challenges";
const PROOFS = "captcha_proofs";
const HOUR_MS = 60 * 60 * 1000;
const MAX_MOVEMENT_SAMPLES = 64;

/** Shown to visitors whenever the puzzle cannot be offered. Details go to the server log. */
export const UNAVAILABLE_MESSAGE = "Sign-up is not available right now. Please try again later.";

export function captchaError(status, code, message, extra = {}) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  error.fields = { captcha: message };
  Object.assign(error, extra);
  return error;
}

/** Decodes CAPTCHA_SECRET_KEY (hex or base64). Null unless it holds at least 32 bytes. */
export function captchaKeyBytes(raw = config.captchaSecretKey) {
  const value = String(raw ?? "").trim();
  if (!value) return null;
  const bytes = /^[0-9a-f]+$/i.test(value) && value.length % 2 === 0
    ? Buffer.from(value, "hex")
    : /^[A-Za-z0-9+/_-]+=*$/.test(value) ? Buffer.from(value, "base64") : null;
  return bytes && bytes.length >= 32 ? bytes : null;
}

export function captchaConfigured() {
  return config.signupMode === "puzzle" && captchaKeyBytes() !== null;
}

let warnedAboutKey = false;
function requireKey() {
  const key = captchaKeyBytes();
  if (key) return key;
  if (!warnedAboutKey) {
    warnedAboutKey = true;
    console.error(
      "Sign-up puzzle unavailable: CAPTCHA_SECRET_KEY is missing or shorter than 32 bytes. "
      + "Sign-up is closed until it is set. See docs/signup-puzzle.md.",
    );
  }
  throw captchaError(503, "unavailable", UNAVAILABLE_MESSAGE);
}

export async function ensureCaptchaIndexes(db) {
  // MongoDB removes expired rows on its own; every read also checks expiresAt.
  await db.collection(CHALLENGES).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await db.collection(PROOFS).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
}

const hashBrowser = (value) => crypto.createHash("sha256").update(String(value)).digest("hex");
const newId = () => crypto.randomBytes(18).toString("base64url");
export const newBrowserToken = () => crypto.randomBytes(24).toString("base64url");

function sign(key, kind, id, expiresAtMs) {
  return crypto.createHmac("sha256", key)
    .update(`${kind}\n${id}\n${expiresAtMs}\n${CAPTCHA_PURPOSE}`)
    .digest("base64url");
}

function makeToken(key, kind, id, expiresAt) {
  const ms = expiresAt.getTime();
  return `${kind}.${id}.${ms.toString(36)}.${sign(key, kind, id, ms)}`;
}

/** Returns { id, expiresAtMs } for a token this server signed, otherwise null. */
function readToken(key, kind, token) {
  if (typeof token !== "string" || token.length > 200) return null;
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== kind) return null;
  const [, id, expiry, signature] = parts;
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(id) || !/^[0-9a-z]{6,12}$/.test(expiry)) return null;
  const expiresAtMs = Number.parseInt(expiry, 36);
  const expected = Buffer.from(sign(key, kind, id, expiresAtMs));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  return { id, expiresAtMs };
}

async function limit(db, key, max, message) {
  const result = await bumpRateLimit(db, key, max, HOUR_MS);
  if (!result.ok) throw captchaError(429, "rate-limited", message);
}

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

function createQuestion() {
  const a = crypto.randomInt(1, 13);
  const b = crypto.randomInt(1, 13);
  if (crypto.randomInt(0, 2) === 0) {
    return { question: `What is ${NUMBER_WORDS[a]} plus ${NUMBER_WORDS[b]}? Answer with digits.`, answer: a + b };
  }
  const [high, low] = a >= b ? [a, b] : [b, a];
  return { question: `What is ${NUMBER_WORDS[high]} minus ${NUMBER_WORDS[low]}? Answer with digits.`, answer: high - low };
}

/**
 * Issues one challenge for this browser.
 * @param {"slider" | "question"} kind  "question" is the non-visual alternative.
 */
export async function issueChallenge(db, { kind = "slider", browserToken, req, now = new Date() }) {
  const key = requireKey();
  const question = kind === "question";
  await limit(
    db,
    `captcha-issue${question ? "-question" : ""}-ip:${clientIp(req)}`,
    question ? config.captchaMaxQuestionsPerIpPerHour : config.captchaMaxIssuedPerIpPerHour,
    "Too many puzzles were requested from this network. Wait a few minutes and try again.",
  );

  const id = newId();
  const expiresAt = new Date(now.getTime() + config.captchaChallengeTtlMs);
  const base = {
    _id: id,
    purpose: CAPTCHA_PURPOSE,
    browserHash: hashBrowser(browserToken),
    state: "open",
    createdAt: now,
    expiresAt,
  };
  const common = { token: makeToken(key, "c1", id, expiresAt), expiresAt: expiresAt.toISOString() };

  if (question) {
    const made = createQuestion();
    await db.collection(CHALLENGES).insertOne({ ...base, kind: "question", answer: made.answer });
    return { kind: "question", ...common, question: made.question };
  }

  const puzzle = createSliderPuzzle();
  await db.collection(CHALLENGES).insertOne({
    ...base, kind: "slider", targetX: puzzle.targetX, pieceY: puzzle.pieceY,
  });
  return {
    kind: "slider",
    ...common,
    canvas: { width: CANVAS.width, height: CANVAS.height },
    piece: { width: PIECE.width, height: PIECE.height, y: puzzle.pieceY },
    background: puzzle.background,
    pieceImage: puzzle.piece,
  };
}

/**
 * Reduces what the browser reported about the drag to a few labels.
 *
 * Everything here is supplied by the client, so it is weak evidence at best:
 * a script can send any trace it likes, and a trackpad, a touch screen, the
 * keyboard, or assistive technology legitimately produce a straight, even
 * movement or no trace at all. No label refuses an attempt on its own, and the
 * raw samples are never stored.
 */
export function assessMovement({ ageMs, movement }) {
  const flags = [];
  const input = ["pointer", "touch", "pen", "keyboard", "question"].includes(movement?.input)
    ? movement.input : "unknown";
  const samples = Array.isArray(movement?.samples) ? movement.samples : [];
  const duration = Number.isFinite(movement?.durationMs) ? movement.durationMs : null;

  if (ageMs < 700) flags.push("fast");
  // The browser cannot have spent longer on the puzzle than the puzzle has existed.
  if (duration !== null && duration > ageMs + 2000) flags.push("duration-exceeds-age");
  const pointerLike = input === "pointer" || input === "touch" || input === "pen";
  if (pointerLike && samples.length < 3) flags.push("no-trace");
  if (pointerLike && samples.length >= 5) {
    if (samples.every((s) => s[2] === samples[0][2])) flags.push("straight");
    const speeds = [];
    for (let i = 1; i < samples.length; i += 1) {
      const dt = samples[i][0] - samples[i - 1][0];
      if (dt > 0) speeds.push((samples[i][1] - samples[i - 1][1]) / dt);
    }
    if (speeds.length >= 4 && speeds.every((v) => Math.abs(v - speeds[0]) < 1e-6)) flags.push("even-speed");
  }

  // Refused only when two things hold together: the server's own clock says
  // the answer arrived sooner than a page can be loaded and read
  // (CAPTCHA_MIN_SOLVE_MS), and there is no believable drag to go with it.
  // A straight or even movement on its own never refuses anyone.
  const believableDrag = pointerLike && !flags.includes("no-trace")
    && !flags.includes("straight") && !flags.includes("even-speed");
  const refuse = ageMs < config.captchaMinSolveMs && !believableDrag;
  return { input, flags, refuse };
}

function validMovement(movement) {
  if (movement === undefined || movement === null) return true;
  if (typeof movement !== "object" || Array.isArray(movement)) return false;
  if (movement.durationMs !== undefined && !(Number.isFinite(movement.durationMs) && movement.durationMs >= 0)) return false;
  if (movement.input !== undefined && typeof movement.input !== "string") return false;
  if (movement.samples === undefined) return true;
  return Array.isArray(movement.samples)
    && movement.samples.length <= MAX_MOVEMENT_SAMPLES
    && movement.samples.every((s) => Array.isArray(s) && s.length === 3 && s.every(Number.isFinite));
}

/**
 * Checks one attempt. The challenge is spent whether or not the answer is right.
 * @returns {{ proof: string, proofExpiresAt: string, kind: string, x?: number }}
 */
export async function verifyChallenge(db, {
  token, x, answer, movement, browserToken, req, now = new Date(),
}) {
  const key = requireKey();
  await limit(
    db,
    `captcha-verify-ip:${clientIp(req)}`,
    config.captchaMaxVerifyPerIpPerHour,
    "Too many puzzle attempts from this network. Wait a few minutes and try again.",
  );

  const parsed = readToken(key, "c1", token);
  if (!parsed) throw captchaError(400, "invalid", "That puzzle could not be checked. Here is a new one.");
  if (parsed.expiresAtMs <= now.getTime()) throw captchaError(410, "expired", "That puzzle expired. Here is a new one.");
  if (!browserToken) throw captchaError(400, "browser", "That puzzle belongs to a different browser session. Here is a new one.");
  if (!validMovement(movement)) throw captchaError(400, "malformed", "That puzzle attempt was not understood. Here is a new one.");

  const peek = await db.collection(CHALLENGES).findOne({ _id: parsed.id }, { projection: { kind: 1 } });
  const kind = peek?.kind ?? "slider";
  const maxX = CANVAS.width - PIECE.width;
  if (kind === "slider" && !(typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= maxX)) {
    throw captchaError(400, "malformed", "That puzzle attempt was not understood. Here is a new one.");
  }
  if (kind === "question" && !/^-?\d{1,4}$/.test(String(answer ?? "").trim())) {
    throw captchaError(400, "malformed", "Enter the answer as a number. Here is a new question.");
  }

  // One attempt per challenge: only the request that flips "open" may go on.
  const taken = await db.collection(CHALLENGES).findOneAndUpdate(
    {
      _id: parsed.id,
      state: "open",
      purpose: CAPTCHA_PURPOSE,
      browserHash: hashBrowser(browserToken),
      expiresAt: { $gt: now },
    },
    { $set: { state: "used", usedAt: now } },
    { returnDocument: "before" },
  );
  const challenge = taken?.value ?? taken;
  if (!challenge?._id) {
    const current = await db.collection(CHALLENGES).findOne({ _id: parsed.id });
    if (!current || current.expiresAt <= now) throw captchaError(410, "expired", "That puzzle expired. Here is a new one.");
    if (current.browserHash !== hashBrowser(browserToken)) {
      throw captchaError(400, "browser", "That puzzle belongs to a different browser session. Here is a new one.");
    }
    throw captchaError(409, "used", "That puzzle was already used. Here is a new one.");
  }

  const ageMs = now.getTime() - challenge.createdAt.getTime();
  const signal = assessMovement({
    ageMs,
    movement: kind === "question" ? { ...(movement ?? {}), input: "question" } : movement,
  });

  if (kind === "slider" && Math.abs(x - challenge.targetX) > SLIDER_TOLERANCE) {
    throw captchaError(400, "wrong", "The piece was not in the matching space. Here is a new puzzle.");
  }
  if (kind === "question" && Number.parseInt(String(answer).trim(), 10) !== challenge.answer) {
    throw captchaError(400, "wrong", "That answer was not right. Here is a new question.");
  }
  if (signal.refuse) {
    throw captchaError(400, "too-fast", kind === "question"
      ? "That was quicker than we could check. Please try the new question."
      : "That was quicker than we could check. Please try the new puzzle.");
  }

  const proofId = newId();
  const proofExpiresAt = new Date(now.getTime() + config.captchaProofTtlMs);
  await db.collection(PROOFS).insertOne({
    _id: proofId,
    purpose: CAPTCHA_PURPOSE,
    browserHash: challenge.browserHash,
    state: "open",
    kind,
    // Labels only, for diagnosing false refusals. No coordinates or traces.
    signal: { input: signal.input, flags: signal.flags, ageMs },
    createdAt: now,
    expiresAt: proofExpiresAt,
  });
  return {
    kind,
    proof: makeToken(key, "p1", proofId, proofExpiresAt),
    proofExpiresAt: proofExpiresAt.toISOString(),
    ...(kind === "slider" ? { x: challenge.targetX } : {}),
  };
}

const PROOF_MISSING = "Complete the puzzle before creating your account.";
const PROOF_STALE = "The puzzle check expired or was already used. Please complete the new puzzle.";

/** Looks a proof up without spending it. Throws unless this browser may use it. */
export async function inspectProof(db, { token, browserToken, now = new Date() }) {
  const key = requireKey();
  if (!token) throw captchaError(400, "missing", PROOF_MISSING);
  const parsed = readToken(key, "p1", token);
  if (!parsed || !browserToken || parsed.expiresAtMs <= now.getTime()) throw captchaError(400, "stale", PROOF_STALE);
  const proof = await db.collection(PROOFS).findOne({ _id: parsed.id });
  if (!proof || proof.expiresAt <= now || proof.purpose !== CAPTCHA_PURPOSE
    || proof.browserHash !== hashBrowser(browserToken)) {
    throw captchaError(400, "stale", PROOF_STALE);
  }
  return proof;
}

/** Spends a proof. Exactly one caller gets true for any proof. */
export async function consumeProof(db, proof, { emailNormalized, now = new Date() }) {
  const result = await db.collection(PROOFS).updateOne(
    { _id: proof._id, state: "open", expiresAt: { $gt: now } },
    { $set: { state: "used", usedAt: now, usedFor: emailNormalized } },
  );
  return result.modifiedCount === 1;
}

export function staleProofError() {
  return captchaError(400, "stale", PROOF_STALE);
}
