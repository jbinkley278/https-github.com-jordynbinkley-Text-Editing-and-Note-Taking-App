import {
  createGroup as createGroupRequest,
  createInvitation,
  createTask as createTaskRequest,
  deleteTask as deleteTaskRequest,
  fetchActivitySummary,
  fetchCurrentUser,
  fetchGroup,
  fetchGroupMembers,
  fetchMemberProfile,
  fetchUnreadCount,
  joinGroup,
  createEvent as createEventRequest,
  deleteAttachment,
  deleteEvent as deleteEventRequest,
  listActivity,
  listEvents,
  listGroups,
  listMessages,
  listTasks,
  fetchPuzzleChallenge,
  fetchRegistrationConfig,
  loginUser,
  logoutUser,
  markMessagesRead as markMessagesReadRequest,
  previewInvitation,
  registerUser,
  resendVerificationCode,
  revokeInvitation,
  sendMessage,
  updateEvent as updateEventRequest,
  updateTask as updateTaskRequest,
  uploadAttachment,
  verifyEmail,
  verifyPuzzleAttempt,
  listNotifications,
  markNotificationsSeen,
  listFiles,
  listNotes,
  createNote as createNoteRequest,
  updateNote as updateNoteRequest,
  deleteNote as deleteNoteRequest,
  fetchFeedbackOverview,
  fetchMemberFeedback,
  saveFeedback as saveFeedbackRequest,
} from "./api.js";
import { feedbackView, filesView, memberFeedbackCard, notificationsView } from "./collabViews.js";
import {
  ACTIVE_GROUP_KEY,
  emptyWorkspaceState, toDateKey, validateTask,
} from "./store.js";
import {
  authView, boardView, calendarView, chatView, createGroupView, dashboardView, groupMembersView,
  groupsHomeView, initials, inviteView, joinGroupView, notFoundView, progressView,
  serverProblemView,
} from "./views.js";
import { mountPuzzleCaptcha } from "./puzzleCaptcha.js";
import { isServerProblem, SERVER_UNAVAILABLE_MESSAGE } from "./apiResponse.js";
import { isLandingRoute } from "./landing.js";
import { populateAssigneeSelect } from "./assigneeSelect.js";
import {
  chatObserverRoot,
  contiguousVisibleUpToId,
  initialScrollMessageId,
  isNearBottom,
} from "./chatReadPolicy.js";
import { createGenerationGate } from "./asyncScope.js";
import { changedEventFields, changedTaskFields } from "./patchDiff.js";
import {
  clearPendingInvite,
  peekPendingInvite,
  postAuthHash,
  rememberPendingInvite,
} from "./sessionContinuity.js";

/** Poll interval while Group Chat is open (simple HTTP refresh; expected delay up to this). */
const CHAT_POLL_MS = 3000;
/** Same modest interval for dashboard/sidebar unread counts. */
const UNREAD_POLL_MS = CHAT_POLL_MS;
/** Debounce viewport → read-cursor POSTs while scrolling. */
const MARK_READ_DEBOUNCE_MS = 120;
/** Notifications are checked on every 5th unread poll (about every 15 seconds). */
const NOTIF_POLL_EVERY = 5;
let notifPollTick = 0;

const tasksLoadGate = createGenerationGate();
const messagesLoadGate = createGenerationGate();
const eventsLoadGate = createGenerationGate();
const activityLoadGate = createGenerationGate();
const unreadLoadGate = createGenerationGate();
const profileLoadGate = createGenerationGate();
const notificationsLoadGate = createGenerationGate();
const filesLoadGate = createGenerationGate();
const feedbackLoadGate = createGenerationGate();
const groupSelectGate = createGenerationGate();
/** A slow poll must finish (or fail) before the next tick starts another one. */
let chatPollInFlight = false;
let unreadPollInFlight = false;

const main = document.querySelector("#main");
const workspaceShell = document.querySelector("#workspace-shell");
const taskDialog = document.querySelector("#task-dialog");
const taskForm = document.querySelector("#task-form");
const eventDialog = document.querySelector("#event-dialog");
const eventForm = document.querySelector("#event-form");
const toast = document.querySelector("#toast");
const logoutButton = document.querySelector("#logout-btn");
const userNameEl = document.querySelector("#user-name");
const avatar = document.querySelector("#current-user");
const groupNameEl = document.querySelector("#group-name");
const notifLink = document.querySelector("#notif-link");
const noteDialog = document.querySelector("#note-dialog");
const noteForm = document.querySelector("#note-form");
/** Last group opened in this browser, so the next sign-in goes straight to its dashboard. */
const LAST_GROUP_KEY = "gf.lastGroupId";

/** @type {{ id: string, name: string, email: string } | null} */
let sessionUser = null;
/** @type {{ id: string, name: string, description?: string, role: string, roleLabel: string } | null} */
let activeGroup = null;
/** @type {Array<{ id: string, name: string, email: string, role: string, roleLabel: string }>} */
let groupMembers = [];
/** @type {ReturnType<typeof emptyWorkspaceState> | null} */
let state = null;
/** @type {{ id: string, code: string, expiresAt: string } | null} */
let latestInvite = null;
let tasksLoading = false;
let tasksError = "";
let chatLoading = false;
let chatError = "";
let chatSendError = "";
let chatSending = false;
let chatDraft = "";
/** @type {File | null} */
let chatPendingFile = null;
// The upload already stored for chatPendingFile, so retrying a failed send
// reuses it instead of uploading the same file again.
let chatUploaded = null; // { file, id }
/** @type {number | null} */
let chatUploadProgress = null;
/** @type {ReturnType<typeof setInterval> | null} */
let chatPollTimer = null;
/** @type {ReturnType<typeof setInterval> | null} */
let unreadPollTimer = null;
/** @type {number | null} */
let unreadCount = null;
let unreadLoading = false;
let unreadError = "";
/** Server-backed per-user/per-group read cursor id (from unread/read APIs). */
let lastReadMessageId = null;
/** @type {IntersectionObserver | null} */
let chatReadObserver = null;
/** Message ids currently intersecting the chat viewport. */
let visibleMessageIds = new Set();
/** @type {ReturnType<typeof setTimeout> | null} */
let markReadTimer = null;
/** After sending, pin the transcript to the bottom on the next chat paint. */
let chatForceScrollBottom = false;
let eventsLoading = false;
let eventsError = "";
/** @type {Array<object>} */
let activityFeed = [];
/** @type {object | null} */
let activitySummary = null;
let activityLoading = false;
let activityError = "";
/** @type {object | null} */
let memberProfile = null;
let profileLoading = false;
let profileError = "";
/** @type {string | null} */
let loadedProfileId = null;
let membersLoading = false;
let membersError = "";
let selectedDate = toDateKey(new Date());
let editingEventId = null;
/** @type {Array<{ id?: string, title: string, done: boolean }>} */
let draftSubtasks = [];
/** FR-11 notifications for the open group. */
let notifications = null;
let notificationsLoading = false;
let notificationsError = "";
let notifPollInFlight = false;
/** Items that were new when the list was opened; they stay highlighted while it is open. */
let notificationsHighlight = new Set();
/** FR-15 shared files and notes. */
let groupFiles = [];
let groupNotes = [];
let filesLoading = false;
let notesLoading = false;
let filesError = "";
let notesError = "";
let editingNoteId = null;
/** FR-16 peer feedback: overview page and the profile currently open. */
let feedbackOverview = null;
let feedbackLoading = false;
let feedbackError = "";
let memberFeedback = null;
let memberFeedbackFor = null;
let memberFeedbackLoading = false;
let memberFeedbackError = "";
let feedbackSaving = false;
let feedbackFormError = "";
let feedbackFieldErrors = {};

let editingId = null;
/** Task / meeting exactly as shown when its dialog opened (base for minimal PATCH bodies). */
let editingTaskOriginal = null;
let editingEventOriginal = null;
let boardFilter = "all";
const now = new Date();
let calMonth = { year: now.getFullYear(), month: now.getMonth() };
let groupsCache = [];

function browserTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function today() { return toDateKey(new Date()); }

function syncMembersIntoState() {
  if (!state) return;
  state.members = groupMembers.map((m) => ({
    id: m.id,
    name: m.name,
    role: m.roleLabel,
  }));
}

let toastTimer;
function showToast(text) {
  toast.textContent = text;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2500);
}

function currentRoute() {
  const parts = location.hash.replace(/^#\/?/, "").split("/");
  const [page = "dashboard", param, extra] = parts;
  return { page, param, extra };
}

function isAuthRoute(page) {
  return page === "login" || page === "register" || page === "verify";
}

const PENDING_REG_KEY = "gf.pendingRegistration";
let pendingRegistration = null;
let registrationConfigCache = null;
let turnstileWidgetId = null;
let turnstileScriptRequested = false;
/** The sign-up puzzle on screen, when the server runs SIGNUP_MODE=puzzle. */
let puzzleController = null;

/**
 * Cloudflare's script is fetched only when the email sign-up mode is about to
 * show its widget. The landing page, sign-in, and puzzle sign-up never load it.
 */
function ensureTurnstileScript() {
  if (window.turnstile || turnstileScriptRequested) return;
  turnstileScriptRequested = true;
  const script = document.createElement("script");
  script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  script.async = true;
  document.head.append(script);
}

function disposePuzzle() {
  puzzleController?.destroy();
  puzzleController = null;
}

/** Shows sign-up problems in place, so typed values and a solved puzzle are kept. */
function showRegisterErrors(form, { error = "", fields = {} } = {}) {
  const top = document.querySelector("#auth-form-error");
  if (top) top.textContent = error;
  for (const slot of form.querySelectorAll("[data-error]")) {
    slot.textContent = fields[slot.dataset.error] ?? "";
  }
  for (const name of ["name", "email", "password"]) {
    const input = form.elements[name];
    if (!input) continue;
    if (fields[name]) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }
  form.querySelector('[aria-invalid="true"]')?.focus();
}
let resendCooldownTimer = null;

function loadPendingRegistration() {
  if (pendingRegistration) return pendingRegistration;
  try {
    const raw = sessionStorage.getItem(PENDING_REG_KEY);
    if (!raw) return null;
    pendingRegistration = JSON.parse(raw);
    return pendingRegistration;
  } catch {
    return null;
  }
}

function savePendingRegistration(pending) {
  pendingRegistration = pending;
  if (pending) sessionStorage.setItem(PENDING_REG_KEY, JSON.stringify(pending));
  else sessionStorage.removeItem(PENDING_REG_KEY);
}

function clearResendCooldownTimer() {
  if (resendCooldownTimer) {
    clearInterval(resendCooldownTimer);
    resendCooldownTimer = null;
  }
}

function resendButtonState(pending) {
  const availableAt = pending?.resendAvailableAt ? Date.parse(pending.resendAvailableAt) : 0;
  const remainingMs = Math.max(0, availableAt - Date.now());
  if (remainingMs <= 0) {
    return { resendLabel: "Resend code", resendDisabled: false };
  }
  const seconds = Math.ceil(remainingMs / 1000);
  return {
    resendLabel: `Resend code (${seconds}s)`,
    resendDisabled: true,
  };
}

function mountTurnstile() {
  const host = document.querySelector("#cf-turnstile");
  if (!host || !window.turnstile) return;
  if (turnstileWidgetId != null) {
    try { window.turnstile.remove(turnstileWidgetId); } catch { /* ignore */ }
    turnstileWidgetId = null;
  }
  const sitekey = host.dataset.sitekey;
  if (!sitekey) return;
  turnstileWidgetId = window.turnstile.render(host, {
    sitekey,
    action: "register",
  });
}

function readTurnstileToken() {
  if (window.turnstile && turnstileWidgetId != null) {
    try {
      return window.turnstile.getResponse(turnstileWidgetId) || "";
    } catch {
      return "";
    }
  }
  const input = document.querySelector('[name="cf-turnstile-response"]');
  return input?.value ?? "";
}

function resetTurnstile() {
  if (window.turnstile && turnstileWidgetId != null) {
    try { window.turnstile.reset(turnstileWidgetId); } catch { /* ignore */ }
  }
}

function stopChatPolling() {
  if (chatPollTimer) {
    clearInterval(chatPollTimer);
    chatPollTimer = null;
  }
}

function stopUnreadPolling() {
  if (unreadPollTimer) {
    clearInterval(unreadPollTimer);
    unreadPollTimer = null;
  }
}

function stopChatReadObserver() {
  if (markReadTimer) {
    clearTimeout(markReadTimer);
    markReadTimer = null;
  }
  if (chatReadObserver) {
    chatReadObserver.disconnect();
    chatReadObserver = null;
  }
  visibleMessageIds = new Set();
}

/** True while the public landing page is showing and workspace activity is paused. */
let landingSuspended = false;

/**
 * The public landing page shares this document with the workspace. While it is
 * showing, nothing in the workspace may keep polling, observing, or holding a
 * modal dialog open behind it.
 */
function suspendWorkspaceForLanding() {
  landingSuspended = true;
  stopChatPolling();
  stopUnreadPolling();
  stopChatReadObserver();
  clearResendCooldownTimer();
  disposePuzzle();
  if (taskDialog.open) taskDialog.close();
  if (eventDialog.open) eventDialog.close();
  if (noteDialog.open) noteDialog.close();
}

/** Leaving the landing page for a workspace view: resume what was paused, once. */
function resumeWorkspaceAfterLanding() {
  if (!landingSuspended) return;
  landingSuspended = false;
  if (!sessionUser || !activeGroup) return;
  startUnreadPolling();
  loadUnread({ quiet: true }).catch(() => {});
}

function clearGroupState() {
  stopChatPolling();
  stopUnreadPolling();
  stopChatReadObserver();
  groupSelectGate.invalidate();
  invalidateTasksLoad();
  messagesLoadGate.invalidate();
  invalidateEventsLoad();
  activityLoadGate.invalidate();
  unreadLoadGate.invalidate();
  profileLoadGate.invalidate();
  activeGroup = null;
  groupMembers = [];
  state = null;
  latestInvite = null;
  tasksLoading = false;
  tasksError = "";
  chatLoading = false;
  chatError = "";
  chatSendError = "";
  chatSending = false;
  chatDraft = "";
  chatPendingFile = null;
  chatUploadProgress = null;
  chatForceScrollBottom = false;
  unreadCount = null;
  unreadLoading = false;
  unreadError = "";
  lastReadMessageId = null;
  eventsLoading = false;
  eventsError = "";
  activityFeed = [];
  activitySummary = null;
  activityLoading = false;
  activityError = "";
  memberProfile = null;
  profileLoading = false;
  profileError = "";
  loadedProfileId = null;
  membersLoading = false;
  membersError = "";
  selectedDate = toDateKey(new Date());
  editingEventId = null;
  draftSubtasks = [];
  boardFilter = "all";
  editingId = null;
  sessionStorage.removeItem(ACTIVE_GROUP_KEY);
  groupNameEl.textContent = "";
  notificationsLoadGate.invalidate();
  filesLoadGate.invalidate();
  feedbackLoadGate.invalidate();
  notifications = null;
  notificationsLoading = false;
  notificationsError = "";
  groupFiles = [];
  groupNotes = [];
  filesLoading = false;
  notesLoading = false;
  filesError = "";
  notesError = "";
  editingNoteId = null;
  feedbackOverview = null;
  feedbackLoading = false;
  feedbackError = "";
  memberFeedback = null;
  memberFeedbackFor = null;
  memberFeedbackLoading = false;
  memberFeedbackError = "";
  feedbackSaving = false;
  feedbackFormError = "";
  feedbackFieldErrors = {};
  updateChatBadge();
  updateNotificationBadge();
}

function applyWorkspaceState() {
  if (!activeGroup || !sessionUser) {
    state = null;
    return;
  }
  state = emptyWorkspaceState(activeGroup, sessionUser.id);
  syncMembersIntoState();
}

// A save replaces the list locally and makes any load in flight stale. That
// load can no longer clear its own loading flag, so clear it here.
function invalidateTasksLoad() {
  tasksLoadGate.invalidate();
  tasksLoading = false;
}

function invalidateEventsLoad() {
  eventsLoadGate.invalidate();
  eventsLoading = false;
}

async function loadTasks({ quiet = false, keepOnError = false } = {}) {
  if (!activeGroup || !state) return { ok: false };
  const groupId = activeGroup.id;
  const scope = tasksLoadGate.begin();
  if (!quiet) {
    tasksLoading = true;
    tasksError = "";
  }
  const result = await listTasks(groupId);
  if (!scope.isCurrent() || activeGroup?.id !== groupId || !state) {
    return { ok: false, stale: true };
  }
  tasksLoading = false;
  if (!result.ok && keepOnError) return result;
  if (!result.ok) {
    tasksError = result.data.error ?? "Could not load tasks.";
    state.tasks = [];
    return result;
  }
  tasksError = "";
  state.tasks = result.data.tasks ?? [];
  syncMembersIntoState();
  return result;
}

async function loadActivity({ quiet = false, keepOnError = false } = {}) {
  if (!activeGroup || !state) return { ok: false };
  const groupId = activeGroup.id;
  const scope = activityLoadGate.begin();
  if (!quiet) {
    activityLoading = true;
    activityError = "";
  }
  const [feedResult, summaryResult] = await Promise.all([
    listActivity(groupId, { limit: 50 }),
    fetchActivitySummary(groupId),
  ]);
  if (!scope.isCurrent() || activeGroup?.id !== groupId) {
    return { ok: false, stale: true };
  }
  // Any current result ends loading, including a quiet one that replaced
  // a non-quiet load still in flight (that load returns stale above).
  activityLoading = false;
  if ((!feedResult.ok || !summaryResult.ok) && keepOnError) return { ok: false, feedResult, summaryResult };
  if (!feedResult.ok || !summaryResult.ok) {
    activityError = feedResult.data.error ?? summaryResult.data.error ?? "Could not load activity.";
    activityFeed = [];
    activitySummary = null;
    if (state) state.activity = [];
    return { ok: false, feedResult, summaryResult };
  }
  activityError = "";
  activityFeed = feedResult.data.activity ?? [];
  activitySummary = summaryResult.data.summary ?? null;
  if (state) state.activity = activityFeed;
  return { ok: true, feedResult, summaryResult };
}

async function loadMemberProfile(memberId) {
  if (!activeGroup || !memberId) {
    memberProfile = null;
    profileError = "";
    profileLoading = false;
    loadedProfileId = null;
    return { ok: false };
  }
  const groupId = activeGroup.id;
  const scope = profileLoadGate.begin();
  profileLoading = true;
  profileError = "";
  memberProfile = null;
  const result = await fetchMemberProfile(groupId, memberId);
  if (!scope.isCurrent() || activeGroup?.id !== groupId) {
    return { ok: false, stale: true };
  }
  profileLoading = false;
  if (!result.ok) {
    profileError = result.data.error ?? "Could not load member profile.";
    memberProfile = null;
    loadedProfileId = null;
    return result;
  }
  profileError = "";
  memberProfile = result.data.profile ?? null;
  loadedProfileId = memberId;
  return result;
}

function messagesSignature(messages) {
  return (messages ?? []).map((m) => m.id).join(",");
}

function applyMessagesFromServer(messages) {
  // Replace from server (source of truth) to avoid duplicates across refresh/poll cycles.
  const byId = new Map();
  for (const message of messages ?? []) {
    if (message?.id) byId.set(message.id, message);
  }
  state.messages = [...byId.values()].sort((a, b) => {
    const byTime = String(a.createdAt).localeCompare(String(b.createdAt));
    return byTime !== 0 ? byTime : String(a.id).localeCompare(String(b.id));
  });
}

function chatIsVisible() {
  return currentRoute().page === "chat"
    && document.visibilityState === "visible"
    && Boolean(activeGroup);
}

async function loadUnread({ quiet = false } = {}) {
  if (!activeGroup) return { ok: false };
  const groupId = activeGroup.id;
  const scope = unreadLoadGate.begin();
  if (!quiet) {
    unreadLoading = true;
    unreadError = "";
  }
  const result = await fetchUnreadCount(groupId);
  if (!scope.isCurrent() || activeGroup?.id !== groupId) {
    return { ok: false, stale: true };
  }
  // Any current result ends loading, including a quiet one that replaced
  // a non-quiet load still in flight (that load returns stale above).
  unreadLoading = false;
  if (!result.ok) {
    unreadError = result.data.error ?? "Could not load unread messages.";
    unreadCount = null;
    updateChatBadge();
    if (currentRoute().page === "dashboard") renderApp({ focus: false });
    return result;
  }
  unreadError = "";
  unreadCount = Number(result.data.unreadCount) || 0;
  lastReadMessageId = result.data.lastReadMessageId ?? null;
  updateChatBadge();
  if (currentRoute().page === "dashboard") renderApp({ focus: false });
  return result;
}

/**
 * Advance the MongoDB read cursor only through a contiguous visible prefix
 * starting at the first unread message (never skip off-screen history).
 */
async function markVisibleMessagesRead() {
  if (!activeGroup || !state?.messages?.length || !chatIsVisible()) return { ok: false };
  const upToMessageId = contiguousVisibleUpToId(
    state.messages,
    lastReadMessageId,
    visibleMessageIds,
  );
  if (!upToMessageId || upToMessageId === lastReadMessageId) return { ok: false };
  const groupId = activeGroup.id;
  const result = await markMessagesReadRequest(groupId, upToMessageId);
  // The reply belongs to the group that was open when it was sent.
  if (activeGroup?.id !== groupId) return { ok: false, stale: true };
  if (!result.ok) {
    unreadError = result.data.error ?? "Could not update read position.";
    updateChatBadge();
    return result;
  }
  unreadError = "";
  unreadCount = Number(result.data.unreadCount) || 0;
  lastReadMessageId = result.data.lastReadMessageId ?? upToMessageId;
  updateChatBadge();
  if (currentRoute().page === "dashboard") renderApp({ focus: false });
  return result;
}

function scheduleMarkVisibleRead() {
  if (markReadTimer) clearTimeout(markReadTimer);
  markReadTimer = setTimeout(() => {
    markReadTimer = null;
    markVisibleMessagesRead().catch(() => {});
  }, MARK_READ_DEBOUNCE_MS);
}

function startChatReadObserver() {
  stopChatReadObserver();
  if (!chatIsVisible()) return;
  const list = document.querySelector("#messages");
  if (!list) return;

  const root = chatObserverRoot(list);
  chatReadObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const id = entry.target.getAttribute("data-message-id");
      if (!id) continue;
      if (entry.isIntersecting) visibleMessageIds.add(id);
      else visibleMessageIds.delete(id);
    }
    scheduleMarkVisibleRead();
  }, { root, threshold: 0.5 });

  list.querySelectorAll("[data-message-id]").forEach((el) => {
    chatReadObserver.observe(el);
  });
}

function updateChatBadge() {
  const badge = document.querySelector("#chat-badge");
  if (!badge) return;
  if (unreadError) {
    badge.hidden = false;
    badge.textContent = "!";
    badge.setAttribute("aria-label", "Unread count unavailable");
    return;
  }
  if (unreadCount != null && unreadCount > 0) {
    badge.hidden = false;
    badge.textContent = String(unreadCount);
    badge.setAttribute("aria-label", `${unreadCount} unread messages`);
    return;
  }
  badge.hidden = true;
  badge.textContent = "";
  badge.removeAttribute("aria-label");
}

async function loadMessages({ quiet = false } = {}) {
  if (!activeGroup || !state) return { ok: false };
  const groupId = activeGroup.id;
  const scope = messagesLoadGate.begin();
  if (!quiet) {
    chatLoading = true;
    chatError = "";
  }
  const result = await listMessages(groupId);
  if (!scope.isCurrent() || activeGroup?.id !== groupId || !state) {
    return { ok: false, stale: true };
  }
  // Any current result ends loading, including a quiet one that replaced
  // a non-quiet load still in flight (that load returns stale above).
  chatLoading = false;
  if (!result.ok) {
    if (!quiet) {
      chatError = result.data.error ?? "Could not load messages.";
      state.messages = [];
    }
    return result;
  }
  chatError = "";
  const previous = messagesSignature(state.messages);
  const displayed = result.data.messages ?? [];
  applyMessagesFromServer(displayed);
  const next = messagesSignature(state.messages);
  if (quiet && currentRoute().page === "chat" && previous !== next) {
    const input = document.querySelector("#chat-input");
    chatDraft = input && !chatSending ? input.value : chatDraft;
    renderApp({ focus: false });
    if (document.querySelector("#chat-input")) {
      document.querySelector("#chat-input").value = chatDraft;
      document.querySelector("#chat-input").focus();
      const end = chatDraft.length;
      document.querySelector("#chat-input").setSelectionRange?.(end, end);
    }
  }
  return result;
}

function startChatPolling() {
  stopChatPolling();
  chatPollTimer = setInterval(() => {
    if (isLandingRoute() || currentRoute().page !== "chat" || !activeGroup) {
      stopChatPolling();
      return;
    }
    if (chatPollInFlight) return;
    chatPollInFlight = true;
    loadMessages({ quiet: true })
      .catch(() => {})
      .finally(() => { chatPollInFlight = false; });
  }, CHAT_POLL_MS);
}

function startUnreadPolling() {
  stopUnreadPolling();
  if (!activeGroup) return;
  unreadPollTimer = setInterval(() => {
    if (!activeGroup || !sessionUser) {
      stopUnreadPolling();
      return;
    }
    if (isLandingRoute()) {
      suspendWorkspaceForLanding();
      return;
    }
    // Chat view refreshes unread via mark-after-display; still poll when not in chat.
    if (currentRoute().page === "chat" && document.visibilityState === "visible") {
      notifPollTick = (notifPollTick + 1) % NOTIF_POLL_EVERY;
      return;
    }
    notifPollTick = (notifPollTick + 1) % NOTIF_POLL_EVERY;
    if (notifPollTick === 0 && !notifPollInFlight) {
      notifPollInFlight = true;
      loadNotifications({ quiet: true })
        .catch(() => {})
        .finally(() => { notifPollInFlight = false; });
    }
    if (unreadPollInFlight) return;
    unreadPollInFlight = true;
    loadUnread({ quiet: true })
      .catch(() => {})
      .finally(() => { unreadPollInFlight = false; });
  }, UNREAD_POLL_MS);
}

async function loadEvents({ quiet = false, keepOnError = false } = {}) {
  if (!activeGroup || !state) return { ok: false };
  const groupId = activeGroup.id;
  const scope = eventsLoadGate.begin();
  if (!quiet) {
    eventsLoading = true;
    eventsError = "";
  }
  const result = await listEvents(groupId);
  if (!scope.isCurrent() || activeGroup?.id !== groupId || !state) {
    return { ok: false, stale: true };
  }
  eventsLoading = false;
  if (!result.ok && keepOnError) return result;
  if (!result.ok) {
    eventsError = result.data.error ?? "Could not load meetings.";
    state.events = [];
    return result;
  }
  eventsError = "";
  state.events = result.data.events ?? [];
  return result;
}

function updateNotificationBadge() {
  const count = notifications?.newCount ?? 0;
  for (const badge of [document.querySelector("#notif-badge"), document.querySelector("#notif-side-badge")]) {
    if (!badge) continue;
    badge.hidden = !count;
    badge.textContent = count ? String(count) : "";
  }
  notifLink?.setAttribute("aria-label", count ? `Notifications, ${count} new` : "Notifications");
}

async function loadNotifications({ quiet = false } = {}) {
  if (!activeGroup) return { ok: false };
  const groupId = activeGroup.id;
  const scope = notificationsLoadGate.begin();
  if (!quiet) {
    notificationsLoading = true;
    notificationsError = "";
  }
  const result = await listNotifications(groupId, today());
  if (!scope.isCurrent() || activeGroup?.id !== groupId) return { ok: false, stale: true };
  notificationsLoading = false;
  if (!result.ok) {
    if (!quiet) notificationsError = result.data.error ?? "Could not load notifications.";
    return result;
  }
  const before = JSON.stringify(notifications);
  notifications = result.data;
  notificationsError = "";
  updateNotificationBadge();
  if (quiet && before !== JSON.stringify(notifications)) {
    const page = currentRoute().page;
    if (page === "notifications" && !anyDialogOpen()) renderApp({ focus: false });
  }
  return result;
}

/** Opening the list marks everything in it as seen (the "New" highlights stay until the next visit). */
async function markNotificationsSeenNow() {
  if (!activeGroup || !notifications?.newCount) return;
  const groupId = activeGroup.id;
  const result = await markNotificationsSeen(groupId);
  if (!result.ok || activeGroup?.id !== groupId) return;
  notifications = { ...notifications, newCount: 0 };
  updateNotificationBadge();
}

async function loadFilesAndNotes({ quiet = false } = {}) {
  if (!activeGroup) return { ok: false };
  const groupId = activeGroup.id;
  const scope = filesLoadGate.begin();
  if (!quiet) {
    filesLoading = true;
    notesLoading = true;
    filesError = "";
    notesError = "";
  }
  const [filesResult, notesResult] = await Promise.all([listFiles(groupId), listNotes(groupId)]);
  if (!scope.isCurrent() || activeGroup?.id !== groupId) return { ok: false, stale: true };
  filesLoading = false;
  notesLoading = false;
  if (filesResult.ok) {
    groupFiles = filesResult.data.files ?? [];
    filesError = "";
  } else if (!quiet) {
    filesError = filesResult.data.error ?? "Could not load files.";
  }
  if (notesResult.ok) {
    groupNotes = notesResult.data.notes ?? [];
    notesError = "";
  } else if (!quiet) {
    notesError = notesResult.data.error ?? "Could not load notes.";
  }
  return { ok: filesResult.ok && notesResult.ok };
}

async function loadFeedbackOverview({ quiet = false } = {}) {
  if (!activeGroup) return { ok: false };
  const groupId = activeGroup.id;
  const scope = feedbackLoadGate.begin();
  if (!quiet) {
    feedbackLoading = true;
    feedbackError = "";
  }
  const result = await fetchFeedbackOverview(groupId);
  if (!scope.isCurrent() || activeGroup?.id !== groupId) return { ok: false, stale: true };
  feedbackLoading = false;
  if (!result.ok) {
    if (!quiet) feedbackError = result.data.error ?? "Could not load feedback.";
    return result;
  }
  feedbackOverview = result.data;
  feedbackError = "";
  return result;
}

async function loadMemberFeedback(memberId) {
  if (!activeGroup) return { ok: false };
  const groupId = activeGroup.id;
  memberFeedbackFor = memberId;
  memberFeedbackLoading = true;
  memberFeedbackError = "";
  feedbackFormError = "";
  feedbackFieldErrors = {};
  const result = await fetchMemberFeedback(groupId, memberId);
  if (activeGroup?.id !== groupId || memberFeedbackFor !== memberId) return { ok: false, stale: true };
  memberFeedbackLoading = false;
  if (!result.ok) {
    memberFeedback = null;
    memberFeedbackError = result.data.error ?? "Could not load feedback.";
    return result;
  }
  memberFeedback = result.data;
  return result;
}

function anyDialogOpen() {
  return taskDialog.open || eventDialog.open || noteDialog.open;
}

async function loadCalendarData() {
  await Promise.all([loadTasks({ quiet: true }), loadEvents()]);
}

/** When the open group's shared data was last fetched in full. */
let groupDataLoadedAt = 0;

/** Refresh the member list in place; a failed refresh keeps the current list. */
async function refreshMembers() {
  if (!activeGroup) return;
  const groupId = activeGroup.id;
  const result = await fetchGroupMembers(groupId);
  if (activeGroup?.id !== groupId || !result.ok) return;
  groupMembers = result.data.members ?? [];
  membersError = "";
  syncMembersIntoState();
}

function sharedDataSignature() {
  return JSON.stringify([
    state?.tasks ?? [],
    state?.events ?? [],
    activityFeed[0]?.id ?? null,
    activityFeed.length,
    groupMembers.map((m) => m.id),
    unreadCount,
    groupFiles.map((f) => f.id),
    groupNotes.map((n) => `${n.id}:${n.updatedAt}`),
    feedbackOverview?.givenCount ?? null,
    tasksError,
    eventsError,
    activityError,
  ]);
}

/**
 * Tasks, meetings, members, and activity are shared: teammates change them
 * while this tab is open. Opening a page re-reads what that page shows, so the
 * view (and any edit dialog opened from it) starts from current data rather
 * than from whatever was loaded when the group was first opened.
 */
async function refreshRouteData(page) {
  if (!activeGroup || !state || !sessionUser) return;
  if (Date.now() - groupDataLoadedAt < 2000) return;
  // A failed background refresh leaves the current view alone.
  const background = { quiet: true, keepOnError: true };
  const loaders = {
    dashboard: () => [loadTasks(background), loadActivity(background), loadUnread({ quiet: true })],
    tasks: () => [loadTasks(background)],
    calendar: () => [loadTasks(background), loadEvents(background)],
    progress: () => [loadTasks(background), loadActivity(background)],
    members: () => [],
    notifications: () => [loadNotifications({ quiet: true })],
    files: () => [loadFilesAndNotes({ quiet: true })],
    feedback: () => [loadFeedbackOverview({ quiet: true })],
  };
  const load = loaders[page];
  if (!load) return;
  const groupId = activeGroup.id;
  const before = sharedDataSignature();
  await Promise.all([...load(), refreshMembers()]);
  if (activeGroup?.id !== groupId || currentRoute().page !== page) return;
  if (sharedDataSignature() === before) return;
  // Never repaint underneath an open edit dialog.
  if (anyDialogOpen()) return;
  renderApp({ focus: false });
}

function setChromeForAuth(user) {
  sessionUser = user;
  document.body.classList.toggle("signed-out", !user);
  document.body.classList.toggle("signed-in", Boolean(user));
  document.body.classList.toggle("no-group", Boolean(user) && !activeGroup);
  if (user) {
    userNameEl.textContent = user.name;
    userNameEl.hidden = false;
    avatar.textContent = initials(user.name);
    avatar.href = `#/members/${encodeURIComponent(user.id)}`;
    avatar.setAttribute("aria-label", `Your profile (${user.name})`);
    avatar.hidden = false;
    logoutButton.hidden = false;
    notifLink.hidden = false;
    groupNameEl.textContent = activeGroup?.name ?? "";
  } else {
    userNameEl.textContent = "";
    userNameEl.hidden = true;
    avatar.hidden = true;
    logoutButton.hidden = true;
    notifLink.hidden = true;
    clearGroupState();
  }
}

function updateGroupChrome() {
  document.body.classList.toggle("no-group", Boolean(sessionUser) && !activeGroup);
  groupNameEl.textContent = activeGroup?.name ?? "";
  if (activeGroup) {
    groupNameEl.title = "Switch group";
    groupNameEl.setAttribute("role", "link");
    groupNameEl.tabIndex = 0;
  } else {
    groupNameEl.removeAttribute("role");
    groupNameEl.removeAttribute("tabindex");
    groupNameEl.title = "";
  }
}

async function refreshGroups() {
  const result = await listGroups();
  if (!result.ok) {
    groupsCache = [];
    return result;
  }
  groupsCache = result.data.groups ?? [];
  return result;
}

async function selectGroup(groupId, { navigate = true } = {}) {
  // Only the most recent selection may apply; an older one (or one from before
  // sign-out) resolves as stale and leaves the current workspace untouched.
  const scope = groupSelectGate.begin();
  const stale = { ok: false, stale: true, status: 0, data: {} };
  const detail = await fetchGroup(groupId);
  if (!scope.isCurrent()) return stale;
  if (!detail.ok) {
    sessionStorage.removeItem(ACTIVE_GROUP_KEY);
    activeGroup = null;
    applyWorkspaceState();
    updateGroupChrome();
    return detail;
  }
  stopChatPolling();
  stopUnreadPolling();
  stopChatReadObserver();
  invalidateTasksLoad();
  messagesLoadGate.invalidate();
  invalidateEventsLoad();
  activityLoadGate.invalidate();
  unreadLoadGate.invalidate();
  profileLoadGate.invalidate();
  activeGroup = detail.data.group;
  sessionStorage.setItem(ACTIVE_GROUP_KEY, activeGroup.id);
  try { localStorage.setItem(LAST_GROUP_KEY, activeGroup.id); } catch { /* storage may be off */ }
  latestInvite = null;
  boardFilter = "all";
  tasksError = "";
  chatError = "";
  chatDraft = "";
  chatPendingFile = null;
  chatUploadProgress = null;
  chatForceScrollBottom = false;
  unreadCount = null;
  unreadError = "";
  unreadLoading = false;
  lastReadMessageId = null;
  eventsError = "";
  activityError = "";
  activityFeed = [];
  activitySummary = null;
  memberProfile = null;
  profileError = "";
  profileLoading = false;
  loadedProfileId = null;
  membersError = "";
  editingEventId = null;
  selectedDate = today();
  notificationsLoadGate.invalidate();
  filesLoadGate.invalidate();
  feedbackLoadGate.invalidate();
  notifications = null;
  notificationsLoading = false;
  notificationsError = "";
  groupFiles = [];
  groupNotes = [];
  filesLoading = false;
  notesLoading = false;
  filesError = "";
  notesError = "";
  editingNoteId = null;
  feedbackOverview = null;
  feedbackLoading = false;
  feedbackError = "";
  memberFeedback = null;
  memberFeedbackFor = null;
  memberFeedbackLoading = false;
  memberFeedbackError = "";
  feedbackSaving = false;
  feedbackFormError = "";
  feedbackFieldErrors = {};
  applyWorkspaceState();
  updateChatBadge();
  updateNotificationBadge();
  membersLoading = true;
  const membersResult = await fetchGroupMembers(groupId);
  if (!scope.isCurrent()) return stale;
  membersLoading = false;
  if (!membersResult.ok) {
    membersError = membersResult.data.error ?? "Could not load members.";
    groupMembers = [];
  } else {
    membersError = "";
    groupMembers = membersResult.data.members ?? [];
  }
  syncMembersIntoState();
  updateGroupChrome();
  await Promise.all([
    loadTasks(),
    loadMessages(),
    loadEvents(),
    loadActivity(),
    loadUnread(),
    loadNotifications(),
  ]);
  if (!scope.isCurrent()) return stale;
  groupDataLoadedAt = Date.now();
  startUnreadPolling();
  if (navigate) {
    location.hash = "#/dashboard";
  }
  return detail;
}

async function restoreActiveGroup() {
  let last = null;
  try { last = localStorage.getItem(LAST_GROUP_KEY); } catch { /* storage may be off */ }
  // This tab's group first, then the group last opened in this browser, then
  // the only group the user belongs to. Each must still be one of their groups.
  const candidates = [
    sessionStorage.getItem(ACTIVE_GROUP_KEY),
    groupsCache.some((g) => g.id === last) ? last : null,
    groupsCache.length === 1 ? groupsCache[0].id : null,
  ].filter(Boolean);
  const saved = candidates[0];
  if (!saved) return;
  const result = await selectGroup(saved, { navigate: false });
  if (!result.ok && !result.stale) clearGroupState();
}

async function ensureRegistrationConfig() {
  if (registrationConfigCache) return registrationConfigCache;
  const result = await fetchRegistrationConfig();
  if (result.ok) registrationConfigCache = result.data;
  else {
    registrationConfigCache = {
      registrationReady: false,
      turnstileConfigured: false,
      emailConfigured: false,
      turnstileSiteKey: null,
      emailError: result.data.error ?? "Could not load registration configuration.",
    };
  }
  return registrationConfigCache;
}

function renderAuth(mode, extras = {}) {
  clearResendCooldownTimer();
  disposePuzzle();
  const pending = extras.pending ?? loadPendingRegistration();
  const resendState = mode === "verify" ? resendButtonState(pending) : {};
  main.innerHTML = authView(mode, {
    ...extras,
    pending,
    registrationConfig: extras.registrationConfig ?? registrationConfigCache,
    ...resendState,
  });
  const titles = { register: "Register", verify: "Verify email", login: "Sign in" };
  document.title = `${titles[mode] ?? "Sign in"} · GroupFlow`;
  main.focus({ preventScroll: true });

  const registerConfig = extras.registrationConfig ?? registrationConfigCache;
  if (mode === "register" && registerConfig?.mode === "puzzle") {
    const host = document.querySelector("#puzzle-host");
    if (host) {
      puzzleController = mountPuzzleCaptcha(host, {
        fetchChallenge: fetchPuzzleChallenge,
        verifyAttempt: verifyPuzzleAttempt,
        onChange: (proof) => {
          const slot = document.querySelector('#auth-form [data-error="captcha"]');
          if (proof && slot) slot.textContent = "";
        },
      });
    }
    document.querySelector("#auth-form")?.elements?.name?.focus();
  } else if (mode === "register") {
    // Explicit Turnstile render after the API script may already be loaded.
    if (registerConfig?.turnstileSiteKey) ensureTurnstileScript();
    if (window.turnstile) mountTurnstile();
    else {
      const started = Date.now();
      const wait = setInterval(() => {
        if (window.turnstile) {
          clearInterval(wait);
          mountTurnstile();
        } else if (Date.now() - started > 8000) {
          clearInterval(wait);
        }
      }, 100);
    }
    document.querySelector("#auth-form")?.elements?.name?.focus();
  } else if (mode === "verify") {
    document.querySelector("#auth-form")?.elements?.code?.focus();
    if (resendState.resendDisabled) {
      resendCooldownTimer = setInterval(() => {
        const btn = document.querySelector("#resend-code-btn");
        if (!btn) {
          clearResendCooldownTimer();
          return;
        }
        const next = resendButtonState(loadPendingRegistration());
        btn.textContent = next.resendLabel;
        btn.disabled = next.resendDisabled;
        if (!next.resendDisabled) clearResendCooldownTimer();
      }, 1000);
    }
  } else {
    document.querySelector("#auth-form")?.elements?.email?.focus();
  }
}

async function renderGroupsHome({ error = "" } = {}) {
  const listed = await refreshGroups();
  if (!listed.ok && !error) {
    error = listed.data.error ?? "Could not load groups.";
  }
  main.innerHTML = groupsHomeView(groupsCache, { error });
  document.title = "Your groups · GroupFlow";
  main.focus({ preventScroll: true });
}

function renderCreateGroup(extras = {}) {
  main.innerHTML = createGroupView(extras);
  document.title = "Create group · GroupFlow";
  main.focus({ preventScroll: true });
  document.querySelector("#create-group-form")?.elements?.name?.focus();
}

async function renderJoin(code = "", extras = {}) {
  let preview = extras.preview ?? null;
  let error = extras.error ?? "";
  if (code && !preview && !error) {
    const result = await previewInvitation(code);
    if (result.ok) preview = result.data;
    else error = result.data.error ?? "Invitation is not valid.";
  }
  main.innerHTML = joinGroupView({
    error,
    fields: extras.fields ?? {},
    values: { code, ...(extras.values ?? {}) },
    preview,
  });
  document.title = "Join group · GroupFlow";
  main.focus({ preventScroll: true });
}

function renderInvite(extras = {}) {
  main.innerHTML = inviteView({
    group: activeGroup,
    invitation: latestInvite,
    error: extras.error ?? "",
  });
  document.title = "Invite · GroupFlow";
  main.focus({ preventScroll: true });
}

/** Highlight the current page in the sidebar and tab bar (every route, including Groups and Join). */
function updateNavCurrent(page) {
  const isCoordinator = activeGroup?.role === "coordinator";
  document.querySelectorAll("[data-route]").forEach((link) => {
    if (link.dataset.route === page) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
    if (link.dataset.route === "invite") link.hidden = !isCoordinator;
  });
}

function renderApp({ focus = false } = {}) {
  if (!activeGroup || !state) return;
  const { page, param } = currentRoute();
  const isCoordinator = activeGroup.role === "coordinator";

  if (page !== "chat") {
    stopChatPolling();
    stopChatReadObserver();
  }

  const priorMessages = page === "chat" ? document.querySelector("#messages") : null;
  const priorScroll = priorMessages
    ? {
      stickToBottom: chatForceScrollBottom || isNearBottom(priorMessages),
      scrollTop: priorMessages.scrollTop,
    }
    : null;

  const views = {
    dashboard: () => dashboardView(state, today(), sessionUser, {
      memberCount: groupMembers.length,
      isCoordinator,
      tasksLoading,
      tasksError,
      activity: activityFeed,
      activityLoading,
      activityError,
      unreadCount,
      unreadLoading,
      unreadError,
    }),
    tasks: () => boardView(state, today(), boardFilter, { loading: tasksLoading, error: tasksError }),
    calendar: () => calendarView(state, today(), calMonth.year, calMonth.month, {
      selectedDate,
      loading: eventsLoading || tasksLoading,
      error: eventsError || (tasksError && currentRoute().page === "calendar" ? tasksError : ""),
    }),
    chat: () => chatView(state, {
      loading: chatLoading,
      error: chatError,
      sendError: chatSendError,
      sending: chatSending,
      draft: chatDraft,
      sessionUserId: sessionUser?.id ?? "",
      groupId: activeGroup?.id ?? "",
      pendingFileName: chatPendingFile?.name ?? "",
      uploadProgress: chatUploadProgress,
    }),
    progress: () => progressView(state, {
      summary: activitySummary,
      activityLoading,
      activityError,
      tasksLoading,
      tasksError,
    }),
    members: () => groupMembersView(groupMembers, param, {
      groupName: activeGroup.name,
      isCoordinator,
      profile: memberProfile,
      profileLoading,
      profileError,
      membersLoading,
      membersError,
      feedbackHtml: param && memberFeedbackFor === param
        ? memberFeedbackCard({
          memberName: (memberProfile?.name ?? "").split(/\s+/)[0] || "this member",
          data: memberFeedback,
          loading: memberFeedbackLoading,
          error: memberFeedbackError,
          saving: feedbackSaving,
          formError: feedbackFormError,
          fields: feedbackFieldErrors,
        })
        : "",
    }),
    notifications: () => notificationsView({
      data: notifications,
      highlight: notificationsHighlight,
      loading: notificationsLoading,
      error: notificationsError,
      unreadCount,
    }),
    files: () => filesView({
      groupId: activeGroup.id,
      files: groupFiles,
      notes: groupNotes,
      filesLoading,
      notesLoading,
      filesError,
      notesError,
    }),
    feedback: () => feedbackView({ data: feedbackOverview, loading: feedbackLoading, error: feedbackError }),
    invite: () => inviteView({ group: activeGroup, invitation: latestInvite }),
  };

  main.innerHTML = (views[page] ?? notFoundView)();

  updateNavCurrent(page);

  updateChatBadge();
  updateNotificationBadge();

  if (page === "chat") {
    const list = document.querySelector("#messages");
    if (list) {
      if (priorScroll) {
        if (priorScroll.stickToBottom) list.scrollTo(0, list.scrollHeight || 99999);
        else list.scrollTop = priorScroll.scrollTop;
      } else {
        const entryId = initialScrollMessageId(state.messages, lastReadMessageId);
        if (entryId) {
          const target = list.querySelector(`[data-message-id="${CSS.escape(entryId)}"]`);
          if (target) target.scrollIntoView({ block: "start", inline: "nearest" });
          else list.scrollTo(0, 0);
        } else {
          list.scrollTo(0, list.scrollHeight || 99999);
        }
      }
    }
    chatForceScrollBottom = false;
    startChatPolling();
    startChatReadObserver();
    const input = document.querySelector("#chat-input");
    if (input && !chatLoading && !chatSending) {
      input.focus();
      const end = input.value.length;
      input.setSelectionRange?.(end, end);
    }
  }
  if (focus) {
    const heading = page === "dashboard" ? "Dashboard" : main.querySelector("h1")?.textContent;
    document.title = `${heading ?? "GroupFlow"} · GroupFlow`;
    main.focus({ preventScroll: true });
    // Keep Chat's first-unread / preserved scroller position; do not jump the window.
    if (page !== "chat") window.scrollTo(0, 0);
  }
}

async function render({ focus = false } = {}) {
  // "/" and "#/home" belong to the public landing page (src/landing.js).
  if (isLandingRoute()) {
    suspendWorkspaceForLanding();
    return;
  }
  resumeWorkspaceAfterLanding();
  if (serverProblem) {
    renderServerProblem();
    return;
  }
  const { page, param } = currentRoute();

  if (!sessionUser) {
    // Preserve invitation deep-links across login / register / verify.
    if (page === "join" && param) {
      rememberPendingInvite(sessionStorage, param);
    }
    if (!isAuthRoute(page)) history.replaceState(null, "", "#/login");
    const route = currentRoute();
    if (route.page === "verify") {
      const pending = loadPendingRegistration();
      if (!pending?.email) {
        history.replaceState(null, "", "#/register");
        const cfg = await ensureRegistrationConfig();
        renderAuth("register", { registrationConfig: cfg });
        return;
      }
      renderAuth("verify", {
        values: { email: pending.email },
        pending,
      });
      return;
    }
    if (route.page === "register") {
      const cfg = await ensureRegistrationConfig();
      renderAuth("register", { registrationConfig: cfg });
      return;
    }
    renderAuth("login");
    return;
  }

  if (isAuthRoute(page)) {
    history.replaceState(null, "", activeGroup ? "#/dashboard" : "#/groups");
  }

  const route = currentRoute();

  if (!activeGroup) {
    if (route.page === "groups" && route.param === "new") {
      renderCreateGroup();
      return;
    }
    if (route.page === "join") {
      await renderJoin(route.param ?? "");
      return;
    }
    if (route.page !== "groups") {
      history.replaceState(null, "", "#/groups");
    }
    await renderGroupsHome();
    return;
  }

  updateNavCurrent(route.page);
  if (route.page === "groups" && route.param === "new") {
    renderCreateGroup();
    return;
  }
  if (route.page === "groups") {
    await renderGroupsHome();
    return;
  }
  if (route.page === "join") {
    await renderJoin(route.param ?? "");
    return;
  }
  if (route.page === "notifications") {
    if (!notifications) await loadNotifications();
    if (currentRoute().page !== "notifications") return;
    notificationsHighlight = new Set([...(notifications?.items ?? []), ...(notifications?.deadlines ?? [])]
      .filter((n) => n.isNew)
      .map((n) => n.id));
    renderApp({ focus });
    await markNotificationsSeenNow();
    return;
  }
  if (route.page === "files") {
    const first = !groupFiles.length && !groupNotes.length && !filesError && !notesError;
    if (first) {
      filesLoading = true;
      notesLoading = true;
      renderApp({ focus });
      await loadFilesAndNotes();
      if (currentRoute().page === "files") renderApp({ focus: false });
      return;
    }
    renderApp({ focus });
    return;
  }
  if (route.page === "feedback") {
    if (!feedbackOverview) {
      feedbackLoading = true;
      renderApp({ focus });
      await loadFeedbackOverview();
      if (currentRoute().page === "feedback") renderApp({ focus: false });
      return;
    }
    renderApp({ focus });
    return;
  }
  if (route.page === "invite") {
    if (activeGroup.role !== "coordinator") {
      showToast("Only the Team Coordinator can invite members");
      history.replaceState(null, "", "#/dashboard");
      renderApp({ focus: true });
      return;
    }
    renderInvite();
    return;
  }

  if (route.page === "members" && route.param) {
    if (loadedProfileId !== route.param) {
      profileLoading = true;
      profileError = "";
      memberProfile = null;
      renderApp({ focus });
      await Promise.all([loadMemberProfile(route.param), loadMemberFeedback(route.param)]);
      const still = currentRoute();
      if (still.page === "members" && still.param === route.param) {
        renderApp({ focus: false });
      }
      return;
    }
  } else if (loadedProfileId || memberProfile || profileLoading || profileError) {
    memberProfile = null;
    profileError = "";
    profileLoading = false;
    loadedProfileId = null;
  }

  renderApp({ focus });
}

async function finishSignedIn(user, toastMessage) {
  savePendingRegistration(null);
  setChromeForAuth(user);
  clearGroupState();
  await refreshGroups();
  await restoreActiveGroup();
  showToast(toastMessage);
  // The join route now carries the code, so the stored copy is consumed here.
  // Leaving it would bounce every later sign-in in this tab back to an invite
  // that may already be used, expired, or revoked.
  const pendingInvite = peekPendingInvite(sessionStorage);
  clearPendingInvite(sessionStorage);
  location.hash = postAuthHash({
    pendingInviteCode: pendingInvite,
    hasActiveGroup: Boolean(activeGroup),
  });
  await render({ focus: true });
}

async function handleAuthSubmit(form) {
  const mode = form.dataset.mode;
  const values = Object.fromEntries(new FormData(form));
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    if (mode === "verify") {
      const result = await verifyEmail({ email: values.email, code: values.code });
      if (!result.ok) {
        renderAuth("verify", {
          error: result.data.error ?? "Something went wrong. Try again.",
          fields: result.data.fields ?? {},
          values: { email: values.email, code: values.code },
          pending: loadPendingRegistration(),
        });
        return;
      }
      await finishSignedIn(result.data.user, "Email verified — account created");
      return;
    }

    if (mode === "register" && registrationConfigCache?.mode === "puzzle") {
      const proof = puzzleController?.getProof();
      if (!proof) {
        showRegisterErrors(form, { fields: { captcha: "Complete the puzzle before creating your account." } });
        puzzleController?.focus();
        return;
      }
      const result = await registerUser({
        name: values.name,
        email: values.email,
        password: values.password,
        captchaProof: proof,
      });
      if (!result.ok) {
        const fields = { ...(result.data.fields ?? {}) };
        const puzzleMessage = fields.captcha;
        delete fields.captcha;
        const onlyPuzzle = puzzleMessage && Object.keys(fields).length === 0;
        showRegisterErrors(form, {
          error: onlyPuzzle ? "" : result.data.error ?? "Something went wrong. Try again.",
          fields,
        });
        // The proof is spent or stale: the puzzle says why and loads a new one.
        if (puzzleMessage) {
          void puzzleController?.reset(puzzleMessage);
          if (onlyPuzzle) puzzleController?.focus();
        }
        return;
      }
      disposePuzzle();
      await finishSignedIn(result.data.user, "Account created");
      return;
    }

    if (mode === "register") {
      const turnstileToken = readTurnstileToken();
      const result = await registerUser({
        name: values.name,
        email: values.email,
        password: values.password,
        turnstileToken,
      });
      if (!result.ok) {
        resetTurnstile();
        const cfg = await ensureRegistrationConfig();
        renderAuth("register", {
          error: result.data.error ?? "Something went wrong. Try again.",
          fields: result.data.fields ?? {},
          values: { name: values.name, email: values.email },
          registrationConfig: cfg,
        });
        return;
      }
      savePendingRegistration({
        email: result.data.email,
        emailMasked: result.data.emailMasked,
        resendAvailableAt: result.data.resendAvailableAt,
        expiresAt: result.data.expiresAt,
        ...(result.data.devCode ? { devCode: result.data.devCode } : {}),
      });
      showToast("Verification code sent");
      location.hash = "#/verify";
      await render({ focus: true });
      return;
    }

    const result = await loginUser({ email: values.email, password: values.password });
    if (!result.ok) {
      renderAuth("login", {
        error: result.data.error ?? "Something went wrong. Try again.",
        fields: result.data.fields ?? {},
        values: { email: values.email },
      });
      return;
    }
    await finishSignedIn(result.data.user, "Signed in");
  } catch {
    if (mode === "verify") {
      renderAuth("verify", {
        error: "Could not reach the server. Is GroupFlow running?",
        values: { email: values.email, code: values.code },
        pending: loadPendingRegistration(),
      });
    } else if (mode === "register" && registrationConfigCache?.mode === "puzzle" && form.isConnected) {
      showRegisterErrors(form, { error: "Could not reach the server. Is GroupFlow running?" });
    } else if (mode === "register") {
      const cfg = registrationConfigCache ?? await ensureRegistrationConfig().catch(() => null);
      renderAuth("register", {
        error: "Could not reach the server. Is GroupFlow running?",
        values: { name: values.name, email: values.email },
        registrationConfig: cfg,
      });
    } else {
      renderAuth("login", {
        error: "Could not reach the server. Is GroupFlow running?",
        values: { email: values.email },
      });
    }
  } finally {
    const liveSubmit = document.querySelector("#auth-form [type='submit']");
    // The register form renders its button disabled when sign-up is not
    // configured on the server; leave it that way.
    const blocked = document.querySelector("#auth-form")?.dataset.mode === "register"
      && registrationConfigCache
      && !registrationConfigCache.registrationReady;
    if (liveSubmit && !blocked) liveSubmit.disabled = false;
  }
}

async function handleResendCode() {
  const pending = loadPendingRegistration();
  if (!pending?.email) {
    location.hash = "#/register";
    await render({ focus: true });
    return;
  }
  const btn = document.querySelector("#resend-code-btn");
  if (btn) btn.disabled = true;
  try {
    const result = await resendVerificationCode({ email: pending.email });
    if (!result.ok) {
      renderAuth("verify", {
        error: result.data.error ?? "Could not resend the code.",
        fields: result.data.fields ?? {},
        values: { email: pending.email },
        pending: {
          ...pending,
          ...(result.data.resendAvailableAt
            ? { resendAvailableAt: result.data.resendAvailableAt }
            : {}),
        },
      });
      return;
    }
    savePendingRegistration({
      email: result.data.email,
      emailMasked: result.data.emailMasked,
      resendAvailableAt: result.data.resendAvailableAt,
      expiresAt: result.data.expiresAt,
      ...(result.data.devCode ? { devCode: result.data.devCode } : {}),
    });
    showToast("New verification code sent");
    renderAuth("verify", {
      values: { email: result.data.email },
      pending: loadPendingRegistration(),
    });
  } catch {
    renderAuth("verify", {
      error: "Could not reach the server. Is GroupFlow running?",
      values: { email: pending.email },
      pending,
    });
  }
}

async function handleCreateGroup(form) {
  const values = Object.fromEntries(new FormData(form));
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    const result = await createGroupRequest({
      name: values.name,
      description: values.description,
    });
    if (!result.ok) {
      renderCreateGroup({
        error: result.data.error ?? "Could not create group.",
        fields: result.data.fields ?? {},
        values,
      });
      return;
    }
    await selectGroup(result.data.group.id);
    showToast("Group created — you are the Team Coordinator");
    await render({ focus: true });
  } finally {
    const live = document.querySelector("#create-group-form [type='submit']");
    if (live) live.disabled = false;
  }
}

async function handleJoinGroup(form) {
  const values = Object.fromEntries(new FormData(form));
  const code = String(values.code ?? "").trim();
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    const result = await joinGroup(code);
    if (!result.ok) {
      await renderJoin(code, {
        error: result.data.error ?? "Could not join group.",
        fields: result.data.fields ?? {},
      });
      return;
    }
    clearPendingInvite(sessionStorage);
    await selectGroup(result.data.group.id);
    showToast(`Joined ${result.data.group.name}`);
    await render({ focus: true });
  } finally {
    const live = document.querySelector("#join-group-form [type='submit']");
    if (live) live.disabled = false;
  }
}

// ---- task dialog ----

function fillAssignees(selected) {
  const select = document.querySelector("#assignee-select");
  populateAssigneeSelect(select, groupMembers, selected);
}

function clearErrors(form) {
  form.querySelectorAll(".field-error").forEach((el) => { el.textContent = ""; });
  form.querySelectorAll("[aria-invalid]").forEach((el) => el.removeAttribute("aria-invalid"));
  const formError = form.querySelector("#task-form-error");
  if (formError) formError.textContent = "";
}

function escAttr(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");
}

function renderSubtaskEditor() {
  const list = document.querySelector("#subtask-list");
  if (!list) return;
  list.innerHTML = draftSubtasks.map((sub, index) => `
    <div class="subtask-row" data-subtask-index="${index}">
      <input type="checkbox" data-sub-done ${sub.done ? "checked" : ""} aria-label="Subtask complete" />
      <input type="text" data-sub-title maxlength="120" value="${escAttr(sub.title)}" placeholder="Subtask title" />
      <button type="button" class="btn-danger" data-action="remove-subtask" data-index="${index}">Remove</button>
    </div>`).join("") || `<p class="muted">No subtasks yet.</p>`;
}

function readSubtasksFromEditor() {
  const rows = [...document.querySelectorAll("#subtask-list .subtask-row")];
  return rows.map((row, index) => ({
    id: draftSubtasks[index]?.id,
    title: row.querySelector("[data-sub-title]")?.value ?? "",
    done: Boolean(row.querySelector("[data-sub-done]")?.checked),
  })).filter((s) => s.title.trim());
}

function openTaskDialog(id = null) {
  if (!state || tasksError) {
    showToast(tasksError || "Tasks are unavailable right now");
    return;
  }
  editingId = id;
  const task = state.tasks.find((t) => t.id === id);
  editingTaskOriginal = task
    ? { ...task, subtasks: (task.subtasks ?? []).map((s) => ({ ...s })) }
    : null;
  clearErrors(taskForm);
  taskForm.reset();
  fillAssignees(task ? task.assignee : sessionUser?.id);
  document.querySelector("#task-dialog-title").textContent = task ? "Task detail" : "New task";
  document.querySelector("#task-submit").textContent = task ? "Save changes" : "Create task";
  document.querySelector("#delete-task").hidden = !task;
  draftSubtasks = task?.subtasks ? task.subtasks.map((s) => ({ ...s })) : [];
  if (task) {
    for (const field of ["title", "description", "dueDate", "status", "priority"]) {
      taskForm.elements[field].value = task[field];
    }
  } else {
    taskForm.elements.dueDate.value = today();
    taskForm.elements.priority.value = "medium";
    taskForm.elements.status.value = "todo";
  }
  renderSubtaskEditor();
  taskDialog.showModal();
  taskForm.elements.title.focus();
}

taskForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!state || !activeGroup) return;
  const fields = Object.fromEntries(new FormData(taskForm));
  fields.subtasks = readSubtasksFromEditor();
  const errors = validateTask(fields);
  clearErrors(taskForm);
  if (Object.keys(errors).length) {
    for (const [name, text] of Object.entries(errors)) {
      const slot = taskForm.querySelector(`[data-error="${name}"]`);
      if (slot) slot.textContent = text;
      taskForm.elements[name]?.setAttribute("aria-invalid", "true");
    }
    taskForm.querySelector("[aria-invalid]")?.focus();
    return;
  }
  fields.assignee = fields.assignee || null;
  const submit = taskForm.querySelector('[type="submit"]');
  const payload = {
    title: fields.title,
    description: fields.description,
    assignee: fields.assignee,
    dueDate: fields.dueDate,
    status: fields.status,
    priority: fields.priority,
    subtasks: fields.subtasks,
  };
  // Edits send only what changed in this dialog, so a teammate's newer change to
  // another field (for example a status move) is not reverted by this save.
  const body = editingId ? changedTaskFields(editingTaskOriginal, payload) : payload;
  if (editingId && !Object.keys(body).length) {
    taskDialog.close();
    showToast("No changes to save");
    return;
  }
  submit.disabled = true;
  try {
    const result = editingId
      ? await updateTaskRequest(activeGroup.id, editingId, body)
      : await createTaskRequest(activeGroup.id, payload);
    if (!result.ok) {
      const formError = document.querySelector("#task-form-error");
      if (formError) formError.textContent = result.data.error ?? "Could not save task.";
      for (const [name, text] of Object.entries(result.data.fields ?? {})) {
        const slot = taskForm.querySelector(`[data-error="${name}"]`);
        if (slot) slot.textContent = text;
        taskForm.elements[name]?.setAttribute("aria-invalid", "true");
      }
      return;
    }
    const saved = result.data.task;
    if (editingId) {
      invalidateTasksLoad();
      state.tasks = state.tasks.map((t) => (t.id === saved.id ? saved : t));
    } else {
      invalidateTasksLoad();
      state.tasks = [...state.tasks, saved];
    }
    taskDialog.close();
    showToast(editingId ? "Task updated" : "Task created");
    await loadActivity({ quiet: true });
    render();
  } catch {
    const formError = document.querySelector("#task-form-error");
    if (formError) formError.textContent = "Could not reach the server. Task was not saved.";
  } finally {
    submit.disabled = false;
  }
});

document.querySelector("#delete-task").addEventListener("click", async () => {
  if (!state || !activeGroup || !editingId) return;
  const task = state.tasks.find((t) => t.id === editingId);
  if (!task || !confirm(`Delete “${task.title}”? This can't be undone.`)) return;
  const result = await deleteTaskRequest(activeGroup.id, editingId);
  if (!result.ok) {
    showToast(result.data.error ?? "Could not delete task");
    return;
  }
  invalidateTasksLoad();
  state.tasks = state.tasks.filter((t) => t.id !== editingId);
  taskDialog.close();
  showToast("Task deleted");
  await loadActivity({ quiet: true });
  render();
});

document.querySelector("#add-subtask").addEventListener("click", () => {
  draftSubtasks = readSubtasksFromEditor();
  draftSubtasks.push({ title: "", done: false });
  renderSubtaskEditor();
  // Focus the row that was just added (":last-of-type" matched every row's input).
  document.querySelector("#subtask-list .subtask-row:last-child [data-sub-title]")?.focus();
});

document.querySelector("#subtask-list").addEventListener("click", (event) => {
  const button = event.target.closest("[data-action='remove-subtask']");
  if (!button) return;
  draftSubtasks = readSubtasksFromEditor();
  draftSubtasks.splice(Number(button.dataset.index), 1);
  renderSubtaskEditor();
});

function clearEventFormErrors() {
  eventForm.querySelectorAll(".field-error").forEach((el) => { el.textContent = ""; });
  eventForm.querySelectorAll("[aria-invalid]").forEach((el) => el.removeAttribute("aria-invalid"));
  const formError = document.querySelector("#event-form-error");
  if (formError) formError.textContent = "";
}

const COMMON_TIME_ZONES = [
  "America/New_York", "America/Chicago", "America/Denver", "America/Phoenix",
  "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu", "UTC",
  "Europe/London", "Europe/Berlin", "Asia/Kolkata", "Asia/Kathmandu", "Asia/Tokyo",
];

function timeZoneLabel(zone) {
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "long" })
      .formatToParts(new Date())
      .find((p) => p.type === "timeZoneName")?.value;
    const city = zone.split("/").pop().replace(/_/g, " ");
    return name && zone !== "UTC" ? `${name} (${city})` : zone;
  } catch {
    return zone;
  }
}

function fillTimeZones(selected) {
  const select = eventForm.elements.timeZone;
  const zones = [...new Set([browserTimeZone(), ...COMMON_TIME_ZONES, selected].filter(Boolean))];
  select.innerHTML = zones
    .map((zone) => `<option value="${escAttr(zone)}">${escAttr(timeZoneLabel(zone))}</option>`)
    .join("");
  select.value = selected;
}

function openEventDialog(id = null) {
  if (!activeGroup || eventsError) {
    showToast(eventsError || "Meetings are unavailable right now");
    return;
  }
  editingEventId = id;
  const existing = state?.events.find((e) => e.id === id);
  editingEventOriginal = existing ? { ...existing } : null;
  clearEventFormErrors();
  eventForm.reset();
  document.querySelector("#event-dialog-title").textContent = existing ? "Edit meeting" : "Add meeting";
  document.querySelector("#delete-event").hidden = !existing;
  eventForm.elements.title.value = existing?.title ?? "";
  eventForm.elements.date.value = existing?.date ?? selectedDate ?? today();
  eventForm.elements.startTime.value = existing?.startTime ?? "";
  fillTimeZones(existing?.timeZone ?? browserTimeZone());
  eventForm.elements.description.value = existing?.description ?? "";
  eventDialog.showModal();
  eventForm.elements.title.focus();
}

eventForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!state || !activeGroup) return;
  const fields = Object.fromEntries(new FormData(eventForm));
  clearEventFormErrors();
  // A partly typed or impossible date leaves the date box empty or out of range.
  if (!fields.date || !/^\d{4}-\d{2}-\d{2}$/.test(fields.date) || eventForm.elements.date.validity.rangeOverflow || eventForm.elements.date.validity.rangeUnderflow) {
    const slot = eventForm.querySelector('[data-error="date"]');
    if (slot) slot.textContent = "That date isn't complete. Click the calendar icon to choose it, or type month, day, and a 4-digit year.";
    eventForm.elements.date.setAttribute("aria-invalid", "true");
    eventForm.elements.date.focus();
    return;
  }
  const payload = {
    title: fields.title,
    date: fields.date,
    startTime: fields.startTime || null,
    timeZone: fields.timeZone || browserTimeZone(),
    description: fields.description,
  };
  const submit = eventForm.querySelector('[type="submit"]');
  // Same policy as tasks: an edit sends only the fields changed in this dialog.
  const body = editingEventId ? changedEventFields(editingEventOriginal, payload) : payload;
  if (editingEventId && !Object.keys(body).length) {
    eventDialog.close();
    showToast("No changes to save");
    return;
  }
  submit.disabled = true;
  try {
    const result = editingEventId
      ? await updateEventRequest(activeGroup.id, editingEventId, body)
      : await createEventRequest(activeGroup.id, payload);
    if (!result.ok) {
      const formError = document.querySelector("#event-form-error");
      if (formError) formError.textContent = result.data.error ?? "Could not save meeting.";
      for (const [name, text] of Object.entries(result.data.fields ?? {})) {
        const slot = eventForm.querySelector(`[data-error="${name}"]`);
        if (slot) slot.textContent = text;
        eventForm.elements[name]?.setAttribute("aria-invalid", "true");
      }
      return;
    }
    const saved = result.data.event;
    if (editingEventId) {
      invalidateEventsLoad();
      state.events = state.events.map((e) => (e.id === saved.id ? saved : e));
    } else {
      invalidateEventsLoad();
      state.events = [...state.events, saved];
    }
    selectedDate = saved.date;
    eventDialog.close();
    showToast(editingEventId ? "Meeting updated" : "Meeting created");
    await loadActivity({ quiet: true });
    render();
  } catch {
    const formError = document.querySelector("#event-form-error");
    if (formError) formError.textContent = "Could not reach the server. Meeting was not saved.";
  } finally {
    submit.disabled = false;
  }
});

document.querySelector("#delete-event").addEventListener("click", async () => {
  if (!activeGroup || !editingEventId) return;
  const existing = state?.events.find((e) => e.id === editingEventId);
  if (!existing || !confirm(`Delete “${existing.title}”? This can't be undone.`)) return;
  const result = await deleteEventRequest(activeGroup.id, editingEventId);
  if (!result.ok) {
    showToast(result.data.error ?? "Could not delete meeting");
    return;
  }
  invalidateEventsLoad();
  state.events = state.events.filter((e) => e.id !== editingEventId);
  eventDialog.close();
  showToast("Meeting deleted");
  await loadActivity({ quiet: true });
  render();
});

document.querySelectorAll("[data-close]").forEach((button) => {
  button.addEventListener("click", () => button.closest("dialog").close());
});

function openNoteDialog(id = null) {
  if (!activeGroup) return;
  const note = groupNotes.find((n) => n.id === id) ?? null;
  editingNoteId = note?.id ?? null;
  noteForm.reset();
  noteForm.querySelectorAll(".field-error").forEach((el) => { el.textContent = ""; });
  noteForm.querySelectorAll("[aria-invalid]").forEach((el) => el.removeAttribute("aria-invalid"));
  document.querySelector("#note-form-error").textContent = "";
  document.querySelector("#note-dialog-title").textContent = note ? "Edit note" : "New note";
  document.querySelector("#delete-note").hidden = !note?.canDelete;
  document.querySelector("#note-meta").textContent = note
    ? `Created by ${note.createdByName}. Last edited by ${note.updatedByName}, ${new Date(note.updatedAt).toLocaleString()}.`
    : "Everyone in the group can read and edit notes.";
  noteForm.elements.title.value = note?.title ?? "";
  noteForm.elements.body.value = note?.body ?? "";
  noteDialog.showModal();
  (note ? noteForm.elements.body : noteForm.elements.title).focus();
}

noteForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!activeGroup) return;
  const original = groupNotes.find((n) => n.id === editingNoteId) ?? null;
  const title = noteForm.elements.title.value.trim();
  const body = noteForm.elements.body.value;
  noteForm.querySelectorAll(".field-error").forEach((el) => { el.textContent = ""; });
  const formError = document.querySelector("#note-form-error");
  formError.textContent = "";
  if (!title) {
    noteForm.querySelector('[data-error="title"]').textContent = "Give the note a title.";
    noteForm.elements.title.setAttribute("aria-invalid", "true");
    noteForm.elements.title.focus();
    return;
  }
  // Edits send only what changed, so a teammate's edit to the other field is kept.
  const changes = {};
  if (!original || original.title !== title) changes.title = title;
  if (!original || original.body !== body) changes.body = body;
  if (original && !Object.keys(changes).length) {
    noteDialog.close();
    return;
  }
  const submit = document.querySelector("#note-submit");
  submit.disabled = true;
  try {
    const result = original
      ? await updateNoteRequest(activeGroup.id, original.id, changes)
      : await createNoteRequest(activeGroup.id, changes);
    if (!result.ok) {
      formError.textContent = result.data.error ?? "Could not save the note.";
      for (const [name, text] of Object.entries(result.data.fields ?? {})) {
        const slot = noteForm.querySelector(`[data-error="${name}"]`);
        if (slot) slot.textContent = text;
      }
      return;
    }
    const saved = result.data.note;
    groupNotes = [saved, ...groupNotes.filter((n) => n.id !== saved.id)];
    noteDialog.close();
    showToast(original ? "Note saved" : "Note added");
    await loadActivity({ quiet: true });
    renderApp();
  } catch {
    formError.textContent = "Could not reach the server. The note was not saved.";
  } finally {
    submit.disabled = false;
  }
});

document.querySelector("#delete-note").addEventListener("click", async () => {
  if (!activeGroup || !editingNoteId) return;
  const note = groupNotes.find((n) => n.id === editingNoteId);
  if (!note || !confirm(`Delete the note “${note.title}”? This can't be undone.`)) return;
  const result = await deleteNoteRequest(activeGroup.id, note.id);
  if (!result.ok) {
    document.querySelector("#note-form-error").textContent = result.data.error ?? "Could not delete the note.";
    return;
  }
  groupNotes = groupNotes.filter((n) => n.id !== note.id);
  noteDialog.close();
  showToast("Note deleted");
  renderApp();
});

async function handleFeedbackSubmit(form) {
  const { page, param: memberId } = currentRoute();
  if (!activeGroup || page !== "members" || !memberId || feedbackSaving) return;
  const data = new FormData(form);
  const body = {
    teamwork: Number(data.get("teamwork")),
    communication: Number(data.get("communication")),
    reliability: Number(data.get("reliability")),
    comment: String(data.get("comment") ?? ""),
  };
  feedbackFieldErrors = {};
  for (const c of memberFeedback?.criteria ?? []) {
    if (!body[c.key]) feedbackFieldErrors[c.key] = "Choose a rating from 1 to 5.";
  }
  if (Object.keys(feedbackFieldErrors).length) {
    feedbackFormError = "Choose a rating for each question.";
    if (memberFeedback) memberFeedback = { ...memberFeedback, mine: { ...(memberFeedback.mine ?? {}), ...body } };
    renderApp();
    document.querySelector('#feedback-form fieldset[aria-invalid="true"] input')?.focus();
    return;
  }
  feedbackSaving = true;
  feedbackFormError = "";
  renderApp();
  let saved = false;
  try {
    const result = await saveFeedbackRequest(activeGroup.id, memberId, body);
    if (!result.ok) {
      feedbackFormError = result.data.error ?? "Could not save feedback.";
      feedbackFieldErrors = result.data.fields ?? {};
      return;
    }
    memberFeedback = { ...memberFeedback, mine: result.data.feedback };
    feedbackOverview = null;
    saved = true;
    showToast("Feedback saved");
  } catch {
    feedbackFormError = "Could not reach the server. Your feedback was not saved.";
  } finally {
    feedbackSaving = false;
    if (currentRoute().param === memberId) {
      renderApp();
      if (saved) {
        await loadMemberFeedback(memberId);
        if (currentRoute().param === memberId) renderApp();
      }
    }
  }
}

main.addEventListener("click", async (event) => {
  if (event.target.id === "resend-code-btn") {
    event.preventDefault();
    await handleResendCode();
    return;
  }

  const target = event.target.closest("[data-action]");
  if (!target) return;
  const { action, id } = target.dataset;

  if (action === "select-group" && id) {
    const result = await selectGroup(id);
    if (result.stale) return;
    if (!result.ok) {
      showToast(result.data.error ?? "Could not open group");
      await renderGroupsHome({ error: result.data.error });
      return;
    }
    showToast(`Opened ${activeGroup.name}`);
    await render({ focus: true });
    return;
  }

  if (action === "create-invite") {
    if (!activeGroup) return;
    const result = await createInvitation(activeGroup.id);
    if (!result.ok) {
      renderInvite({ error: result.data.error ?? "Could not create invitation." });
      return;
    }
    latestInvite = result.data.invitation;
    showToast("Invitation created");
    renderInvite();
    return;
  }

  if (action === "copy-invite") {
    const link = document.querySelector("#invite-link");
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.value);
      showToast("Invitation link copied");
    } catch {
      link.select();
      showToast("Copy the selected link");
    }
    return;
  }

  if (action === "revoke-invite" && id && activeGroup) {
    const result = await revokeInvitation(activeGroup.id, id);
    if (!result.ok) {
      renderInvite({ error: result.data.error ?? "Could not revoke invitation." });
      return;
    }
    latestInvite = null;
    showToast("Invitation revoked");
    renderInvite();
    return;
  }

  if (action === "reload-tasks") {
    await loadTasks();
    render({ focus: true });
    return;
  }

  if (action === "reload-messages") {
    await loadMessages();
    render({ focus: true });
    return;
  }

  if (action === "clear-attachment") {
    chatPendingFile = null;
    chatUploadProgress = null;
    chatSendError = "";
    renderApp();
    return;
  }

  if (action === "delete-attachment" && id && activeGroup) {
    if (!confirm("Delete this attachment? Group members will no longer be able to download it.")) return;
    const result = await deleteAttachment(activeGroup.id, id);
    if (!result.ok) {
      showToast(result.data.error ?? "Could not delete attachment");
      return;
    }
    showToast("Attachment deleted");
    await loadMessages({ quiet: true });
    renderApp();
    return;
  }

  if (action === "reload-notifications") {
    await loadNotifications();
    render({ focus: true });
    return;
  }

  if (action === "reload-files") {
    await loadFilesAndNotes();
    renderApp({ focus: true });
    return;
  }

  if (action === "reload-feedback") {
    await loadFeedbackOverview();
    renderApp({ focus: true });
    return;
  }

  if (action === "new-note") {
    openNoteDialog();
    return;
  }

  if (action === "edit-note" && id) {
    openNoteDialog(id);
    return;
  }

  if (action === "delete-file" && id && activeGroup) {
    const file = groupFiles.find((f) => f.id === id);
    if (!confirm(`Delete “${file?.fileName ?? "this file"}”? Group members will no longer be able to download it.`)) return;
    const result = await deleteAttachment(activeGroup.id, id);
    if (!result.ok) {
      showToast(result.data.error ?? "Could not delete the file");
      return;
    }
    groupFiles = groupFiles.filter((f) => f.id !== id);
    showToast("File deleted");
    renderApp();
    loadMessages({ quiet: true }).catch(() => {});
    return;
  }

  if (action === "reload-calendar") {
    await loadCalendarData();
    render({ focus: true });
    return;
  }

  if (!state) return;
  if (action === "new-task") openTaskDialog();
  if (action === "edit-task") openTaskDialog(id);
  if (action === "move" && target.dataset.to && activeGroup) {
    const previous = state.tasks.find((t) => t.id === id);
    if (!previous) return;
    const nextStatus = target.dataset.to;
    const result = await updateTaskRequest(activeGroup.id, id, { status: nextStatus });
    if (!result.ok) {
      showToast(result.data.error ?? "Could not update status");
      await loadTasks({ quiet: true });
      render();
      return;
    }
    invalidateTasksLoad();
    state.tasks = state.tasks.map((t) => (t.id === id ? result.data.task : t));
    showToast("Task moved");
    await loadActivity({ quiet: true });
    render();
    main.querySelector(`[data-task="${id}"] [data-action="move"]:not([disabled])`)?.focus();
  }
  if (action === "month") {
    const step = Number(target.dataset.step);
    const d = new Date(calMonth.year, calMonth.month + step, 1);
    calMonth = { year: d.getFullYear(), month: d.getMonth() };
    const prefix = `${calMonth.year}-${String(calMonth.month + 1).padStart(2, "0")}`;
    if (!selectedDate.startsWith(prefix)) {
      selectedDate = `${prefix}-01`;
    }
    render();
    main.querySelector(`[data-step="${step}"]`)?.focus();
  }
  if (action === "select-date" && target.dataset.date) {
    selectedDate = target.dataset.date;
    render();
    return;
  }
  if (action === "new-event") openEventDialog();
  if (action === "edit-event" && id) openEventDialog(id);
  if (action === "delete-event" && id && activeGroup) {
    const existing = state.events.find((e) => e.id === id);
    if (!existing || !confirm(`Delete “${existing.title}”? This can't be undone.`)) return;
    const result = await deleteEventRequest(activeGroup.id, id);
    if (!result.ok) {
      showToast(result.data.error ?? "Could not delete meeting");
      await loadEvents({ quiet: true });
      render();
      return;
    }
    invalidateEventsLoad();
    state.events = state.events.filter((e) => e.id !== id);
    showToast("Meeting deleted");
    await loadActivity({ quiet: true });
    render();
  }
});

main.addEventListener("change", (event) => {
  if (event.target.id === "board-filter") {
    boardFilter = event.target.value;
    render();
    main.querySelector("#board-filter")?.focus();
  }
  if (event.target.id === "chat-file-input") {
    const file = event.target.files?.[0] ?? null;
    chatPendingFile = file;
    chatUploadProgress = null;
    chatSendError = "";
    event.target.value = "";
    renderApp();
  }
});

main.addEventListener("submit", async (event) => {
  if (event.target.id === "auth-form") {
    event.preventDefault();
    handleAuthSubmit(event.target);
    return;
  }
  if (event.target.id === "create-group-form") {
    event.preventDefault();
    handleCreateGroup(event.target);
    return;
  }
  if (event.target.id === "join-group-form") {
    event.preventDefault();
    handleJoinGroup(event.target);
    return;
  }
  if (event.target.id === "feedback-form") {
    event.preventDefault();
    handleFeedbackSubmit(event.target);
    return;
  }
  if (event.target.id !== "chat-form" || !state || !activeGroup) return;
  event.preventDefault();
  const input = event.target.elements.text;
  const text = String(input?.value ?? "");
  chatDraft = text;
  if (!text.trim() && !chatPendingFile) {
    chatSendError = "Message cannot be blank.";
    renderApp();
    return;
  }
  chatSending = true;
  chatSendError = "";
  chatUploadProgress = chatPendingFile ? 0 : null;
  renderApp();
  // A send belongs to the group it started in, even if another group is opened
  // before the server answers.
  const groupId = activeGroup.id;
  const leftGroup = () => activeGroup?.id !== groupId || !state;
  try {
    let attachmentId = null;
    if (chatPendingFile && chatUploaded?.file === chatPendingFile) {
      attachmentId = chatUploaded.id;
    } else if (chatPendingFile) {
      const uploaded = await uploadAttachment(groupId, chatPendingFile, {
        onProgress: (pct) => {
          chatUploadProgress = pct;
          const label = document.querySelector(".attachment-pending span");
          if (label && chatPendingFile) {
            label.textContent = `Attached: ${chatPendingFile.name} (${pct}%)`;
          }
        },
      });
      if (leftGroup()) return;
      if (!uploaded.ok) {
        chatSendError = uploaded.data.fields?.file
          ?? uploaded.data.error
          ?? "Could not upload attachment.";
        showToast(chatSendError);
        return;
      }
      attachmentId = uploaded.data.attachment?.id ?? null;
      if (attachmentId) chatUploaded = { file: chatPendingFile, id: attachmentId };
      chatUploadProgress = 100;
    }

    const result = await sendMessage(groupId, { text, attachmentId });
    if (leftGroup()) return;
    if (!result.ok) {
      // A rejected attachment (expired or already used) must be uploaded again.
      if (result.data.fields?.attachmentId) chatUploaded = null;
      chatDraft = text;
      chatSendError = result.data.fields?.text
        ?? result.data.fields?.attachmentId
        ?? result.data.error
        ?? "Could not send message.";
      showToast(result.data.error ?? "Message not sent");
      return;
    }
    chatDraft = "";
    chatPendingFile = null;
    chatUploaded = null;
    chatUploadProgress = null;
    chatSendError = "";
    applyMessagesFromServer([...(state.messages ?? []), result.data.message]);
    showToast(attachmentId ? "File shared" : "Message sent");
    if (attachmentId) groupFiles = [];
    await loadActivity({ quiet: true });
    chatForceScrollBottom = true;
  } catch {
    if (leftGroup()) return;
    chatDraft = text;
    chatSendError = "Could not reach the server. Your draft was kept.";
    showToast("Could not reach the server. Message not sent.");
  } finally {
    chatSending = false;
    renderApp();
  }
});

main.addEventListener("dragstart", (event) => {
  const card = event.target.closest("[data-task]");
  if (!card) return;
  event.dataTransfer.setData("text/plain", card.dataset.task);
  card.classList.add("dragging");
});
main.addEventListener("dragend", (event) => event.target.closest?.("[data-task]")?.classList.remove("dragging"));
main.addEventListener("dragover", (event) => {
  const column = event.target.closest(".column");
  if (!column) return;
  event.preventDefault();
  main.querySelectorAll(".column.drop-target").forEach((c) => c !== column && c.classList.remove("drop-target"));
  column.classList.add("drop-target");
});
main.addEventListener("drop", async (event) => {
  if (!state || !activeGroup) return;
  const column = event.target.closest(".column");
  if (!column) return;
  event.preventDefault();
  const id = event.dataTransfer.getData("text/plain");
  const task = state.tasks.find((t) => t.id === id);
  if (!task || task.status === column.dataset.status) {
    render();
    return;
  }
  const result = await updateTaskRequest(activeGroup.id, id, { status: column.dataset.status });
  if (!result.ok) {
    showToast(result.data.error ?? "Could not update status");
    await loadTasks({ quiet: true });
  } else {
    invalidateTasksLoad();
    state.tasks = state.tasks.map((t) => (t.id === id ? result.data.task : t));
    showToast("Task moved");
    await loadActivity({ quiet: true });
  }
  render();
});

groupNameEl.addEventListener("click", () => {
  if (sessionUser) location.hash = "#/groups";
});
groupNameEl.addEventListener("keydown", (event) => {
  if ((event.key === "Enter" || event.key === " ") && sessionUser) {
    event.preventDefault();
    location.hash = "#/groups";
  }
});

logoutButton.addEventListener("click", async () => {
  logoutButton.disabled = true;
  try {
    const result = await logoutUser();
    // When the database is down the server still clears this browser's cookie
    // (cookieCleared), so the user is signed out here even though the server
    // could not end the session itself. Any other failure keeps them signed in.
    if (!result.ok && !result.data?.cookieCleared) {
      showToast(result.data?.error ?? "Could not sign out. Try again.");
      return;
    }
    try { localStorage.removeItem(LAST_GROUP_KEY); } catch { /* storage may be off */ }
    setChromeForAuth(null);
    showToast(result.ok ? "Signed out" : "Signed out on this device");
    location.hash = "#/login";
    await render({ focus: true });
  } catch {
    showToast("Could not reach the server to sign out. Try again.");
  } finally {
    logoutButton.disabled = false;
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  if (currentRoute().page !== "chat" || !activeGroup) return;
  // Re-observe and mark only what is actually in the chat viewport.
  startChatReadObserver();
  scheduleMarkVisibleRead();
});

/**
 * Message shown when the session check could not get a proper answer from the
 * API (server asleep, proxy error, database down). Empty when all is well.
 * "Not signed in" (401) is a proper answer and is not a problem.
 */
let serverProblem = "";

function renderServerProblem({ retrying = false } = {}) {
  main.innerHTML = serverProblemView({ message: serverProblem, retrying });
  document.title = "Server unavailable · GroupFlow";
}

/** Ask the API who is signed in. Sets serverProblem instead of guessing when it cannot tell. */
async function loadSession() {
  try {
    const me = await fetchCurrentUser();
    if (me.ok && me.data.user) {
      serverProblem = "";
      setChromeForAuth(me.data.user);
      await refreshGroups();
      await restoreActiveGroup();
      updateGroupChrome();
      return;
    }
    setChromeForAuth(null);
    serverProblem = isServerProblem(me) ? (me.data.error ?? SERVER_UNAVAILABLE_MESSAGE) : "";
  } catch {
    setChromeForAuth(null);
    serverProblem = "Could not reach GroupFlow's server. Check your connection, then try again.";
  }
}

main.addEventListener("click", async (event) => {
  if (!event.target.closest("#retry-server")) return;
  renderServerProblem({ retrying: true });
  await loadSession();
  if (serverProblem) showToast("Still not responding");
  await render({ focus: true });
});

async function boot() {
  document.body.classList.add("auth-loading");
  try {
    await loadSession();
  } finally {
    document.body.classList.remove("auth-loading");
  }

  window.addEventListener("hashchange", () => {
    render({ focus: true });
    if (isLandingRoute()) {
      // Focus was on a control in the workspace, which is now hidden.
      if (workspaceShell?.contains(document.activeElement)) {
        document.querySelector("#landing-main")?.focus({ preventScroll: true });
      }
      return;
    }
    refreshRouteData(currentRoute().page).catch(() => {});
  });
  // No hash means the public landing page; it needs no session and no redirect.
  await render({ focus: true });
}

boot();
