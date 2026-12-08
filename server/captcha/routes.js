import { Router } from "express";
import { getDb } from "../db.js";
import { config } from "../config.js";
import { issueChallenge, newBrowserToken, verifyChallenge } from "./service.js";

/** Options for the anonymous cookie that ties a puzzle to one browser. */
export function captchaCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: config.nodeEnv === "production",
    path: "/api",
    maxAge: config.captchaCookieTtlMs,
  };
}

export function clearCaptchaCookieOptions() {
  const { maxAge: _maxAge, ...rest } = captchaCookieOptions();
  return rest;
}

function sendCaptchaError(res, error) {
  return res.status(error.status).json({ error: error.message, code: error.code, fields: error.fields });
}

/** The sign-up puzzle. Only mounted logic for SIGNUP_MODE=puzzle; otherwise 404. */
export function createCaptchaRouter() {
  const router = Router();

  router.use((_req, res, next) => {
    if (config.signupMode !== "puzzle") return res.status(404).json({ error: "Not found." });
    // Already set for all of /api; repeated here because a cached puzzle would be a reusable one.
    res.setHeader("Cache-Control", "private, no-store");
    const db = getDb();
    if (!db) return res.status(503).json({ error: "Database unavailable. Try again when MongoDB is connected." });
    res.locals.db = db;
    return next();
  });

  router.get("/new", async (req, res, next) => {
    try {
      const kind = req.query.kind === "question" ? "question" : "slider";
      // Keep an existing cookie so an open puzzle or unused proof stays valid.
      const existing = req.cookies?.[config.captchaCookieName];
      const browserToken = typeof existing === "string" && /^[A-Za-z0-9_-]{20,64}$/.test(existing)
        ? existing : newBrowserToken();
      const challenge = await issueChallenge(res.locals.db, { kind, browserToken, req });
      res.cookie(config.captchaCookieName, browserToken, captchaCookieOptions());
      return res.json(challenge);
    } catch (error) {
      return error?.status ? sendCaptchaError(res, error) : next(error);
    }
  });

  router.post("/verify", async (req, res, next) => {
    try {
      const body = req.body ?? {};
      const result = await verifyChallenge(res.locals.db, {
        token: body.token,
        x: body.x,
        answer: body.answer,
        movement: body.movement,
        browserToken: req.cookies?.[config.captchaCookieName],
        req,
      });
      return res.json({ ok: true, ...result });
    } catch (error) {
      return error?.status ? sendCaptchaError(res, error) : next(error);
    }
  });

  return router;
}
