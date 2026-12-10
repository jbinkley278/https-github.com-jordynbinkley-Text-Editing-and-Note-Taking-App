// Views for notifications (FR-11), files and notes (FR-15), and peer feedback (FR-16).
import { errorBlock, esc, formatBytes, initials, loadingBlock, shortDate, timeAgo } from "./views.js";

const KIND_ICONS = {
  assigned: "👤",
  "task-update": "↻",
  meeting: "📅",
  note: "📝",
  deadline: "⏰",
  overdue: "⚠️",
  other: "•",
};

function notificationRow(item, highlight) {
  const isNew = item.isNew || highlight.has(item.id);
  return `
    <li class="notification ${isNew ? "is-new" : ""} kind-${esc(item.kind)}">
      <span class="notification-icon" aria-hidden="true">${KIND_ICONS[item.kind] ?? "•"}</span>
      <a href="${esc(item.href)}">${esc(item.text)}</a>
      <span class="muted notification-when">${isNew ? `<span class="new-pill">New</span> ` : ""}${item.createdAt ? esc(timeAgo(item.createdAt)) : item.dueDate ? `Due ${esc(shortDate(item.dueDate))}` : ""}</span>
    </li>`;
}

export function notificationsView({ data = null, highlight = new Set(), loading = false, error = "", unreadCount = null } = {}) {
  const row = (item) => notificationRow(item, highlight);
  const deadlines = data?.deadlines ?? [];
  const items = data?.items ?? [];
  return `
    <h1>Notifications</h1>
    <p class="muted">Updates from your teammates that involve you, plus your own tasks that are due soon.</p>
    ${loading && !data ? loadingBlock("Loading notifications…") : ""}
    ${error ? `${errorBlock(error)} <p><button type="button" class="btn-secondary" data-action="reload-notifications">Try again</button></p>` : ""}
    ${data ? `
      ${unreadCount ? `<p class="notice"><a href="#/chat">${unreadCount} unread message${unreadCount === 1 ? "" : "s"} in Group Chat</a></p>` : ""}
      <section class="card">
        <h2>Coming due</h2>
        ${deadlines.length
          ? `<ul class="notification-list">${deadlines.map(row).join("")}</ul>`
          : `<p class="muted">None of your open tasks are due in the next two days.</p>`}
      </section>
      <section class="card">
        <h2>Team updates</h2>
        ${items.length
          ? `<ul class="notification-list">${items.map(row).join("")}</ul>`
          : `<p class="muted">Nothing yet. You'll see it here when a teammate assigns you a task, changes one of your tasks, schedules a meeting, or adds a note.</p>`}
      </section>` : ""}`;
}

function fileRow(file, groupId) {
  const href = `/api/groups/${encodeURIComponent(groupId)}/attachments/${encodeURIComponent(file.id)}`;
  return `
    <li class="file-row">
      <span class="file-icon" aria-hidden="true">${file.isImage ? "🖼️" : "📄"}</span>
      <span class="file-main">
        <a href="${esc(href)}" download="${esc(file.fileName)}">${esc(file.fileName)}</a>
        <span class="muted small">${esc(formatBytes(file.size))} · shared by ${esc(file.uploaderName)} · ${esc(timeAgo(file.createdAt))}</span>
      </span>
      ${file.canDelete ? `<button type="button" class="btn-danger" data-action="delete-file" data-id="${esc(file.id)}">Delete</button>` : ""}
    </li>`;
}

function noteCard(note) {
  const preview = note.body.length > 280 ? `${note.body.slice(0, 280)}…` : note.body;
  return `
    <li class="card note-card">
      <h3>${esc(note.title)}</h3>
      ${preview ? `<p class="note-body">${esc(preview)}</p>` : `<p class="muted">No text yet.</p>`}
      <p class="muted small">Edited by ${esc(note.updatedByName)} · ${esc(timeAgo(note.updatedAt))}</p>
      <button type="button" class="btn-secondary" data-action="edit-note" data-id="${esc(note.id)}">Open</button>
    </li>`;
}

export function filesView({
  groupId, files = [], notes = [], filesLoading = false, notesLoading = false, filesError = "", notesError = "",
} = {}) {
  return `
    <div class="page-head">
      <h1>Files &amp; Notes</h1>
      <button class="btn-primary" data-action="new-note" ${notesLoading || notesError ? "disabled" : ""}>+ New note</button>
    </div>
    <p class="muted">One place for your group's shared files and project notes.</p>
    <section class="card">
      <h2>Shared notes</h2>
      ${notesLoading ? loadingBlock("Loading notes…") : ""}
      ${notesError ? `${errorBlock(notesError)} <p><button type="button" class="btn-secondary" data-action="reload-files">Try again</button></p>` : ""}
      ${!notesLoading && !notesError ? (notes.length
        ? `<ul class="note-grid">${notes.map(noteCard).join("")}</ul>`
        : `<p class="muted">No notes yet. Use notes for meeting minutes, the project outline, or links everyone needs.</p>`) : ""}
    </section>
    <section class="card">
      <h2>Files shared in chat</h2>
      ${filesLoading ? loadingBlock("Loading files…") : ""}
      ${filesError ? errorBlock(filesError) : ""}
      ${!filesLoading && !filesError ? (files.length
        ? `<ul class="file-list">${files.map((f) => fileRow(f, groupId)).join("")}</ul>`
        : `<p class="muted">No files yet. Attach a file to a message in <a href="#/chat">Group Chat</a> and it will be listed here.</p>`) : ""}
    </section>`;
}

function stars(value) {
  return value == null ? "—" : `${Number(value).toFixed(1)} / 5`;
}

function summaryBlock(summary, criteria, { empty = "No feedback yet." } = {}) {
  if (!summary || !summary.count) return `<p class="muted">${esc(empty)}</p>`;
  return `
    <p class="muted">${summary.count} teammate${summary.count === 1 ? "" : "s"} responded. Names are not shown.</p>
    <dl class="rating-summary">
      ${criteria.map((c) => `<div><dt>${esc(c.label)}</dt><dd>${esc(stars(summary.averages[c.key]))}</dd></div>`).join("")}
    </dl>
    ${summary.comments.length ? `<ul class="feedback-comments">${summary.comments.map((c) => `<li>“${esc(c.text)}”</li>`).join("")}</ul>` : ""}`;
}

/** Feedback section on a member's profile page. */
export function memberFeedbackCard({ memberName, data = null, loading = false, error = "", saving = false, formError = "", fields = {} } = {}) {
  if (loading && !data) return `<section class="card"><h2>Peer feedback</h2>${loadingBlock("Loading feedback…")}</section>`;
  if (error) return `<section class="card"><h2>Peer feedback</h2>${errorBlock(error)}</section>`;
  if (!data) return "";
  const criteria = data.criteria ?? [];
  const mine = data.mine ?? {};
  const form = data.canGive ? `
    <form id="feedback-form" class="feedback-form" novalidate>
      <p class="muted">Rate ${esc(memberName)}'s participation on this project from 1 (needs work) to 5 (excellent). ${esc(memberName)} sees the averages and comments, not who wrote them.</p>
      ${criteria.map((c) => `
        <fieldset class="rating" ${fields[c.key] ? 'aria-invalid="true"' : ""}>
          <legend>${esc(c.label)}</legend>
          ${[1, 2, 3, 4, 5].map((n) => `
            <label><input type="radio" name="${esc(c.key)}" value="${n}" ${Number(mine[c.key]) === n ? "checked" : ""} /> ${n}</label>`).join("")}
          <p class="field-error" data-error="${esc(c.key)}">${esc(fields[c.key] ?? "")}</p>
        </fieldset>`).join("")}
      <label>Comment (optional)
        <textarea name="comment" rows="3" maxlength="1000">${esc(mine.comment ?? "")}</textarea>
      </label>
      <p class="form-error" role="alert">${esc(formError)}</p>
      <button type="submit" class="btn-primary" ${saving ? "disabled" : ""}>${saving ? "Saving…" : data.mine ? "Update feedback" : "Submit feedback"}</button>
      ${data.mine ? `<span class="muted small">Last saved ${esc(timeAgo(mine.updatedAt))}</span>` : ""}
    </form>` : "";
  return `
    <section class="card">
      <h2>Peer feedback</h2>
      ${form}
      ${data.canSeeSummary ? `<h3>${data.canGive ? `Feedback ${esc(memberName)} received` : "Feedback you received"}</h3>${summaryBlock(data.summary, criteria)}` : ""}
    </section>`;
}

export function feedbackView({ data = null, loading = false, error = "" } = {}) {
  if (loading && !data) return `<h1>Peer Feedback</h1>${loadingBlock("Loading feedback…")}`;
  if (error) return `<h1>Peer Feedback</h1>${errorBlock(error)} <p><button type="button" class="btn-secondary" data-action="reload-feedback">Try again</button></p>`;
  if (!data) return `<h1>Peer Feedback</h1>`;
  const criteria = data.criteria ?? [];
  const total = data.teammates.length;
  return `
    <h1>Peer Feedback</h1>
    <p class="muted">Rate each teammate's participation: ${criteria.map((c) => esc(c.label.toLowerCase())).join(", ")}. You can update your ratings any time before the project ends.</p>
    <section class="card">
      <h2>Your teammates</h2>
      <p><strong>${data.givenCount} of ${total}</strong> rated</p>
      ${total ? `<ul class="feedback-list">${data.teammates.map((t) => `
        <li>
          <span class="avatar small" aria-hidden="true">${esc(initials(t.name))}</span>
          <a href="#/members/${esc(t.id)}">${esc(t.name)}</a>
          <span class="pill ${t.given ? "pill-done" : "pill-todo"}">${t.given ? "Rated" : "Not yet"}</span>
          ${data.isCoordinator ? `<span class="muted small">${t.summary?.count ? `${t.summary.count} response${t.summary.count === 1 ? "" : "s"} · avg ${esc(stars(
            criteria.reduce((sum, c) => sum + t.summary.averages[c.key], 0) / criteria.length,
          ))}` : "No responses yet"}</span>` : ""}
          <a class="btn-secondary" href="#/members/${esc(t.id)}">${t.given ? "Edit" : "Rate"}</a>
        </li>`).join("")}</ul>` : `<p class="muted">Invite teammates before leaving feedback.</p>`}
    </section>
    <section class="card">
      <h2>Feedback you received</h2>
      ${summaryBlock(data.received, criteria, { empty: "No one has rated you yet." })}
    </section>`;
}
