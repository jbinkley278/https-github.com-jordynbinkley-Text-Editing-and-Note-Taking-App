import { config as loadEnv } from "dotenv";
import { normalizeOrigin } from "./middleware/requestGuards.js";

loadEnv();

function intEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) ? value : fallback;
}

function listEnv(name, fallbackList) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallbackList;
  return raw.split(",").map((part) => part.trim()).filter(Boolean);
}

/** Hostname-only allowlist entries (no scheme/port/path). */
function hostnameListEnv(name, fallbackList) {
  return listEnv(name, fallbackList).flatMap((raw) => {
    let host = String(raw).trim().toLowerCase();
    if (!host) return [];
    host = host.replace(/^https?:\/\//i, "");
    host = host.split("/")[0] ?? "";
    if (host.startsWith("[")) {
      const end = host.indexOf("]");
      host = end >= 0 ? host.slice(0, end + 1) : host;
    } else {
      host = host.replace(/:\d+$/, "");
    }
    return host ? [host] : [];
  });
}

/** Origins ("https://host[:port]") only. Wildcards and anything unparsable are dropped. */
function originListEnv(name) {
  return listEnv(name, []).flatMap((raw) => {
    const origin = normalizeOrigin(raw);
    return origin ? [origin] : [];
  });
}

export const config = {
  port: intEnv("PORT", 3000),
  mongodbUri: process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/groupflow",
  nodeEnv: process.env.NODE_ENV ?? "development",
  sessionCookieName: process.env.SESSION_COOKIE_NAME ?? "gf.sid",
  /** Default session lifetime: 7 days */
  sessionTtlMs: intEnv("SESSION_TTL_MS", 7 * 24 * 60 * 60 * 1000),
  /** Invitation lifetime: 7 days */
  inviteTtlMs: intEnv("INVITE_TTL_MS", 7 * 24 * 60 * 60 * 1000),
  bcryptCost: intEnv("BCRYPT_COST", 12),

  /**
   * How people sign up.
   * - "email" (default): Turnstile check, then a code sent to the address.
   * - "puzzle": a self-hosted slider puzzle and no email. Accounts are created
   *   with emailVerified: false. Meant for the usability study, where no mail
   *   provider is set up. See docs/signup-puzzle.md.
   */
  signupMode: (process.env.SIGNUP_MODE ?? "").trim().toLowerCase() === "puzzle" ? "puzzle" : "email",

  // --- Sign-up puzzle (SIGNUP_MODE=puzzle) ---
  /** At least 32 random bytes, hex or base64. Signs puzzle tokens. Backend only. */
  captchaSecretKey: process.env.CAPTCHA_SECRET_KEY ?? "",
  captchaCookieName: process.env.CAPTCHA_COOKIE_NAME ?? "gf.puzzle",
  /** A puzzle must be solved within two minutes of being issued. */
  captchaChallengeTtlMs: intEnv("CAPTCHA_CHALLENGE_TTL_MS", 2 * 60 * 1000),
  /** A solved puzzle may be used for one sign-up within this time. */
  captchaProofTtlMs: intEnv("CAPTCHA_PROOF_TTL_MS", 5 * 60 * 1000),
  /** The anonymous cookie that ties a puzzle to one browser. */
  captchaCookieTtlMs: intEnv("CAPTCHA_COOKIE_TTL_MS", 20 * 60 * 1000),
  /** Answers that reach the server sooner than this after issue need a believable drag. */
  captchaMinSolveMs: Math.max(0, intEnv("CAPTCHA_MIN_SOLVE_MS", 350)),
  captchaMaxIssuedPerIpPerHour: intEnv("CAPTCHA_MAX_ISSUED_PER_IP_PER_HOUR", 120),
  captchaMaxQuestionsPerIpPerHour: intEnv("CAPTCHA_MAX_QUESTIONS_PER_IP_PER_HOUR", 40),
  captchaMaxVerifyPerIpPerHour: intEnv("CAPTCHA_MAX_VERIFY_PER_IP_PER_HOUR", 120),

  // --- Registration human verification (Cloudflare Turnstile) ---
  turnstileSiteKey: process.env.TURNSTILE_SITE_KEY ?? "",
  turnstileSecretKey: process.env.TURNSTILE_SECRET_KEY ?? "",
  /** Hostnames only — schemes/ports/paths are stripped at load time. */
  turnstileAllowedHostnames: hostnameListEnv("TURNSTILE_ALLOWED_HOSTNAMES", ["localhost", "127.0.0.1"]),

  // --- Email verification codes ---
  registrationCodePepper: process.env.REGISTRATION_CODE_PEPPER ?? "",
  registrationCodeTtlMs: intEnv("REGISTRATION_CODE_TTL_MS", 10 * 60 * 1000),
  registrationCodeMaxAttempts: intEnv("REGISTRATION_CODE_MAX_ATTEMPTS", 5),
  registrationResendCooldownMs: intEnv("REGISTRATION_RESEND_COOLDOWN_MS", 60 * 1000),
  registrationMaxStartsPerEmailPerHour: intEnv("REGISTRATION_MAX_STARTS_PER_EMAIL_PER_HOUR", 5),
  registrationMaxStartsPerIpPerHour: intEnv("REGISTRATION_MAX_STARTS_PER_IP_PER_HOUR", 20),
  registrationMaxVerifyPerIpPerHour: intEnv("REGISTRATION_MAX_VERIFY_PER_IP_PER_HOUR", 60),

  // --- Transactional email (Resend HTTPS API) ---
  resendApiKey: process.env.RESEND_API_KEY ?? "",
  emailFrom: process.env.EMAIL_FROM ?? "",
  /** "resend" | "memory" — tests set memory via EMAIL_ADAPTER */
  emailAdapter: process.env.EMAIL_ADAPTER ?? "resend",

  /**
   * How many reverse proxies sit in front of this server (0 = none).
   * Client addresses for rate limits come from the connection itself unless
   * this is set; then that many hops are read from the right-hand end of
   * X-Forwarded-For. Entries a client adds to the header are never trusted.
   */
  trustProxyHops: Math.max(0, intEnv("TRUST_PROXY_HOPS", 0)),

  /**
   * Origins whose pages may make state-changing requests with the session
   * cookie, e.g. "https://groupflow.example". Required when the pages are
   * served from a different host than this server (a frontend proxy). Empty:
   * only pages served by this server itself are accepted. Never a wildcard.
   */
  allowedOrigins: originListEnv("ALLOWED_ORIGINS"),

  /**
   * Shared secret the frontend proxy sends on every forwarded request. When
   * set, requests without it are refused (except the health check), so the
   * proxy is the only way in and TRUST_PROXY_HOPS describes every request.
   */
  proxySharedSecret: process.env.PROXY_SHARED_SECRET ?? "",

  // --- Chat attachment storage cleanup ---
  /** Minutes between in-process cleanup runs for expired staged uploads. 0 disables. */
  attachmentCleanupIntervalMs:
    Math.max(0, intEnv("ATTACHMENT_CLEANUP_INTERVAL_MINUTES", 60)) * 60 * 1000,
  /** When "1", scheduled runs also sweep GridFS files that have no metadata row. */
  attachmentOrphanSweep: (process.env.ATTACHMENT_ORPHAN_SWEEP ?? "") === "1",

  /** When true, verify responses may include the plaintext code (never in production). */
  exposeDevVerificationCode:
    (process.env.EXPOSE_DEV_VERIFICATION_CODE ?? "") === "1"
    && (process.env.NODE_ENV ?? "development") !== "production",
};
