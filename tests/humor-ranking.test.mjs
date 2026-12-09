import test from "node:test";
import assert from "node:assert/strict";
import { rankHumors, summarizeImpact } from "../utils/humor-ranking.ts";

test("includes the exact 10-point boundary in either direction and omits unranked items", () => {
  const original = new Map([["a", [7, 3]], ["b", [3, 7]], ["c", [1, 1]], ["d", [11, 9]]]);
  const kept = new Map([["a", [3, 2]], ["b", [2, 3]], ["d", [1, 1]]]);
  const result = summarizeImpact(original, rankHumors(original), kept);
  assert.equal(result.rateChanges, 2);
  assert.equal(result.rankChanges, 0);
  assert.equal(result.ranks.has("c"), false);
});

test("a ten-place rise and drop count, with equal rates ordered by ID", () => {
  const original = new Map(Array.from({length: 11}, (_, i) => [String(i).padStart(2, "0"), [5, 5]]));
  const kept = new Map(original);
  kept.set("00", [0, 5]);
  kept.set("10", [5, 0]);
  assert.equal(summarizeImpact(original, rankHumors(original), kept).rankChanges, 2);
  const empty = summarizeImpact(original, rankHumors(original), new Map());
  assert.deepEqual([empty.rateChanges, empty.rankChanges], [0, 0]);
});
