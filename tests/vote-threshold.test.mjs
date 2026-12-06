import assert from "node:assert/strict";
import test from "node:test";
import { retainedAtThreshold } from "../utils/vote-threshold.ts";

test("comparison cutoffs use a strict boundary and keep the same other exclusions", () => {
  const votes = [0, 499, 500, 1000, null, -1].map((timeMs, id) => ({ id, timeMs }));
  const exclusions = new Set([1, 3]);
  const remaining = seconds => retainedAtThreshold(votes, exclusions, seconds).map(v => v.id);
  assert.deepEqual(remaining(0), [0, 2, 4, 5]);
  assert.deepEqual(remaining(0.5), [2, 4, 5]);
  assert.deepEqual(remaining(1), [4, 5]);
  assert.deepEqual(remaining(0.5), [2, 4, 5]);
});

test("handles empty input and cutoffs excluding every vote", () => {
  assert.deepEqual(retainedAtThreshold([], new Set(), 1), []);
  assert.deepEqual(retainedAtThreshold([{ id: 1, timeMs: 10 }], new Set(), 1), []);
});
