import assert from "node:assert/strict";
import test from "node:test";
import { createGenerationGate } from "../src/asyncScope.js";

test("generation gate ignores scopes after a newer begin or invalidate", () => {
  const gate = createGenerationGate();
  const first = gate.begin();
  assert.equal(first.isCurrent(), true);

  const second = gate.begin();
  assert.equal(first.isCurrent(), false, "prior scope must be stale after a new begin");
  assert.equal(second.isCurrent(), true);

  gate.invalidate();
  assert.equal(second.isCurrent(), false, "invalidate must drop in-flight scopes");

  const third = gate.begin();
  assert.equal(third.isCurrent(), true);
});
