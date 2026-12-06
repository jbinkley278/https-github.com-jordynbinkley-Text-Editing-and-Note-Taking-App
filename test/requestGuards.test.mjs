import assert from "node:assert/strict";
import test from "node:test";
import { config, withServer } from "./helpers.mjs";
import {
  isRequestOriginAllowed,
  normalizeOrigin,
  PROXY_SECRET_HEADER,
} from "../server/middleware/requestGuards.js";

/** Run a test server with temporary settings, then put the settings back. */
async function withSettings(settings, run) {
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, config[key]]));
  Object.assign(config, settings);
  try {
    await withServer(run);
  } finally {
    Object.assign(config, previous);
  }
}

const FRONTEND = "https://groupflow.example";

test("normalizeOrigin keeps plain origins and drops wildcards and junk", () => {
  assert.equal(normalizeOrigin("https://GroupFlow.example/"), "https://groupflow.example");
  assert.equal(normalizeOrigin(" http://localhost:4173 "), "http://localhost:4173");
  assert.equal(normalizeOrigin("https://groupflow.example/some/path"), "https://groupflow.example");
  assert.equal(normalizeOrigin("*"), null);
  assert.equal(normalizeOrigin("https://*.vercel.app"), null);
  assert.equal(normalizeOrigin("null"), null);
  assert.equal(normalizeOrigin("groupflow.example"), null);
  assert.equal(normalizeOrigin("javascript:alert(1)"), null);
});

test("origin rule: safe methods pass, unsafe methods need a GroupFlow origin", () => {
  const allowedOrigins = [FRONTEND];
  const check = (overrides) => isRequestOriginAllowed({
    method: "POST", host: "backend.internal", allowedOrigins, ...overrides,
  });
  assert.equal(check({ method: "GET", origin: "https://evil.example" }), true);
  assert.equal(check({ origin: FRONTEND }), true);
  assert.equal(check({ origin: "https://evil.example" }), false);
  assert.equal(check({ origin: "https://sub.groupflow.example" }), false, "a sibling subdomain is not the site");
  assert.equal(check({ origin: "http://groupflow.example" }), false, "scheme must match");
  assert.equal(check({ origin: "null" }), false);
  assert.equal(check({ origin: "https://backend.internal" }), false, "with a list set, only the list counts");
  assert.equal(check({ secFetchSite: "cross-site" }), false);
  assert.equal(check({ secFetchSite: "same-site" }), false);
  assert.equal(check({ secFetchSite: "same-origin" }), true);
  assert.equal(check({}), true, "no browser headers at all: not a browser");

  // No list configured: the page must come from the host the request was sent to.
  const local = (origin) => isRequestOriginAllowed({
    method: "DELETE", origin, host: "localhost:3000", allowedOrigins: [],
  });
  assert.equal(local("http://localhost:3000"), true);
  assert.equal(local("http://localhost:4000"), false);
  assert.equal(local("https://evil.example"), false);
});

test("a cross-site page cannot change data with the visitor's session cookie", async () => {
  await withSettings({ allowedOrigins: [FRONTEND] }, async ({ request, register, jar }) => {
    await register("Origin Tester", { headers: { Origin: FRONTEND } });
    const created = await request("/api/groups", {
      method: "POST", body: { name: "Kept group" }, headers: { Origin: FRONTEND },
    });
    assert.equal(created.status, 201, created.data.error);

    // The cookie is attached (as a browser would), but the page is someone else's.
    const forged = await request("/api/groups", {
      method: "POST", body: { name: "Forged group" }, headers: { Origin: "https://evil.example" },
    });
    assert.equal(forged.status, 403);
    assert.match(forged.data.error, /did not come from the GroupFlow site/);

    const forgedLogout = await request("/api/auth/logout", {
      method: "POST", body: {}, headers: { Origin: "https://evil.example" },
    });
    assert.equal(forgedLogout.status, 403);
    assert.equal(jar.hasSession(), true, "the session was not ended");

    const sandboxed = await request("/api/groups", {
      method: "POST", body: { name: "Null origin" }, headers: { Origin: "null" },
    });
    assert.equal(sandboxed.status, 403);

    const fetchMetadataOnly = await request("/api/groups", {
      method: "POST", body: { name: "No origin" }, headers: { "Sec-Fetch-Site": "cross-site" },
    });
    assert.equal(fetchMetadataOnly.status, 403);

    const groups = await request("/api/groups");
    assert.equal(groups.status, 200);
    assert.deepEqual(groups.data.groups.map((g) => g.name), ["Kept group"]);
  });
});

test("reads are not blocked by Origin, and no cross-origin access is granted", async () => {
  await withSettings({ allowedOrigins: [FRONTEND] }, async ({ request }) => {
    const health = await request("/api/health", { headers: { Origin: "https://evil.example" } });
    assert.equal(health.status, 200);
    assert.equal(health.response.headers.get("access-control-allow-origin"), null);
    assert.equal(health.response.headers.get("access-control-allow-credentials"), null);

    const preflight = await request("/api/groups", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST" },
    });
    assert.equal(preflight.response.headers.get("access-control-allow-origin"), null);
  });
});

test("without a configured list, only this server's own pages may change data", async () => {
  await withSettings({ allowedOrigins: [] }, async ({ request, register }) => {
    await register("Same Host");
    const probe = await request("/api/health");
    const ownOrigin = new URL(probe.response.url).origin;

    const own = await request("/api/groups", {
      method: "POST", body: { name: "Own page" }, headers: { Origin: ownOrigin },
    });
    assert.equal(own.status, 201, own.data.error);

    const other = await request("/api/groups", {
      method: "POST", body: { name: "Other page" }, headers: { Origin: FRONTEND },
    });
    assert.equal(other.status, 403);
  });
});

test("every API answer forbids caching, including errors and unknown paths", async () => {
  await withServer(async ({ request, register }) => {
    const cases = [
      await request("/api/health"),
      await request("/api/auth/me"), // 401
      await request("/api/does-not-exist"), // 404
      await request("/api/groups"), // 401
    ];
    await register("Cache Tester");
    cases.push(await request("/api/auth/me"), await request("/api/groups"));
    for (const result of cases) {
      assert.equal(
        result.response.headers.get("cache-control"), "private, no-store",
        `${result.response.url} (${result.status})`,
      );
    }
  });
});

test("unknown API paths answer in JSON, never with a page", async () => {
  await withServer(async ({ request }) => {
    for (const [path, method] of [["/api/does-not-exist", "GET"], ["/api/auth/nothing-here", "GET"], ["/api/nope", "POST"]]) {
      const result = await request(path, { method, body: method === "POST" ? {} : undefined });
      assert.equal(result.status, 404, path);
      assert.match(result.response.headers.get("content-type"), /application\/json/);
      assert.equal(result.data.error, "Not found.");
      assert.doesNotMatch(result.text, /<html|<!doctype/i);
    }
    // Under a signed-in-only area the answer is "not signed in", still in JSON.
    const guarded = await request("/api/groups/x/nothing/here");
    assert.equal(guarded.status, 401);
    assert.match(guarded.response.headers.get("content-type"), /application\/json/);
  });
});

test("with a proxy secret set, only the proxy is served; the health check stays open", async () => {
  const secret = "test-only-proxy-secret";
  await withSettings({ proxySharedSecret: secret }, async ({ request }) => {
    const direct = await request("/api/auth/me");
    assert.equal(direct.status, 403);
    assert.match(direct.data.error, /not open to visitors/);

    const wrong = await request("/api/auth/me", { headers: { [PROXY_SECRET_HEADER]: "guess" } });
    assert.equal(wrong.status, 403);

    const directSignUp = await request("/api/auth/register", {
      method: "POST",
      body: { name: "Direct", email: "direct@example.com", password: "password123", turnstileToken: "t" },
    });
    assert.equal(directSignUp.status, 403, "sign-up limits cannot be reached around the proxy");

    const viaProxy = await request("/api/auth/me", { headers: { [PROXY_SECRET_HEADER]: secret } });
    assert.equal(viaProxy.status, 401, "reaches the API (and is simply not signed in)");

    const health = await request("/api/health");
    assert.equal(health.status, 200);
    assert.equal(health.data.databaseReady, true);
  });
});

test("the session cookie is HttpOnly, SameSite=Lax, host-only, and Secure in production", async () => {
  await withServer(async ({ request, register, cookieJar }) => {
    const account = await register("Cookie Tester");
    const previousEnv = config.nodeEnv;
    try {
      for (const [nodeEnv, expectSecure] of [["development", false], ["production", true]]) {
        config.nodeEnv = nodeEnv;
        const jar = cookieJar();
        const login = await request("/api/auth/login", {
          method: "POST", body: { email: account.email, password: account.password }, jar,
        });
        assert.equal(login.status, 200, login.data.error);
        const [cookie] = login.response.headers.getSetCookie();
        assert.match(cookie, new RegExp(`^${config.sessionCookieName}=[0-9a-f]{64};`));
        assert.match(cookie, /;\s*HttpOnly/i);
        assert.match(cookie, /;\s*SameSite=Lax/i);
        assert.match(cookie, /;\s*Path=\//i);
        assert.doesNotMatch(cookie, /;\s*Domain=/i, "host-only: binds to whichever host the browser used");
        assert.equal(/;\s*Secure/i.test(cookie), expectSecure, `Secure in ${nodeEnv}`);

        const logout = await request("/api/auth/logout", { method: "POST", body: {}, jar });
        assert.equal(logout.status, 200, logout.data.error);
        const [cleared] = logout.response.headers.getSetCookie();
        assert.match(cleared, new RegExp(`^${config.sessionCookieName}=;`));
        assert.match(cleared, /Max-Age=0|Expires=Thu, 01 Jan 1970/i);
        assert.match(cleared, /;\s*Path=\//i);
        assert.match(cleared, /;\s*HttpOnly/i);
        assert.equal(/;\s*Secure/i.test(cleared), expectSecure);
        assert.doesNotMatch(cleared, /;\s*Domain=/i);
      }
    } finally {
      config.nodeEnv = previousEnv;
    }
  });
});
