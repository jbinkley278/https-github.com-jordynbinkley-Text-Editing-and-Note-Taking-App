import { ObjectId } from "mongodb";
import {
  ATTACHMENT_BUCKET,
  ATTACHMENT_META,
  STATUS_PURGING,
  STATUS_STAGED,
  deleteGridFsFile,
  getAttachmentBucket,
  purgeClaimedAttachment,
} from "./attachments.js";

/**
 * Attachment storage cleanup.
 *
 * Two independent, bounded, repeatable passes:
 *
 * 1. Expired staged uploads (metadata-proven). A file that was uploaded but never
 *    sent is removed once it has been expired for a grace period. The row is
 *    claimed atomically (staged → purging) before any bytes are touched, so a
 *    send that is attaching the same upload either wins outright or fails
 *    cleanly — it can never end up pointing at deleted bytes.
 *
 * 2. Orphan sweep (inference). GridFS content with no metadata row at all:
 *    files left behind by the retired metadata TTL, by a crash between storing
 *    bytes and writing the row, or chunks from an upload that never finished.
 *    Nothing here is deleted unless it is older than a long grace period, has
 *    no row pointing at it, and no message references it. Anything that cannot
 *    be explained is preserved and reported.
 *
 * Every pass looks at no more than `limit` items, so a run never scans the whole
 * store. The orphan sweep remembers where it stopped and resumes there.
 */

export const DEFAULT_STAGED_GRACE_MS = 60 * 60 * 1000;
export const DEFAULT_ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;
/** Lower bound for the orphan grace period; a just-stored file has no row for a moment. */
export const MIN_ORPHAN_GRACE_MS = 60 * 60 * 1000;
export const DEFAULT_CLEANUP_LIMIT = 200;
export const MAX_CLEANUP_LIMIT = 2000;
/** Rows claimed this recently may still be mid-delete in another worker. */
const PURGE_RETRY_AFTER_MS = 60 * 1000;

const MAINTENANCE_STATE = "maintenance_state";
const ORPHAN_SWEEP_STATE_ID = "attachment_orphan_sweep";

function clampLimit(limit) {
  const value = Number.isFinite(limit) ? Math.floor(limit) : DEFAULT_CLEANUP_LIMIT;
  return Math.min(Math.max(value, 1), MAX_CLEANUP_LIMIT);
}

function asDate(now) {
  return now instanceof Date ? now : new Date(now ?? Date.now());
}

function errorText(error) {
  return String(error?.message ?? error ?? "unknown error");
}

/**
 * Pass 1 — remove uploads that were staged, never sent, and expired at least
 * `graceMs` ago; also finish any removal that was interrupted earlier.
 */
export async function cleanupExpiredStagedAttachments(db, {
  now = new Date(),
  graceMs = DEFAULT_STAGED_GRACE_MS,
  limit = DEFAULT_CLEANUP_LIMIT,
  dryRun = true,
} = {}) {
  const at = asDate(now);
  const max = clampLimit(limit);
  const cutoff = new Date(at.getTime() - Math.max(0, graceMs));
  const meta = db.collection(ATTACHMENT_META);
  const report = {
    cutoff: cutoff.toISOString(),
    examined: 0,
    eligible: 0,
    eligibleBytes: 0,
    deleted: 0,
    deletedBytes: 0,
    /** Interrupted removals (rows already in "purging") completed this run. */
    resumed: 0,
    /** Claim lost to a concurrent send or delete — nothing to do. */
    skippedStateChanged: 0,
    preserved: [],
    failed: [],
    /** Staged rows without an expiry cannot be judged; they are left alone. */
    stagedWithoutExpiry: 0,
    /** Rows preserved by an earlier run; skipped so they do not block newer uploads. */
    held: 0,
  };

  // Interrupted removals first: the row is already hidden, only bytes/row remain.
  const stuck = await meta
    .find({
      status: STATUS_PURGING,
      $or: [
        { purgeStartedAt: { $lt: new Date(at.getTime() - PURGE_RETRY_AFTER_MS) } },
        { purgeStartedAt: { $exists: false } },
      ],
    })
    .limit(max)
    .toArray();
  for (const row of stuck) {
    report.examined += 1;
    report.eligible += 1;
    report.eligibleBytes += row.size ?? 0;
    if (dryRun) continue;
    try {
      await purgeClaimedAttachment(db, row);
      report.resumed += 1;
      report.deleted += 1;
      report.deletedBytes += row.size ?? 0;
    } catch (error) {
      report.failed.push({ attachmentId: String(row._id), error: errorText(error) });
    }
  }

  const remaining = Math.max(0, max - stuck.length);
  const expired = remaining
    ? await meta
      .find({
        status: STATUS_STAGED,
        expiresAt: { $lt: cutoff },
        // Rows already preserved stay put. Without this they are always the
        // oldest, fill every run, and newer abandoned uploads are never reached.
        cleanupHeldAt: { $exists: false },
      })
      .sort({ expiresAt: 1 })
      .limit(remaining)
      .toArray()
    : [];

  for (const row of expired) {
    report.examined += 1;

    // A message that names this upload means a send was interrupted between
    // "save message" and "link attachment". That is not an abandoned upload.
    const referencing = await db.collection("messages").findOne(
      { attachmentId: row._id },
      { projection: { _id: 1 } },
    );
    if (referencing) {
      report.preserved.push({
        attachmentId: String(row._id),
        reason: "referenced-by-message",
        messageId: String(referencing._id),
        size: row.size ?? 0,
      });
      if (!dryRun) {
        await meta.updateOne(
          { _id: row._id, status: STATUS_STAGED },
          { $set: { cleanupHeldAt: at, cleanupHoldReason: "referenced-by-message" } },
        );
      }
      continue;
    }

    report.eligible += 1;
    report.eligibleBytes += row.size ?? 0;
    if (dryRun) continue;

    // Re-state every eligibility condition in the claim itself.
    const claim = await meta.findOneAndUpdate(
      {
        _id: row._id,
        status: STATUS_STAGED,
        messageId: null,
        expiresAt: { $lt: cutoff },
      },
      { $set: { status: STATUS_PURGING, purgeStartedAt: at, updatedAt: at } },
      { returnDocument: "after" },
    );
    const claimed = claim?.value ?? claim;
    if (!claimed?._id) {
      report.skippedStateChanged += 1;
      continue;
    }

    try {
      await purgeClaimedAttachment(db, claimed);
      report.deleted += 1;
      report.deletedBytes += claimed.size ?? 0;
    } catch (error) {
      // Row stays in "purging"; the next run resumes it.
      report.failed.push({ attachmentId: String(claimed._id), error: errorText(error) });
    }
  }

  report.held = await meta.countDocuments({
    status: STATUS_STAGED,
    cleanupHeldAt: { $exists: true },
  });
  report.stagedWithoutExpiry = await meta.countDocuments({
    status: STATUS_STAGED,
    $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }],
  });

  return report;
}

async function readSweepCursor(db) {
  const state = await db.collection(MAINTENANCE_STATE).findOne({ _id: ORPHAN_SWEEP_STATE_ID });
  return state?.cursor instanceof ObjectId ? state.cursor : null;
}

async function writeSweepCursor(db, cursor, at, passComplete) {
  await db.collection(MAINTENANCE_STATE).updateOne(
    { _id: ORPHAN_SWEEP_STATE_ID },
    {
      $set: {
        cursor,
        updatedAt: at,
        ...(passComplete ? { lastCompletedAt: at } : {}),
      },
    },
    { upsert: true },
  );
}

/**
 * Pass 2 — find GridFS content that no metadata row points at.
 *
 * Walks stored file ids in order (via each file's first chunk, which also
 * reveals chunks whose file record is missing), `limit` ids per run.
 *
 * @param {object} options
 * @param {ObjectId | string | null} [options.startAfter] override the saved position
 * @param {boolean} [options.persistCursor] save the position (defaults to !dryRun)
 */
export async function sweepOrphanedAttachmentFiles(db, {
  now = new Date(),
  graceMs = DEFAULT_ORPHAN_GRACE_MS,
  limit = DEFAULT_CLEANUP_LIMIT,
  dryRun = true,
  startAfter,
  persistCursor = !dryRun,
} = {}) {
  if (!(graceMs >= MIN_ORPHAN_GRACE_MS)) {
    throw new Error(
      `Orphan grace period must be at least ${MIN_ORPHAN_GRACE_MS / 60000} minutes so files that are still being stored are never considered.`,
    );
  }
  const at = asDate(now);
  const max = clampLimit(limit);
  const cutoff = new Date(at.getTime() - graceMs);
  const bucket = getAttachmentBucket(db);
  const chunks = db.collection(`${ATTACHMENT_BUCKET}.chunks`);
  const meta = db.collection(ATTACHMENT_META);
  const messages = db.collection("messages");

  let cursor = null;
  if (startAfter !== undefined) {
    cursor = startAfter ? new ObjectId(String(startAfter)) : null;
  } else {
    cursor = await readSweepCursor(db);
  }

  const report = {
    cutoff: cutoff.toISOString(),
    startedAfter: cursor ? String(cursor) : null,
    examined: 0,
    /** Has a metadata row (any state): owned by the normal lifecycle. */
    tracked: 0,
    /** Younger than the grace period: may still be mid-upload. */
    tooRecent: 0,
    eligible: 0,
    eligibleBytes: 0,
    deleted: 0,
    deletedBytes: 0,
    /** Of the eligible items, chunk sets whose file record is missing. */
    incompleteUploads: 0,
    skippedStateChanged: 0,
    preserved: [],
    failed: [],
    passComplete: false,
    nextCursor: null,
  };

  // First chunk of every stored file, in id order. Served from the GridFS
  // chunk index, so chunk payloads are not read.
  const filter = cursor ? { n: 0, files_id: { $gt: cursor } } : { n: 0 };
  const firstChunks = await chunks
    .find(filter, { projection: { _id: 0, files_id: 1 } })
    .sort({ files_id: 1 })
    .limit(max)
    .toArray();
  const ids = firstChunks.map((chunk) => chunk.files_id);
  report.examined = ids.length;
  report.passComplete = ids.length < max;
  report.nextCursor = report.passComplete || !ids.length ? null : String(ids[ids.length - 1]);

  const objectIds = ids.filter((id) => id instanceof ObjectId);
  const [fileDocs, metaDocs] = objectIds.length
    ? await Promise.all([
      bucket.find({ _id: { $in: objectIds } }).toArray(),
      meta.find({ gridFsFileId: { $in: objectIds } }, { projection: { gridFsFileId: 1 } }).toArray(),
    ])
    : [[], []];
  const fileById = new Map(fileDocs.map((doc) => [String(doc._id), doc]));
  const trackedIds = new Set(metaDocs.map((doc) => String(doc.gridFsFileId)));

  for (const id of ids) {
    const key = String(id);
    if (!(id instanceof ObjectId)) {
      report.preserved.push({ fileId: key, reason: "unrecognized-file-id" });
      continue;
    }
    if (trackedIds.has(key)) {
      report.tracked += 1;
      continue;
    }

    const file = fileById.get(key) ?? null;
    const storedAt = file?.uploadDate instanceof Date ? file.uploadDate : id.getTimestamp();
    if (!(storedAt < cutoff)) {
      report.tooRecent += 1;
      continue;
    }

    const size = file?.length ?? 0;
    if (file) {
      // A stored file should name the attachment it was uploaded for.
      const attachmentIdRaw = file.metadata?.attachmentId;
      if (!attachmentIdRaw || !ObjectId.isValid(attachmentIdRaw)) {
        report.preserved.push({ fileId: key, reason: "unknown-origin", size });
        continue;
      }
      const attachmentId = new ObjectId(String(attachmentIdRaw));
      const [rowById, referencing] = await Promise.all([
        meta.findOne({ _id: attachmentId }, { projection: { _id: 1 } }),
        messages.findOne({ attachmentId }, { projection: { _id: 1 } }),
      ]);
      if (rowById) {
        report.preserved.push({ fileId: key, reason: "metadata-points-elsewhere", size });
        continue;
      }
      if (referencing) {
        report.preserved.push({
          fileId: key,
          reason: "referenced-by-message",
          messageId: String(referencing._id),
          size,
        });
        continue;
      }
    }

    report.eligible += 1;
    report.eligibleBytes += size;
    if (!file) report.incompleteUploads += 1;
    if (dryRun) continue;

    // Final look immediately before deleting: a row may have appeared.
    const appeared = await meta.findOne({ gridFsFileId: id }, { projection: { _id: 1 } });
    if (appeared) {
      report.skippedStateChanged += 1;
      continue;
    }
    try {
      await deleteGridFsFile(db, id);
      report.deleted += 1;
      report.deletedBytes += size;
    } catch (error) {
      report.failed.push({ fileId: key, error: errorText(error) });
    }
  }

  if (persistCursor) {
    const next = report.nextCursor ? new ObjectId(report.nextCursor) : null;
    await writeSweepCursor(db, next, at, report.passComplete);
  }

  return report;
}

/**
 * Run cleanup. Dry-run unless `dryRun: false` is passed explicitly.
 * The orphan sweep is opt-in (`includeOrphans`).
 */
export async function runAttachmentCleanup(db, {
  now = new Date(),
  dryRun = true,
  limit = DEFAULT_CLEANUP_LIMIT,
  stagedGraceMs = DEFAULT_STAGED_GRACE_MS,
  includeOrphans = false,
  orphanGraceMs = DEFAULT_ORPHAN_GRACE_MS,
  startAfter,
} = {}) {
  const at = asDate(now);
  const staged = await cleanupExpiredStagedAttachments(db, {
    now: at,
    graceMs: stagedGraceMs,
    limit,
    dryRun,
  });
  const orphans = includeOrphans
    ? await sweepOrphanedAttachmentFiles(db, {
      now: at,
      graceMs: orphanGraceMs,
      limit,
      dryRun,
      startAfter,
    })
    : null;
  return {
    dryRun: Boolean(dryRun),
    ranAt: at.toISOString(),
    limit: clampLimit(limit),
    staged,
    orphans,
  };
}

/** One-line summary for logs. */
export function summarizeCleanup(report) {
  const verb = report.dryRun ? "would remove" : "removed";
  const count = (part) => (report.dryRun ? part.eligible : part.deleted);
  const bytes = (part) => (report.dryRun ? part.eligibleBytes : part.deletedBytes);
  const parts = [
    `expired staged uploads: ${verb} ${count(report.staged)} (${bytes(report.staged)} bytes), `
    + `preserved ${report.staged.preserved.length}, failed ${report.staged.failed.length}`,
  ];
  if (report.orphans) {
    parts.push(
      `untracked files: examined ${report.orphans.examined}, ${verb} ${count(report.orphans)} `
      + `(${bytes(report.orphans)} bytes), preserved ${report.orphans.preserved.length}, `
      + `failed ${report.orphans.failed.length}, pass ${report.orphans.passComplete ? "complete" : "continues next run"}`,
    );
  }
  return parts.join("; ");
}

/**
 * In-process schedule for single-instance hosting without a separate cron.
 * Each tick is bounded, skips while the database is not ready, and never
 * overlaps the previous tick.
 *
 * @returns {{ stop: () => void, runOnce: () => Promise<object | null> }}
 */
export function startAttachmentCleanupSchedule({
  getDb,
  intervalMs,
  includeOrphans = false,
  limit = DEFAULT_CLEANUP_LIMIT,
  log = console,
} = {}) {
  if (typeof getDb !== "function") throw new Error("startAttachmentCleanupSchedule requires getDb");
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    return { stop() {}, runOnce: async () => null };
  }

  let running = false;
  const runOnce = async () => {
    if (running) return null;
    const db = getDb();
    if (!db) return null;
    running = true;
    try {
      const report = await runAttachmentCleanup(db, { dryRun: false, includeOrphans, limit });
      const acted = report.staged.deleted
        + report.staged.failed.length
        + report.staged.preserved.length
        + (report.orphans
          ? report.orphans.deleted + report.orphans.failed.length + report.orphans.preserved.length
          : 0);
      if (acted) log.log?.(`Attachment cleanup — ${summarizeCleanup(report)}`);
      return report;
    } catch (error) {
      log.warn?.(`Attachment cleanup failed: ${errorText(error)}`);
      return null;
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => { void runOnce(); }, intervalMs);
  timer.unref?.();
  return {
    stop() { clearInterval(timer); },
    runOnce,
  };
}
