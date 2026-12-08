import assert from "node:assert/strict";
import test from "node:test";
import { config, cookieJar, withServer } from "./helpers.mjs";

const uniqueEmail = () => `user_${Date.now()}_${Math.random().toString(16).slice(2)}@example.com`;

test("registration-config reports readiness for Turnstile and email", async () => {
  await withServer(async ({ request }) => {
    const result = await request("/api/auth/registration-config");
    assert.equal(result.status, 200);
    assert.equal(result.data.registrationReady, true);
    assert.equal(result.data.turnstileConfigured, true);
    assert.equal(result.data.emailConfigured, true);
    assert.ok(result.data.turnstileSiteKey);
  });
});

test("registration starts pending, sends a code, and verify creates a session", async () => {
  await withServer(async ({ request, jar, emailAdapter, db }) => {
    const email = uniqueEmail();
    const pending = await request("/api/auth/register", {
      method: "POST",
      body: {
        name: "Sandesh Pariyar",
        email,
        password: "password123",
        turnstileToken: "test-token",
      },
    });
    assert.equal(pending.status, 200);
    assert.equal(pending.data.pending, true);
    assert.match(pending.data.emailMasked, /@example\.com$/);
    assert.equal(jar.hasSession(), false);
    assert.equal(await db.collection("users").countDocuments({ emailNormalized: email }), 0);
    assert.equal(emailAdapter.sent.length, 1);
    assert.equal(emailAdapter.sent[0].to, email.toLowerCase());
    assert.match(emailAdapter.sent[0].code, /^\d{6}$/);

    const code = pending.data.devCode ?? emailAdapter.sent[0].code;
    const verified = await request("/api/auth/verify-email", {
      method: "POST",
      body: { email, code },
    });
    assert.equal(verified.status, 201);
    assert.equal(verified.data.user.name, "Sandesh Pariyar");
    assert.equal(verified.data.user.email, email.toLowerCase());
    assert.equal(verified.data.user.emailVerified, true);
    assert.ok(verified.data.user.id);
    assert.equal(verified.data.user.passwordHash, undefined);
    assert.equal(jar.hasSession(), true);

    const me = await request("/api/auth/me");
    assert.equal(me.status, 200);
    assert.equal(me.data.user.email, email.toLowerCase());

    const pendingLeft = await db.collection("pending_registrations").findOne({
      emailNormalized: email.toLowerCase(),
    });
    assert.equal(pendingLeft, null);
  });
});

test("duplicate active email registration is rejected", async () => {
  await withServer(async ({ request, register }) => {
    const { email } = await register("First User");

    const second = await request("/api/auth/register", {
      method: "POST",
      body: {
        name: "Second User",
        email,
        password: "password456",
        turnstileToken: "test-token",
      },
    });
    assert.equal(second.status, 409);
    assert.match(second.data.error, /unable to start registration/i);
  });
});

test("incorrect verification code is rejected and pending user cannot log in", async () => {
  await withServer(async ({ request, jar, emailAdapter }) => {
    const email = uniqueEmail();
    const pending = await request("/api/auth/register", {
      method: "POST",
      body: {
        name: "Pending User",
        email,
        password: "password123",
        turnstileToken: "test-token",
      },
    });
    assert.equal(pending.status, 200);
    const realCode = pending.data.devCode ?? emailAdapter.sent[0].code;
    assert.notEqual(realCode, "000000");

    const bad = await request("/api/auth/verify-email", {
      method: "POST",
      body: { email, code: "000000" },
    });
    assert.equal(bad.status, 401);
    assert.equal(jar.hasSession(), false);

    const login = await request("/api/auth/login", {
      method: "POST",
      body: { email, password: "password123" },
    });
    assert.equal(login.status, 401);
  });
});

test("parallel wrong codes cannot buy extra guesses beyond the attempt limit", async () => {
  await withServer(async ({ request, jar, emailAdapter }) => {
    const email = uniqueEmail();
    const pending = await request("/api/auth/register", {
      method: "POST",
      body: { name: "Guess Target", email, password: "password123", turnstileToken: "test-token" },
    });
    assert.equal(pending.status, 200);
    const realCode = pending.data.devCode ?? emailAdapter.sent.at(-1).code;

    const max = config.registrationCodeMaxAttempts;
    const guesses = [];
    for (let i = 0; guesses.length < max * 4; i += 1) {
      const guess = String(100000 + i);
      if (guess !== realCode) guesses.push(guess);
    }
    const results = await Promise.all(guesses.map((code) => request("/api/auth/verify-email", {
      method: "POST",
      body: { email, code },
    })));

    const statuses = results.map((r) => r.status);
    assert.ok(statuses.every((status) => status === 401 || status === 429), `unexpected statuses: ${statuses}`);
    assert.equal(
      statuses.filter((status) => status === 401).length,
      max - 1,
      "only the attempts below the limit are answered as a plain wrong code",
    );

    // Every allowed attempt is spent, so even the correct code is now refused
    // until a new code is requested.
    const late = await request("/api/auth/verify-email", {
      method: "POST",
      body: { email, code: realCode },
    });
    assert.equal(late.status, 429);
    assert.equal(jar.hasSession(), false);
  });
});

test("the per-network verification limit holds under parallel requests", async () => {
  await withServer(async ({ request }) => {
    const limit = config.registrationMaxVerifyPerIpPerHour;
    const results = await Promise.all(Array.from({ length: limit + 8 }, () => request("/api/auth/verify-email", {
      method: "POST",
      body: { email: uniqueEmail(), code: "123456" },
    })));
    const limited = results.filter((r) => r.status === 429).length;
    const passedLimiter = results.filter((r) => r.status === 404).length;
    assert.equal(passedLimiter, limit);
    assert.equal(limited, 8);
  });
});

test("incorrect password is rejected after verified registration", async () => {
  await withServer(async ({ request, jar, register }) => {
    const { email } = await register("Login User");
    await request("/api/auth/logout", { method: "POST", body: {} });
    assert.equal(jar.hasSession(), false);

    const bad = await request("/api/auth/login", {
      method: "POST",
      body: { email, password: "wrong-password" },
    });
    assert.equal(bad.status, 401);
    assert.match(bad.data.error, /incorrect/i);

    const me = await request("/api/auth/me");
    assert.equal(me.status, 401);
  });
});

test("login creates a session that /api/auth/me can read", async () => {
  await withServer(async ({ request, jar, register }) => {
    const { email } = await register("Session User");
    await request("/api/auth/logout", { method: "POST", body: {} });

    const login = await request("/api/auth/login", {
      method: "POST",
      body: { email, password: "password123" },
    });
    assert.equal(login.status, 200);
    assert.equal(jar.hasSession(), true);

    const me = await request("/api/auth/me");
    assert.equal(me.status, 200);
    assert.equal(me.data.user.name, "Session User");
  });
});

test("logout invalidates the session cookie", async () => {
  await withServer(async ({ request, jar, register }) => {
    await register("Logout User");
    assert.equal((await request("/api/auth/me")).status, 200);

    const logout = await request("/api/auth/logout", { method: "POST", body: {} });
    assert.equal(logout.status, 200);
    assert.equal(jar.hasSession(), false);

    const me = await request("/api/auth/me");
    assert.equal(me.status, 401);
  });
});

test("a session token captured before logout is rejected afterwards", async () => {
  await withServer(async ({ request, jar, register }) => {
    await register("Replay User");
    const group = await request("/api/groups", { method: "POST", body: { name: "Replay Lab" } });
    assert.equal(group.status, 201);

    // Keep a copy of the cookie the way a second tab or a stolen header would.
    const capturedCookie = jar.header();
    assert.ok(capturedCookie, "expected a session cookie before logout");
    const replayJar = { header: () => capturedCookie, store() {} };
    assert.equal((await request("/api/auth/me", { jar: replayJar })).status, 200);

    const logout = await request("/api/auth/logout", { method: "POST", body: {} });
    assert.equal(logout.status, 200);

    // The server must have destroyed the session, not just cleared the browser cookie.
    assert.equal((await request("/api/auth/me", { jar: replayJar })).status, 401);
    assert.equal((await request("/api/groups", { jar: replayJar })).status, 401);
    assert.equal(
      (await request(`/api/groups/${group.data.group.id}/tasks`, { jar: replayJar })).status,
      401,
    );
  });
});

test("logout reports failure instead of success when the database is unavailable", async () => {
  await withServer(async ({ request, jar, register }) => {
    await register("Offline Logout User");
    const capturedCookie = jar.header();
    const replayJar = { header: () => capturedCookie, store() {} };

    // Readiness is dropped the same way a lost connection drops it.
    const { closeDb, becomeReady } = await import("../server/db.js");
    await closeDb();
    const logout = await request("/api/auth/logout", { method: "POST", body: {}, jar: replayJar });
    assert.equal(logout.status, 503, "must not claim the session was ended");
    assert.notEqual(logout.data.ok, true);
    // This browser's cookie is still dropped so the device is signed out.
    assert.equal(logout.data.cookieCleared, true);
    const cleared = logout.response.headers.getSetCookie()
      .some((raw) => raw.startsWith(`${config.sessionCookieName}=;`));
    assert.ok(cleared, "expected the session cookie to be cleared");

    // Once the database is back the same session is still valid: nothing was half-cleared.
    const { validatedTestTarget } = await import("./helpers.mjs");
    await becomeReady({ uri: validatedTestTarget.uri });
    assert.equal((await request("/api/auth/me", { jar: replayJar })).status, 200);
  });
});

test("resend-code issues a new code after cooldown is cleared", async () => {
  await withServer(async ({ request, db, emailAdapter }) => {
    const email = uniqueEmail();
    const first = await request("/api/auth/register", {
      method: "POST",
      body: {
        name: "Resend User",
        email,
        password: "password123",
        turnstileToken: "test-token",
      },
    });
    assert.equal(first.status, 200);
    const firstCode = first.data.devCode ?? emailAdapter.sent[0].code;

    const tooSoon = await request("/api/auth/resend-code", {
      method: "POST",
      body: { email },
    });
    assert.equal(tooSoon.status, 429);

    await db.collection("pending_registrations").updateOne(
      { emailNormalized: email.toLowerCase() },
      { $set: { resendAvailableAt: new Date(Date.now() - 1000) } },
    );

    const resent = await request("/api/auth/resend-code", {
      method: "POST",
      body: { email },
    });
    assert.equal(resent.status, 200);
    assert.equal(resent.data.pending, true);
    const secondCode = resent.data.devCode ?? emailAdapter.sent.at(-1)?.code;
    assert.ok(secondCode);
    assert.notEqual(secondCode, firstCode);
    assert.equal(emailAdapter.sent.length, 2);

    const stale = await request("/api/auth/verify-email", {
      method: "POST",
      body: { email, code: firstCode },
    });
    assert.equal(stale.status, 401);

    const ok = await request("/api/auth/verify-email", {
      method: "POST",
      body: { email, code: secondCode },
    });
    assert.equal(ok.status, 201);
  });
});

test("re-registering someone else's pending email cannot activate it with the new password", async () => {
  await withServer(async ({ request, emailAdapter, db }) => {
    const email = uniqueEmail();
    const victim = cookieJar();
    const attacker = cookieJar();
    const start = await request("/api/auth/register", {
      method: "POST",
      body: { name: "Victim", email, password: "victim-pass-1", turnstileToken: "t" },
      jar: victim,
    });
    assert.equal(start.status, 200);

    // Let the cooldown pass so the attacker's restart is accepted.
    await db.collection("pending_registrations").updateOne(
      { emailNormalized: email.toLowerCase() },
      { $set: { resendAvailableAt: new Date(Date.now() - 1000) } },
    );
    const hijack = await request("/api/auth/register", {
      method: "POST",
      body: { name: "Attacker", email, password: "attacker-pass", turnstileToken: "t" },
      jar: attacker,
    });
    assert.equal(hijack.status, 200);

    // The victim enters the newest code from their inbox in their own browser.
    const code = hijack.data.devCode ?? emailAdapter.sent.at(-1).code;
    const verify = await request("/api/auth/verify-email", {
      method: "POST",
      body: { email, code },
      jar: victim,
    });
    assert.equal(verify.status, 403);
    assert.equal(victim.hasSession(), false);
    assert.equal(await db.collection("users").countDocuments({ emailNormalized: email.toLowerCase() }), 0);

    // A code entered without the starting browser's cookie is refused too.
    const noCookie = await request("/api/auth/verify-email", {
      method: "POST",
      body: { email, code },
      jar: cookieJar(),
    });
    assert.equal(noCookie.status, 403);
  });
});

test("registering again inside the resend cooldown is refused", async () => {
  await withServer(async ({ request, emailAdapter }) => {
    const email = uniqueEmail();
    const body = { name: "Again", email, password: "password123", turnstileToken: "t" };
    assert.equal((await request("/api/auth/register", { method: "POST", body })).status, 200);
    const again = await request("/api/auth/register", { method: "POST", body });
    assert.equal(again.status, 429);
    assert.ok(again.data.resendAvailableAt);
    assert.equal(emailAdapter.sent.length, 1);
  });
});

test("an expired code can be resent without registering again", async () => {
  await withServer(async ({ request, db, emailAdapter, jar }) => {
    const email = uniqueEmail();
    const start = await request("/api/auth/register", {
      method: "POST",
      body: { name: "Slow User", email, password: "password123", turnstileToken: "t" },
    });
    assert.equal(start.status, 200);
    const oldCode = start.data.devCode ?? emailAdapter.sent.at(-1).code;
    await db.collection("pending_registrations").updateOne(
      { emailNormalized: email.toLowerCase() },
      { $set: { expiresAt: new Date(Date.now() - 1000), resendAvailableAt: new Date(Date.now() - 1000) } },
    );

    const expired = await request("/api/auth/verify-email", { method: "POST", body: { email, code: oldCode } });
    assert.equal(expired.status, 410);

    const resent = await request("/api/auth/resend-code", { method: "POST", body: { email } });
    assert.equal(resent.status, 200, resent.data.error);
    const newCode = resent.data.devCode ?? emailAdapter.sent.at(-1).code;
    const ok = await request("/api/auth/verify-email", { method: "POST", body: { email, code: newCode } });
    assert.equal(ok.status, 201);
    assert.equal(jar.hasSession(), true);
  });
});

test("pending sign-ups expire on purgeAt, not on the code expiry", async () => {
  await withServer(async ({ db }) => {
    const indexes = await db.collection("pending_registrations").indexes();
    const ttl = indexes.filter((index) => index.expireAfterSeconds !== undefined);
    assert.deepEqual(ttl.map((index) => Object.keys(index.key)), [["purgeAt"]]);
  });
});

test("missing Turnstile token is rejected", async () => {
  await withServer(async ({ request }) => {
    // Restore real Turnstile validation for this assertion only.
    const { resetTurnstileVerifyForTests } = await import("../server/auth/turnstile.js");
    resetTurnstileVerifyForTests();

    const result = await request("/api/auth/register", {
      method: "POST",
      body: {
        name: "No Captcha",
        email: uniqueEmail(),
        password: "password123",
      },
    });
    assert.equal(result.status, 400);
    assert.match(result.data.error, /human verification/i);
  });
});
