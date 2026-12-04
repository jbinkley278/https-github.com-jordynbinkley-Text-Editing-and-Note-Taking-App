#!/usr/bin/env node
/**
 * Inspect or clean chat-attachment storage.
 *
 *   npm run attachments:inspect                 # report only (default; deletes nothing)
 *   npm run attachments:inspect -- --orphans    # also look for files with no metadata
 *   npm run attachments:cleanup                 # delete expired staged uploads
 *   npm run attachments:cleanup -- --orphans    # ...and untracked files past the grace period
 *
 * Options:
 *   --apply                      actually delete (without it nothing is changed)
 *   --orphans                    include the sweep for files that have no metadata row
 *   --limit <n>                  most items to look at per pass (default 200, max 2000)
 *   --staged-grace-minutes <n>   minutes past expiry before a staged upload is removed (default 60)
 *   --orphan-grace-hours <n>     age before an untracked file is removed (default 24, minimum 1)
 *   --start-after <fileId>       begin the orphan sweep after this GridFS file id
 *   --json                       print the full report as JSON
 *
 * Connects to MONGODB_URI (same variable the server uses). The target host and
 * database are printed before anything runs; credentials are never printed.
 */
import { MongoClient } from "mongodb";
import { config } from "../server/config.js";
import { describeMongoTarget } from "../server/dbRetry.js";
import {
  DEFAULT_CLEANUP_LIMIT,
  DEFAULT_ORPHAN_GRACE_MS,
  DEFAULT_STAGED_GRACE_MS,
  runAttachmentCleanup,
  summarizeCleanup,
} from "../server/messages/attachmentCleanup.js";

function parseArgs(argv) {
  const options = {
    apply: false,
    orphans: false,
    json: false,
    limit: DEFAULT_CLEANUP_LIMIT,
    stagedGraceMs: DEFAULT_STAGED_GRACE_MS,
    orphanGraceMs: DEFAULT_ORPHAN_GRACE_MS,
    startAfter: undefined,
  };
  const numberAfter = (flag, index) => {
    const value = Number(argv[index + 1]);
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`${flag} needs a non-negative number.`);
    }
    return value;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--apply") options.apply = true;
    else if (arg === "--orphans") options.orphans = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--limit") { options.limit = numberAfter(arg, i); i += 1; }
    else if (arg === "--staged-grace-minutes") { options.stagedGraceMs = numberAfter(arg, i) * 60_000; i += 1; }
    else if (arg === "--orphan-grace-hours") { options.orphanGraceMs = numberAfter(arg, i) * 3_600_000; i += 1; }
    else if (arg === "--start-after") { options.startAfter = argv[i + 1]; i += 1; }
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  return options;
}

function printHuman(report) {
  const mode = report.dryRun ? "DRY RUN — nothing was deleted" : "APPLIED";
  console.log(`\n${mode}`);
  console.log(summarizeCleanup(report));
  const { staged, orphans } = report;
  console.log(`\nExpired staged uploads (expired before ${staged.cutoff})`);
  console.log(`  examined ${staged.examined}, eligible ${staged.eligible} (${staged.eligibleBytes} bytes), deleted ${staged.deleted}`);
  console.log(`  interrupted removals finished: ${staged.resumed}; lost a race and skipped: ${staged.skippedStateChanged}`);
  if (staged.stagedWithoutExpiry) {
    console.log(`  ${staged.stagedWithoutExpiry} staged upload(s) have no expiry and were left alone — review manually`);
  }
  for (const item of staged.preserved) console.log(`  preserved ${item.attachmentId}: ${item.reason}`);
  for (const item of staged.failed) console.log(`  FAILED ${item.attachmentId}: ${item.error}`);
  if (orphans) {
    console.log(`\nFiles with no metadata (stored before ${orphans.cutoff})`);
    console.log(`  examined ${orphans.examined}: tracked ${orphans.tracked}, too recent ${orphans.tooRecent}, eligible ${orphans.eligible} (${orphans.eligibleBytes} bytes), deleted ${orphans.deleted}`);
    console.log(`  of the eligible, unfinished uploads (chunks only): ${orphans.incompleteUploads}`);
    for (const item of orphans.preserved) console.log(`  preserved ${item.fileId}: ${item.reason}`);
    for (const item of orphans.failed) console.log(`  FAILED ${item.fileId}: ${item.error}`);
    console.log(orphans.passComplete
      ? "  reached the end of storage"
      : `  more to look at — next run continues after ${orphans.nextCursor}`);
  } else {
    console.log("\nFiles with no metadata: not checked (add --orphans)");
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log("Usage: node scripts/attachment-cleanup.js [--apply] [--orphans] [--limit n] [--staged-grace-minutes n] [--orphan-grace-hours n] [--start-after id] [--json]");
    return;
  }
  const target = describeMongoTarget(config.mongodbUri);
  if (!options.json) {
    console.log(`Attachment storage ${options.apply ? "cleanup" : "inspection"} on ${target}`);
  }
  const client = new MongoClient(config.mongodbUri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const report = await runAttachmentCleanup(client.db(), {
      dryRun: !options.apply,
      includeOrphans: options.orphans,
      limit: options.limit,
      stagedGraceMs: options.stagedGraceMs,
      orphanGraceMs: options.orphanGraceMs,
      startAfter: options.startAfter,
    });
    if (options.json) console.log(JSON.stringify({ target, ...report }, null, 2));
    else printHuman(report);
    const failures = report.staged.failed.length + (report.orphans?.failed.length ?? 0);
    if (failures) process.exitCode = 2;
  } finally {
    await client.close().catch(() => {});
  }
}

main().catch((error) => {
  console.error(`Attachment cleanup could not run: ${error?.message ?? error}`);
  process.exitCode = 1;
});
