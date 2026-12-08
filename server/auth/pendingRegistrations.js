import { ObjectId } from "mongodb";
import { config } from "../config.js";
import { hashPassword } from "./passwords.js";
import { createSessionToken, hashToken } from "./sessions.js";
import {
  codesMatch,
  generateRegistrationCode,
  hashRegistrationCode,
  maskEmail,
} from "./registrationCodes.js";

const PURPOSE = "registration_verification";

/** Cookie that ties a pending sign-up to the browser that started it. */
export const PENDING_REGISTRATION_COOKIE = "gf.pending";

/**
 * How long a pending sign-up is kept after it was last touched. This is longer
 * than the code itself (expiresAt) so an expired code can still be resent
 * without filling in the form again.
 */
export const PENDING_REGISTRATION_RETENTION_MS = 24 * 60 * 60 * 1000;

export function pendingRegistrationCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: config.nodeEnv === "production",
    path: "/api/auth",
    maxAge: PENDING_REGISTRATION_RETENTION_MS,
  };
}

export async function ensurePendingRegistrationIndexes(db) {
  const pending = db.collection("pending_registrations");
  await pending.createIndex({ emailNormalized: 1 }, { unique: true });

  // The TTL used to sit on expiresAt, which is the code's 10 minute expiry, so
  // the whole row vanished with the code and "resend" had nothing to resend.
  // Drop that index and expire rows on purgeAt instead.
  let indexes = [];
  try {
    indexes = await pending.indexes();
  } catch (error) {
    if (!(error?.code === 26 || error?.codeName === "NamespaceNotFound")) throw error;
  }
  for (const index of indexes) {
    const keys = Object.keys(index.key ?? {});
    if (keys.length === 1 && keys[0] === "expiresAt" && index.expireAfterSeconds !== undefined) {
      await pending.dropIndex(index.name);
    }
  }
  await pending.createIndex({ purgeAt: 1 }, { expireAfterSeconds: 0 });
  await pending.updateMany(
    { purgeAt: { $exists: false } },
    [{ $set: { purgeAt: { $add: ["$$NOW", PENDING_REGISTRATION_RETENTION_MS] } } }],
  );
  await db.collection("registration_rate_limits").createIndex(
    { key: 1 },
    { unique: true },
  );
  await db.collection("registration_rate_limits").createIndex(
    { expiresAt: 1 },
    { expireAfterSeconds: 0 },
  );
}

export async function bumpRateLimit(db, key, limit, windowMs) {
  const now = new Date();
  const windowStart = new Date(now.getTime() - windowMs);
  const limits = db.collection("registration_rate_limits");

  // Start a fresh window once the previous one has fully elapsed.
  await limits.updateOne(
    { key, startedAt: { $lte: windowStart } },
    {
      $set: {
        count: 0,
        startedAt: now,
        expiresAt: new Date(now.getTime() + windowMs),
        updatedAt: now,
      },
    },
  );

  // Count this request in one atomic step. Reading the total and writing it
  // back separately let parallel requests all see the same count and pass.
  const increment = () => limits.findOneAndUpdate(
    { key },
    {
      $inc: { count: 1 },
      $set: { updatedAt: now },
      $setOnInsert: { startedAt: now, expiresAt: new Date(now.getTime() + windowMs) },
    },
    { upsert: true, returnDocument: "after" },
  );
  let result;
  try {
    result = await increment();
  } catch (error) {
    // Two first requests can race the upsert; the loser retries as an update.
    if (error?.code !== 11000) throw error;
    result = await increment();
  }
  const doc = result?.value ?? result;
  const count = doc?.count ?? 1;
  return { ok: count <= limit, count, limit };
}

/**
 * The address the per-network limits are keyed on.
 *
 * req.ip is the connection's own address, or the trusted part of
 * X-Forwarded-For when TRUST_PROXY_HOPS is configured (see server/app.js).
 * The raw header is deliberately not read here: its first value is whatever
 * the client chose to send, which let anyone pick a fresh "network" per request.
 */
function clientIp(req) {
  return req?.ip || req?.socket?.remoteAddress || "unknown";
}

/**
 * Start or refresh a pending registration and send a verification code.
 * Does not create a session or active user.
 */
export async function startPendingRegistration(db, {
  name,
  email,
  emailNormalized,
  password,
  req,
  emailAdapter,
  now = new Date(),
}) {
  if (!config.registrationCodePepper) {
    const error = new Error("Registration verification is not configured (REGISTRATION_CODE_PEPPER).");
    error.status = 503;
    throw error;
  }
  if (!emailAdapter) {
    const error = new Error("Email delivery is not configured.");
    error.status = 503;
    throw error;
  }

  const existingUser = await db.collection("users").findOne({ emailNormalized });
  if (existingUser) {
    // Do not reveal whether the email is pending vs active beyond a generic conflict.
    const error = new Error("Unable to start registration for this email. Try signing in or use a different email.");
    error.status = 409;
    error.fields = { email: "Unable to start registration for this email." };
    throw error;
  }

  // Starting again for an email that already has a pending sign-up follows
  // the same cooldown as "resend", so it cannot be used to skip the wait or to
  // reset the wrong-code counter on every call.
  const existingPending = await db.collection("pending_registrations").findOne({ emailNormalized });
  if (existingPending?.resendAvailableAt && existingPending.resendAvailableAt > now) {
    const error = new Error("A code was just sent to this email. Please wait before trying again.");
    error.status = 429;
    error.resendAvailableAt = existingPending.resendAvailableAt.toISOString();
    throw error;
  }

  const ip = clientIp(req);
  const hourMs = 60 * 60 * 1000;
  const emailLimit = await bumpRateLimit(
    db,
    `reg-start-email:${emailNormalized}`,
    config.registrationMaxStartsPerEmailPerHour,
    hourMs,
  );
  if (!emailLimit.ok) {
    const error = new Error("Too many registration attempts for this email. Try again later.");
    error.status = 429;
    throw error;
  }
  const ipLimit = await bumpRateLimit(
    db,
    `reg-start-ip:${ip}`,
    config.registrationMaxStartsPerIpPerHour,
    hourMs,
  );
  if (!ipLimit.ok) {
    const error = new Error("Too many registration attempts from this network. Try again later.");
    error.status = 429;
    throw error;
  }

  const passwordHash = await hashPassword(password);
  const code = generateRegistrationCode();
  const codeHash = hashRegistrationCode(code);
  const expiresAt = new Date(now.getTime() + config.registrationCodeTtlMs);
  const resendAvailableAt = new Date(now.getTime() + config.registrationResendCooldownMs);
  const browserToken = createSessionToken();

  await db.collection("pending_registrations").updateOne(
    { emailNormalized },
    {
      $set: {
        name,
        email: emailNormalized,
        emailNormalized,
        passwordHash,
        browserTokenHash: hashToken(browserToken),
        purgeAt: new Date(now.getTime() + PENDING_REGISTRATION_RETENTION_MS),
        purpose: PURPOSE,
        codeHash,
        codeIssuedAt: now,
        expiresAt,
        failedAttempts: 0,
        resendAvailableAt,
        lastIp: ip,
        updatedAt: now,
      },
      $setOnInsert: { createdAt: now },
      $inc: { issueCount: 1 },
    },
    { upsert: true },
  );

  const sent = await emailAdapter.sendVerificationCode({
    to: emailNormalized,
    code,
    maskedTo: maskEmail(emailNormalized),
  });
  if (!sent.ok) {
    // Leave pending row so the user can retry resend; surface send failure clearly.
    // The browser still needs its token to verify after a successful resend.
    const error = new Error(sent.error || "Could not send the verification email.");
    error.status = 502;
    error.fields = { email: error.message };
    error.browserToken = browserToken;
    throw error;
  }

  const payload = {
    pending: true,
    emailMasked: maskEmail(emailNormalized),
    email: emailNormalized,
    resendAvailableAt: resendAvailableAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
  };
  if (config.exposeDevVerificationCode) {
    payload.devCode = code;
  }
  // The route stores browserToken in an httpOnly cookie; only the browser that
  // holds it can verify this sign-up (see verifyPendingRegistration).
  return { payload, browserToken };
}

export async function resendPendingRegistrationCode(db, {
  emailNormalized,
  req,
  emailAdapter,
  now = new Date(),
}) {
  if (!config.registrationCodePepper) {
    const error = new Error("Registration verification is not configured.");
    error.status = 503;
    throw error;
  }

  const ip = clientIp(req);
  const hourMs = 60 * 60 * 1000;
  const ipLimit = await bumpRateLimit(
    db,
    `reg-start-ip:${ip}`,
    config.registrationMaxStartsPerIpPerHour,
    hourMs,
  );
  if (!ipLimit.ok) {
    const error = new Error("Too many registration attempts from this network. Try again later.");
    error.status = 429;
    throw error;
  }

  const pending = await db.collection("pending_registrations").findOne({ emailNormalized });
  // Generic response if missing — avoid account enumeration.
  if (!pending || pending.purpose !== PURPOSE) {
    const error = new Error("No pending registration found for this email. Start registration again.");
    error.status = 404;
    throw error;
  }

  if (pending.resendAvailableAt && pending.resendAvailableAt > now) {
    const error = new Error("Please wait before requesting another code.");
    error.status = 429;
    error.resendAvailableAt = pending.resendAvailableAt.toISOString();
    throw error;
  }

  const emailLimit = await bumpRateLimit(
    db,
    `reg-start-email:${emailNormalized}`,
    config.registrationMaxStartsPerEmailPerHour,
    hourMs,
  );
  if (!emailLimit.ok) {
    const error = new Error("Too many registration attempts for this email. Try again later.");
    error.status = 429;
    throw error;
  }

  const code = generateRegistrationCode();
  const codeHash = hashRegistrationCode(code);
  const expiresAt = new Date(now.getTime() + config.registrationCodeTtlMs);
  const resendAvailableAt = new Date(now.getTime() + config.registrationResendCooldownMs);

  await db.collection("pending_registrations").updateOne(
    { _id: pending._id },
    {
      $set: {
        codeHash,
        codeIssuedAt: now,
        expiresAt,
        purgeAt: new Date(now.getTime() + PENDING_REGISTRATION_RETENTION_MS),
        failedAttempts: 0,
        resendAvailableAt,
        lastIp: ip,
        updatedAt: now,
      },
      $inc: { issueCount: 1 },
    },
  );

  const sent = await emailAdapter.sendVerificationCode({
    to: emailNormalized,
    code,
    maskedTo: maskEmail(emailNormalized),
  });
  if (!sent.ok) {
    const error = new Error(sent.error || "Could not send the verification email.");
    error.status = 502;
    throw error;
  }

  const payload = {
    pending: true,
    emailMasked: maskEmail(emailNormalized),
    email: emailNormalized,
    resendAvailableAt: resendAvailableAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
  };
  if (config.exposeDevVerificationCode) {
    payload.devCode = code;
  }
  return payload;
}

/**
 * Verify code, create active user once, delete pending row.
 * @returns {{ user: object }}
 */
export async function verifyPendingRegistration(db, {
  emailNormalized,
  code,
  browserToken,
  req,
  now = new Date(),
}) {
  const ip = clientIp(req);
  const hourMs = 60 * 60 * 1000;
  const ipLimit = await bumpRateLimit(
    db,
    `reg-verify-ip:${ip}`,
    config.registrationMaxVerifyPerIpPerHour,
    hourMs,
  );
  if (!ipLimit.ok) {
    const error = new Error("Too many verification attempts. Try again later.");
    error.status = 429;
    throw error;
  }

  const pending = await db.collection("pending_registrations").findOne({ emailNormalized });
  if (!pending || pending.purpose !== PURPOSE) {
    const error = new Error("No pending registration found. Start registration again.");
    error.status = 404;
    throw error;
  }

  // Anyone can submit the register form with someone else's email, which
  // replaces the stored password. Only the browser that started the current
  // sign-up holds its token, so a code entered elsewhere cannot activate an
  // account with a password the email owner did not choose.
  if (pending.browserTokenHash
    && (!browserToken || hashToken(String(browserToken)) !== pending.browserTokenHash)) {
    const error = new Error(
      "This sign-up was started again somewhere else, or in another browser. Register again to get a new code.",
    );
    error.status = 403;
    error.fields = { code: error.message };
    throw error;
  }

  if (pending.expiresAt && pending.expiresAt <= now) {
    // Keep the row so "Resend code" can issue a new one.
    const error = new Error("This verification code has expired. Request a new code.");
    error.status = 410;
    throw error;
  }

  // Reserve this attempt before looking at the code. The reservation is one
  // atomic update tied to the current code, so parallel guesses cannot all read
  // the same counter and each get a free try: at most
  // REGISTRATION_CODE_MAX_ATTEMPTS codes are ever compared per issued code.
  const maxAttempts = config.registrationCodeMaxAttempts;
  const reservation = await db.collection("pending_registrations").findOneAndUpdate(
    {
      _id: pending._id,
      codeHash: pending.codeHash,
      failedAttempts: { $not: { $gte: maxAttempts } },
    },
    { $inc: { failedAttempts: 1 }, $set: { updatedAt: now } },
    { returnDocument: "after" },
  );
  const reserved = reservation?.value ?? reservation;
  if (!reserved?._id) {
    const current = await db.collection("pending_registrations").findOne({ _id: pending._id });
    if (!current) {
      const error = new Error("This verification code was already used. Sign in or register again.");
      error.status = 409;
      throw error;
    }
    const replaced = current.codeHash !== pending.codeHash;
    const error = new Error(
      replaced
        ? "Incorrect verification code."
        : "Too many incorrect codes. Request a new verification code.",
    );
    error.status = replaced ? 401 : 429;
    if (replaced) error.fields = { code: error.message };
    throw error;
  }

  const normalizedCode = String(code ?? "").trim();
  if (!/^\d{6}$/.test(normalizedCode) || !codesMatch(normalizedCode, pending.codeHash)) {
    const remaining = Math.max(0, maxAttempts - (reserved.failedAttempts ?? maxAttempts));
    const error = new Error(
      remaining > 0
        ? "Incorrect verification code."
        : "Too many incorrect codes. Request a new verification code.",
    );
    error.status = remaining > 0 ? 401 : 429;
    error.fields = { code: error.message };
    throw error;
  }

  // Consume pending row first to prevent concurrent double activation.
  const consumed = await db.collection("pending_registrations").findOneAndDelete({
    _id: pending._id,
    codeHash: pending.codeHash,
  });
  if (!consumed) {
    const error = new Error("This verification code was already used. Sign in or register again.");
    error.status = 409;
    throw error;
  }

  const pendingDoc = consumed.value ?? consumed; // driver version variance
  const doc = pendingDoc?.emailNormalized ? pendingDoc : pending;

  let insertedId;
  try {
    const result = await db.collection("users").insertOne({
      name: doc.name,
      email: doc.emailNormalized,
      emailNormalized: doc.emailNormalized,
      passwordHash: doc.passwordHash,
      emailVerified: true,
      createdAt: now,
    });
    insertedId = result.insertedId;
  } catch (error) {
    if (error?.code === 11000) {
      const err = new Error("Unable to complete registration for this email. Try signing in.");
      err.status = 409;
      throw err;
    }
    // Restore pending so the user can retry if insert failed for other reasons.
    await db.collection("pending_registrations").insertOne({
      ...doc,
      _id: doc._id instanceof ObjectId ? doc._id : new ObjectId(doc._id),
      updatedAt: now,
    }).catch(() => {});
    throw error;
  }

  return {
    user: {
      _id: insertedId,
      name: doc.name,
      email: doc.emailNormalized,
    },
  };
}

export { PURPOSE as REGISTRATION_PURPOSE, clientIp, maskEmail };
