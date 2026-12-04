/**
 * Minimal PATCH bodies for the task and meeting edit dialogs.
 *
 * The server merges PATCH fields atomically, so two people editing different
 * fields of the same record both keep their change — but only if each client
 * sends just the fields it actually changed. A dialog that re-sends every field
 * from a form opened earlier would silently revert a teammate's newer edit.
 *
 * Conflict policy: last write wins per field. A task's subtask checklist is one
 * field (the whole list is replaced when it changes).
 */

function text(value) {
  return String(value ?? "").trim();
}

function normalizeSubtasks(list) {
  return (list ?? [])
    .map((item) => ({
      id: item?.id ? String(item.id) : "",
      title: text(item?.title),
      done: Boolean(item?.done),
    }))
    .filter((item) => item.title);
}

function sameSubtasks(a, b) {
  return JSON.stringify(normalizeSubtasks(a)) === JSON.stringify(normalizeSubtasks(b));
}

/**
 * @param {object} original task as loaded when the dialog opened
 * @param {object} next form values (same keys the create payload uses)
 * @returns {object} only the fields that differ from `original`
 */
export function changedTaskFields(original, next) {
  const patch = {};
  if (!original) return { ...next };
  for (const key of ["title", "description", "dueDate", "status", "priority"]) {
    if (text(next[key]) !== text(original[key])) patch[key] = next[key];
  }
  const nextAssignee = next.assignee || null;
  const originalAssignee = original.assignee || null;
  if (nextAssignee !== originalAssignee) patch.assignee = nextAssignee;
  if (!sameSubtasks(original.subtasks, next.subtasks)) patch.subtasks = next.subtasks ?? [];
  return patch;
}

/**
 * Start time and timezone travel together: a time is only meaningful in its
 * zone, and the API applies a default zone when a time arrives without one.
 *
 * @param {object} original meeting as loaded when the dialog opened
 * @param {object} next form values (same keys the create payload uses)
 * @returns {object} only the fields that differ from `original`
 */
export function changedEventFields(original, next) {
  const patch = {};
  if (!original) return { ...next };
  for (const key of ["title", "date", "description"]) {
    if (text(next[key]) !== text(original[key])) patch[key] = next[key];
  }
  const nextTime = next.startTime || null;
  const originalTime = original.startTime || null;
  const nextZone = text(next.timeZone) || "UTC";
  const originalZone = text(original.timeZone) || "UTC";
  if (nextTime !== originalTime || nextZone !== originalZone) {
    patch.startTime = nextTime;
    patch.timeZone = nextZone;
  }
  return patch;
}
