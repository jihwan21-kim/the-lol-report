type TimedVote = { id: number; timeMs: number | null };

export function fasterThan(vote: TimedVote, seconds: number) {
  return vote.timeMs !== null && vote.timeMs >= 0 && vote.timeMs < seconds * 1000;
}

export function retainedAtThreshold<T extends TimedVote>(
  votes: readonly T[],
  fixedExclusions: ReadonlySet<number>,
  seconds: number,
) {
  return votes.filter(vote => !fixedExclusions.has(vote.id) && !fasterThan(vote, seconds));
}
