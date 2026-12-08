export type HumorCounts = ReadonlyMap<string, readonly [number, number]>;

export function rankHumors(counts: HumorCounts) {
  const entries = Array.from(counts, ([id, [up, down]]) => ({ id, up, total: up + down }))
    .filter(row => row.total > 0);
  entries.sort((a, b) => b.up * a.total - a.up * b.total || a.id.localeCompare(b.id));
  return new Map(entries.map(({ id }, index) => [id, index + 1]));
}

export function summarizeImpact(original: HumorCounts, originalRanks: ReadonlyMap<string, number>, kept: HumorCounts) {
  const ranks = rankHumors(kept);
  let rateChanges = 0;
  let rankChanges = 0;
  for (const [id, rank] of ranks) {
    const before = original.get(id)!;
    const after = kept.get(id)!;
    const totalBefore = before[0] + before[1];
    const totalAfter = after[0] + after[1];
    // Cross-multiply so an exact ten-percentage-point change counts in either direction.
    const difference = Math.abs(after[0] * totalBefore - before[0] * totalAfter);
    if (10 * difference >= totalBefore * totalAfter) rateChanges++;
    if (Math.abs(rank - originalRanks.get(id)!) >= 10) rankChanges++;
  }
  return { ranks, rateChanges, rankChanges };
}
