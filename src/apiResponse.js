/**
 * Turns a raw HTTP answer into the { ok, status, data } shape the app uses.
 *
 * The GroupFlow API always answers in JSON. When the browser gets anything
 * else for an /api request (an HTML error page from a proxy or host, a
 * gateway timeout, a "not found" page because the request never reached the
 * API), the API itself did not answer. That is reported as a failure with a
 * message a person can act on, never as success and never as raw markup.
 */

export const SERVER_UNAVAILABLE_MESSAGE =
  "GroupFlow's server is not responding right now. It may be starting up. Wait a minute, then try again.";

export const UPLOAD_REJECTED_MESSAGE =
  "The file was rejected as too large before it reached GroupFlow. Attachments can be up to 10 MB.";

function looksLikeJson(contentType) {
  return /\bjson\b/i.test(String(contentType ?? ""));
}

export function interpretApiResponse({ status, contentType = "", text = "" }) {
  const httpOk = status >= 200 && status < 300;
  const body = String(text ?? "");

  if (!body.trim()) {
    // An empty body is fine for a JSON API (for example 204); an empty error is not informative.
    return httpOk || looksLikeJson(contentType) || status === 401 || status === 403 || status === 404
      ? { ok: httpOk, status, data: {} }
      : { ok: false, status, data: { error: SERVER_UNAVAILABLE_MESSAGE, serverUnavailable: true } };
  }

  let parsed;
  let isJson = false;
  try {
    parsed = JSON.parse(body);
    isJson = parsed !== null && typeof parsed === "object";
  } catch {
    isJson = false;
  }

  if (isJson) return { ok: httpOk, status, data: parsed };

  // Not JSON: something other than the API answered.
  const error = status === 413 ? UPLOAD_REJECTED_MESSAGE : SERVER_UNAVAILABLE_MESSAGE;
  return { ok: false, status, data: { error, serverUnavailable: true } };
}

/** True when a session check failed for a reason other than "not signed in". */
export function isServerProblem(result) {
  if (!result) return true;
  if (result.ok) return false;
  if (result.data?.serverUnavailable) return true;
  return result.status === 0 || result.status >= 500;
}
