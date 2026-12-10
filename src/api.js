import { interpretApiResponse } from "./apiResponse.js";

/**
 * JSON fetch helper. Auth uses HttpOnly cookies — never store credentials in localStorage.
 * Paths are relative ("/api/..."), so the browser always talks to the page's own origin.
 * A network failure rejects (callers show their own message); an answer that is not
 * JSON is reported as "server not responding" (see apiResponse.js).
 */
export async function api(path, { method = "GET", body, headers } = {}) {
  const response = await fetch(path, {
    method,
    credentials: "include",
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  return interpretApiResponse({
    status: response.status,
    contentType: response.headers.get("content-type") ?? "",
    text: await response.text(),
  });
}

export function fetchCurrentUser() {
  return api("/api/auth/me");
}

export function fetchRegistrationConfig() {
  return api("/api/auth/registration-config");
}

export function registerUser(fields) {
  return api("/api/auth/register", { method: "POST", body: fields });
}

/** Sign-up puzzle (SIGNUP_MODE=puzzle). kind: "slider" or the non-visual "question". */
export function fetchPuzzleChallenge(kind = "slider") {
  return api(`/api/captcha/new${kind === "question" ? "?kind=question" : ""}`);
}

export function verifyPuzzleAttempt(body) {
  return api("/api/captcha/verify", { method: "POST", body });
}

export function verifyEmail(fields) {
  return api("/api/auth/verify-email", { method: "POST", body: fields });
}

export function resendVerificationCode(fields) {
  return api("/api/auth/resend-code", { method: "POST", body: fields });
}

export function loginUser(fields) {
  return api("/api/auth/login", { method: "POST", body: fields });
}

export function logoutUser() {
  return api("/api/auth/logout", { method: "POST", body: {} });
}

export function listGroups() {
  return api("/api/groups");
}

export function createGroup(fields) {
  return api("/api/groups", { method: "POST", body: fields });
}

export function fetchGroup(groupId) {
  return api(`/api/groups/${encodeURIComponent(groupId)}`);
}

export function fetchGroupMembers(groupId) {
  return api(`/api/groups/${encodeURIComponent(groupId)}/members`);
}

export function fetchMemberProfile(groupId, memberId) {
  return api(
    `/api/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberId)}`,
  );
}

export function createInvitation(groupId) {
  return api(`/api/groups/${encodeURIComponent(groupId)}/invitations`, {
    method: "POST",
    body: {},
  });
}

export function revokeInvitation(groupId, inviteId) {
  return api(
    `/api/groups/${encodeURIComponent(groupId)}/invitations/${encodeURIComponent(inviteId)}/revoke`,
    { method: "POST", body: {} },
  );
}

export function previewInvitation(code) {
  return api(`/api/groups/invitations/preview?code=${encodeURIComponent(code)}`);
}

export function joinGroup(code) {
  return api("/api/groups/join", { method: "POST", body: { code } });
}

export function listTasks(groupId) {
  return api(`/api/groups/${encodeURIComponent(groupId)}/tasks`);
}

export function createTask(groupId, fields) {
  return api(`/api/groups/${encodeURIComponent(groupId)}/tasks`, {
    method: "POST",
    body: fields,
  });
}

export function updateTask(groupId, taskId, fields) {
  return api(`/api/groups/${encodeURIComponent(groupId)}/tasks/${encodeURIComponent(taskId)}`, {
    method: "PATCH",
    body: fields,
  });
}

export function deleteTask(groupId, taskId) {
  return api(`/api/groups/${encodeURIComponent(groupId)}/tasks/${encodeURIComponent(taskId)}`, {
    method: "DELETE",
  });
}

export function listMessages(groupId) {
  return api(`/api/groups/${encodeURIComponent(groupId)}/messages`);
}

export function sendMessage(groupId, { text = "", attachmentId = null } = {}) {
  const body = { text };
  if (attachmentId) body.attachmentId = attachmentId;
  return api(`/api/groups/${encodeURIComponent(groupId)}/messages`, {
    method: "POST",
    body,
  });
}

export function attachmentDownloadUrl(groupId, attachmentId, { inline = false } = {}) {
  const base = `/api/groups/${encodeURIComponent(groupId)}/attachments/${encodeURIComponent(attachmentId)}`;
  return inline ? `${base}?disposition=inline` : base;
}

/**
 * Upload a chat attachment (multipart). Optional onProgress(0–100).
 */
export function uploadAttachment(groupId, file, { onProgress } = {}) {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/groups/${encodeURIComponent(groupId)}/messages/attachments`);
    xhr.withCredentials = true;
    xhr.responseType = "text";
    if (typeof onProgress === "function") {
      xhr.upload.onprogress = (event) => {
        if (!event.lengthComputable) return;
        onProgress(Math.round((event.loaded / event.total) * 100));
      };
    }
    xhr.onload = () => {
      resolve(interpretApiResponse({
        status: xhr.status,
        contentType: xhr.getResponseHeader("content-type") ?? "",
        text: xhr.responseText ?? "",
      }));
    };
    xhr.onerror = () => {
      resolve({ ok: false, status: 0, data: { error: "Could not reach the server." } });
    };
    const form = new FormData();
    form.append("file", file, file.name);
    xhr.send(form);
  });
}

export function deleteAttachment(groupId, attachmentId) {
  return api(
    `/api/groups/${encodeURIComponent(groupId)}/attachments/${encodeURIComponent(attachmentId)}`,
    { method: "DELETE" },
  );
}

export function fetchUnreadCount(groupId) {
  return api(`/api/groups/${encodeURIComponent(groupId)}/messages/unread`);
}

export function markMessagesRead(groupId, upToMessageId) {
  return api(`/api/groups/${encodeURIComponent(groupId)}/messages/read`, {
    method: "POST",
    body: { upToMessageId },
  });
}

export function listEvents(groupId) {
  return api(`/api/groups/${encodeURIComponent(groupId)}/events`);
}

export function createEvent(groupId, fields) {
  return api(`/api/groups/${encodeURIComponent(groupId)}/events`, {
    method: "POST",
    body: fields,
  });
}

export function updateEvent(groupId, eventId, fields) {
  return api(`/api/groups/${encodeURIComponent(groupId)}/events/${encodeURIComponent(eventId)}`, {
    method: "PATCH",
    body: fields,
  });
}

export function deleteEvent(groupId, eventId) {
  return api(`/api/groups/${encodeURIComponent(groupId)}/events/${encodeURIComponent(eventId)}`, {
    method: "DELETE",
  });
}

export function listActivity(groupId, { limit, actorId } = {}) {
  const params = new URLSearchParams();
  if (limit != null) params.set("limit", String(limit));
  if (actorId) params.set("actorId", actorId);
  const query = params.toString();
  return api(`/api/groups/${encodeURIComponent(groupId)}/activity${query ? `?${query}` : ""}`);
}

export function fetchActivitySummary(groupId) {
  return api(`/api/groups/${encodeURIComponent(groupId)}/activity/summary`);
}

const groupPath = (groupId, rest = "") => `/api/groups/${encodeURIComponent(groupId)}${rest}`;

/** FR-11. `today` is the browser's local date (YYYY-MM-DD) so "due tomorrow" matches the user's day. */
export function listNotifications(groupId, today) {
  return api(groupPath(groupId, `/notifications?today=${encodeURIComponent(today)}`));
}

export function markNotificationsSeen(groupId) {
  return api(groupPath(groupId, "/notifications/seen"), { method: "POST", body: {} });
}

/** FR-15 */
export function listFiles(groupId) {
  return api(groupPath(groupId, "/files"));
}

export function listNotes(groupId) {
  return api(groupPath(groupId, "/notes"));
}

export function createNote(groupId, fields) {
  return api(groupPath(groupId, "/notes"), { method: "POST", body: fields });
}

export function updateNote(groupId, noteId, fields) {
  return api(groupPath(groupId, `/notes/${encodeURIComponent(noteId)}`), { method: "PATCH", body: fields });
}

export function deleteNote(groupId, noteId) {
  return api(groupPath(groupId, `/notes/${encodeURIComponent(noteId)}`), { method: "DELETE" });
}

/** FR-16 */
export function fetchFeedbackOverview(groupId) {
  return api(groupPath(groupId, "/feedback"));
}

export function fetchMemberFeedback(groupId, memberId) {
  return api(groupPath(groupId, `/feedback/${encodeURIComponent(memberId)}`));
}

export function saveFeedback(groupId, memberId, fields) {
  return api(groupPath(groupId, `/feedback/${encodeURIComponent(memberId)}`), { method: "PUT", body: fields });
}
