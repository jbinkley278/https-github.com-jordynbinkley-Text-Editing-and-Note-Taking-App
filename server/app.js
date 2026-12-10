import express from "express";
import cookieParser from "cookie-parser";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { checkDbHealth } from "./db.js";
import { createAuthRouter } from "./auth/routes.js";
import { createCaptchaRouter } from "./captcha/routes.js";
import { createActivityRouter } from "./activity/routes.js";
import { createGroupsRouter } from "./groups/routes.js";
import { createTasksRouter } from "./tasks/routes.js";
import { createMessagesRouter } from "./messages/routes.js";
import { createAttachmentRouter } from "./messages/attachmentRoutes.js";
import { createEventsRouter } from "./events/routes.js";
import { createNotificationsRouter } from "./notifications/routes.js";
import { createNotesRouter } from "./notes/routes.js";
import { createFilesRouter } from "./files/routes.js";
import { createFeedbackRouter } from "./feedback/routes.js";
import { createOriginGuard, createProxyGate, noStore } from "./middleware/requestGuards.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

export function createApp() {
  const app = express();

  // Where req.ip comes from. Off (the default): the connection's own address,
  // so a client cannot choose it. With TRUST_PROXY_HOPS set, Express takes the
  // address that many proxies back, counting from the right of
  // X-Forwarded-For; anything a client put on the left is ignored.
  app.set("trust proxy", config.trustProxyHops > 0 ? config.trustProxyHops : false);

  // Everything under /api is per-user and must never be stored by a browser,
  // proxy, or CDN. Set first so it also covers errors and the checks below.
  app.use("/api", noStore);

  // With PROXY_SHARED_SECRET set, the frontend proxy is the only way in. The
  // health check stays open for the host's own monitoring.
  app.use("/api", createProxyGate({
    secret: config.proxySharedSecret,
    exemptPaths: ["/health"],
  }));

  // Cookie-authenticated changes must come from GroupFlow's own pages.
  app.use("/api", createOriginGuard({ allowedOrigins: config.allowedOrigins }));

  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  /**
   * Distinguishes process health from MongoDB readiness.
   * - 200: Express is up (database may still be unavailable → status "degraded")
   * - database "connected" only after connect + required index setup succeed
   * - databaseRetrying true only while a prepare attempt is in flight or a backoff timer is scheduled
   * - clientAddress: the caller's own address as this server sees it. Rate limits
   *   are keyed on it, so this is how to check TRUST_PROXY_HOPS on a real host.
   */
  app.get("/api/health", async (req, res) => {
    const db = await checkDbHealth();
    const payload = {
      status: db.ready ? "ok" : "degraded",
      server: "ok",
      database: db.ready ? "connected" : "disconnected",
      databaseReady: db.ready,
      databaseRetrying: Boolean(db.retrying),
      ...(db.ready ? {} : { databaseError: db.error }),
      clientAddress: req.ip ?? null,
      timestamp: new Date().toISOString(),
    };
    res.status(200).json(payload);
  });

  app.get("/api", (_req, res) => {
    res.json({
      name: "GroupFlow API",
      version: "0.1.0",
      note: "Auth, groups, tasks, chat, calendar meetings, notes, peer feedback, notifications, and contribution activity are persisted in MongoDB. Task due dates appear on the calendar from the tasks collection (not duplicated as events).",
    });
  });

  app.use("/api/auth", createAuthRouter());
  app.use("/api/captcha", createCaptchaRouter());
  app.use("/api/groups/:groupId/tasks", createTasksRouter());
  app.use("/api/groups/:groupId/messages", createMessagesRouter());
  app.use("/api/groups/:groupId/attachments", createAttachmentRouter());
  app.use("/api/groups/:groupId/events", createEventsRouter());
  app.use("/api/groups/:groupId/activity", createActivityRouter());
  app.use("/api/groups/:groupId/notifications", createNotificationsRouter());
  app.use("/api/groups/:groupId/notes", createNotesRouter());
  app.use("/api/groups/:groupId/files", createFilesRouter());
  app.use("/api/groups/:groupId/feedback", createFeedbackRouter());
  app.use("/api/groups", createGroupsRouter());

  // The API only ever answers in JSON, including for paths that do not exist.
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found." });
  });

  // Public frontend only — never serve the repo root (server/, test/, package.json, .env, docs, etc.).
  app.get(["/", "/index.html"], (_req, res) => {
    res.sendFile(path.join(rootDir, "index.html"));
  });

  app.use(
    "/src",
    express.static(path.join(rootDir, "src"), {
      fallthrough: false,
      index: false,
      dotfiles: "deny",
    }),
  );

  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  });

  return app;
}
