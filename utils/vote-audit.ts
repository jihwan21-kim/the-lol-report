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
  dateFrom: z.iso.date().optional(),
  dateThrough: z.iso.date().optional(),
  activeIndex: z.number().int().min(0).max(2).optional(),
  comparisonSeconds: z.array(z.number().min(0).max(5).multipleOf(0.1)).length(2).optional(),
  excludedVotes: z.array(z.number().int()),
  excludedUsers: z.array(z.string()),
}).refine(s => !s.dateFrom || !s.dateThrough || s.dateFrom <= s.dateThrough);

export type AuditSettings = z.infer<typeof settingsSchema>;

export function voteDay(at: string) {
  const ms = Date.parse(at);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : "";
}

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
  const currentFingerprint = await fingerprintVotes(votes);
  // The date-distributed demo retains every ID, rating, response time and within-session interval.
  // Accept only this exact fixture migration for previously saved demo previews.
  const migratedDemo = source.isDemo && source.studyId === 1
    && snapshot.voteFingerprint === "fe33d775d5c4d6a8de81613c39cb8f81c9fe842b7d9201f3fd46431c4d1eab86"
    && currentFingerprint === "0533c0d522a622a0bb71edabe926c7e6b9579c074675594e2627d96b607524b7";
  if (!migratedDemo && snapshot.voteFingerprint !== currentFingerprint) {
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
