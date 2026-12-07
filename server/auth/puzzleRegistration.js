/**
 * Sign-up for SIGNUP_MODE=puzzle: one request creates the account, guarded by a
 * solved-puzzle proof instead of Turnstile and an emailed code.
 *
 * Nothing here confirms that the person owns the email address, so accounts
 * are stored with emailVerified: false. Do not build password recovery, email
 * invitations, or account linking on these addresses without verifying them
 * first.
 */
import { config } from "../config.js";
import { hashPassword, verifyPassword } from "./passwords.js";
import { bumpRateLimit, clientIp } from "./pendingRegistrations.js";
import { consumeProof, inspectProof, staleProofError } from "../captcha/service.js";

const HOUR_MS = 60 * 60 * 1000;

function fail(status, message, fields) {
  const error = new Error(message);
  error.status = status;
  if (fields) error.fields = fields;
  return error;
}

/**
 * A repeat of a sign-up that already went through (a double click, or a retry
 * after the answer was lost on the way back): same proof, same browser, same
 * email, and the password matches. Returns that account, or null.
 */
async function repeatedSignUp(users, proof, { emailNormalized, password }) {
  if (proof.state !== "used" || proof.usedFor !== emailNormalized) return null;
  // The first request may still be writing the account; give it a moment.
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const existing = await users.findOne({ emailNormalized, signupMethod: "puzzle", createdAt: proof.usedAt });
    if (existing) return await verifyPassword(password, existing.passwordHash) ? existing : null;
    await new Promise((resolve) => { setTimeout(resolve, 200); });
  }
  return null;
}

/**
 * @param {object} input  validated name / emailNormalized / password, plus the proof and browser cookie
 * @returns {{ user: object, repeated: boolean }}  repeated: the same sign-up was sent twice
 */
export async function registerWithPuzzleProof(db, {
  name, emailNormalized, password, proofToken, browserToken, req, now = new Date(),
}) {
  const users = db.collection("users");
  const proof = await inspectProof(db, { token: proofToken, browserToken, now });

  if (proof.state !== "open") {
    const repeat = await repeatedSignUp(users, proof, { emailNormalized, password });
    if (repeat) return { user: repeat, repeated: true };
    throw staleProofError();
  }

  // Counted only for requests that hold a solved puzzle, so the shared limits
  // cannot be used up by requests that never did one.
  const emailLimit = await bumpRateLimit(
    db, `reg-start-email:${emailNormalized}`, config.registrationMaxStartsPerEmailPerHour, HOUR_MS,
  );
  if (!emailLimit.ok) throw fail(429, "Too many registration attempts for this email. Try again later.");
  const ipLimit = await bumpRateLimit(
    db, `reg-start-ip:${clientIp(req)}`, config.registrationMaxStartsPerIpPerHour, HOUR_MS,
  );
  if (!ipLimit.ok) throw fail(429, "Too many registration attempts from this network. Try again later.");

  const taken = () => fail(
    409,
    "Unable to create an account for this email. Try signing in or use a different email.",
    { email: "Unable to create an account for this email." },
  );
  // Checked before the proof is spent, so a visitor can correct the address
  // without doing the puzzle again.
  // When two copies of one sign-up arrive together, the slower one finds the
  // proof spent or the address taken. It is answered as the repeat it is.
  const lostRace = async (otherwise) => {
    const latest = await inspectProof(db, { token: proofToken, browserToken, now });
    const repeat = await repeatedSignUp(users, latest, { emailNormalized, password });
    if (repeat) return { user: repeat, repeated: true };
    throw otherwise;
  };
  if (await users.findOne({ emailNormalized }, { projection: { _id: 1 } })) return lostRace(taken());

  const passwordHash = await hashPassword(password);
  if (!await consumeProof(db, proof, { emailNormalized, now })) return lostRace(staleProofError());

  const user = {
    name,
    email: emailNormalized,
    emailNormalized,
    passwordHash,
    emailVerified: false,
    signupMethod: "puzzle",
    createdAt: now,
  };
  try {
    const result = await users.insertOne(user);
    user._id = result.insertedId;
  } catch (error) {
    // The unique index on emailNormalized is the final word when two sign-ups race.
    if (error?.code === 11000) {
      const conflict = taken();
      conflict.fields.captcha = "Please complete the new puzzle.";
      throw conflict;
    }
    throw error;
  }
  return { user, repeated: false };
}
