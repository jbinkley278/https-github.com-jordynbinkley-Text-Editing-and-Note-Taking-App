import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import zlib from "node:zlib";
import { config, withServer } from "./helpers.mjs";

const {
  SLIDER_TOLERANCE, assessMovement, captchaKeyBytes, verifyChallenge,
} = await import("../server/captcha/service.js");
const { CANVAS, PIECE, TARGET_RANGE, createSliderPuzzle, insidePiece } = await import("../server/captcha/image.js");
const { setTurnstileVerifyForTests } = await import("../server/auth/turnstile.js");
const { checkProductionConfig } = await import("../server/productionChecks.js");

const TEST_KEY = crypto.randomBytes(32).toString("hex");
const uniqueEmail = () => `puzzle_${Date.now()}_${Math.random().toString(16).slice(2)}@example.com`;
const idOf = (token) => token.split(".")[1];

/** Runs a test with the server in puzzle sign-up mode, then restores the settings. */
async function puzzleMode(run, overrides = {}) {
  const names = [
    "signupMode", "captchaSecretKey", "captchaMinSolveMs", "turnstileSiteKey", "turnstileSecretKey",
    "registrationCodePepper", "resendApiKey", "emailFrom", "captchaMaxIssuedPerIpPerHour",
    "captchaMaxQuestionsPerIpPerHour", "captchaMaxVerifyPerIpPerHour", "registrationMaxStartsPerIpPerHour",
  ];
  const saved = Object.fromEntries(names.map((name) => [name, config[name]]));
  Object.assign(config, {
    signupMode: "puzzle",
    captchaSecretKey: TEST_KEY,
    captchaMinSolveMs: 0,
    // Nothing from the email flow is configured in study mode.
    turnstileSiteKey: "",
    turnstileSecretKey: "",
    registrationCodePepper: "",
    resendApiKey: "",
    emailFrom: "",
    ...overrides,
  });
  try {
    await withServer(async (context) => {
      const { request, db, cookieJar } = context;
      const issue = async (jar, kind = "slider") => request(
        `/api/captcha/new${kind === "question" ? "?kind=question" : ""}`, { jar },
      );
      const stored = (token) => db.collection("captcha_challenges").findOne({ _id: idOf(token) });
      const verify = (jar, body) => request("/api/captcha/verify", { method: "POST", body, jar });
      /** Solves a fresh puzzle the way a visitor would, reading the answer from the test database. */
      const solve = async (jar) => {
        const issued = await issue(jar);
        assert.equal(issued.status, 200, issued.data.error);
        const doc = await stored(issued.data.token);
        const checked = await verify(jar, { token: issued.data.token, x: doc.targetX });
        assert.equal(checked.status, 200, checked.data.error);
        return checked.data.proof;
      };
      const signUp = (jar, proof, fields = {}, headers = {}) => request("/api/auth/register", {
        method: "POST",
        jar,
        headers,
        body: { name: "Puzzle Person", email: uniqueEmail(), password: "password123", captchaProof: proof, ...fields },
      });
      await run({ ...context, issue, stored, verify, solve, signUp, newJar: cookieJar });
    });
  } finally {
    Object.assign(config, saved);
  }
}

function pngInfo(dataUrl) {
  const bytes = Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ""), "base64");
  assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const channels = bytes[25] === 6 ? 4 : 3;
  const idatLength = bytes.readUInt32BE(33);
  const raw = zlib.inflateSync(bytes.subarray(41, 41 + idatLength));
  assert.equal(raw.length, (width * channels + 1) * height, "PNG pixel data has the declared size");
  return { width, height, channels, bytes: bytes.length };
}

test("puzzle pictures are valid PNGs and the whole puzzle stays inside the picture", () => {
  for (let i = 0; i < 25; i += 1) {
    const puzzle = createSliderPuzzle();
    assert.ok(puzzle.targetX >= TARGET_RANGE.minX && puzzle.targetX + PIECE.width <= CANVAS.width);
    assert.ok(puzzle.pieceY >= 0 && puzzle.pieceY + PIECE.height <= CANVAS.height);
    if (i > 2) continue;
    const background = pngInfo(puzzle.background);
    const piece = pngInfo(puzzle.piece);
    assert.deepEqual([background.width / CANVAS.width, background.height / CANVAS.height], [2, 2]);
    assert.deepEqual([piece.width / PIECE.width, piece.height / PIECE.height, piece.channels], [2, 2, 4]);
    assert.ok(background.bytes < 200_000, `background is ${background.bytes} bytes`);
  }
  assert.equal(insidePiece(20, 30), true);
  assert.equal(insidePiece(53, 2), false);
});

test("CAPTCHA_SECRET_KEY must hold at least 32 bytes", () => {
  assert.equal(captchaKeyBytes(""), null);
  assert.equal(captchaKeyBytes("short"), null);
  assert.equal(captchaKeyBytes("ab".repeat(31)), null);
  assert.equal(captchaKeyBytes("ab".repeat(32)).length, 32);
  assert.equal(captchaKeyBytes(crypto.randomBytes(32).toString("base64")).length, 32);
  assert.equal(captchaKeyBytes("not a key at all, with spaces!!!!!!!!!!!!!!!!!!!"), null);
});

test("registration-config works in puzzle mode without Turnstile, Resend, or a code pepper", async () => {
  await puzzleMode(async ({ request }) => {
    const result = await request("/api/auth/registration-config");
    assert.equal(result.status, 200);
    assert.equal(result.data.mode, "puzzle");
    assert.equal(result.data.registrationReady, true);
    assert.equal(result.data.turnstileSiteKey, null);
    assert.equal(result.data.emailVerification, false);
    assert.doesNotMatch(JSON.stringify(result.data), new RegExp(TEST_KEY));
  });
});

test("a missing or short key closes sign-up with a short message and no configuration details", async () => {
  for (const key of ["", "abcd1234"]) {
    await puzzleMode(async ({ request, issue, jar }) => {
      const cfg = await request("/api/auth/registration-config");
      assert.equal(cfg.data.registrationReady, false);
      assert.equal(cfg.data.registrationError, "Sign-up is not available right now. Please try again later.");
      const issued = await issue(jar);
      assert.equal(issued.status, 503);
      assert.doesNotMatch(JSON.stringify(issued.data), /CAPTCHA_SECRET_KEY|secret|bytes/i);
      const signup = await request("/api/auth/register", {
        method: "POST", body: { name: "A", email: uniqueEmail(), password: "password123", captchaProof: "p1.x.y.z" },
      });
      assert.equal(signup.status, 503);
      assert.equal(jar.hasSession(), false);
    }, { captchaSecretKey: key });
  }
});

test("the puzzle endpoints do not exist in the email sign-up mode", async () => {
  await withServer(async ({ request }) => {
    assert.equal(config.signupMode, "email");
    assert.equal((await request("/api/captcha/new")).status, 404);
    assert.equal((await request("/api/captcha/verify", { method: "POST", body: {} })).status, 404);
    assert.equal((await request("/api/auth/registration-config")).data.mode, "email");
  });
});

test("a new puzzle gives pictures and a token but never the answer", async () => {
  await puzzleMode(async ({ issue, stored, jar }) => {
    const issued = await issue(jar);
    assert.equal(issued.status, 200);
    assert.match(issued.response.headers.get("cache-control"), /no-store/);
    const cookie = issued.response.headers.getSetCookie().find((c) => c.startsWith(`${config.captchaCookieName}=`));
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Lax/i);
    assert.match(cookie, /Path=\/api/i);

    const { data } = issued;
    assert.deepEqual(data.canvas, { width: 300, height: 160 });
    assert.equal(data.piece.width, PIECE.width);
    assert.equal(pngInfo(data.background).width, 600);
    assert.equal(pngInfo(data.pieceImage).channels, 4);
    assert.deepEqual(Object.keys(data).sort(), ["background", "canvas", "expiresAt", "kind", "piece", "pieceImage", "token"]);
    assert.deepEqual(Object.keys(data.piece).sort(), ["height", "width", "y"]);

    const doc = await stored(data.token);
    assert.equal(doc.state, "open");
    assert.equal(doc.purpose, "register");
    assert.equal(doc.pieceY, data.piece.y);
    // The answer is not in the token or anywhere else in the response.
    assert.equal(JSON.stringify({ ...data, background: "", pieceImage: "" }).includes(`${doc.targetX}`), false);
    const lifetime = Date.parse(data.expiresAt) - Date.now();
    assert.ok(lifetime > 110_000 && lifetime <= 120_000, `expires in ${lifetime} ms`);
    assert.equal(doc.expiresAt.toISOString(), data.expiresAt);
  });
});

test("a piece left in the wrong place fails and spends the puzzle", async () => {
  await puzzleMode(async ({ issue, stored, verify, jar }) => {
    const { data } = await issue(jar);
    const doc = await stored(data.token);
    const wrongX = doc.targetX > 150 ? doc.targetX - 40 : doc.targetX + 40;
    const wrong = await verify(jar, { token: data.token, x: wrongX });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.data.code, "wrong");
    assert.equal(wrong.data.proof, undefined);
    // No second try on the same puzzle, even with the right answer.
    const again = await verify(jar, { token: data.token, x: doc.targetX });
    assert.equal(again.status, 409);
    assert.equal(again.data.code, "used");
  });
});

test("placement is accepted within five logical pixels and refused beyond", async () => {
  await puzzleMode(async ({ issue, stored, verify, jar }) => {
    assert.equal(SLIDER_TOLERANCE, 5);
    for (const [offset, expected] of [[-5, 200], [5, 200], [4.6, 200], [0, 200], [-6, 400], [6, 400], [5.2, 400]]) {
      const { data } = await issue(jar);
      const doc = await stored(data.token);
      const result = await verify(jar, { token: data.token, x: doc.targetX + offset });
      assert.equal(result.status, expected, `offset ${offset}`);
    }
  });
});

test("malformed attempts are refused without spending the puzzle", async () => {
  await puzzleMode(async ({ issue, stored, verify, jar }) => {
    const { data } = await issue(jar);
    const doc = await stored(data.token);
    const maxX = CANVAS.width - PIECE.width;
    const bad = [
      { token: data.token },
      { token: data.token, x: "120" },
      { token: data.token, x: null },
      { token: data.token, x: -1 },
      { token: data.token, x: maxX + 1 },
      { token: data.token, x: 1e400 },
      { token: data.token, x: doc.targetX, movement: "fast" },
      { token: data.token, x: doc.targetX, movement: { samples: Array.from({ length: 65 }, () => [0, 0, 0]) } },
      { token: data.token, x: doc.targetX, movement: { samples: [[0, "a", 0]] } },
      { token: data.token, x: doc.targetX, movement: { durationMs: -5 } },
    ];
    for (const body of bad) {
      const result = await verify(jar, body);
      assert.equal(result.status, 400, JSON.stringify(body).slice(0, 80));
      assert.equal(result.data.code, "malformed");
    }
    for (const token of [undefined, "", 42, "c1.only.three", `${data.token}x`, data.token.replace(/^c1/, "p1"), "x".repeat(500)]) {
      const result = await verify(jar, { token, x: doc.targetX });
      assert.equal(result.status, 400);
      assert.equal(result.data.code, "invalid");
    }
    assert.equal((await stored(data.token)).state, "open");
    assert.equal((await verify(jar, { token: data.token, x: doc.targetX })).status, 200);
  });
});

test("an expired puzzle is refused by the stored expiry and by the signed expiry", async () => {
  await puzzleMode(async ({ issue, stored, verify, jar, db }) => {
    const first = (await issue(jar)).data;
    const doc = await stored(first.token);
    await db.collection("captcha_challenges").updateOne({ _id: doc._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const late = await verify(jar, { token: first.token, x: doc.targetX });
    assert.equal(late.status, 410);
    assert.equal(late.data.code, "expired");

    const second = (await issue(jar)).data;
    const secondDoc = await stored(second.token);
    await assert.rejects(
      verifyChallenge(db, {
        token: second.token, x: secondDoc.targetX, browserToken: "any", req: { ip: "203.0.113.9" },
        now: new Date(Date.now() + config.captchaChallengeTtlMs + 1000),
      }),
      (error) => error.status === 410 && error.code === "expired",
    );
    assert.equal((await stored(second.token)).state, "open");
  });
});

test("a solved puzzle cannot be replayed, and parallel attempts produce one proof", async () => {
  await puzzleMode(async ({ issue, stored, verify, jar, db }) => {
    const once = (await issue(jar)).data;
    const onceDoc = await stored(once.token);
    assert.equal((await verify(jar, { token: once.token, x: onceDoc.targetX })).status, 200);
    const replay = await verify(jar, { token: once.token, x: onceDoc.targetX });
    assert.equal(replay.status, 409);
    assert.equal(replay.data.code, "used");

    await db.collection("captcha_proofs").deleteMany({});
    const { data } = await issue(jar);
    const doc = await stored(data.token);
    const results = await Promise.all(
      Array.from({ length: 12 }, () => verify(jar, { token: data.token, x: doc.targetX })),
    );
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    assert.equal(results.filter((r) => r.status === 409).length, 11);
    assert.equal(await db.collection("captcha_proofs").countDocuments({}), 1);
  });
});

test("a puzzle belongs to the browser that asked for it", async () => {
  await puzzleMode(async ({ issue, stored, verify, jar, newJar }) => {
    const { data } = await issue(jar);
    const doc = await stored(data.token);
    const other = newJar();
    await issue(other); // gives the other browser its own cookie
    const stolen = await verify(other, { token: data.token, x: doc.targetX });
    assert.equal(stolen.status, 400);
    assert.equal(stolen.data.code, "browser");
    const noCookie = await verify(newJar(), { token: data.token, x: doc.targetX });
    assert.equal(noCookie.data.code, "browser");
    // The owner is not locked out by someone else's failed attempt.
    assert.equal((await verify(jar, { token: data.token, x: doc.targetX })).status, 200);
  });
});

test("sign-up with a proof creates an unverified account, a session, and sends nothing", async () => {
  await puzzleMode(async ({ solve, signUp, request, jar, db, emailAdapter }) => {
    let turnstileCalls = 0;
    setTurnstileVerifyForTests(async () => { turnstileCalls += 1; return { ok: true }; });
    const email = uniqueEmail();
    const proof = await solve(jar);
    const created = await signUp(jar, proof, { name: "  Study Friend ", email: `  ${email.toUpperCase()} ` });
    assert.equal(created.status, 201, created.data.error);
    assert.equal(created.data.user.email, email);
    assert.equal(created.data.user.name, "Study Friend");
    assert.equal(created.data.user.emailVerified, false);
    assert.equal(created.data.user.passwordHash, undefined);
    assert.equal(jar.hasSession(), true);
    const sessionCookie = created.response.headers.getSetCookie().find((c) => c.startsWith(`${config.sessionCookieName}=`));
    assert.match(sessionCookie, /HttpOnly/i);

    const user = await db.collection("users").findOne({ emailNormalized: email });
    assert.equal(user.emailVerified, false);
    assert.equal(user.signupMethod, "puzzle");
    assert.notEqual(user.passwordHash, "password123");
    assert.match(user.passwordHash, /^\$2[aby]\$/);

    // The anonymous puzzle cookie is dropped once the account exists.
    assert.equal(jar.header().includes(`${config.captchaCookieName}=`), false);
    assert.equal(emailAdapter.sent.length, 0);
    assert.equal(turnstileCalls, 0);
    assert.equal(await db.collection("pending_registrations").countDocuments({}), 0);

    assert.equal((await request("/api/auth/me")).data.user.emailVerified, false);
    assert.equal((await request("/api/auth/logout", { method: "POST", body: {} })).status, 200);
    assert.equal(jar.hasSession(), false);
    assert.equal((await request("/api/auth/me")).status, 401);
    const login = await request("/api/auth/login", { method: "POST", body: { email, password: "password123" } });
    assert.equal(login.status, 200);
    assert.equal(jar.hasSession(), true);
  });
});

test("sign-up without a proof, or with a made-up one, creates nothing", async () => {
  await puzzleMode(async ({ signUp, jar, db, issue }) => {
    await issue(jar);
    for (const proof of [undefined, "", "p1.aaaaaaaaaaaaaaaaaaaaaaaa.zzzzzzzz.signature", 12345]) {
      const result = await signUp(jar, proof);
      assert.equal(result.status, 400);
      assert.ok(result.data.fields.captcha);
    }
    // A challenge token is not a proof.
    const { data } = await issue(jar);
    assert.equal((await signUp(jar, data.token)).status, 400);
    assert.equal(await db.collection("users").countDocuments({}), 0);
    assert.equal(jar.hasSession(), false);
  });
});

test("a proof is good for one account only", async () => {
  await puzzleMode(async ({ solve, signUp, jar, db }) => {
    const proof = await solve(jar);
    assert.equal((await signUp(jar, proof)).status, 201);
    const second = await signUp(jar, proof);
    assert.equal(second.status, 400);
    assert.equal(second.data.code, "stale");
    assert.equal(await db.collection("users").countDocuments({}), 1);
  });
});

test("a proof cannot be used from another browser", async () => {
  await puzzleMode(async ({ solve, signUp, issue, jar, newJar, db }) => {
    const proof = await solve(jar);
    const other = newJar();
    await issue(other);
    assert.equal((await signUp(other, proof)).status, 400);
    assert.equal((await signUp(newJar(), proof)).status, 400);
    assert.equal(await db.collection("users").countDocuments({}), 0);
    assert.equal((await signUp(jar, proof)).status, 201);
  });
});

test("an expired proof is refused", async () => {
  await puzzleMode(async ({ solve, signUp, jar, db }) => {
    const proof = await solve(jar);
    await db.collection("captcha_proofs").updateOne({ _id: idOf(proof) }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const result = await signUp(jar, proof);
    assert.equal(result.status, 400);
    assert.equal(result.data.code, "stale");
    assert.equal(await db.collection("users").countDocuments({}), 0);
  });
});

test("form problems and a taken email leave the proof usable; the email stays unique", async () => {
  await puzzleMode(async ({ solve, signUp, jar, newJar, db }) => {
    const email = uniqueEmail();
    assert.equal((await signUp(newJar(), await solve(newJar()), { email })).status, 400); // proof from another jar
    const firstJar = newJar();
    assert.equal((await signUp(firstJar, await solve(firstJar), { email })).status, 201);

    const proof = await solve(jar);
    const short = await signUp(jar, proof, { password: "short" });
    assert.equal(short.status, 400);
    assert.ok(short.data.fields.password);

    const taken = await signUp(jar, proof, { email: ` ${email.toUpperCase()}` });
    assert.equal(taken.status, 409);
    assert.ok(taken.data.fields.email);
    assert.equal(taken.data.fields.captcha, undefined);
    assert.equal(jar.hasSession(), false);
    assert.equal(await db.collection("users").countDocuments({ emailNormalized: email }), 1);

    // Same proof, corrected address: no need to do the puzzle again.
    assert.equal((await signUp(jar, proof)).status, 201);
    assert.equal(await db.collection("users").countDocuments({}), 2);
  });
});

test("a double click or a retry signs in to the one account instead of making another", async () => {
  await puzzleMode(async ({ solve, signUp, jar, newJar, db, issue }) => {
    const email = uniqueEmail();
    const proof = await solve(jar);
    // What the browser would send again if the first answer never arrived.
    const Cookie = jar.header();
    const [a, b] = await Promise.all([signUp(jar, proof, { email }), signUp(jar, proof, { email })]);
    assert.deepEqual([a.status, b.status].sort(), [200, 201]);
    assert.equal(a.data.user.id, b.data.user.id);
    assert.equal(await db.collection("users").countDocuments({}), 1);

    const retryJar = newJar();
    const retry = await signUp(retryJar, proof, { email }, { Cookie });
    assert.equal(retry.status, 200);
    assert.equal(retry.data.user.id, a.data.user.id);
    assert.equal(retryJar.hasSession(), true);

    // The repeat needs the same password and the same browser.
    assert.equal((await signUp(newJar(), proof, { email, password: "different-password" }, { Cookie })).status, 400);
    const other = newJar();
    await issue(other);
    assert.equal((await signUp(other, proof, { email })).status, 400);
    assert.equal(await db.collection("users").countDocuments({}), 1);
  });
});

test("two browsers racing for one email end with one account", async () => {
  await puzzleMode(async ({ solve, signUp, jar, newJar, db }) => {
    const email = uniqueEmail();
    const second = newJar();
    const [proofA, proofB] = [await solve(jar), await solve(second)];
    const results = await Promise.all([signUp(jar, proofA, { email }), signUp(second, proofB, { email })]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    assert.equal(await db.collection("users").countDocuments({ emailNormalized: email }), 1);
  });
});

test("the question alternative follows the same one-attempt, one-browser, one-use rules", async () => {
  await puzzleMode(async ({ issue, stored, verify, signUp, jar, newJar }) => {
    const first = await issue(jar, "question");
    assert.equal(first.status, 200);
    assert.deepEqual(Object.keys(first.data).sort(), ["expiresAt", "kind", "question", "token"]);
    assert.match(first.data.question, /^What is \w+ (plus|minus) \w+\? Answer with digits\.$/);
    const doc = await stored(first.data.token);
    assert.equal(doc.kind, "question");
    assert.ok(Number.isInteger(doc.answer) && doc.answer >= 0);

    for (const answer of ["abc", "", "1e3", "12345", { $gt: 0 }]) {
      assert.equal((await verify(jar, { token: first.data.token, answer })).data.code, "malformed");
    }
    const other = newJar();
    await issue(other);
    assert.equal((await verify(other, { token: first.data.token, answer: String(doc.answer) })).data.code, "browser");

    const wrong = await verify(jar, { token: first.data.token, answer: String(doc.answer + 1) });
    assert.equal(wrong.data.code, "wrong");
    assert.equal((await verify(jar, { token: first.data.token, answer: String(doc.answer) })).data.code, "used");

    const second = await issue(jar, "question");
    const secondDoc = await stored(second.data.token);
    const right = await verify(jar, { token: second.data.token, answer: ` ${secondDoc.answer} ` });
    assert.equal(right.status, 200);
    assert.equal(right.data.x, undefined);
    assert.equal((await signUp(jar, right.data.proof)).status, 201);
    assert.equal((await signUp(jar, right.data.proof, { email: uniqueEmail() })).status, 400);
  });
});

test("movement is a weak signal: it refuses only an impossibly fast answer with no believable drag", async () => {
  const drag = (ys) => ({ input: "pointer", durationMs: 900, samples: ys.map((y, i) => [i * 40, i * 12 + (i % 3), y]) });
  const jitter = [200, 201, 203, 202, 204, 203, 205];
  const flat = Array(7).fill(200);
  const saved = config.captchaMinSolveMs;
  config.captchaMinSolveMs = 350;
  try {
    // Straight, even, or absent movement is fine at a human pace.
    assert.equal(assessMovement({ ageMs: 4000, movement: drag(flat) }).refuse, false);
    assert.ok(assessMovement({ ageMs: 4000, movement: drag(flat) }).flags.includes("straight"));
    assert.equal(assessMovement({ ageMs: 4000, movement: { input: "keyboard", samples: [] } }).refuse, false);
    assert.equal(assessMovement({ ageMs: 4000, movement: undefined }).refuse, false);
    assert.equal(assessMovement({ ageMs: 4000, movement: { input: "touch", samples: [] } }).refuse, false);
    assert.ok(assessMovement({ ageMs: 500, movement: drag(jitter) }).flags.includes("fast"));
    assert.equal(assessMovement({ ageMs: 500, movement: drag(jitter) }).refuse, false);
    // The browser cannot have worked on a puzzle for longer than it has existed.
    assert.ok(assessMovement({ ageMs: 1000, movement: { ...drag(jitter), durationMs: 60_000 } }).flags.includes("duration-exceeds-age"));
    // Faster than a page can load, and nothing believable to go with it.
    assert.equal(assessMovement({ ageMs: 100, movement: undefined }).refuse, true);
    assert.equal(assessMovement({ ageMs: 100, movement: drag(flat) }).refuse, true);
    assert.equal(assessMovement({ ageMs: 100, movement: drag(jitter) }).refuse, false);
  } finally {
    config.captchaMinSolveMs = saved;
  }

  await puzzleMode(async ({ issue, stored, verify, jar, db }) => {
    const instant = (await issue(jar)).data;
    const instantDoc = await stored(instant.token);
    const refused = await verify(jar, { token: instant.token, x: instantDoc.targetX });
    assert.equal(refused.status, 400);
    assert.equal(refused.data.code, "too-fast");

    const { data } = await issue(jar);
    const doc = await stored(data.token);
    await db.collection("captcha_challenges").updateOne({ _id: doc._id }, { $set: { createdAt: new Date(Date.now() - 5000) } });
    const ok = await verify(jar, { token: data.token, x: doc.targetX, movement: drag(flat) });
    assert.equal(ok.status, 200);
    // Only labels are kept: no coordinates, no samples.
    const proof = await db.collection("captcha_proofs").findOne({ _id: idOf(ok.data.proof) });
    assert.deepEqual(Object.keys(proof.signal).sort(), ["ageMs", "flags", "input"]);
    assert.ok(proof.signal.flags.includes("straight"));
    assert.equal(JSON.stringify(proof).includes("samples"), false);
    assert.equal(JSON.stringify(await stored(data.token)).includes("samples"), false);
  }, { captchaMinSolveMs: 350 });
});

test("issuing and checking puzzles are rate limited per network address", async () => {
  await puzzleMode(async ({ issue, stored, verify, jar }) => {
    assert.equal((await issue(jar)).status, 200);
    const second = await issue(jar);
    assert.equal(second.status, 200);
    const limited = await issue(jar);
    assert.equal(limited.status, 429);
    assert.equal(limited.data.code, "rate-limited");
    assert.equal((await issue(jar, "question")).status, 200);
    assert.equal((await issue(jar, "question")).status, 429);

    const doc = await stored(second.data.token);
    assert.equal((await verify(jar, { token: "nonsense", x: 1 })).status, 400);
    assert.equal((await verify(jar, { token: "nonsense", x: 1 })).status, 400);
    const blocked = await verify(jar, { token: second.data.token, x: doc.targetX });
    assert.equal(blocked.status, 429);
    assert.equal((await stored(second.data.token)).state, "open");
  }, { captchaMaxIssuedPerIpPerHour: 2, captchaMaxQuestionsPerIpPerHour: 1, captchaMaxVerifyPerIpPerHour: 2 });
});

test("the existing sign-up limit per network still applies in puzzle mode", async () => {
  await puzzleMode(async ({ solve, signUp, newJar, db }) => {
    for (let i = 0; i < 2; i += 1) {
      const jar = newJar();
      assert.equal((await signUp(jar, await solve(jar))).status, 201);
    }
    const jar = newJar();
    const proof = await solve(jar);
    assert.equal((await signUp(jar, proof)).status, 429);
    assert.equal(await db.collection("users").countDocuments({}), 2);
  }, { registrationMaxStartsPerIpPerHour: 2 });
});

test("sign-up with a proof still has to come from the GroupFlow site", async () => {
  await puzzleMode(async ({ solve, request, jar, db }) => {
    const proof = await solve(jar);
    const body = { name: "A", email: uniqueEmail(), password: "password123", captchaProof: proof };
    const foreign = await request("/api/auth/register", { method: "POST", body, headers: { Origin: "https://elsewhere.example" } });
    assert.equal(foreign.status, 403);
    const verifyForeign = await request("/api/captcha/verify", { method: "POST", body: {}, headers: { Origin: "https://elsewhere.example" } });
    assert.equal(verifyForeign.status, 403);
    assert.equal(await db.collection("users").countDocuments({}), 0);
  });
});

test("production start-up checks understand puzzle mode", () => {
  const base = {
    nodeEnv: "production", mongodbUri: "mongodb://db.example/groupflow_staging", emailAdapter: "resend",
    resendApiKey: "", emailFrom: "", registrationCodePepper: "", turnstileSiteKey: "", turnstileSecretKey: "",
    turnstileAllowedHostnames: ["localhost"], allowedOrigins: ["https://study.example"], trustProxyHops: 1,
    proxySharedSecret: "s", signupMode: "puzzle", captchaSecretKey: TEST_KEY,
  };
  const env = { MONGODB_URI: base.mongodbUri };
  const ready = checkProductionConfig(base, env);
  assert.deepEqual(ready.fatal, []);
  assert.equal(ready.warnings.some((w) => /Turnstile|RESEND|PEPPER/i.test(w)), false);
  assert.equal(ready.warnings.some((w) => /emailVerified: false/.test(w)), true);
  assert.equal(ready.warnings.some((w) => /CAPTCHA_SECRET_KEY/.test(w)), false);

  const noKey = checkProductionConfig({ ...base, captchaSecretKey: "tooshort" }, env);
  assert.deepEqual(noKey.fatal, []);
  assert.equal(noKey.warnings.some((w) => /CAPTCHA_SECRET_KEY is missing or shorter than 32 bytes/.test(w)), true);

  const emailMode = checkProductionConfig({ ...base, signupMode: "email" }, env);
  assert.equal(emailMode.warnings.some((w) => /Turnstile keys are missing/.test(w)), true);
  assert.equal(emailMode.warnings.some((w) => /CAPTCHA_SECRET_KEY/.test(w)), false);
});

test("the page does not load Cloudflare unless the email sign-up mode asks for it", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /challenges\.cloudflare\.com/);
  const component = fs.readFileSync(new URL("../src/puzzleCaptcha.js", import.meta.url), "utf8");
  assert.doesNotMatch(component, /https?:\/\//);
  assert.doesNotMatch(component, /CAPTCHA_SECRET_KEY/);
});
