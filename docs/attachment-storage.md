# Chat attachment storage and cleanup

How chat attachments are stored, how files used to be orphaned, and how to inspect and clean storage safely.

## How an attachment is stored

A file lives in two places in MongoDB:

| Where | What |
| --- | --- |
| GridFS bucket `chat_attachments` (`chat_attachments.files` + `chat_attachments.chunks`) | The bytes |
| `chat_attachment_meta` | One row per upload: group, uploader, original name, size, type, `gridFsFileId`, and a `status` |

`status` moves in one direction:

1. `staged` — uploaded, not yet attached to a message. Carries `expiresAt` (1 hour after upload). Only the uploader can download it.
2. `attached` — a message was sent with it. No expiry. Any group member can download it.
3. `purging` — being deleted. The row stays until the bytes are confirmed gone, then the row is removed.

## How files were orphaned (before this change)

1. **Abandoned uploads.** A TTL index on `chat_attachment_meta.expiresAt` deleted the *metadata row* of a staged upload after an hour. Nothing deleted the GridFS bytes, so they stayed forever with no row pointing at them.
2. **Failed deletes.** Deleting an attachment ignored GridFS errors and then removed the row, leaving the bytes with nothing pointing at them.
3. **Interrupted uploads.** GridFS writes chunks first and the `files` document last. A crash mid-upload leaves chunks with no `files` document. A crash between the GridFS write and the metadata insert leaves a complete file with no row.

## What changed

- The TTL index on `chat_attachment_meta` is retired (dropped at startup). Expiry no longer deletes rows by itself; the cleanup below removes bytes first and the row second.
- A staged upload that is past `expiresAt` can no longer be sent in a message.
- Deleting an attachment marks the row `purging`, detaches it from its message, deletes the bytes, then deletes the row. If storage fails, the row stays in `purging` and the next cleanup pass finishes the job. Downloads treat a `purging` row as gone.
- New indexes: `chat_attachment_meta {status, expiresAt}`, `chat_attachment_meta {gridFsFileId}`, `messages {attachmentId}` (sparse).

## Cleanup

Two independent passes. Both are bounded (default 200 items per pass, maximum 2000), safe to repeat, and safe to run while the app is serving requests.

### Pass 1 — expired staged uploads (always on)

Removes staged uploads whose `expiresAt` is more than a grace period (default 60 minutes) in the past, so a file is removed about two hours after an abandoned upload at the earliest.

- Each row is claimed with one atomic update that restates the conditions (`staged`, still expired). An upload that was sent in a message in the meantime no longer matches and is skipped.
- A staged row that a message already references is **preserved** and reported as `referenced-by-message`. A real cleanup run also marks it with `cleanupHeldAt`, so later runs skip it instead of examining it every time; the report's `held` count shows how many are waiting for someone to look at them.
- Rows left in `purging` for more than a minute (an interrupted delete) are finished.

### Pass 2 — files with no metadata (off by default)

Walks GridFS in id order and looks for files that have no `chat_attachment_meta` row. Handles the files orphaned by earlier releases.

- Only files older than the grace period (default 24 hours, minimum 1 hour, enforced) are considered. Recent files may be uploads in progress.
- Metadata is re-checked immediately before each delete.
- Chunks with no `files` document (unfinished uploads) are removed once past the grace period.
- A file is **preserved**, never deleted, when anything about it is unclear: `unknown-origin` (not written by the upload route), `metadata-points-elsewhere`, `referenced-by-message`, `unrecognized-file-id`.
- The position is saved in `maintenance_state` (`_id: "attachment_orphan_sweep"`), so each pass continues where the last one stopped and wraps around at the end.

### Commands

`MONGODB_URI` selects the database (the same variable the server uses). The host and database name are printed first; credentials are never printed.

```bash
npm run attachments:inspect
```

```bash
npm run attachments:inspect -- --orphans
```

```bash
npm run attachments:cleanup
```

```bash
npm run attachments:cleanup -- --orphans
```

`inspect` is a dry run: it reports what would be removed and changes nothing. Nothing is deleted without `--apply` (which `attachments:cleanup` adds). Options: `--limit <n>`, `--staged-grace-minutes <n>`, `--orphan-grace-hours <n>`, `--start-after <fileId>`, `--json`. Exit code 2 means at least one item failed and will be retried on the next run.

**First run on a database with existing data:** run `attachments:inspect -- --orphans`, read the report (especially anything listed as preserved), then run `attachments:cleanup -- --orphans`. Repeat until the report says it reached the end of storage.

### Scheduling

The server runs pass 1 on a timer inside the web process.

| Variable | Default | Meaning |
| --- | --- | --- |
| `ATTACHMENT_CLEANUP_INTERVAL_MINUTES` | `60` | How often the in-process cleanup runs. `0` turns it off. |
| `ATTACHMENT_ORPHAN_SWEEP` | unset | Set to `1` to include pass 2 in the scheduled run. |

The timer only runs while the process is running. On a host that stops idle services (for example a free Render web service), it runs only while the service is awake. That delays cleanup; it does not lose data. Where the timer cannot be relied on, run `npm run attachments:cleanup` from a scheduled job instead, or by hand.

With more than one server instance, each runs its own timer. This is safe (rows are claimed atomically; a lost race is reported as skipped) but redundant.

## Restoring from a backup

Pass 2 deletes files that have no metadata row. A partial restore — GridFS collections restored but `chat_attachment_meta` not yet, or the reverse — looks exactly like that.

- Keep `ATTACHMENT_ORPHAN_SWEEP` unset and do not run `--orphans` during a restore.
- After restoring, run `npm run attachments:inspect -- --orphans` and confirm the counts are what you expect before applying anything.
- Restore `chat_attachments.files`, `chat_attachments.chunks`, `chat_attachment_meta`, and `messages` from the same backup.

## Checks on upload and download

| Check | Behavior |
| --- | --- |
| Sign-in and membership | Required for upload, download, and delete. Non-members get 403; a file id from another group returns 404. |
| Unsent uploads | Only the uploader can download or use a staged file. |
| Delete | The uploader or the Team Coordinator. |
| Size | 10 MB per file. Larger uploads return 413. The file is buffered in memory while it is checked. |
| Type | Allow-list by extension (JPEG, PNG, WebP, PDF, TXT, DOCX, XLSX, PPTX), rejected if the declared type conflicts, and the first bytes must match the type. |
| Upload rate | 30 uploads per user per hour, counted atomically. |
| File names | Control characters and text-direction overrides are stripped. Non-ASCII names are kept and sent with a standards-compliant download header. |
| Download headers | `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`, and `Content-Disposition: attachment` except for inline image previews. |

## Limits that remain

- **No malware scanning.** The type checks stop a file from being served as something it is not. They do not detect malicious content. DOCX, XLSX, and PPTX are only verified to be ZIP archives; PDFs and Office files can carry active content. Do not describe uploads as virus-checked.
- **No storage quota.** There is no cap per user or per group beyond 10 MB per file and 30 uploads per hour per user. A free Atlas cluster has 0.5 GB of storage in total.
- **Memory.** Each upload is held in memory (up to 10 MB) during validation. Many simultaneous uploads on a 512 MB instance could exhaust memory.

Options, none implemented and none chosen: a scanning service or self-hosted ClamAV in front of the `staged → attached` step; a per-group byte quota enforced at upload; moving bytes to object storage. Each is a product and cost decision for the team.
