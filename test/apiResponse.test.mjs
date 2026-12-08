import assert from "node:assert/strict";
import test from "node:test";
import {
  interpretApiResponse,
  isServerProblem,
  SERVER_UNAVAILABLE_MESSAGE,
  UPLOAD_REJECTED_MESSAGE,
} from "../src/apiResponse.js";

test("a JSON answer is passed through with its status", () => {
  const okResult = interpretApiResponse({
    status: 200, contentType: "application/json; charset=utf-8", text: '{"user":{"id":"1"}}',
  });
  assert.deepEqual(okResult, { ok: true, status: 200, data: { user: { id: "1" } } });

  const denied = interpretApiResponse({
    status: 401, contentType: "application/json", text: '{"error":"Not signed in."}',
  });
  assert.deepEqual(denied, { ok: false, status: 401, data: { error: "Not signed in." } });
});

test("an HTML page answering an API request is a failure, even with status 200", () => {
  const html = "<!doctype html><html><body>GroupFlow</body></html>";
  const result = interpretApiResponse({ status: 200, contentType: "text/html", text: html });
  assert.equal(result.ok, false, "the page shell must never count as an API success");
  assert.equal(result.data.error, SERVER_UNAVAILABLE_MESSAGE);
  assert.equal(result.data.serverUnavailable, true);
  assert.doesNotMatch(result.data.error, /</, "markup is never shown to the user");
});

test("a proxy error page (502, 504, 404) becomes an actionable message", () => {
  for (const status of [502, 504, 404]) {
    const result = interpretApiResponse({
      status, contentType: "text/plain", text: "An error occurred with this application.\n\nROUTER_EXTERNAL_TARGET_ERROR",
    });
    assert.equal(result.ok, false);
    assert.equal(result.status, status);
    assert.equal(result.data.error, SERVER_UNAVAILABLE_MESSAGE);
  }
});

test("a non-JSON 413 explains the upload limit", () => {
  const result = interpretApiResponse({ status: 413, contentType: "text/html", text: "<h1>Request Entity Too Large</h1>" });
  assert.equal(result.ok, false);
  assert.equal(result.data.error, UPLOAD_REJECTED_MESSAGE);
});

test("the API's own JSON 413 keeps the API's message", () => {
  const result = interpretApiResponse({
    status: 413, contentType: "application/json", text: '{"error":"File too large.","fields":{"file":"Up to 10 MB."}}',
  });
  assert.equal(result.data.fields.file, "Up to 10 MB.");
});

test("empty bodies: fine on success, a server problem on a bare 5xx", () => {
  assert.deepEqual(interpretApiResponse({ status: 204, text: "" }), { ok: true, status: 204, data: {} });
  const bare = interpretApiResponse({ status: 502, contentType: "", text: "" });
  assert.equal(bare.ok, false);
  assert.equal(bare.data.serverUnavailable, true);
});

test("JSON that is not an object is not treated as an API answer", () => {
  const result = interpretApiResponse({ status: 200, contentType: "application/json", text: '"ok"' });
  assert.equal(result.ok, false);
});

test("isServerProblem separates 'not signed in' from 'cannot tell'", () => {
  assert.equal(isServerProblem({ ok: true, status: 200, data: {} }), false);
  assert.equal(isServerProblem({ ok: false, status: 401, data: { error: "Not signed in." } }), false);
  assert.equal(isServerProblem({ ok: false, status: 503, data: { error: "Database unavailable." } }), true);
  assert.equal(isServerProblem({ ok: false, status: 404, data: { error: SERVER_UNAVAILABLE_MESSAGE, serverUnavailable: true } }), true);
  assert.equal(isServerProblem(null), true);
});
