/**
 * The deployment arrangement, exercised end to end on one machine:
 * a static frontend host that forwards /api to a separate backend.
 * The frontend host here is scripts/preview-proxy.mjs, a local stand-in that
 * copies the proxy behavior Vercel documents. It is not Vercel; limits,
 * timeouts, caching and TLS still have to be checked on a real deployment.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { config, cookieJar, withServer } from "./helpers.mjs";
import { buildStatic } from "../scripts/build-static.mjs";
import { createPreviewProxy, PROXY_SECRET_HEADER } from "../scripts/preview-proxy.mjs";
import { interpretApiResponse, SERVER_UNAVAILABLE_MESSAGE } from "../src/apiResponse.js";

const SECRET = "test-only-proxy-secret";

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return `http://127.0.0.1:${server.address().port}`;
}

async function close(server) {
  server.closeAllConnections?.();
  server.close();
  await once(server, "close");
}

/**
 * Starts: built static files -> stand-in frontend -> backend (test database).
 * The backend is configured the way production must be: one trusted proxy hop,
 * the frontend as the only allowed origin, and the proxy secret required.
 */
async function withFrontend(run) {
  const outDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "groupflow-front-")), "dist");
  buildStatic({ outDir });
  let backendOrigin = "http://127.0.0.1:9"; // replaced once the backend is listening
  const proxy = createPreviewProxy({ staticDir: outDir, backendOrigin: () => backendOrigin, proxySecret: SECRET });
  const front = await listen(proxy);

  const previous = {
    trustProxyHops: config.trustProxyHops,
    allowedOrigins: config.allowedOrigins,
    proxySharedSecret: config.proxySharedSecret,
  };
  Object.assign(config, { trustProxyHops: 1, allowedOrigins: [front], proxySharedSecret: SECRET });
  try {
    await withServer(async (ctx) => {
      const probe = await ctx.request("/api/health");
      backendOrigin = new URL(probe.response.url).origin;

      /** A browser on the frontend origin: cookies in a jar, Origin on unsafe methods. */
      const browser = (jar = cookieJar()) => async function visit(pathname, {
        method = "GET", body, formData, headers = {}, raw = false,
      } = {}) {
        const unsafe = !["GET", "HEAD"].includes(method);
        const response = await fetch(`${front}${pathname}`, {
          method,
          redirect: "manual",
          headers: {
            ...(unsafe ? { Origin: front } : {}),
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
            ...(jar.header() ? { Cookie: jar.header() } : {}),
            ...headers,
          },
          body: formData ?? (body !== undefined ? JSON.stringify(body) : undefined),
        });
        jar.store(response);
        if (raw) return { status: response.status, response, buffer: Buffer.from(await response.arrayBuffer()) };
        const text = await response.text();
        let data = {};
        try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
        return { status: response.status, response, text, data, jar };
      };

      async function signUp(visit, name) {
        const email = `front_${Date.now()}_${Math.random().toString(16).slice(2)}@example.com`;
        const started = await visit("/api/auth/register", {
          method: "POST", body: { name, email, password: "password123", turnstileToken: "test-token" },
        });
        assert.equal(started.status, 200, started.data.error);
        const code = started.data.devCode ?? ctx.emailAdapter.sent.at(-1)?.code;
        const verified = await visit("/api/auth/verify-email", { method: "POST", body: { email, code } });
        assert.equal(verified.status, 201, verified.data.error);
        return { email, user: verified.data.user, setCookie: verified.response.headers.getSetCookie() };
      }

      await run({ front, backendOrigin: () => backendOrigin, browser, signUp, ctx, setBackend: (o) => { backendOrigin = o; } });
    });
  } finally {
    Object.assign(config, previous);
    await close(proxy);
    fs.rmSync(path.dirname(outDir), { recursive: true, force: true });
  }
}

test("the frontend host serves the public page and nothing private; /api never becomes a page", async () => {
  await withFrontend(async ({ browser }) => {
    const visit = browser();
    const home = await visit("/");
    assert.equal(home.status, 200);
    assert.match(home.response.headers.get("content-type"), /text\/html/);
    assert.match(home.text, /id="landing-main"/);

    for (const asset of ["/src/app.js", "/src/landing.js", "/src/landing.css", "/src/styles.css"]) {
      assert.equal((await visit(asset)).status, 200, asset);
    }

    for (const hidden of [
      "/server/app.js", "/server/config.js", "/package.json", "/package-lock.json", "/.env", "/.env.example",
      "/test/helpers.mjs", "/docs/deploy-prep.md", "/README.md", "/vercel.json", "/scripts/build-static.mjs",
      "/src/../package.json", "/dashboard", "/login",
    ]) {
      const result = await visit(hidden);
      assert.equal(result.status, 404, `${hidden} must not exist on the frontend host`);
      assert.doesNotMatch(result.text, /landing-main|MONGODB_URI|createApp/, hidden);
    }

    const unknownApi = await visit("/api/does-not-exist");
    assert.equal(unknownApi.status, 404);
    assert.match(unknownApi.response.headers.get("content-type"), /application\/json/);
    assert.equal(unknownApi.data.error, "Not found.");

    const apiRoot = await visit("/api");
    assert.equal(apiRoot.status, 200);
    assert.equal(apiRoot.data.name, "GroupFlow API");
  });
});

test("sign-up, session, and logout work through the frontend origin with a host-only cookie", async () => {
  await withFrontend(async ({ browser, signUp, front }) => {
    const visit = browser();
    const account = await signUp(visit, "Proxy Journey");

    const [cookie] = account.setCookie;
    assert.match(cookie, /;\s*HttpOnly/i);
    assert.match(cookie, /;\s*SameSite=Lax/i);
    assert.match(cookie, /;\s*Path=\//i);
    assert.doesNotMatch(cookie, /;\s*Domain=/i, "the browser binds it to the frontend host");

    const me = await visit("/api/auth/me");
    assert.equal(me.status, 200);
    assert.equal(me.data.user.email, account.email);
    assert.equal(me.response.headers.get("cache-control"), "private, no-store");

    const group = await visit("/api/groups", { method: "POST", body: { name: "Through the proxy" } });
    assert.equal(group.status, 201, group.data.error);

    // Same cookie, but the request claims to come from another site.
    const forged = await visit("/api/groups", {
      method: "POST", body: { name: "Forged" }, headers: { Origin: "https://evil.example" },
    });
    assert.equal(forged.status, 403);

    const logout = await visit("/api/auth/logout", { method: "POST", body: {} });
    assert.equal(logout.status, 200, logout.data.error);
    const after = await visit("/api/auth/me");
    assert.equal(after.status, 401, "the old session no longer works after a reload");
    assert.ok(front);
  });
});

test("a visitor cannot choose their address or get around the proxy", async () => {
  await withFrontend(async ({ browser, backendOrigin }) => {
    const visit = browser();

    const health = await visit("/api/health", { headers: { "X-Forwarded-For": "203.0.113.99" } });
    assert.equal(health.status, 200);
    assert.equal(health.data.databaseReady, true);
    assert.match(health.data.clientAddress, /^(127\.0\.0\.1|::1)$/, "the visitor's real address, not the header");

    // Rotating a made-up address on every request does not raise the per-network limit.
    const limit = config.registrationMaxVerifyPerIpPerHour;
    const attempts = await Promise.all(Array.from({ length: limit + 5 }, (_, i) => visit("/api/auth/verify-email", {
      method: "POST",
      body: { email: `nobody_${i}@example.com`, code: "123456" },
      headers: { "X-Forwarded-For": `198.51.100.${i % 250}` },
    })));
    assert.equal(attempts.filter((r) => r.status === 404).length, limit);
    assert.equal(attempts.filter((r) => r.status === 429).length, 5);

    // A wrong secret sent by the visitor is replaced by the proxy, not passed on.
    const replaced = await visit("/api/auth/me", { headers: { [PROXY_SECRET_HEADER]: "visitor-guess" } });
    assert.equal(replaced.status, 401, "reached the API through the proxy's own secret");

    // Going straight to the backend, around the proxy, is refused before any limiter runs.
    const direct = await fetch(`${backendOrigin()}/api/auth/verify-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.5" },
      body: JSON.stringify({ email: "nobody@example.com", code: "123456" }),
    });
    assert.equal(direct.status, 403);
    assert.match((await direct.json()).error, /not open to visitors/);
  });
});

test("a 10 MB attachment uploads and downloads intact through the proxy; one byte more is refused", async () => {
  await withFrontend(async ({ browser, signUp }) => {
    const visit = browser();
    await signUp(visit, "Big File");
    const group = await visit("/api/groups", { method: "POST", body: { name: "Files" } });
    const groupId = group.data.group.id;

    const limit = 10 * 1024 * 1024;
    const exact = Buffer.alloc(limit, 0x61);
    exact.write("GroupFlow proxy transfer check\n");
    const form = new FormData();
    form.append("file", new Blob([exact], { type: "text/plain" }), "ten-megabytes.txt");
    const uploaded = await visit(`/api/groups/${groupId}/messages/attachments`, { method: "POST", formData: form });
    assert.equal(uploaded.status, 201, uploaded.data.error ?? uploaded.text?.slice(0, 200));
    assert.equal(uploaded.data.attachment.size, limit);
    const attachmentId = uploaded.data.attachment.id;

    const sent = await visit(`/api/groups/${groupId}/messages`, {
      method: "POST", body: { text: "ten megabytes", attachmentId },
    });
    assert.equal(sent.status, 201, sent.data.error);

    const download = await visit(`/api/groups/${groupId}/attachments/${attachmentId}`, { raw: true });
    assert.equal(download.status, 200);
    assert.equal(download.buffer.length, limit);
    assert.equal(
      crypto.createHash("sha256").update(download.buffer).digest("hex"),
      crypto.createHash("sha256").update(exact).digest("hex"),
      "downloaded bytes match the upload",
    );
    assert.equal(download.response.headers.get("cache-control"), "private, no-store");
    assert.match(download.response.headers.get("content-disposition"), /^attachment/);

    // The query string survives the proxy.
    const inline = await visit(`/api/groups/${groupId}/attachments/${attachmentId}?disposition=inline`, { raw: true });
    assert.equal(inline.status, 200);

    // Signed out: no download, and nothing cached to fall back on.
    const stranger = await browser()(`/api/groups/${groupId}/attachments/${attachmentId}`);
    assert.equal(stranger.status, 401);

    const over = new FormData();
    over.append("file", new Blob([Buffer.alloc(limit + 1, 0x61)], { type: "text/plain" }), "too-big.txt");
    const refused = await visit(`/api/groups/${groupId}/messages/attachments`, { method: "POST", formData: over });
    assert.equal(refused.status, 413);
    assert.match(refused.response.headers.get("content-type"), /application\/json/);
  });
});

test("when the backend is down the page still loads and the API failure is readable", async () => {
  await withFrontend(async ({ browser, setBackend }) => {
    const dead = (await import("node:net")).createServer();
    const deadOrigin = await listen(dead);
    await close(dead); // nothing listens on this port any more
    setBackend(deadOrigin);

    const visit = browser();
    const home = await visit("/");
    assert.equal(home.status, 200, "the landing page does not need the backend");

    const me = await visit("/api/auth/me");
    assert.equal(me.status, 502);
    const interpreted = interpretApiResponse({
      status: me.status, contentType: me.response.headers.get("content-type") ?? "", text: me.text,
    });
    assert.equal(interpreted.ok, false);
    assert.equal(interpreted.data.error, SERVER_UNAVAILABLE_MESSAGE);
    assert.doesNotMatch(me.text, /landing-main/, "an API failure is never answered with the page");
  });
});
