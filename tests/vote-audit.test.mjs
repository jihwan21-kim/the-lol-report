import assert from "node:assert/strict";
import test from "node:test";
import {
  countNearbyVotes,
  createAuditSnapshot,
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

test("an audit snapshot restores both rules and the exact exclusion selections", async () => {
  const settings = { seconds: 0.7, burst: 3, removeBurst: true, excludedVotes: [4], excludedUsers: ["P-1"] };
  const snapshot = await createAuditSnapshot(source, votes, settings);
  assert.deepEqual(await restoreAuditSnapshot(JSON.stringify(snapshot), source, votes), settings);
});

test("an audit snapshot rejects malformed settings, another source, and changed input", async () => {
  const snapshot = await createAuditSnapshot(source, votes, { seconds: 1, burst: 8, removeBurst: false, excludedUsers: [], excludedVotes: [], comparisonSeconds: [0.5, 2] });
  await assert.rejects(restoreAuditSnapshot("{", source, votes), /Choose a JSON file/);
  await assert.rejects(restoreAuditSnapshot(JSON.stringify(snapshot), { ...source, isDemo: false }, votes), /different study/);
  await assert.rejects(restoreAuditSnapshot(JSON.stringify(snapshot), source, votes.slice(1)), /votes in this study have changed/);
  const invalid = { ...snapshot, settings: { ...snapshot.settings, seconds: 10 } };
  await assert.rejects(restoreAuditSnapshot(JSON.stringify(invalid), source, votes), /valid Vote Audit settings/);
  const unknown = { ...snapshot, settings: { ...snapshot.settings, excludedVotes: [999] } };
  await assert.rejects(restoreAuditSnapshot(JSON.stringify(unknown), source, votes), /exclusions missing/);
});
