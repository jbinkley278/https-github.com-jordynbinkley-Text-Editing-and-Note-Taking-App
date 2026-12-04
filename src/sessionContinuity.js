/** sessionStorage key for an invitation code captured while signed out. */
export const PENDING_INVITE_KEY = "gf.pendingInviteCode";

export function normalizeInviteCode(code) {
  return String(code ?? "").trim();
}

/** Remember a join code across login / registration / verification. */
export function rememberPendingInvite(storage, code) {
  const normalized = normalizeInviteCode(code);
  if (!normalized || !storage) return null;
  storage.setItem(PENDING_INVITE_KEY, normalized);
  return normalized;
}

export function peekPendingInvite(storage) {
  if (!storage) return null;
  return normalizeInviteCode(storage.getItem(PENDING_INVITE_KEY)) || null;
}

export function clearPendingInvite(storage) {
  storage?.removeItem(PENDING_INVITE_KEY);
}

/**
 * Where to send the user after a successful sign-in / email verification.
 * Pending invite takes priority so signed-out invite links survive auth.
 */
export function postAuthHash({ pendingInviteCode, hasActiveGroup }) {
  const code = normalizeInviteCode(pendingInviteCode);
  if (code) return `#/join/${encodeURIComponent(code)}`;
  return hasActiveGroup ? "#/dashboard" : "#/groups";
}
