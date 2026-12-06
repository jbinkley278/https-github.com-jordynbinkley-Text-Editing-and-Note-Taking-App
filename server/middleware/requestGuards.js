import crypto from "node:crypto";

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Header the frontend proxy adds to every request it forwards (see docs/deployment-runbook.md). */
export const PROXY_SECRET_HEADER = "x-groupflow-proxy-secret";

/**
 * Normalizes one configured origin to "scheme://host[:port]".
 * Returns null for anything that is not a plain http(s) origin, including "*":
 * a wildcard must never be combined with cookies.
 */
export function normalizeOrigin(raw) {
  const value = String(raw ?? "").trim();
  if (!value || value.includes("*")) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Decides whether a request may change data, judged by where the browser says
 * it came from. Session cookies are sent automatically, so a state-changing
 * request must come from GroupFlow's own pages.
 *
 * - Safe methods (GET, HEAD, OPTIONS) are not checked.
 * - A browser sends Origin on every POST/PATCH/PUT/DELETE. It must be one of
 *   allowedOrigins, or, when none are configured (local development, single
 *   host), it must match the Host the request was sent to.
 * - Without Origin, Sec-Fetch-Site decides: only "same-origin" or "none".
 * - With neither header the caller is not a browser (curl, tests, scripts) and
 *   cannot be riding on someone else's cookies.
 */
export function isRequestOriginAllowed({ method, origin, secFetchSite, host, allowedOrigins = [] }) {
  if (!UNSAFE_METHODS.has(String(method ?? "").toUpperCase())) return true;

  if (origin !== undefined && origin !== null && origin !== "") {
    const normalized = normalizeOrigin(origin);
    if (!normalized) return false; // includes the literal "null" origin
    if (allowedOrigins.length > 0) return allowedOrigins.includes(normalized);
    return new URL(normalized).host === String(host ?? "").toLowerCase();
  }

  if (secFetchSite) {
    const site = String(secFetchSite).toLowerCase();
    return site === "same-origin" || site === "none";
  }
  return true;
}

export function createOriginGuard({ allowedOrigins = [] } = {}) {
  return function originGuard(req, res, next) {
    const allowed = isRequestOriginAllowed({
      method: req.method,
      origin: req.get("origin"),
      secFetchSite: req.get("sec-fetch-site"),
      host: req.get("host"),
      allowedOrigins,
    });
    if (allowed) return next();
    return res.status(403).json({
      error: "This request did not come from the GroupFlow site, so it was not accepted.",
    });
  };
}

/** API answers are per-user. No browser, proxy, or CDN may store them. */
export function noStore(_req, res, next) {
  res.setHeader("Cache-Control", "private, no-store");
  next();
}

function secretsMatch(given, expected) {
  const a = crypto.createHash("sha256").update(String(given ?? "")).digest();
  const b = crypto.createHash("sha256").update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * When a proxy secret is configured, only requests that carry it are served.
 * That makes the frontend proxy the single way in, which is what
 * TRUST_PROXY_HOPS assumes: a visitor who calls the backend's own address
 * directly would otherwise pass through one proxy fewer and could choose the
 * address their sign-up attempts are counted against.
 *
 * Exempt paths stay reachable directly (the host's health check).
 */
export function createProxyGate({ secret = "", exemptPaths = [] } = {}) {
  const exempt = new Set(exemptPaths);
  return function proxyGate(req, res, next) {
    if (!secret) return next();
    if (exempt.has(req.path)) return next();
    if (secretsMatch(req.get(PROXY_SECRET_HEADER), secret)) return next();
    return res.status(403).json({
      error: "This address is not open to visitors. Use the GroupFlow site instead.",
    });
  };
}
