import { z } from "zod";

export type AuditVote = {
  id: number;
  user: string;
  caption: string;
  value: string;
  timeMs: number | null;
  at: string;
};

const settingsSchema = z.strictObject({
  seconds: z.number().min(0).max(5).multipleOf(0.1),
  burst: z.number().int().min(3).max(20),
  removeBurst: z.boolean(),
  excludedVotes: z.array(z.number().int()),
  excludedUsers: z.array(z.string()),
});

export type AuditSettings = z.infer<typeof settingsSchema>;

export const defaultAuditSettings: AuditSettings = {
  seconds: 1,
  burst: 8,
  removeBurst: false,
  excludedVotes: [],
  excludedUsers: [],
};

export type TimedVote = AuditVote & { nearbyVotes: number };

export function countNearbyVotes(votes: AuditVote[]): TimedVote[] {
  const byUser = new Map<string, { id: number; time: number }[]>();
  for (const { id, user, at } of votes) {
    const time = Date.parse(at);
    if (!Number.isFinite(time)) continue;
    const rows = byUser.get(user) ?? [];
    rows.push({ id, time });
    byUser.set(user, rows);
  }

  const counts = new Map<number, number>();
  for (const rows of byUser.values()) {
    rows.sort((a, b) => a.time - b.time);
    let start = 0;
    let end = 0;
    for (const { id, time } of rows) {
      while (rows[start].time < time - 30_000) start++;
      while (end < rows.length && rows[end].time <= time + 30_000) end++;
      counts.set(id, end - start);
    }
  }

  return votes.map(vote => ({ ...vote, nearbyVotes: counts.get(vote.id) ?? 0 }));
}

export const isPositive = (vote: AuditVote) =>
  ["funny", "very funny", "up", "vote up", "1"].includes(vote.value.toLowerCase());

export const isFast = (vote: AuditVote, seconds: number) =>
  vote.timeMs !== null && vote.timeMs >= 0 && vote.timeMs < Math.round(seconds * 1_000);

export function getExclusionReasons(
  vote: TimedVote,
  settings: Pick<AuditSettings, "seconds" | "burst" | "removeBurst">,
  excludedVotes: ReadonlySet<number>,
  excludedUsers: ReadonlySet<string>,
) {
  const reasons: string[] = [];
  if (isFast(vote, settings.seconds)) reasons.push("Response-time rule");
  if (settings.removeBurst && vote.nearbyVotes >= settings.burst) reasons.push("High-frequency rule");
  if (excludedUsers.has(vote.user)) reasons.push("Participant exclusion");
  if (excludedVotes.has(vote.id)) reasons.push("Manual vote exclusion");
  return reasons;
}

export function compareResponseThresholds(
  votes: TimedVote[],
  settings: AuditSettings,
  excludedVotes: ReadonlySet<number>,
  excludedUsers: ReadonlySet<string>,
) {
  const thresholds = [...new Set([0, 0.5, 1, 2, settings.seconds])].sort((a, b) => a - b);
  return thresholds.map(seconds => {
    const scenario = { ...settings, seconds };
    let included = 0;
    let positive = 0;
    for (const vote of votes) {
      if (getExclusionReasons(vote, scenario, excludedVotes, excludedUsers).length) continue;
      included++;
      if (isPositive(vote)) positive++;
    }
    return { seconds, included, excluded: votes.length - included, positive };
  });
}

type AuditSource = { studyId: number; isDemo: boolean };

const snapshotSchema = z.strictObject({
  version: z.literal(1),
  studyId: z.number().int().positive(),
  isDemo: z.boolean(),
  voteFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  settings: settingsSchema,
});

async function fingerprintVotes(votes: AuditVote[]) {
  // Include the display order because it determines humor numbering in the UI.
  const rows = votes.map(({ id, user, caption, value, timeMs, at }) => [id, user, caption, value, timeMs, at]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(rows)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function createAuditSnapshot(source: AuditSource, votes: AuditVote[], settings: AuditSettings) {
  return {
    version: 1,
    ...source,
    voteFingerprint: await fingerprintVotes(votes),
    settings,
  };
}

export async function restoreAuditSnapshot(contents: string, source: AuditSource, votes: AuditVote[]) {
  let data: unknown;
  try {
    data = JSON.parse(contents);
  } catch {
    throw new Error("Choose a JSON file saved from Vote Audit.");
  }
  const parsed = snapshotSchema.safeParse(data);
  if (!parsed.success) throw new Error("This file does not contain valid Vote Audit settings.");

  const snapshot = parsed.data;
  if (snapshot.studyId !== source.studyId || snapshot.isDemo !== source.isDemo) {
    throw new Error("These settings belong to a different study.");
  }
  if (snapshot.voteFingerprint !== await fingerprintVotes(votes)) {
    throw new Error("The votes in this study have changed since these settings were saved.");
  }

  const knownVotes = new Set(votes.map(vote => vote.id));
  const knownUsers = new Set(votes.map(vote => vote.user));
  const excludedVotes = [...new Set(snapshot.settings.excludedVotes)];
  const excludedUsers = [...new Set(snapshot.settings.excludedUsers)];
  if (excludedVotes.some(id => !knownVotes.has(id)) || excludedUsers.some(id => !knownUsers.has(id))) {
    throw new Error("The file includes exclusions missing from this study.");
  }

  return { ...snapshot.settings, excludedVotes, excludedUsers };
}
