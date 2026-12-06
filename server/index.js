import { createApp } from "./app.js";
import { config } from "./config.js";
import { closeDb, getDb, startDbReconnect, stopDbReconnect } from "./db.js";
import { ensureAuthIndexes } from "./auth/sessions.js";
import { ensurePendingRegistrationIndexes } from "./auth/pendingRegistrations.js";
import { ensureGroupIndexes } from "./groups/service.js";
import { ensureTaskIndexes } from "./tasks/service.js";
import { ensureMessageIndexes } from "./messages/service.js";
import { ensureReadPositionIndexes } from "./messages/readPosition.js";
import { ensureAttachmentIndexes } from "./messages/attachments.js";
import { startAttachmentCleanupSchedule } from "./messages/attachmentCleanup.js";
import { ensureEventIndexes } from "./events/service.js";
import { ensureActivityIndexes } from "./activity/service.js";
import { checkProductionConfig } from "./productionChecks.js";

async function ensureAllIndexes(db) {
  await ensureAuthIndexes(db);
  await ensurePendingRegistrationIndexes(db);
  await ensureGroupIndexes(db);
  await ensureTaskIndexes(db);
  await ensureMessageIndexes(db);
  await ensureReadPositionIndexes(db);
  await ensureAttachmentIndexes(db);
  await ensureEventIndexes(db);
  await ensureActivityIndexes(db);
}

async function start() {
  // Refuse to serve real users from a test, study, or email-less setup.
  const { fatal, warnings } = checkProductionConfig(config, process.env);
  for (const message of warnings) console.warn(`Configuration warning: ${message}`);
  if (fatal.length > 0) {
    for (const message of fatal) console.error(`Configuration error: ${message}`);
    console.error("Not starting. See docs/deployment-runbook.md.");
    process.exit(1);
  }

  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log(`GroupFlow listening on http://localhost:${config.port}`);
    console.log(`Health: http://localhost:${config.port}/api/health`);
  });

  // Controlled reconnect: first attempt immediately, then capped backoff.
  // Express stays up; DB-dependent routes return 503 until indexes are ready.
  startDbReconnect({
    uri: config.mongodbUri,
    ensureIndexes: ensureAllIndexes,
  });

  // Bounded housekeeping for abandoned chat uploads (see docs/attachment-storage.md).
  const attachmentCleanup = startAttachmentCleanupSchedule({
    getDb,
    intervalMs: config.attachmentCleanupIntervalMs,
    includeOrphans: config.attachmentOrphanSweep,
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n${signal} received, shutting down…`);
    attachmentCleanup.stop();
    stopDbReconnect();
    await new Promise((resolve) => {
      server.close(() => resolve());
    });
    await closeDb();
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
}

start();
