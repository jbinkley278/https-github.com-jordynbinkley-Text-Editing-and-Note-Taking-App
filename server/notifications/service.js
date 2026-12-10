import { ACTIONS } from "../activity/service.js";
import { requireMembership } from "../groups/service.js";

/** How far back notifications reach, and how many are returned. */
const LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;
const LIMIT = 30;
/** Open tasks assigned to the user that are due within this many days (or overdue). */
const DUE_SOON_DAYS = 2;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function ensureNotificationIndexes(db) {
  await db.collection("notification_reads").createIndex({ groupId: 1, userId: 1 }, { unique: true });
}

function addDays(dateKey, days) {
  const d = new Date(`${dateKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function dayDifference(fromKey, toKey) {
  return Math.round((Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / 86400000);
}

function quote(title) {
  return `“${title ?? "a task"}”`;
}

/** Text for one activity row, written for the person being notified. */
function describe(row) {
  const who = row.actorName || "A teammate";
  const title = quote(row.entityTitle);
  switch (row.action) {
    case ACTIONS.TASK_CREATED:
      return { kind: "assigned", text: `${who} created ${title} and assigned it to you`, href: "#/tasks" };
    case ACTIONS.TASK_ASSIGNED:
      return { kind: "assigned", text: `${who} assigned ${title} to you`, href: "#/tasks" };
    case ACTIONS.TASK_STATUS_CHANGED:
      return { kind: "task-update", text: row.summary || `${who} moved your task ${title}`, href: "#/tasks" };
    case ACTIONS.TASK_UPDATED:
      return { kind: "task-update", text: `${who} edited your task ${title}`, href: "#/tasks" };
    case ACTIONS.EVENT_CREATED:
      return { kind: "meeting", text: `${who} scheduled ${title}`, href: "#/calendar" };
    case ACTIONS.EVENT_UPDATED:
      return { kind: "meeting", text: `${who} changed the meeting ${title}`, href: "#/calendar" };
    case ACTIONS.NOTE_CREATED:
      return { kind: "note", text: `${who} added the note ${title}`, href: "#/files" };
    default:
      return { kind: "other", text: row.summary, href: "#/dashboard" };
  }
}

function dueText(title, days) {
  if (days < 0) return `${quote(title)} is overdue by ${-days} day${days === -1 ? "" : "s"}`;
  if (days === 0) return `${quote(title)} is due today`;
  if (days === 1) return `${quote(title)} is due tomorrow`;
  return `${quote(title)} is due in ${days} days`;
}

/**
 * FR-11. Everything here is derived from data GroupFlow already stores:
 * teammates' activity that concerns this user (assignments, changes to their
 * tasks, meetings, notes) and their own open tasks that are due soon.
 * "New" means it happened after the user last opened the notification list.
 *
 * @param {string} todayKey the user's local date (YYYY-MM-DD), for due-soon math
 */
export async function listNotifications(db, groupIdRaw, user, { today } = {}) {
  const { group, membership } = await requireMembership(db, groupIdRaw, user._id);
  const todayKey = DATE_RE.test(String(today ?? "")) ? today : new Date().toISOString().slice(0, 10);
  const read = await db.collection("notification_reads").findOne({ groupId: group._id, userId: user._id });
  const seenAt = read?.seenAt ?? membership.joinedAt ?? null;
  const me = String(user._id);

  const myTasks = await db.collection("tasks")
    .find({ groupId: group._id, assigneeId: user._id })
    .project({ title: 1, status: 1, dueDate: 1, createdAt: 1 })
    .toArray();
  const myTaskIds = myTasks.map((t) => t._id);

  const since = new Date(Date.now() - LOOKBACK_MS);
  const rows = await db.collection("activity")
    .find({
      groupId: group._id,
      actorId: { $ne: user._id },
      createdAt: { $gte: since },
      $or: [
        { action: { $in: [ACTIONS.TASK_CREATED, ACTIONS.TASK_ASSIGNED] }, "metadata.assigneeId": me },
        { action: { $in: [ACTIONS.TASK_STATUS_CHANGED, ACTIONS.TASK_UPDATED] }, entityId: { $in: myTaskIds } },
        { action: { $in: [ACTIONS.EVENT_CREATED, ACTIONS.EVENT_UPDATED, ACTIONS.NOTE_CREATED] } },
      ],
    })
    .sort({ createdAt: -1, _id: -1 })
    .limit(LIMIT)
    .toArray();

  const items = rows.map((row) => ({
    id: String(row._id),
    ...describe(row),
    createdAt: row.createdAt.toISOString(),
    isNew: !seenAt || row.createdAt > seenAt,
  }));

  const dueLimit = addDays(todayKey, DUE_SOON_DAYS);
  const deadlines = myTasks
    .filter((t) => t.status !== "done" && t.dueDate && t.dueDate <= dueLimit)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .map((t) => {
      const days = dayDifference(todayKey, t.dueDate);
      // New until the list is opened after the deadline came within range (or ever, for overdue: once a day).
      let enteredWindow = new Date(`${days < 0 ? todayKey : addDays(t.dueDate, -DUE_SOON_DAYS)}T00:00:00Z`);
      // A task created already inside the window becomes "new" when it is created.
      if (t.createdAt && t.createdAt > enteredWindow) enteredWindow = t.createdAt;
      return {
        id: `due-${String(t._id)}`,
        kind: days < 0 ? "overdue" : "deadline",
        text: dueText(t.title, days),
        href: "#/tasks",
        dueDate: t.dueDate,
        isNew: !read?.seenAt || read.seenAt < enteredWindow,
      };
    });

  return {
    seenAt: seenAt ? seenAt.toISOString() : null,
    newCount: items.filter((i) => i.isNew).length + deadlines.filter((d) => d.isNew).length,
    deadlines,
    items,
  };
}

export async function markNotificationsSeen(db, groupIdRaw, user) {
  const { group } = await requireMembership(db, groupIdRaw, user._id);
  const seenAt = new Date();
  await db.collection("notification_reads").updateOne(
    { groupId: group._id, userId: user._id },
    { $set: { seenAt }, $setOnInsert: { groupId: group._id, userId: user._id } },
    { upsert: true },
  );
  return { seenAt: seenAt.toISOString() };
}
