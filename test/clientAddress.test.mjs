import assert from "node:assert/strict";
import test from "node:test";
import { config, withServer } from "./helpers.mjs";

const uniqueEmail = () => `addr_${Date.now()}_${Math.random().toString(16).slice(2)}@example.com`;

/** Run a test server as if `hops` reverse proxies sat in front of it. */
async function withTrustedHops(hops, run) {
  const previous = config.trustProxyHops;
  config.trustProxyHops = hops;
  try {
    await withServer(run);
  } finally {
    config.trustProxyHops = previous;
  }
}

const checkCode = (request, forwardedFor) => request("/api/auth/verify-email", {
  method: "POST",
  headers: forwardedFor ? { "X-Forwarded-For": forwardedFor } : {},
  body: { email: uniqueEmail(), code: "123456" },
});

const count = (results, status) => results.filter((r) => r.status === status).length;

test("a client-chosen X-Forwarded-For does not dodge the per-network verification limit", async () => {
  await withTrustedHops(0, async ({ request }) => {
    const limit = config.registrationMaxVerifyPerIpPerHour;
    const results = await Promise.all(Array.from(
      { length: limit + 10 },
      (_, i) => checkCode(request, `203.0.113.${i % 250}`),
    ));
    // 404 = passed the limiter (no such pending registration); 429 = limited.
    assert.equal(count(results, 404), limit);
    assert.equal(count(results, 429), 10);
  });
});

test("a client-chosen X-Forwarded-For does not raise the sign-up limit or send extra emails", async () => {
  await withTrustedHops(0, async ({ request, emailAdapter }) => {
    const limit = config.registrationMaxStartsPerIpPerHour;
    const results = [];
    for (let i = 0; i < limit + 5; i += 1) {
      results.push(await request("/api/auth/register", {
        method: "POST",
        headers: { "X-Forwarded-For": `198.51.100.${i % 250}` },
        body: {
          name: "Header Rotator",
          email: uniqueEmail(),
          password: "password123",
          turnstileToken: "test-token",
        },
      }));
    }
    assert.equal(count(results, 200), limit);
    assert.equal(count(results, 429), 5);
    assert.equal(emailAdapter.sent.length, limit, "no verification email beyond the limit");
  });
});

test("behind one trusted proxy, the proxy-reported address is used and client-added entries are ignored", async () => {
  await withTrustedHops(1, async ({ request }) => {
    const limit = config.registrationMaxVerifyPerIpPerHour;
    // A proxy appends the address it saw on the right. Everything to the left
    // of that arrived from the client and may be invented.
    const results = await Promise.all(Array.from(
      { length: limit + 5 },
      (_, i) => checkCode(request, `198.18.${i % 250}.1, 203.0.113.10`),
    ));
    assert.equal(count(results, 404), limit, "all requests count against the one real address");
    assert.equal(count(results, 429), 5);

    // A different real address has its own allowance.
    const other = await checkCode(request, "198.18.0.1, 203.0.113.20");
    assert.equal(other.status, 404);
  });
});

test("health reports the address the server attributes to the caller", async () => {
  await withTrustedHops(0, async ({ request }) => {
    const health = await request("/api/health", {
      headers: { "X-Forwarded-For": "203.0.113.99" },
    });
    assert.equal(health.status, 200);
    assert.match(health.data.clientAddress, /127\.0\.0\.1|::1/, "the connection's address, not the header");
  });
  await withTrustedHops(1, async ({ request }) => {
    const health = await request("/api/health", {
      headers: { "X-Forwarded-For": "198.18.0.9, 203.0.113.77" },
    });
    assert.equal(health.data.clientAddress, "203.0.113.77");
  });
});
