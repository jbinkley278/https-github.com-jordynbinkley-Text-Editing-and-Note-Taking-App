import { GridFSBucket, ObjectId } from "mongodb";
import { asObjectId, requireMembership } from "../groups/service.js";
import { ROLE_COORDINATOR } from "../groups/roles.js";
import {
  ATTACHMENT_MAX_BYTES,
  isImageContentType,
  resolveAttachmentType,
  sniffAttachmentContent,
} from "./fileTypes.js";

export const ATTACHMENT_BUCKET = "chat_attachments";
export const ATTACHMENT_META = "chat_attachment_meta";
export const STAGED_TTL_MS = 60 * 60 * 1000;
export const UPLOAD_RATE_LIMIT_PER_HOUR = 30;

/**
 * Attachment lifecycle (metadata row is the source of truth for the GridFS file):
 *
 *   staged   uploaded, not yet sent; usable by its uploader until `expiresAt`
 *   attached linked to a chat message; downloadable by group members
 *   purging  claimed for removal; hidden from every read path while the GridFS
 *            bytes and then the row itself are deleted (retried by cleanup)
 *
 * A row is only ever removed after its bytes are gone, so stored files do not
 * lose the record that points at them. See attachmentCleanup.js.
 */
export const STATUS_STAGED = "staged";
export const STATUS_ATTACHED = "attached";
export const STATUS_PURGING = "purging";

export function getAttachmentBucket(db) {
  return new GridFSBucket(db, { bucketName: ATTACHMENT_BUCKET });
}

/**
 * Earlier releases expired staged rows with a MongoDB TTL index. TTL removes only
 * the metadata row, which left the GridFS file and chunks behind with nothing
 * pointing at them. Expiry is now handled by attachmentCleanup.js, so the TTL
 * index is retired here (idempotent; safe when the collection does not exist).
 */
async function dropLegacyStagedTtlIndex(db) {
  let indexes;
  try {
    indexes = await db.collection(ATTACHMENT_META).indexes();
  } catch (error) {
    if (error?.code === 26 || error?.codeName === "NamespaceNotFound") return;
    throw error;
  }
  for (const index of indexes) {
    const keys = Object.keys(index.key ?? {});
    const isLegacyTtl = keys.length === 1
      && keys[0] === "expiresAt"
      && index.expireAfterSeconds !== undefined;
    if (isLegacyTtl) {
      await db.collection(ATTACHMENT_META).dropIndex(index.name);
    }
  }
}

export async function ensureAttachmentIndexes(db) {
  await dropLegacyStagedTtlIndex(db);
  await db.collection(ATTACHMENT_META).createIndex({ groupId: 1, createdAt: -1 });
  await db.collection(ATTACHMENT_META).createIndex({ uploaderId: 1, createdAt: -1 });
  await db.collection(ATTACHMENT_META).createIndex({ messageId: 1 }, { sparse: true });
  // Cleanup selects expired staged rows and rows stuck in purging.
  await db.collection(ATTACHMENT_META).createIndex({ status: 1, expiresAt: 1 });
  // Orphan sweep asks "does any row point at this GridFS file?"
  await db.collection(ATTACHMENT_META).createIndex({ gridFsFileId: 1 });
  // Cleanup rechecks whether a message still references an attachment.
  await db.collection("messages").createIndex({ attachmentId: 1 }, { sparse: true });
  await db.collection("attachment_upload_rate_limits").createIndex({ key: 1 }, { unique: true });
  await db.collection("attachment_upload_rate_limits").createIndex(
    { expiresAt: 1 },
    { expireAfterSeconds: 0 },
  );
}

export function publicAttachment(doc, { canDelete = false } = {}) {
  if (!doc) return null;
  return {
    id: String(doc._id),
    groupId: String(doc.groupId),
    fileName: doc.originalName,
    contentType: doc.contentType,
    size: doc.size,
    status: doc.status,
    isImage: isImageContentType(doc.contentType),
    uploaderId: String(doc.uploaderId),
    messageId: doc.messageId ? String(doc.messageId) : null,
    createdAt: doc.createdAt.toISOString(),
    canDelete: Boolean(canDelete),
  };
}

async function bumpUploadRateLimit(db, userId) {
  const key = `upload:${String(userId)}`;
  const now = new Date();
  const windowMs = 60 * 60 * 1000;
  const windowStart = new Date(now.getTime() - windowMs);
  const limits = db.collection("attachment_upload_rate_limits");

  // Start a fresh window once the previous one has fully elapsed.
  await limits.updateOne(
    { key, startedAt: { $lte: windowStart } },
    {
      $set: {
        count: 0,
        startedAt: now,
        expiresAt: new Date(now.getTime() + windowMs),
        updatedAt: now,
      },
    },
  );

  // Count this upload in one atomic step so parallel requests cannot all read
  // the same "current" total and slip past the limit together.
  const increment = () => limits.findOneAndUpdate(
    { key },
    {
      $inc: { count: 1 },
      $set: { updatedAt: now },
      $setOnInsert: { key, startedAt: now, expiresAt: new Date(now.getTime() + windowMs) },
    },
    { upsert: true, returnDocument: "after" },
  );
  let result;
  try {
    result = await increment();
  } catch (error) {
    // Two first-ever uploads can race the upsert; the loser retries as an update.
    if (error?.code !== 11000) throw error;
    result = await increment();
  }
  const doc = result?.value ?? result;
  if ((doc?.count ?? 1) > UPLOAD_RATE_LIMIT_PER_HOUR) {
    const error = new Error("Too many attachment uploads. Try again later.");
    error.status = 429;
    throw error;
  }
}

/**
 * Store a validated file in GridFS and create a staged metadata row.
 */
export async function stageAttachment(db, groupIdRaw, user, { buffer, filename, mimeType }) {
  const { group, membership } = await requireMembership(db, groupIdRaw, user._id);
  await bumpUploadRateLimit(db, user._id);

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    const error = new Error("Choose a non-empty file to attach.");
    error.status = 400;
    throw error;
  }
  if (buffer.length > ATTACHMENT_MAX_BYTES) {
    const error = new Error(`Attachment must be ${ATTACHMENT_MAX_BYTES} bytes or smaller (10 MB).`);
    error.status = 413;
    throw error;
  }

  const resolved = resolveAttachmentType({ filename, contentType: mimeType });
  if (!resolved.ok) {
    const error = new Error(resolved.error);
    error.status = 400;
    error.fields = { file: resolved.error };
    throw error;
  }

  const sniff = sniffAttachmentContent(buffer.subarray(0, Math.min(buffer.length, 512)), resolved.contentType);
  if (!sniff.ok) {
    const error = new Error(sniff.error);
    error.status = 400;
    error.fields = { file: sniff.error };
    throw error;
  }

  const now = new Date();
  const metaId = new ObjectId();
  const bucket = getAttachmentBucket(db);

  let gridFsFileId;
  try {
    gridFsFileId = await new Promise((resolve, reject) => {
      const upload = bucket.openUploadStream(resolved.filename, {
        contentType: resolved.contentType,
        metadata: {
          groupId: String(group._id),
          uploaderId: String(user._id),
          attachmentId: String(metaId),
        },
      });
      upload.on("error", reject);
      upload.on("finish", () => resolve(upload.id));
      upload.end(buffer);
    });
  } catch (error) {
    const err = new Error("Could not store the attachment.");
    err.status = 500;
    err.cause = error;
    throw err;
  }

  const doc = {
    _id: metaId,
    groupId: group._id,
    uploaderId: user._id,
    gridFsFileId,
    originalName: resolved.filename,
    contentType: resolved.contentType,
    size: buffer.length,
    status: STATUS_STAGED,
    messageId: null,
    createdAt: now,
    updatedAt: now,
    expiresAt: new Date(now.getTime() + STAGED_TTL_MS),
  };

  try {
    await db.collection(ATTACHMENT_META).insertOne(doc);
  } catch (error) {
    await bucket.delete(gridFsFileId).catch(() => {});
    throw error;
  }

  return publicAttachment(doc, {
    canDelete: canDeleteAttachment(doc, user._id, membership.role),
  });
}

export function canDeleteAttachment(doc, userId, role) {
  if (!doc) return false;
  if (String(doc.uploaderId) === String(userId)) return true;
  return role === ROLE_COORDINATOR;
}

export async function getAttachmentForMember(db, groupIdRaw, attachmentIdRaw, userId) {
  const { group, membership } = await requireMembership(db, groupIdRaw, userId);
  const attachmentId = asObjectId(attachmentIdRaw, "attachment id");
  const doc = await db.collection(ATTACHMENT_META).findOne({
    _id: attachmentId,
    groupId: group._id,
    status: { $in: [STATUS_STAGED, STATUS_ATTACHED] },
  });
  if (!doc) {
    const error = new Error("Attachment not found.");
    error.status = 404;
    throw error;
  }
  return { group, membership, doc };
}

/**
 * Link a staged attachment owned by the sender to a newly created message.
 * Returns the public attachment or null when attachmentId is absent.
 */
export async function consumeStagedAttachment(db, {
  groupId,
  userId,
  messageId,
  attachmentIdRaw,
}) {
  if (!attachmentIdRaw) return null;
  const attachmentId = asObjectId(attachmentIdRaw, "attachment id");
  const now = new Date();
  const result = await db.collection(ATTACHMENT_META).findOneAndUpdate(
    {
      _id: attachmentId,
      groupId,
      uploaderId: userId,
      status: STATUS_STAGED,
      messageId: null,
      // Expired uploads are no longer attachable. Cleanup only claims rows that
      // expired at least a grace period ago, so the two can never overlap.
      expiresAt: { $gt: now },
    },
    {
      $set: {
        status: STATUS_ATTACHED,
        messageId,
        updatedAt: now,
      },
      $unset: { expiresAt: "" },
    },
    { returnDocument: "after" },
  );
  const doc = result?.value ?? result;
  if (!doc || !doc._id) {
    const error = new Error("Attachment is missing, expired, or already used.");
    error.status = 400;
    error.fields = { attachmentId: error.message };
    throw error;
  }
  return doc;
}

export async function openAttachmentDownload(db, groupIdRaw, attachmentIdRaw, userId) {
  const { membership, doc } = await getAttachmentForMember(db, groupIdRaw, attachmentIdRaw, userId);
  if (doc.status === STATUS_STAGED && String(doc.uploaderId) !== String(userId)) {
    // Other members should not download unfinished drafts.
    const error = new Error("Attachment not found.");
    error.status = 404;
    throw error;
  }
  const bucket = getAttachmentBucket(db);
  const stream = bucket.openDownloadStream(doc.gridFsFileId);
  return {
    doc,
    stream,
    canDelete: canDeleteAttachment(doc, userId, membership.role),
  };
}

export async function deleteAttachment(db, groupIdRaw, attachmentIdRaw, user) {
  const { membership, doc } = await getAttachmentForMember(db, groupIdRaw, attachmentIdRaw, user._id);
  if (!canDeleteAttachment(doc, user._id, membership.role)) {
    const error = new Error("Only the uploader or Team Coordinator can delete this attachment.");
    error.status = 403;
    throw error;
  }

  // Claim first: from here on no read path returns the attachment and no
  // message can attach it. A second concurrent delete finds nothing to claim.
  const now = new Date();
  const claimed = await db.collection(ATTACHMENT_META).findOneAndUpdate(
    { _id: doc._id, status: { $in: [STATUS_STAGED, STATUS_ATTACHED] } },
    { $set: { status: STATUS_PURGING, purgeStartedAt: now, updatedAt: now } },
    { returnDocument: "after" },
  );
  const row = claimed?.value ?? claimed;
  if (!row?._id) return { ok: true, id: String(doc._id) };

  if (row.messageId) {
    await db.collection("messages").updateOne(
      { _id: row.messageId, groupId: row.groupId },
      {
        $unset: { attachmentId: "", attachment: "" },
        $set: { attachmentRemovedAt: now },
      },
    );
  }

  // If storage is unavailable the row stays in "purging" and cleanup retries;
  // the row is never dropped while its bytes might still exist.
  try {
    await purgeClaimedAttachment(db, row);
  } catch (error) {
    console.warn(`Attachment ${String(row._id)} bytes not removed yet; cleanup will retry.`, error?.message ?? error);
  }

  return { ok: true, id: String(doc._id) };
}

/** GridFS reports a missing file as a generic runtime error; treat it as already deleted. */
export function isGridFsFileNotFound(error) {
  return /File not found for id/i.test(String(error?.message ?? ""));
}

/**
 * Delete a GridFS file and its chunks. Succeeds when the file is already gone
 * (the driver removes any leftover chunks before reporting "not found").
 */
export async function deleteGridFsFile(db, fileId) {
  try {
    await getAttachmentBucket(db).delete(fileId);
    return { existed: true };
  } catch (error) {
    if (isGridFsFileNotFound(error)) return { existed: false };
    throw error;
  }
}

/**
 * Finish removing a row already claimed as "purging": bytes first, row second.
 * Safe to repeat after a failure at either step.
 */
export async function purgeClaimedAttachment(db, row) {
  await deleteGridFsFile(db, row.gridFsFileId);
  await db.collection(ATTACHMENT_META).deleteOne({ _id: row._id, status: STATUS_PURGING });
}

export async function attachmentByIdMap(db, ids) {
  if (!ids?.length) return new Map();
  const objectIds = ids.map((id) => (id instanceof ObjectId ? id : asObjectId(id, "attachment id")));
  const docs = await db.collection(ATTACHMENT_META)
    .find({ _id: { $in: objectIds }, status: STATUS_ATTACHED })
    .toArray();
  return new Map(docs.map((d) => [String(d._id), d]));
}

/** Test / ops helper: wipe GridFS bucket contents for the dedicated test database. */
export async function clearAttachmentStorage(db) {
  await db.collection(ATTACHMENT_META).deleteMany({});
  await db.collection("attachment_upload_rate_limits").deleteMany({});
  await db.collection(`${ATTACHMENT_BUCKET}.files`).deleteMany({});
  await db.collection(`${ATTACHMENT_BUCKET}.chunks`).deleteMany({});
  await db.collection("maintenance_state").deleteMany({});
}
