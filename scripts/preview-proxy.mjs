/**
 * Local stand-in for the production frontend host. NOT Vercel, and not for
 * production use. It exists so the "static frontend + /api proxied to a
 * separate backend" arrangement can be exercised on one machine before any
 * deployment:
 *
 *   npm run build:web
 *   GROUPFLOW_BACKEND_ORIGIN=http://127.0.0.1:3000 npm run preview:web
 *   # then open http://localhost:4173/
 *
 * It copies the proxy behaviors Vercel documents for rewrites to an external
 * origin (https://vercel.com/docs/routing/rewrites):
 *   - serves only the files in the build directory; no fallback page
 *   - forwards /api and /api/* to the backend, streaming both directions
 *   - REPLACES any X-Forwarded-For the visitor sent with the visitor's own
 *     address, and sets x-real-ip, x-forwarded-host, x-forwarded-proto
 *   - sends the backend's own host name as Host
 *   - REPLACES x-groupflow-proxy-secret with the configured secret
 *   - answers 502 with a plain-text body when the backend cannot be reached
 *
 * What it cannot show: Vercel's real limits, timeouts, caching, or TLS. Those
 * are checked on a real preview deployment (docs/deployment-runbook.md).
 */
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

/** Headers that describe one hop and must not be copied to the next. */
const HOP_BY_HOP = new Set([
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer",
  "transfer-encoding", "upgrade",
]);

export const PROXY_SECRET_HEADER = "x-groupflow-proxy-secret";

function plain(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
  res.end(text);
}

function serveStatic(staticDir, req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") return plain(res, 405, "Method not allowed");
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, "http://placeholder").pathname);
  } catch {
    return plain(res, 400, "Bad request");
  }
  if (pathname === "/") pathname = "/index.html";
  const file = path.join(staticDir, pathname);
  const inside = file.startsWith(staticDir + path.sep);
  if (!inside || pathname.split("/").some((part) => part.startsWith("."))) return plain(res, 404, "Not found");
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return plain(res, 404, "Not found"); // no fallback to index.html: hash routes do not need one
  }
  if (!stat.isFile()) return plain(res, 404, "Not found");
  res.writeHead(200, {
    "Content-Type": CONTENT_TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream",
    "Content-Length": stat.size,
    "Cache-Control": "public, max-age=0, must-revalidate", // Vercel's documented default for static files
  });
  if (req.method === "HEAD") return res.end();
  return fs.createReadStream(file).pipe(res);
}

function proxyToBackend({ backendOrigin, proxySecret }, req, res) {
  let target;
  try {
    target = new URL(req.url, backendOrigin);
  } catch {
    return plain(res, 502, "An error occurred with this application.\n\nROUTER_EXTERNAL_TARGET_ERROR (local stand-in)");
  }
  const headers = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (!HOP_BY_HOP.has(name)) headers[name] = value;
  }
  const visitor = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
  headers.host = target.host;
  headers["x-forwarded-for"] = visitor; // replaced, never appended to what the visitor sent
  headers["x-real-ip"] = visitor;
  headers["x-forwarded-host"] = req.headers.host ?? "";
  headers["x-forwarded-proto"] = "http";
  delete headers[PROXY_SECRET_HEADER];
  if (proxySecret) headers[PROXY_SECRET_HEADER] = proxySecret;

  const client = target.protocol === "https:" ? https : http;
  const upstream = client.request(target, { method: req.method, headers }, (upstreamRes) => {
    const responseHeaders = {};
    for (const [name, value] of Object.entries(upstreamRes.headers)) {
      if (!HOP_BY_HOP.has(name)) responseHeaders[name] = value;
    }
    res.writeHead(upstreamRes.statusCode ?? 502, responseHeaders);
    upstreamRes.pipe(res);
  });
  upstream.on("error", () => {
    if (res.headersSent) return res.destroy();
    return plain(res, 502, "An error occurred with this application.\n\nROUTER_EXTERNAL_TARGET_CONNECTION_ERROR (local stand-in)");
  });
  req.on("aborted", () => upstream.destroy());
  req.pipe(upstream);
}

/**
 * @param {object} options
 * @param {string} options.staticDir   Directory produced by scripts/build-static.mjs
 * @param {string | (() => string)} options.backendOrigin  e.g. "http://127.0.0.1:3000"
 * @param {string} [options.proxySecret]  Sent as x-groupflow-proxy-secret when set
 */
export function createPreviewProxy({ staticDir, backendOrigin, proxySecret = "" }) {
  const dir = path.resolve(staticDir);
  const origin = () => (typeof backendOrigin === "function" ? backendOrigin() : backendOrigin);
  return http.createServer((req, res) => {
    const pathname = (req.url ?? "/").split("?")[0];
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      return proxyToBackend({ backendOrigin: origin(), proxySecret }, req, res);
    }
    return serveStatic(dir, req, res);
  });
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const backendOrigin = process.env.GROUPFLOW_BACKEND_ORIGIN ?? "";
  const staticDir = path.resolve(process.cwd(), process.env.PREVIEW_STATIC_DIR ?? path.join(repoRoot, "dist"));
  const port = Number.parseInt(process.env.PREVIEW_PORT ?? "4173", 10);
  if (!/^https?:\/\/[^/]+$/.test(backendOrigin)) {
    console.error("Set GROUPFLOW_BACKEND_ORIGIN to the backend's origin, for example http://127.0.0.1:3000 (no trailing slash).");
    process.exit(1);
  }
  if (!fs.existsSync(path.join(staticDir, "index.html"))) {
    console.error(`No build found in ${staticDir}. Run "npm run build:web" first.`);
    process.exit(1);
  }
  createPreviewProxy({
    staticDir,
    backendOrigin,
    proxySecret: process.env.GROUPFLOW_PROXY_SECRET ?? "",
  }).listen(port, "127.0.0.1", () => {
    console.log(`Local stand-in frontend (not Vercel): http://localhost:${port}/`);
    console.log(`  static files: ${staticDir}`);
    console.log(`  /api -> ${backendOrigin}${process.env.GROUPFLOW_PROXY_SECRET ? " (with proxy secret)" : ""}`);
  });
}
