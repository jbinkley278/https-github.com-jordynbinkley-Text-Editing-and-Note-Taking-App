import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { sendError } from "../http.js";
import { feedbackOverview, getMemberFeedback, saveFeedback, validateFeedbackPayload } from "./service.js";

export function createFeedbackRouter() {
  const router = Router({ mergeParams: true });
  router.use(requireAuth);

  router.get("/", async (req, res) => {
    try {
      return res.json(await feedbackOverview(req.db, req.params.groupId, req.user._id));
    } catch (error) {
      return sendError(res, error);
    }
  });

  router.get("/:memberId", async (req, res) => {
    try {
      return res.json(await getMemberFeedback(req.db, req.params.groupId, req.params.memberId, req.user._id));
    } catch (error) {
      return sendError(res, error);
    }
  });

  router.put("/:memberId", async (req, res) => {
    try {
      const parsed = validateFeedbackPayload(req.body);
      if (!parsed.ok) return res.status(400).json({ error: parsed.error, fields: parsed.fields });
      const feedback = await saveFeedback(req.db, req.params.groupId, req.params.memberId, req.user, parsed.value);
      return res.json({ feedback });
    } catch (error) {
      return sendError(res, error);
    }
  });

  return router;
}
