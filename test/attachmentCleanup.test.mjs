import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId } from "mongodb";
import { withServer } from "./helpers.mjs";
import {
  ATTACHMENT_BUCKET,
  ATTACHMENT_META,
  STAGED_TTL_MS,
  deleteAttachment,
  ensureAttachmentIndexes,
  getAttachmentBucket,
} from "../server/messages/attachments.js";
import {
  DEFAULT_ORPHAN_GRACE_MS,
  DEFAULT_STAGED_GRACE_MS,
  cleanupExpiredStagedAttachments,
  runAttachmentCleanup,
  startAttachmentCleanupSchedule,
  sweepOrphanedAttachmentFiles,
} from "../server/messages/attachmentCleanup.js";

const TXT = Buffer.from("cleanup fixture\n", "utf8");
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

function fileForm(buffer, filename, type = "text/plain") {
  const form = new FormData();
  form.append("file", new Blob([buffer], { type }), filename);
  return form;
}

async function groupWithOwner(request, register) {
  const owner = await register("Cleanup Owner");
  const group = await request("/api/groups", { method: "POST", body: { name: "Cleanup Lab" } });
  assert.equal(group.status, 201);
  return { groupId: group.data.group.id, owner };
}

async function stage(request, groupId, name = "note.txt", buffer = TXT) {
  const uploaded = await request(`/api/groups/${groupId}/messages/attachments`, {
    method: "POST",
    formData: fileForm(buffer, name),
  });
  assert.equal(uploaded.status, 201, uploaded.data.error);
  return uploaded.data.attachment.id;
}

async function storage(db) {
  const [files, chunks, meta] = await Promise.all([
    db.collection(`${ATTACHMENT_BUCKET}.files`).countDocuments({}),
    db.collection(`${ATTACHMENT_BUCKET}.chunks`).countDocuments({}),
    db.collection(ATTACHMENT_META).countDocuments({}),
  ]);
  return { files, chunks, meta };
}

/** Clock position at which a just-staged upload is past expiry + staged grace. */
const afterStagedGrace = () => new Date(Date.now() + STAGED_TTL_MS + DEFAULT_STAGED_GRACE_MS + MINUTE);
/** Clock position at which a just-stored file is past the orphan grace. */
const afterOrphanGrace = () => new Date(Date.now() + DEFAULT_ORPHAN_GRACE_MS + HOUR);

/**
 * Wrap a Db so GridFS file deletion fails while `fault.on` is true —
 * stands in for a storage outage halfway through a removal.
 */
function dbWithGridFsFault(db, fault) {
  const filesName = `${ATTACHMENT_BUCKET}.files`;
  return new Proxy(db, {
    get(target, prop) {
      if (prop === "collection") {
        return (name, ...rest) => {
          const collection = target.collection(name, ...rest);
          if (name !== filesName) return collection;
          return new Proxy(collection, {
            get(inner, key) {
              if (key === "deleteOne" && fault.on) {
                return async () => { throw new Error("simulated storage outage"); };
              }
              const value = Reflect.get(inner, key);
              return typeof value === "function" ? value.bind(inner) : value;
            },
          });
        };
      }
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

test("legacy staged-metadata TTL index is retired and cleanup indexes exist", async () => {
  await withServer(async ({ db }) => {
    await db.collection(ATTACHMENT_META).createIndex(
      { expiresAt: 1 },
      { expireAfterSeconds: 0, partialFilterExpression: { status: "staged" } },
    );
    const before = await db.collection(ATTACHMENT_META).indexes();
    assert.ok(before.some((i) => i.expireAfterSeconds !== undefined), "fixture: legacy TTL present");

    await ensureAttachmentIndexes(db);
    await ensureAttachmentIndexes(db); // repeatable

    const after = await db.collection(ATTACHMENT_META).indexes();
    assert.equal(
      after.some((i) => i.expireAfterSeconds !== undefined),
      false,
      "metadata must no longer be removed by TTL (that is what orphaned the bytes)",
    );
    assert.ok(after.some((i) => JSON.stringify(i.key) === JSON.stringify({ status: 1, expiresAt: 1 })));
    assert.ok(after.some((i) => JSON.stringify(i.key) === JSON.stringify({ gridFsFileId: 1 })));
  });
});

test("expired abandoned upload: dry run reports it, apply removes file, chunks, and row", async () => {
  await withServer(async ({ request, register, db }) => {
    const { groupId } = await groupWithOwner(request, register);
    const attachmentId = await stage(request, groupId);
    assert.deepEqual(await storage(db), { files: 1, chunks: 1, meta: 1 });

    const now = afterStagedGrace();
    const dry = await runAttachmentCleanup(db, { now });
    assert.equal(dry.dryRun, true, "cleanup is a dry run unless told otherwise");
    assert.equal(dry.staged.eligible, 1);
    assert.equal(dry.staged.eligibleBytes, TXT.length);
    assert.equal(dry.staged.deleted, 0);
    assert.deepEqual(await storage(db), { files: 1, chunks: 1, meta: 1 }, "dry run must not delete");

    const applied = await runAttachmentCleanup(db, { now, dryRun: false });
    assert.equal(applied.staged.deleted, 1);
    assert.equal(applied.staged.deletedBytes, TXT.length);
    assert.equal(applied.staged.failed.length, 0);
    assert.deepEqual(await storage(db), { files: 0, chunks: 0, meta: 0 });

    const gone = await request(`/api/groups/${groupId}/attachments/${attachmentId}`);
    assert.equal(gone.status, 404);

    // Repeated execution finds nothing and changes nothing.
    const again = await runAttachmentCleanup(db, { now, dryRun: false, includeOrphans: true });
    assert.equal(again.staged.eligible, 0);
    assert.equal(again.staged.deleted, 0);
    assert.equal(again.orphans.deleted, 0);
    assert.deepEqual(await storage(db), { files: 0, chunks: 0, meta: 0 });
  });
});

test("uploads still inside their window or grace period are left alone", async () => {
  await withServer(async ({ request, register, db }) => {
    const { groupId } = await groupWithOwner(request, register);
    const attachmentId = await stage(request, groupId);

    // Not expired yet.
    const fresh = await runAttachmentCleanup(db, { dryRun: false, includeOrphans: true });
    assert.equal(fresh.staged.eligible, 0);
    assert.equal(fresh.orphans.tracked, 1);
    assert.equal(fresh.orphans.eligible, 0);

    // Expired, but still inside the grace period.
    const inGrace = await runAttachmentCleanup(db, {
      now: new Date(Date.now() + STAGED_TTL_MS + 5 * MINUTE),
      dryRun: false,
    });
    assert.equal(inGrace.staged.eligible, 0);
    assert.deepEqual(await storage(db), { files: 1, chunks: 1, meta: 1 });

    // It is still the uploader's to send.
    const sent = await request(`/api/groups/${groupId}/messages`, {
      method: "POST",
      body: { text: "made it", attachmentId },
    });
    assert.equal(sent.status, 201, sent.data.error);
  });
});

test("attached uploads survive every cleanup pass and stay downloadable", async () => {
  await withServer(async ({ request, register, db }) => {
    const { groupId } = await groupWithOwner(request, register);
    const attachmentId = await stage(request, groupId, "kept.txt");
    const sent = await request(`/api/groups/${groupId}/messages`, {
      method: "POST",
      body: { text: "keep this", attachmentId },
    });
    assert.equal(sent.status, 201, sent.data.error);

    const report = await runAttachmentCleanup(db, {
      now: new Date(Date.now() + 30 * 24 * HOUR),
      dryRun: false,
      includeOrphans: true,
    });
    assert.equal(report.staged.eligible, 0);
    assert.equal(report.orphans.tracked, 1);
    assert.equal(report.orphans.eligible, 0);
    assert.equal(report.orphans.deleted, 0);

    const download = await request(`/api/groups/${groupId}/attachments/${attachmentId}`, { raw: true });
    assert.equal(download.status, 200);
    assert.deepEqual(download.buffer, TXT);
  });
});

test("an expired upload can no longer be sent, and a failed send leaves no message behind", async () => {
  await withServer(async ({ request, register, db }) => {
    const { groupId } = await groupWithOwner(request, register);
    const attachmentId = await stage(request, groupId);
    await db.collection(ATTACHMENT_META).updateOne(
      { _id: new ObjectId(attachmentId) },
      { $set: { expiresAt: new Date(Date.now() - MINUTE) } },
    );

    const late = await request(`/api/groups/${groupId}/messages`, {
      method: "POST",
      body: { text: "too late", attachmentId },
    });
    assert.equal(late.status, 400);
    assert.match(late.data.error, /expired/i);
    assert.equal(await db.collection("messages").countDocuments({}), 0);

    // Sending and cleanup can therefore never both act on one upload:
    // sending needs "not expired", cleanup needs "expired longer than the grace period".
    const report = await cleanupExpiredStagedAttachments(db, {
      now: new Date(Date.now() + DEFAULT_STAGED_GRACE_MS + MINUTE),
      dryRun: false,
    });
    assert.equal(report.deleted, 1);
    assert.deepEqual(await storage(db), { files: 0, chunks: 0, meta: 0 });
  });
});

test("an upload named by a message is preserved and reported, not deleted", async () => {
  await withServer(async ({ request, register, db }) => {
    const { groupId, owner } = await groupWithOwner(request, register);
    const attachmentId = await stage(request, groupId);
    // State left by a send interrupted after the message was saved but before
    // the attachment was linked.
    const message = await db.collection("messages").insertOne({
      groupId: new ObjectId(groupId),
      senderId: new ObjectId(owner.user.id),
      text: "interrupted",
      attachmentId: new ObjectId(attachmentId),
      createdAt: new Date(),
    });

    const report = await runAttachmentCleanup(db, { now: afterStagedGrace(), dryRun: false });
    assert.equal(report.staged.deleted, 0);
    assert.equal(report.staged.preserved.length, 1);
    assert.equal(report.staged.preserved[0].reason, "referenced-by-message");
    assert.equal(report.staged.preserved[0].messageId, String(message.insertedId));
    assert.deepEqual(await storage(db), { files: 1, chunks: 1, meta: 1 });
  });
});

test("preserved uploads do not block cleanup of newer abandoned uploads", async () => {
  await withServer(async ({ request, register, db }) => {
    const { groupId, owner } = await groupWithOwner(request, register);
    const kept = await stage(request, groupId);
    await db.collection("messages").insertOne({
      groupId: new ObjectId(groupId),
      senderId: new ObjectId(owner.user.id),
      text: "interrupted",
      attachmentId: new ObjectId(kept),
      createdAt: new Date(),
    });
    await stage(request, groupId); // abandoned, expires later than `kept`

    // limit 1: the first run can only look at the oldest row, which is kept.
    const first = await runAttachmentCleanup(db, { now: afterStagedGrace(), dryRun: false, limit: 1 });
    assert.equal(first.staged.preserved.length, 1);
    assert.equal(first.staged.deleted, 0);

    // The next run must move past it instead of examining it again.
    const second = await runAttachmentCleanup(db, { now: afterStagedGrace(), dryRun: false, limit: 1 });
    assert.equal(second.staged.preserved.length, 0);
    assert.equal(second.staged.deleted, 1);
    assert.equal(second.staged.held, 1);
    assert.deepEqual(await storage(db), { files: 1, chunks: 1, meta: 1 });
  });
});

test("files whose metadata already disappeared are swept only after the grace period", async () => {
  await withServer(async ({ request, register, db }) => {
    const { groupId } = await groupWithOwner(request, register);
    const attachmentId = await stage(request, groupId);
    // What the retired TTL index did: drop the row, keep the bytes.
    await db.collection(ATTACHMENT_META).deleteOne({ _id: new ObjectId(attachmentId) });
    assert.deepEqual(await storage(db), { files: 1, chunks: 1, meta: 0 });

    // Without the opt-in the orphan sweep does not run at all.
    const stagedOnly = await runAttachmentCleanup(db, { now: afterOrphanGrace(), dryRun: false });
    assert.equal(stagedOnly.orphans, null);
    assert.deepEqual(await storage(db), { files: 1, chunks: 1, meta: 0 });

    // Too recent: could be an upload whose row has not been written yet.
    const recent = await sweepOrphanedAttachmentFiles(db, { dryRun: false });
    assert.equal(recent.examined, 1);
    assert.equal(recent.tooRecent, 1);
    assert.equal(recent.deleted, 0);
    assert.deepEqual(await storage(db), { files: 1, chunks: 1, meta: 0 });

    const now = afterOrphanGrace();
    const dry = await sweepOrphanedAttachmentFiles(db, { now });
    assert.equal(dry.eligible, 1);
    assert.equal(dry.eligibleBytes, TXT.length);
    assert.equal(dry.deleted, 0);
    assert.deepEqual(await storage(db), { files: 1, chunks: 1, meta: 0 }, "dry run must not delete");

    const applied = await sweepOrphanedAttachmentFiles(db, { now, dryRun: false });
    assert.equal(applied.deleted, 1);
    assert.deepEqual(await storage(db), { files: 0, chunks: 0, meta: 0 });

    const again = await sweepOrphanedAttachmentFiles(db, { now, dryRun: false });
    assert.equal(again.examined, 0);
    assert.equal(again.deleted, 0);
  });
});

test("untracked files that cannot be explained are preserved and reported", async () => {
  await withServer(async ({ request, register, db }) => {
    const { groupId, owner } = await groupWithOwner(request, register);
    const bucket = getAttachmentBucket(db);
    const put = (name, metadata) => new Promise((resolve, reject) => {
      const upload = bucket.openUploadStream(name, { metadata });
      upload.on("error", reject);
      upload.on("finish", () => resolve(upload.id));
      upload.end(TXT);
    });

    // 1. No origin recorded at all.
    const unknownId = await put("mystery.bin", undefined);

    // 2. Row is gone but a message still names the attachment.
    const referencedAttachment = new ObjectId();
    const referencedFile = await put("referenced.txt", { attachmentId: String(referencedAttachment) });
    await db.collection("messages").insertOne({
      groupId: new ObjectId(groupId),
      senderId: new ObjectId(owner.user.id),
      text: "has a dangling attachment",
      attachmentId: referencedAttachment,
      createdAt: new Date(),
    });

    // 3. A row exists for that attachment id but points at a different file.
    const mismatchedAttachment = await stage(request, groupId, "real.txt");
    const strayFile = await put("stray.txt", { attachmentId: mismatchedAttachment });

    const report = await sweepOrphanedAttachmentFiles(db, { now: afterOrphanGrace(), dryRun: false });
    const reasons = new Map(report.preserved.map((item) => [item.fileId, item.reason]));
    assert.equal(reasons.get(String(unknownId)), "unknown-origin");
    assert.equal(reasons.get(String(referencedFile)), "referenced-by-message");
    assert.equal(reasons.get(String(strayFile)), "metadata-points-elsewhere");
    assert.equal(report.deleted, 0, "nothing ambiguous may be deleted");
    assert.equal(report.tracked, 1);
    assert.equal((await storage(db)).files, 4);
  });
});

test("chunks from an upload that never finished are removed after the grace period", async () => {
  await withServer(async ({ db }) => {
    const chunks = db.collection(`${ATTACHMENT_BUCKET}.chunks`);
    const abandonedId = ObjectId.createFromTime(Math.floor((Date.now() - 3 * 24 * HOUR) / 1000));
    const inFlightId = new ObjectId();
    await chunks.insertMany([
      { files_id: abandonedId, n: 0, data: Buffer.from("partial-0") },
      { files_id: abandonedId, n: 1, data: Buffer.from("partial-1") },
      { files_id: inFlightId, n: 0, data: Buffer.from("still uploading") },
    ]);

    const dry = await sweepOrphanedAttachmentFiles(db, {});
    assert.equal(dry.examined, 2);
    assert.equal(dry.eligible, 1);
    assert.equal(dry.incompleteUploads, 1);
    assert.equal(dry.tooRecent, 1);
    assert.equal(await chunks.countDocuments({}), 3);

    const applied = await sweepOrphanedAttachmentFiles(db, { dryRun: false });
    assert.equal(applied.deleted, 1);
    assert.equal(await chunks.countDocuments({ files_id: abandonedId }), 0);
    assert.equal(await chunks.countDocuments({ files_id: inFlightId }), 1, "in-progress upload untouched");
  });
});

test("each run is bounded and the orphan sweep resumes where it stopped", async () => {
  await withServer(async ({ request, register, db }) => {
    const { groupId } = await groupWithOwner(request, register);
    for (let i = 0; i < 5; i += 1) {
      const id = await stage(request, groupId, `orphan-${i}.txt`);
      await db.collection(ATTACHMENT_META).deleteOne({ _id: new ObjectId(id) });
    }
    assert.equal((await storage(db)).files, 5);
    const now = afterOrphanGrace();

    // Inspection never moves the saved position.
    const peek = await sweepOrphanedAttachmentFiles(db, { now, limit: 2 });
    assert.equal(peek.examined, 2);
    assert.equal(peek.passComplete, false);
    assert.ok(peek.nextCursor);
    assert.equal(await db.collection("maintenance_state").countDocuments({}), 0);

    const first = await sweepOrphanedAttachmentFiles(db, { now, limit: 2, dryRun: false });
    assert.equal(first.examined, 2);
    assert.equal(first.deleted, 2);
    assert.equal(first.passComplete, false);

    const second = await sweepOrphanedAttachmentFiles(db, { now, limit: 2, dryRun: false });
    assert.equal(second.startedAfter, first.nextCursor);
    assert.equal(second.deleted, 2);

    const third = await sweepOrphanedAttachmentFiles(db, { now, limit: 2, dryRun: false });
    assert.equal(third.deleted, 1);
    assert.equal(third.passComplete, true);
    assert.equal(third.nextCursor, null);
    assert.deepEqual(await storage(db), { files: 0, chunks: 0, meta: 0 });

    // Staged pass honours the same bound.
    for (let i = 0; i < 3; i += 1) await stage(request, groupId, `staged-${i}.txt`);
    const bounded = await cleanupExpiredStagedAttachments(db, {
      now: afterStagedGrace(),
      limit: 2,
      dryRun: false,
    });
    assert.equal(bounded.examined, 2);
    assert.equal(bounded.deleted, 2);
    assert.equal((await storage(db)).meta, 1);
  });
});

test("a storage failure mid-removal is reported, hides the upload, and is finished on retry", async () => {
  await withServer(async ({ request, register, db }) => {
    const { groupId } = await groupWithOwner(request, register);
    const attachmentId = await stage(request, groupId);
    const fault = { on: true };
    const faulty = dbWithGridFsFault(db, fault);
    const now = afterStagedGrace();

    const failed = await runAttachmentCleanup(faulty, { now, dryRun: false });
    assert.equal(failed.staged.deleted, 0);
    assert.equal(failed.staged.failed.length, 1);
    assert.match(failed.staged.failed[0].error, /simulated storage outage/);

    // Bytes and row both still exist — the row was not dropped ahead of its bytes.
    assert.deepEqual(await storage(db), { files: 1, chunks: 1, meta: 1 });
    const row = await db.collection(ATTACHMENT_META).findOne({ _id: new ObjectId(attachmentId) });
    assert.equal(row.status, "purging");
    assert.equal((await request(`/api/groups/${groupId}/attachments/${attachmentId}`)).status, 404);
    const sendWhilePurging = await request(`/api/groups/${groupId}/messages`, {
      method: "POST",
      body: { text: "nope", attachmentId },
    });
    assert.equal(sendWhilePurging.status, 400);

    // Storage recovers; a later run completes the removal.
    fault.on = false;
    const retried = await runAttachmentCleanup(faulty, {
      now: new Date(now.getTime() + 5 * MINUTE),
      dryRun: false,
    });
    assert.equal(retried.staged.resumed, 1);
    assert.equal(retried.staged.failed.length, 0);
    assert.deepEqual(await storage(db), { files: 0, chunks: 0, meta: 0 });
  });
});

test("user delete during a storage failure hides the file now and cleanup removes the bytes later", async () => {
  await withServer(async ({ request, register, db }) => {
    const { groupId, owner } = await groupWithOwner(request, register);
    const attachmentId = await stage(request, groupId, "shared.txt");
    const sent = await request(`/api/groups/${groupId}/messages`, {
      method: "POST",
      body: { text: "to be removed", attachmentId },
    });
    assert.equal(sent.status, 201);

    const fault = { on: true };
    const faulty = dbWithGridFsFault(db, fault);
    const user = await db.collection("users").findOne({ _id: new ObjectId(owner.user.id) });
    const result = await deleteAttachment(faulty, groupId, attachmentId, user);
    assert.equal(result.ok, true);

    // Gone for every member immediately…
    assert.equal((await request(`/api/groups/${groupId}/attachments/${attachmentId}`)).status, 404);
    const listed = await request(`/api/groups/${groupId}/messages`);
    assert.deepEqual(listed.data.messages.at(-1).attachment, { removed: true });
    // …while the bytes wait, still tracked, for the retry.
    assert.deepEqual(await storage(db), { files: 1, chunks: 1, meta: 1 });

    fault.on = false;
    const report = await runAttachmentCleanup(db, {
      now: new Date(Date.now() + 5 * MINUTE),
      dryRun: false,
    });
    assert.equal(report.staged.resumed, 1);
    assert.deepEqual(await storage(db), { files: 0, chunks: 0, meta: 0 });
  });
});

test("deleting the same attachment twice is harmless", async () => {
  await withServer(async ({ request, register, db }) => {
    const { groupId } = await groupWithOwner(request, register);
    const attachmentId = await stage(request, groupId);
    const [first, second] = await Promise.all([
      request(`/api/groups/${groupId}/attachments/${attachmentId}`, { method: "DELETE" }),
      request(`/api/groups/${groupId}/attachments/${attachmentId}`, { method: "DELETE" }),
    ]);
    assert.ok([200, 404].includes(first.status));
    assert.ok([200, 404].includes(second.status));
    assert.ok(first.status === 200 || second.status === 200);
    assert.deepEqual(await storage(db), { files: 0, chunks: 0, meta: 0 });
  });
});

test("orphan sweep refuses a grace period short enough to catch uploads in progress", async () => {
  await withServer(async ({ db }) => {
    await assert.rejects(
      () => sweepOrphanedAttachmentFiles(db, { graceMs: 0, dryRun: true }),
      /at least 60 minutes/,
    );
  });
});

test("scheduled cleanup skips while the database is not ready and applies when it is", async () => {
  await withServer(async ({ request, register, db }) => {
    const { groupId } = await groupWithOwner(request, register);
    const attachmentId = await stage(request, groupId);
    await db.collection(ATTACHMENT_META).updateOne(
      { _id: new ObjectId(attachmentId) },
      { $set: { expiresAt: new Date(Date.now() - DEFAULT_STAGED_GRACE_MS - MINUTE) } },
    );

    const disabled = startAttachmentCleanupSchedule({ getDb: () => db, intervalMs: 0 });
    assert.equal(await disabled.runOnce(), null);

    let ready = false;
    const quiet = { log() {}, warn() {} };
    const schedule = startAttachmentCleanupSchedule({
      getDb: () => (ready ? db : null),
      intervalMs: HOUR,
      log: quiet,
    });
    try {
      assert.equal(await schedule.runOnce(), null, "no database, no run");
      assert.equal((await storage(db)).files, 1);

      ready = true;
      const report = await schedule.runOnce();
      assert.equal(report.dryRun, false);
      assert.equal(report.orphans, null, "orphan sweep stays off unless enabled");
      assert.equal(report.staged.deleted, 1);
      assert.deepEqual(await storage(db), { files: 0, chunks: 0, meta: 0 });
    } finally {
      schedule.stop();
    }
  });
});
