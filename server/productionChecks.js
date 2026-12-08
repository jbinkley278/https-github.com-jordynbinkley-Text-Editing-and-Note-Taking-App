/**
 * Checks that only matter when NODE_ENV=production (which staging also uses,
 * so that cookies are Secure). Pure: takes the settings, returns findings.
 *
 * "fatal" findings mean the server would look like it works while quietly
 * using something that must never serve real users (no real email, a test or
 * study database). The server refuses to start on those. "warning" findings
 * are logged; the affected feature fails visibly on its own.
 */

/** Database names reserved for automated tests, the usability study, and local runs. */
const NON_PRODUCTION_DATABASE = /(_test|_usability|_local)$/i;

const TURNSTILE_TEST_KEY = /^[123]x0{10,}/i;

/** Same rule as server/captcha/service.js: hex or base64 holding at least 32 bytes. */
function captchaKeyLongEnough(raw) {
  const value = String(raw ?? "").trim();
  if (!value) return false;
  if (/^[0-9a-f]+$/i.test(value) && value.length % 2 === 0) return value.length / 2 >= 32;
  return /^[A-Za-z0-9+/_-]+=*$/.test(value) && Buffer.from(value, "base64").length >= 32;
}

export function databaseNameFromUri(uri) {
  try {
    const withoutScheme = String(uri ?? "").replace(/^mongodb(\+srv)?:\/\//i, "");
    const afterHost = withoutScheme.slice(withoutScheme.indexOf("/") + 1);
    if (!withoutScheme.includes("/")) return "";
    return decodeURIComponent(afterHost.split("?")[0] ?? "");
  } catch {
    return "";
  }
}

/**
 * @param {object} settings  server config plus `env` (process.env) for values config does not keep
 * @returns {{ fatal: string[], warnings: string[] }}
 */
export function checkProductionConfig(settings, env = {}) {
  const fatal = [];
  const warnings = [];
  if (settings.nodeEnv !== "production") return { fatal, warnings };

  // --- Database -------------------------------------------------------------
  if (!env.MONGODB_URI) {
    fatal.push("MONGODB_URI is not set. Production must name its own database; the local default is not used.");
  } else {
    const name = databaseNameFromUri(settings.mongodbUri);
    if (!name) {
      fatal.push("MONGODB_URI does not name a database. Add the database name after the host.");
    } else if (NON_PRODUCTION_DATABASE.test(name)) {
      fatal.push(`MONGODB_URI names "${name}", which is reserved for tests, the usability study, or local runs.`);
    }
    if (env.MONGODB_URI_TEST && env.MONGODB_URI_TEST === env.MONGODB_URI) {
      fatal.push("MONGODB_URI and MONGODB_URI_TEST are the same. Automated tests erase their database.");
    }
  }
  if (env.MONGODB_URI_TEST) {
    warnings.push("MONGODB_URI_TEST is set on this host. Remove it; tests must never run here.");
  }

  // --- Email ----------------------------------------------------------------
  const puzzleSignup = settings.signupMode === "puzzle";
  if (settings.emailAdapter === "memory") {
    fatal.push("EMAIL_ADAPTER=memory: verification emails would never be sent. Unset it and configure Resend.");
  } else if (!puzzleSignup && (!settings.resendApiKey || !settings.emailFrom)) {
    warnings.push("RESEND_API_KEY or EMAIL_FROM is missing. Sign-up stays closed until both are set.");
  }
  if ((env.EXPOSE_DEV_VERIFICATION_CODE ?? "") === "1") {
    warnings.push("EXPOSE_DEV_VERIFICATION_CODE is set. It is ignored in production; remove it.");
  }

  // --- Sign-up protection -----------------------------------------------------
  if (puzzleSignup) {
    // The puzzle replaces Turnstile and the emailed code, so their settings are not needed.
    warnings.push(
      "SIGNUP_MODE=puzzle: accounts are created without confirming the email address "
      + "(emailVerified: false). Meant for the usability study, not for a public launch.",
    );
    if (!captchaKeyLongEnough(settings.captchaSecretKey)) {
      warnings.push("CAPTCHA_SECRET_KEY is missing or shorter than 32 bytes. Sign-up stays closed until it is set.");
    }
  } else {
    if (!settings.registrationCodePepper) {
      warnings.push("REGISTRATION_CODE_PEPPER is missing. Sign-up stays closed until it is set.");
    }
    if (!settings.turnstileSiteKey || !settings.turnstileSecretKey) {
      warnings.push("Turnstile keys are missing. Sign-up stays closed until both are set.");
    } else if (TURNSTILE_TEST_KEY.test(settings.turnstileSiteKey) || TURNSTILE_TEST_KEY.test(settings.turnstileSecretKey)) {
      warnings.push("Turnstile is using Cloudflare's test keys. They are refused in production; sign-up stays closed.");
    }
    const localOnlyHosts = settings.turnstileAllowedHostnames.every((host) => host === "localhost" || host === "127.0.0.1");
    if (localOnlyHosts) {
      warnings.push("TURNSTILE_ALLOWED_HOSTNAMES lists only local names. Set it to the frontend hostname or sign-up checks will fail.");
    }
  }

  // --- Frontend proxy ---------------------------------------------------------
  if (settings.allowedOrigins.length === 0) {
    warnings.push(
      "ALLOWED_ORIGINS is empty. Only pages served by this server itself can change data. "
      + "Behind a separate frontend host, set it to that site's origin.",
    );
  }
  if (settings.trustProxyHops === 0) {
    warnings.push(
      "TRUST_PROXY_HOPS is 0. Behind a proxy or load balancer every visitor shares one address for sign-up limits.",
    );
  } else if (!settings.proxySharedSecret) {
    warnings.push(
      "TRUST_PROXY_HOPS is set but PROXY_SHARED_SECRET is not. A visitor who reaches this server "
      + "around the frontend proxy passes through fewer proxies and could choose the address their "
      + "sign-up attempts are counted against.",
    );
  }

  return { fatal, warnings };
}
