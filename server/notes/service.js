import { ACTIONS, recordActivityBestEffort } from "../activity/service.js";
import { asObjectId, requireMembership } from "../groups/service.js";
import { ROLE_COORDINATOR } from "../groups/roles.js";
import { httpError } from "../http.js";

export const NOTE_TITLE_MAX = 120;
export const NOTE_BODY_MAX = 20000;

export async function ensureNoteIndexes(db) {
  await db.collection("notes").createIndex({ groupId: 1, updatedAt: -1 });
}

/** @param {"create"|"update"} mode */
export function validateNotePayload(body, mode = "create") {
  const data = body ?? {};
  const fields = {};
  const value = {};
  if (mode === "create" || "title" in data) {
    const title = String(data.title ?? "").trim();
    if (!title) fields.title = "Give the note a title.";
    else if (title.length > NOTE_TITLE_MAX) fields.title = `Title must be ${NOTE_TITLE_MAX} characters or fewer.`;
    else value.title = title;
  }
  if (mode === "create" || "body" in data) {
    const text = String(data.body ?? "").replace(/\r\n/g, "\n");
    if (text.length > NOTE_BODY_MAX) fields.body = `Notes must be ${NOTE_BODY_MAX.toLocaleString("en-US")} characters or fewer.`;
    else value.body = text;
  }
  if (Object.keys(fields).length) return { ok: false, fields, error: "Please fix the highlighted fields." };
  if (mode === "update" && !Object.keys(value).length) {
    return { ok: false, fields: {}, error: "Nothing to update." };
  }
  return { ok: true, value };
}

async function namesFor(db, ids) {
  const unique = [...new Set(ids.filter(Boolean).map(String))].map((id) => asObjectId(id, "user id"));
  if (!unique.length) return new Map();
  const users = await db.collection("users").find({ _id: { $in: unique } }).project({ name: 1 }).toArray();
  return new Map(users.map((u) => [String(u._id), u.name]));
}

function canDeleteNote(doc, userId, role) {
  return String(doc.createdBy) === String(userId) || role === ROLE_COORDINATOR;
}

function publicNote(doc, names, { userId, role }) {
  return {
    id: String(doc._id),
    groupId: String(doc.groupId),
    title: doc.title,
    body: doc.body,
    createdBy: String(doc.createdBy),
    createdByName: names.get(String(doc.createdBy)) ?? "Former member",
    updatedBy: String(doc.updatedBy ?? doc.createdBy),
    updatedByName: names.get(String(doc.updatedBy ?? doc.createdBy)) ?? "Former member",
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    canDelete: canDeleteNote(doc, userId, role),
  };
}

export async function listNotes(db, groupIdRaw, userId) {
  const { group, membership } = await requireMembership(db, groupIdRaw, userId);
  const docs = await db.collection("notes").find({ groupId: group._id }).sort({ updatedAt: -1, _id: -1 }).toArray();
  const names = await namesFor(db, docs.flatMap((d) => [d.createdBy, d.updatedBy]));
  return docs.map((d) => publicNote(d, names, { userId, role: membership.role }));
}

async function findNote(db, group, noteIdRaw) {
  const noteId = asObjectId(noteIdRaw, "note id");
  const doc = await db.collection("notes").findOne({ _id: noteId, groupId: group._id });
  if (!doc) throw httpError(404, "Note not found.");
  return doc;
}

export async function createNote(db, groupIdRaw, user, fields) {
  const { group, membership } = await requireMembership(db, groupIdRaw, user._id);
  const now = new Date();
  const doc = {
    groupId: group._id,
    title: fields.title,
    body: fields.body ?? "",
    createdBy: user._id,
    updatedBy: user._id,
    createdAt: now,
    updatedAt: now,
  };
  const { insertedId } = await db.collection("notes").insertOne(doc);
  doc._id = insertedId;
  await recordActivityBestEffort(db, {
    groupId: group._id,
    actor: user,
    action: ACTIONS.NOTE_CREATED,
    summary: `${user.name} added the note “${doc.title}”`,
    entityType: "note",
    entityId: insertedId,
    entityTitle: doc.title,
  });
  const names = new Map([[String(user._id), user.name]]);
  return publicNote(doc, names, { userId: user._id, role: membership.role });
}

/** Any member may edit a shared note. Only the fields sent are changed. */
export async function updateNote(db, groupIdRaw, noteIdRaw, user, fields) {
  const { group, membership } = await requireMembership(db, groupIdRaw, user._id);
  const existing = await findNote(db, group, noteIdRaw);
  const result = await db.collection("notes").findOneAndUpdate(
    { _id: existing._id, groupId: group._id },
    { $set: { ...fields, updatedBy: user._id, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  const updated = result?.value ?? result;
  if (!updated?._id) throw httpError(404, "Note not found.");
  const changed = Object.keys(fields).some((key) => updated[key] !== existing[key]);
  if (changed) {
    await recordActivityBestEffort(db, {
      groupId: group._id,
      actor: user,
      action: ACTIONS.NOTE_UPDATED,
      summary: `${user.name} edited the note “${updated.title}”`,
      entityType: "note",
      entityId: updated._id,
      entityTitle: updated.title,
    });
  }
  const names = await namesFor(db, [updated.createdBy, updated.updatedBy]);
  return publicNote(updated, names, { userId: user._id, role: membership.role });
}

/** The note's author or the Team Coordinator may delete it. */
export async function deleteNote(db, groupIdRaw, noteIdRaw, user) {
  const { group, membership } = await requireMembership(db, groupIdRaw, user._id);
  const existing = await findNote(db, group, noteIdRaw);
  if (!canDeleteNote(existing, user._id, membership.role)) {
    throw httpError(403, "Only the note's author or the Team Coordinator can delete it.");
  }
  await db.collection("notes").deleteOne({ _id: existing._id, groupId: group._id });
  await recordActivityBestEffort(db, {
    groupId: group._id,
    actor: user,
    action: ACTIONS.NOTE_DELETED,
    summary: `${user.name} deleted the note “${existing.title}”`,
    entityType: "note",
    entityId: existing._id,
    entityTitle: existing.title,
  });
  return { ok: true };
}
