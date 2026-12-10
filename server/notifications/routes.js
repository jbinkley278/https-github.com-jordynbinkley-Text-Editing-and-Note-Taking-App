import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { sendError } from "../http.js";
import { listNotifications, markNotificationsSeen } from "./service.js";

export function createNotificationsRouter() {
  const router = Router({ mergeParams: true });
  router.use(requireAuth);

  router.get("/", async (req, res) => {
    try {
      const today = typeof req.query.today === "string" ? req.query.today : undefined;
      const result = await listNotifications(req.db, req.params.groupId, req.user, { today });
      return res.json(result);
    } catch (error) {
      return sendError(res, error);
    }
  });

  router.post("/seen", async (req, res) => {
    try {
      return res.json(await markNotificationsSeen(req.db, req.params.groupId, req.user));
    } catch (error) {
      return sendError(res, error);
    }
  });

  return router;
}
