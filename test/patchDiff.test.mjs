import assert from "node:assert/strict";
import test from "node:test";
import { changedEventFields, changedTaskFields } from "../src/patchDiff.js";

const task = {
  id: "t1",
  title: "Draft report",
  description: "first pass",
  assignee: "u1",
  dueDate: "2026-11-20",
  status: "todo",
  priority: "medium",
  subtasks: [
    { id: "a", title: "Outline", done: true },
    { id: "b", title: "Intro", done: false },
  ],
};

function taskForm(overrides = {}) {
  return {
    title: task.title,
    description: task.description,
    assignee: task.assignee,
    dueDate: task.dueDate,
    status: task.status,
    priority: task.priority,
    subtasks: task.subtasks.map((s) => ({ ...s })),
    ...overrides,
  };
}

test("an untouched task form produces an empty patch", () => {
  assert.deepEqual(changedTaskFields(task, taskForm()), {});
});

test("task patch carries only the edited fields, never the stale rest of the form", () => {
  const patch = changedTaskFields(task, taskForm({ title: "Draft report v2" }));
  assert.deepEqual(patch, { title: "Draft report v2" });
  assert.equal("status" in patch, false, "an unchanged status must not be re-sent");
  assert.equal("subtasks" in patch, false, "an unchanged checklist must not be re-sent");
});

test("task patch detects assignee clearing and checklist edits", () => {
  assert.deepEqual(changedTaskFields(task, taskForm({ assignee: "" })), { assignee: null });

  const toggled = task.subtasks.map((s) => (s.id === "b" ? { ...s, done: true } : { ...s }));
  assert.deepEqual(changedTaskFields(task, taskForm({ subtasks: toggled })), { subtasks: toggled });

  const added = [...task.subtasks.map((s) => ({ ...s })), { title: "Conclusion", done: false }];
  assert.deepEqual(Object.keys(changedTaskFields(task, taskForm({ subtasks: added }))), ["subtasks"]);
});

test("whitespace-only differences and blank checklist rows are not changes", () => {
  const padded = [...task.subtasks.map((s) => ({ ...s })), { title: "   ", done: false }];
  assert.deepEqual(
    changedTaskFields(task, taskForm({ title: "  Draft report ", subtasks: padded })),
    {},
  );
});

const meeting = {
  id: "e1",
  title: "Sync",
  date: "2026-11-18",
  startTime: "10:00",
  timeZone: "America/Chicago",
  description: "kickoff",
};

function meetingForm(overrides = {}) {
  return {
    title: meeting.title,
    date: meeting.date,
    startTime: meeting.startTime,
    timeZone: meeting.timeZone,
    description: meeting.description,
    ...overrides,
  };
}

test("an untouched meeting form produces an empty patch", () => {
  assert.deepEqual(changedEventFields(meeting, meetingForm()), {});
});

test("meeting patch carries only edited fields", () => {
  assert.deepEqual(
    changedEventFields(meeting, meetingForm({ description: "agenda updated" })),
    { description: "agenda updated" },
  );
});

test("a changed start time always travels with its timezone", () => {
  assert.deepEqual(
    changedEventFields(meeting, meetingForm({ startTime: "11:15" })),
    { startTime: "11:15", timeZone: "America/Chicago" },
  );
  assert.deepEqual(
    changedEventFields(meeting, meetingForm({ startTime: null })),
    { startTime: null, timeZone: "America/Chicago" },
  );
  assert.deepEqual(
    changedEventFields(meeting, meetingForm({ timeZone: "UTC" })),
    { startTime: "10:00", timeZone: "UTC" },
  );
});

test("with no original record the full form is sent (create)", () => {
  assert.deepEqual(changedTaskFields(null, taskForm()), taskForm());
  assert.deepEqual(changedEventFields(null, meetingForm()), meetingForm());
});
