"use client";

import { useMemo } from "react";
import { voteDay, type AuditVote } from "@/utils/vote-audit";

export const filterInput = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100";

export function AuditDateFilter({ votes, from, through, count, onRange }: {
  votes: AuditVote[]; from: string; through: string; count: number;
  onRange: (from: string, through: string) => void;
}) {
  const [first, last] = useMemo(() => {
    let start = "", end = "";
    for (const vote of votes) {
      const day = voteDay(vote.at);
      if (day && (!start || day < start)) start = day;
      if (day > end) end = day;
    }
    return [start, end];
  }, [votes]);
  return <section aria-label="Study period" className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
    <div><h2 className="font-semibold">Study period <span className="text-xs font-normal text-slate-500">UTC</span></h2>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300" aria-live="polite">{count.toLocaleString("en-US")} of {votes.length.toLocaleString("en-US")} votes</p>
    </div>
    <div className="flex flex-wrap items-end gap-2">
      <label className="grid gap-1 text-xs font-medium">Start date<input type="date" className={filterInput}
        value={from || first} min={first} max={last} onChange={e => {
          const start = e.target.value;
          onRange(start, through && start > through ? start : through);
        }}/></label>
      <label className="grid gap-1 text-xs font-medium">End date<input type="date" className={filterInput}
        value={through || last} min={first} max={last} onChange={e => {
          const end = e.target.value;
          onRange(from && end && from > end ? end : from, end);
        }}/></label>
      <button className="rounded-lg px-3 py-2 text-sm text-indigo-700 disabled:text-slate-400 dark:text-indigo-300" disabled={!from && !through} onClick={() => onRange("", "")}>All dates</button>
    </div>
  </section>;
}

export function AuditDetectionSettings({ burst, seconds, onBurst, onSeconds }: {
  burst: number; seconds: number; onBurst: (n: number) => void; onSeconds: (n: number) => void;
}) {
  return <fieldset className="mx-5 mb-4 flex flex-wrap items-end gap-x-8 gap-y-3 rounded-lg bg-slate-50 px-4 pb-3 pt-1 dark:bg-slate-800">
    <legend className="text-sm font-semibold">Detection settings</legend>
    <label className="grid min-w-48 flex-1 gap-1 text-sm">Fast response · under {seconds.toFixed(1)} s
      <input aria-label="Review fast-response threshold" type="range" min="0" max="5" step="0.1" value={seconds} onChange={e => onSeconds(Number(e.target.value))}/>
    </label>
    <label className="grid min-w-48 flex-1 gap-1 text-sm">High frequency · {burst} votes in 60 s
      <input aria-label="Review high-frequency threshold" type="range" min="3" max="20" value={burst} onChange={e => onBurst(Number(e.target.value))}/>
    </label>
  </fieldset>;
}
