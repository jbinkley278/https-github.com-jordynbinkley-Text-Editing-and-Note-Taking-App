import { asObjectId, requireMembership } from "../groups/service.js";
import { ROLE_COORDINATOR } from "../groups/roles.js";
import { httpError } from "../http.js";

/**
 * FR-16: structured peer feedback tied to project participation.
 * Each member rates each teammate once per group (they can revise it) on three
 * 1–5 scales with an optional comment. The person rated and the Team
 * Coordinator see averages and comments without names; everyone else sees only
 * what they wrote themselves.
 */
export const CRITERIA = ["teamwork", "communication", "reliability"];
export const CRITERIA_LABELS = {
  teamwork: "Teamwork",
  communication: "Communication",
  reliability: "Meets deadlines",
};
export const COMMENT_MAX = 1000;

export async function ensureFeedbackIndexes(db) {
  await db.collection("peer_feedback").createIndex({ groupId: 1, fromId: 1, toId: 1 }, { unique: true });
  await db.collection("peer_feedback").createIndex({ groupId: 1, toId: 1 });
}

export function validateFeedbackPayload(body) {
  const data = body ?? {};
  const fields = {};
  const ratings = {};
  for (const key of CRITERIA) {
    const n = Number(data[key]);
    if (!Number.isInteger(n) || n < 1 || n > 5) fields[key] = "Choose a rating from 1 to 5.";
    else ratings[key] = n;
  }
  const comment = String(data.comment ?? "").trim();
  if (comment.length > COMMENT_MAX) fields.comment = `Comments must be ${COMMENT_MAX} characters or fewer.`;
  if (Object.keys(fields).length) return { ok: false, fields, error: "Please fix the highlighted fields." };
  return { ok: true, value: { ratings, comment } };
}

function publicEntry(doc) {
  if (!doc) return null;
  return {
    ...Object.fromEntries(CRITERIA.map((k) => [k, doc.ratings[k]])),
    comment: doc.comment ?? "",
    updatedAt: doc.updatedAt.toISOString(),
  };
}

function summarize(docs) {
  if (!docs.length) return { count: 0, averages: null, comments: [] };
  const averages = Object.fromEntries(CRITERIA.map((k) => [
    k,
    Math.round((docs.reduce((sum, d) => sum + d.ratings[k], 0) / docs.length) * 10) / 10,
  ]));
  const comments = docs
    .filter((d) => d.comment)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((d) => ({ text: d.comment, updatedAt: d.updatedAt.toISOString() }));
  return { count: docs.length, averages, comments };
}

async function requireTeammate(db, group, memberIdRaw) {
  const memberId = asObjectId(memberIdRaw, "member id");
  const membership = await db.collection("memberships").findOne({ groupId: group._id, userId: memberId });
  if (!membership) throw httpError(404, "Member not found in this group.");
  return memberId;
}

/** What the requester may see about feedback for one member. */
export async function getMemberFeedback(db, groupIdRaw, memberIdRaw, userId) {
  const { group, membership } = await requireMembership(db, groupIdRaw, userId);
  const memberId = await requireTeammate(db, group, memberIdRaw);
  const self = String(memberId) === String(userId);
  const canSeeSummary = self || membership.role === ROLE_COORDINATOR;
  const mine = self
    ? null
    : await db.collection("peer_feedback").findOne({ groupId: group._id, fromId: userId, toId: memberId });
  let summary = null;
  if (canSeeSummary) {
    const docs = await db.collection("peer_feedback").find({ groupId: group._id, toId: memberId }).toArray();
    summary = summarize(docs);
  }
  return {
    criteria: CRITERIA.map((key) => ({ key, label: CRITERIA_LABELS[key] })),
    canGive: !self,
    mine: publicEntry(mine),
    canSeeSummary,
    summary,
  };
}

export async function saveFeedback(db, groupIdRaw, memberIdRaw, user, { ratings, comment }) {
  const { group } = await requireMembership(db, groupIdRaw, user._id);
  const memberId = await requireTeammate(db, group, memberIdRaw);
  if (String(memberId) === String(user._id)) {
    throw httpError(400, "You can't leave feedback for yourself.");
  }
  const now = new Date();
  const result = await db.collection("peer_feedback").findOneAndUpdate(
    { groupId: group._id, fromId: user._id, toId: memberId },
    {
      $set: { ratings, comment, updatedAt: now },
      $setOnInsert: { groupId: group._id, fromId: user._id, toId: memberId, createdAt: now },
    },
    { upsert: true, returnDocument: "after" },
  );
  return publicEntry(result?.value ?? result);
}

/**
 * Overview for the Feedback page: which teammates the requester has rated,
 * the requester's own received summary, and (for the coordinator) a summary per member.
 */
export async function feedbackOverview(db, groupIdRaw, userId) {
  const { group, membership } = await requireMembership(db, groupIdRaw, userId);
  const memberships = await db.collection("memberships").find({ groupId: group._id }).sort({ joinedAt: 1 }).toArray();
  const users = await db.collection("users")
    .find({ _id: { $in: memberships.map((m) => m.userId) } })
    .project({ name: 1 })
    .toArray();
  const names = new Map(users.map((u) => [String(u._id), u.name]));
  const all = await db.collection("peer_feedback").find({ groupId: group._id }).toArray();
  const isCoordinator = membership.role === ROLE_COORDINATOR;
  const me = String(userId);

  const teammates = memberships
    .filter((m) => String(m.userId) !== me)
    .map((m) => {
      const id = String(m.userId);
      const given = all.find((d) => String(d.fromId) === me && String(d.toId) === id);
      const received = all.filter((d) => String(d.toId) === id);
      return {
        id,
        name: names.get(id) ?? "Member",
        given: Boolean(given),
        givenAt: given ? given.updatedAt.toISOString() : null,
        ...(isCoordinator ? { summary: summarize(received) } : {}),
      };
    });

  return {
    criteria: CRITERIA.map((key) => ({ key, label: CRITERIA_LABELS[key] })),
    isCoordinator,
    teammates,
    givenCount: teammates.filter((t) => t.given).length,
    received: summarize(all.filter((d) => String(d.toId) === me)),
  };
}
