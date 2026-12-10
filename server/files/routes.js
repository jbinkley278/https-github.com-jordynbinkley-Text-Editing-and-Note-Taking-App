import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { sendError } from "../http.js";
import { listGroupFiles } from "./service.js";

export function createFilesRouter() {
  const router = Router({ mergeParams: true });
  router.use(requireAuth);
  router.get("/", async (req, res) => {
    try {
      return res.json({ files: await listGroupFiles(req.db, req.params.groupId, req.user._id) });
    } catch (error) {
      return sendError(res, error);
    }
  });
  return router;
}
