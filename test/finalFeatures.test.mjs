import assert from "node:assert/strict";
import test from "node:test";
import { withServer } from "./helpers.mjs";

/** Coordinator John (default jar), member Mark, and outsider Olive in her own jar. */
async function team(request, cookieJar, register) {
  const john = await register("John Final");
  const group = await request("/api/groups", { method: "POST", body: { name: "Final Lab" } });
  assert.equal(group.status, 201);
  const groupId = group.data.group.id;
  const invite = await request(`/api/groups/${groupId}/invitations`, { method: "POST", body: {} });
  const markJar = cookieJar();
  const mark = await register("Mark Final", { jar: markJar });
  const joined = await request("/api/groups/join", {
    method: "POST", body: { code: invite.data.invitation.code }, jar: markJar,
  });
  assert.equal(joined.status, 200, joined.data.error);
  const oliveJar = cookieJar();
  await register("Olive Outsider", { jar: oliveJar });
  return { groupId, johnId: john.user.id, markId: mark.user.id, markJar, oliveJar };
}

function isoDay(offset) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

test("notifications tell a member about assignments, changes to their tasks, meetings, and deadlines", async () => {
  await withServer(async ({ request, cookieJar, register }) => {
    const { groupId, markId, markJar, oliveJar } = await team(request, cookieJar, register);
    const today = isoDay(0);

    const empty = await request(`/api/groups/${groupId}/notifications?today=${today}`, { jar: markJar });
    assert.equal(empty.status, 200);
    assert.equal(empty.data.newCount, 0);

    const created = await request(`/api/groups/${groupId}/tasks`, {
      method: "POST",
      body: { title: "Review slides", assignee: markId, dueDate: isoDay(1), status: "todo", priority: "high" },
    });
    assert.equal(created.status, 201, created.data.error);
    const taskId = created.data.task.id;
    await request(`/api/groups/${groupId}/tasks/${taskId}`, { method: "PATCH", body: { status: "progress" } });
    await request(`/api/groups/${groupId}/events`, {
      method: "POST", body: { title: "Dress rehearsal", date: isoDay(2) },
    });
    // A task for someone else is not Mark's business.
    await request(`/api/groups/${groupId}/tasks`, {
      method: "POST", body: { title: "Book room", dueDate: isoDay(1), status: "todo", priority: "low" },
    });
    // Mark's own actions do not notify Mark.
    await request(`/api/groups/${groupId}/tasks/${taskId}`, {
      method: "PATCH", body: { priority: "medium" }, jar: markJar,
    });

    const listed = await request(`/api/groups/${groupId}/notifications?today=${today}`, { jar: markJar });
    assert.equal(listed.status, 200);
    const texts = listed.data.items.map((i) => i.text);
    assert.ok(texts.some((t) => /assigned it to you/.test(t)), texts.join(" | "));
    assert.ok(texts.some((t) => /moved “Review slides” to In Progress/.test(t)), texts.join(" | "));
    assert.ok(texts.some((t) => /scheduled “Dress rehearsal”/.test(t)), texts.join(" | "));
    assert.ok(!texts.some((t) => /Book room/.test(t)));
    assert.ok(!texts.some((t) => /Mark Final/.test(t)));
    assert.equal(listed.data.deadlines.length, 1);
    assert.match(listed.data.deadlines[0].text, /due tomorrow/);
    assert.equal(listed.data.newCount, listed.data.items.length + 1);

    const seen = await request(`/api/groups/${groupId}/notifications/seen`, { method: "POST", jar: markJar });
    assert.equal(seen.status, 200);
    const after = await request(`/api/groups/${groupId}/notifications?today=${today}`, { jar: markJar });
    assert.equal(after.data.newCount, 0);
    assert.ok(after.data.items.every((i) => !i.isNew));

    const outsider = await request(`/api/groups/${groupId}/notifications`, { jar: oliveJar });
    assert.equal(outsider.status, 403);
  });
});

test("shared notes: members create and edit, author or coordinator delete, outsiders locked out", async () => {
  await withServer(async ({ request, cookieJar, register }) => {
    const { groupId, markJar, oliveJar } = await team(request, cookieJar, register);
    const invalid = await request(`/api/groups/${groupId}/notes`, { method: "POST", body: { title: " " } });
    assert.equal(invalid.status, 400);
    assert.ok(invalid.data.fields.title);

    const created = await request(`/api/groups/${groupId}/notes`, {
      method: "POST", body: { title: "Presentation outline", body: "1. Intro\n2. Demo" },
    });
    assert.equal(created.status, 201, created.data.error);
    const noteId = created.data.note.id;
    assert.equal(created.data.note.createdByName, "John Final");

    const edited = await request(`/api/groups/${groupId}/notes/${noteId}`, {
      method: "PATCH", body: { body: "1. Intro\n2. Demo\n3. Q&A" }, jar: markJar,
    });
    assert.equal(edited.status, 200, edited.data.error);
    assert.equal(edited.data.note.title, "Presentation outline");
    assert.equal(edited.data.note.updatedByName, "Mark Final");
    assert.equal(edited.data.note.canDelete, false);

    const markDelete = await request(`/api/groups/${groupId}/notes/${noteId}`, { method: "DELETE", jar: markJar });
    assert.equal(markDelete.status, 403);
    const outsiderRead = await request(`/api/groups/${groupId}/notes`, { jar: oliveJar });
    assert.equal(outsiderRead.status, 403);

    const markNote = await request(`/api/groups/${groupId}/notes`, {
      method: "POST", body: { title: "Mark's links" }, jar: markJar,
    });
    assert.equal(markNote.status, 201);
    const listed = await request(`/api/groups/${groupId}/notes`, { jar: markJar });
    assert.equal(listed.data.notes.length, 2);
    assert.equal(listed.data.notes[0].title, "Mark's links");

    // The coordinator can delete anyone's note.
    const removed = await request(`/api/groups/${groupId}/notes/${markNote.data.note.id}`, { method: "DELETE" });
    assert.equal(removed.status, 200);
    const activity = await request(`/api/groups/${groupId}/activity`);
    const actions = activity.data.activity.map((a) => a.action);
    for (const action of ["note.created", "note.updated", "note.deleted"]) assert.ok(actions.includes(action), action);
  });
});

test("the files list shows every file shared in chat, and only to members", async () => {
  await withServer(async ({ request, cookieJar, register }) => {
    const { groupId, markJar, oliveJar } = await team(request, cookieJar, register);
    const form = new FormData();
    form.append("file", new Blob(["agenda"], { type: "text/plain" }), "agenda.txt");
    const staged = await request(`/api/groups/${groupId}/messages/attachments`, {
      method: "POST", formData: form, jar: markJar,
    });
    assert.equal(staged.status, 201, staged.data.error);
    const before = await request(`/api/groups/${groupId}/files`);
    assert.equal(before.data.files.length, 0, "an upload not yet sent is not listed");

    const sent = await request(`/api/groups/${groupId}/messages`, {
      method: "POST", body: { text: "Agenda", attachmentId: staged.data.attachment.id }, jar: markJar,
    });
    assert.equal(sent.status, 201, sent.data.error);

    const files = await request(`/api/groups/${groupId}/files`);
    assert.equal(files.status, 200);
    assert.equal(files.data.files.length, 1);
    assert.equal(files.data.files[0].fileName, "agenda.txt");
    assert.equal(files.data.files[0].uploaderName, "Mark Final");
    assert.equal(files.data.files[0].canDelete, true, "coordinator can delete");

    const outsider = await request(`/api/groups/${groupId}/files`, { jar: oliveJar });
    assert.equal(outsider.status, 403);
  });
});

test("peer feedback is structured, one per teammate, and visible only to the person rated and the coordinator", async () => {
  await withServer(async ({ request, cookieJar, register }) => {
    const { groupId, johnId, markId, markJar, oliveJar } = await team(request, cookieJar, register);

    const bad = await request(`/api/groups/${groupId}/feedback/${johnId}`, {
      method: "PUT", body: { teamwork: 6, communication: 3 }, jar: markJar,
    });
    assert.equal(bad.status, 400);
    assert.ok(bad.data.fields.teamwork && bad.data.fields.reliability);

    const self = await request(`/api/groups/${groupId}/feedback/${markId}`, {
      method: "PUT", body: { teamwork: 5, communication: 5, reliability: 5 }, jar: markJar,
    });
    assert.equal(self.status, 400);

    const saved = await request(`/api/groups/${groupId}/feedback/${johnId}`, {
      method: "PUT",
      body: { teamwork: 4, communication: 5, reliability: 3, comment: "Kept the board current." },
      jar: markJar,
    });
    assert.equal(saved.status, 200, saved.data.error);
    // Revising replaces the earlier entry instead of adding another.
    await request(`/api/groups/${groupId}/feedback/${johnId}`, {
      method: "PUT", body: { teamwork: 5, communication: 5, reliability: 4, comment: "Kept the board current." },
      jar: markJar,
    });
    await request(`/api/groups/${groupId}/feedback/${markId}`, {
      method: "PUT", body: { teamwork: 3, communication: 4, reliability: 5 },
    });

    const johnSees = await request(`/api/groups/${groupId}/feedback/${johnId}`);
    assert.equal(johnSees.data.canGive, false);
    assert.equal(johnSees.data.summary.count, 1);
    assert.deepEqual(johnSees.data.summary.averages, { teamwork: 5, communication: 5, reliability: 4 });
    assert.equal(johnSees.data.summary.comments[0].text, "Kept the board current.");
    assert.ok(!JSON.stringify(johnSees.data).includes(markId), "comments carry no author id");

    const markSeesJohn = await request(`/api/groups/${groupId}/feedback/${johnId}`, { jar: markJar });
    assert.equal(markSeesJohn.data.canSeeSummary, false);
    assert.equal(markSeesJohn.data.summary, null);
    assert.equal(markSeesJohn.data.mine.teamwork, 5);

    // The coordinator sees a summary for every member; a member sees their own.
    const coordinatorView = await request(`/api/groups/${groupId}/feedback/${markId}`);
    assert.equal(coordinatorView.data.summary.count, 1);
    const overview = await request(`/api/groups/${groupId}/feedback`, { jar: markJar });
    assert.equal(overview.data.givenCount, 1);
    assert.equal(overview.data.received.count, 1);
    assert.ok(overview.data.teammates.every((t) => !("summary" in t)));
    const coordOverview = await request(`/api/groups/${groupId}/feedback`);
    assert.equal(coordOverview.data.teammates[0].summary.count, 1);

    const outsider = await request(`/api/groups/${groupId}/feedback/${johnId}`, { jar: oliveJar });
    assert.equal(outsider.status, 403);
    const notMember = await request(`/api/groups/${groupId}/feedback/${"0".repeat(24)}`, { jar: markJar });
    assert.equal(notMember.status, 404);
  });
});
