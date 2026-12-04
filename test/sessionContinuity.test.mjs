import assert from "node:assert/strict";
import test from "node:test";
import {
  PENDING_INVITE_KEY,
  clearPendingInvite,
  peekPendingInvite,
  postAuthHash,
  rememberPendingInvite,
} from "../src/sessionContinuity.js";

function memoryStorage() {
  const map = new Map();
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

test("pending invite survives storage and drives post-auth destination", () => {
  const storage = memoryStorage();
  assert.equal(rememberPendingInvite(storage, "  AbC123  "), "AbC123");
  assert.equal(peekPendingInvite(storage), "AbC123");
  assert.equal(storage.getItem(PENDING_INVITE_KEY), "AbC123");

  assert.equal(
    postAuthHash({ pendingInviteCode: peekPendingInvite(storage), hasActiveGroup: true }),
    "#/join/AbC123",
  );
  assert.equal(
    postAuthHash({ pendingInviteCode: null, hasActiveGroup: true }),
    "#/dashboard",
  );
  assert.equal(
    postAuthHash({ pendingInviteCode: "", hasActiveGroup: false }),
    "#/groups",
  );

  clearPendingInvite(storage);
  assert.equal(peekPendingInvite(storage), null);
});
