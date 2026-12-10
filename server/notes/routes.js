import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { sendError } from "../http.js";
import { createNote, deleteNote, listNotes, updateNote, validateNotePayload } from "./service.js";

export function createNotesRouter() {
  const router = Router({ mergeParams: true });
  router.use(requireAuth);

  router.get("/", async (req, res) => {
    try {
      return res.json({ notes: await listNotes(req.db, req.params.groupId, req.user._id) });
    } catch (error) {
      return sendError(res, error);
    }
  });

  router.post("/", async (req, res) => {
    try {
      const parsed = validateNotePayload(req.body, "create");
      if (!parsed.ok) return res.status(400).json({ error: parsed.error, fields: parsed.fields });
      const note = await createNote(req.db, req.params.groupId, req.user, parsed.value);
      return res.status(201).json({ note });
    } catch (error) {
      return sendError(res, error);
    }
  });

  router.patch("/:noteId", async (req, res) => {
    try {
      const parsed = validateNotePayload(req.body, "update");
      if (!parsed.ok) return res.status(400).json({ error: parsed.error, fields: parsed.fields });
      const note = await updateNote(req.db, req.params.groupId, req.params.noteId, req.user, parsed.value);
      return res.json({ note });
    } catch (error) {
      return sendError(res, error);
    }
  });

  router.delete("/:noteId", async (req, res) => {
    try {
      return res.json(await deleteNote(req.db, req.params.groupId, req.params.noteId, req.user));
    } catch (error) {
      return sendError(res, error);
    }
  });

  return router;
}
