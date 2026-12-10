import { requireMembership } from "../groups/service.js";
import {
  ATTACHMENT_META,
  STATUS_ATTACHED,
  canDeleteAttachment,
  publicAttachment,
} from "../messages/attachments.js";

/**
 * FR-15: one place that lists every file shared in the group's chat.
 * Only files that are attached to a message are listed (not uploads still
 * waiting to be sent, and not files that were deleted).
 */
export async function listGroupFiles(db, groupIdRaw, userId) {
  const { group, membership } = await requireMembership(db, groupIdRaw, userId);
  const docs = await db.collection(ATTACHMENT_META)
    .find({ groupId: group._id, status: STATUS_ATTACHED, messageId: { $ne: null } })
    .sort({ createdAt: -1, _id: -1 })
    .limit(500)
    .toArray();
  const uploaderIds = [...new Set(docs.map((d) => String(d.uploaderId)))];
  const users = uploaderIds.length
    ? await db.collection("users")
      .find({ _id: { $in: docs.map((d) => d.uploaderId) } })
      .project({ name: 1 })
      .toArray()
    : [];
  const names = new Map(users.map((u) => [String(u._id), u.name]));
  return docs.map((doc) => ({
    ...publicAttachment(doc, { canDelete: canDeleteAttachment(doc, userId, membership.role) }),
    uploaderName: names.get(String(doc.uploaderId)) ?? "Former member",
  }));
}
