import assert from "node:assert/strict";
import test from "node:test";
import {
  compareResponseThresholds,
  countNearbyVotes,
  createAuditSnapshot,
  defaultAuditSettings,
  getExclusionReasons,
  restoreAuditSnapshot,
} from "../utils/vote-audit.ts";

const source = { studyId: 1, isDemo: true };
const votes = [
  { id: 1, user: "P-1", caption: "H-1", value: "funny", timeMs: 499, at: "2026-10-20T14:00:00Z" },
  { id: 2, user: "P-1", caption: "H-1", value: "not funny", timeMs: 500, at: "2026-10-20T14:00:30Z" },
  { id: 3, user: "P-1", caption: "H-2", value: "funny", timeMs: null, at: "2026-10-20T14:01:00Z" },
  { id: 4, user: "P-2", caption: "H-2", value: "not funny", timeMs: 2000, at: "2026-10-20T14:00:30Z" },
  { id: 5, user: "P-1", caption: "H-2", value: "funny", timeMs: -1, at: "invalid" },
];

test("frequency evidence uses inclusive 30-second bounds and only the same participant", () => {
  assert.deepEqual(countNearbyVotes(votes).map(vote => vote.nearbyVotes), [2, 3, 2, 1, 0]);
});

test("scenario comparison honors identical exclusions and excludes each vote once", () => {
  const settings = { ...defaultAuditSettings, seconds: 0.7, burst: 3, removeBurst: true };
  const timed = countNearbyVotes(votes);
  const manual = new Set([2]);
  const users = new Set(["P-1"]);
  assert.deepEqual(getExclusionReasons(timed[1], settings, manual, users), [
    "Response-time rule", "High-frequency rule", "Participant exclusion", "Manual vote exclusion",
  ]);
  const comparison = compareResponseThresholds(timed, settings, manual, users);
  assert.deepEqual(comparison.map(row => row.seconds), [0, 0.5, 0.7, 1, 2]);
  assert.ok(comparison.every(row => row.included === 1 && row.excluded === 4 && row.positive === 0));
});

test("the time cutoff keeps votes at the boundary and votes with missing timing", () => {
  const rows = compareResponseThresholds(countNearbyVotes(votes), defaultAuditSettings, new Set(), new Set());
  assert.deepEqual(rows.find(row => row.seconds === 0.5), { seconds: 0.5, included: 4, excluded: 1, positive: 2 });
  assert.deepEqual(rows.find(row => row.seconds === 2), { seconds: 2, included: 3, excluded: 2, positive: 2 });
});

test("an audit snapshot restores both rules and the exact exclusion selections", async () => {
  const settings = { seconds: 0.7, burst: 3, removeBurst: true, excludedVotes: [4], excludedUsers: ["P-1"] };
  const snapshot = await createAuditSnapshot(source, votes, settings);
  assert.deepEqual(await restoreAuditSnapshot(JSON.stringify(snapshot), source, votes), settings);
});

test("an audit snapshot rejects malformed settings, another source, and changed input", async () => {
  const snapshot = await createAuditSnapshot(source, votes, defaultAuditSettings);
  await assert.rejects(restoreAuditSnapshot("{", source, votes), /Choose a JSON file/);
  await assert.rejects(restoreAuditSnapshot(JSON.stringify(snapshot), { ...source, isDemo: false }, votes), /different study/);
  await assert.rejects(restoreAuditSnapshot(JSON.stringify(snapshot), source, votes.slice(1)), /votes in this study have changed/);
  const invalid = { ...snapshot, settings: { ...snapshot.settings, seconds: 10 } };
  await assert.rejects(restoreAuditSnapshot(JSON.stringify(invalid), source, votes), /valid Vote Audit settings/);
  const unknown = { ...snapshot, settings: { ...snapshot.settings, excludedVotes: [999] } };
  await assert.rejects(restoreAuditSnapshot(JSON.stringify(unknown), source, votes), /exclusions missing/);
});
