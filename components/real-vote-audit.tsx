"use client";

import { AuditDateFilter, AuditDetectionSettings, filterInput } from "@/components/audit-filter-controls";
import { fasterThan, retainedAtThreshold } from "@/utils/vote-threshold";
import { type ChangeEvent, useMemo, useRef, useState } from "react";
import { voteDay, countNearbyVotes, createAuditSnapshot, isPositive, restoreAuditSnapshot, type AuditVote, type TimedVote } from "@/utils/vote-audit";
import { rankHumors, summarizeImpact } from "@/utils/humor-ranking";

export type { AuditVote } from "@/utils/vote-audit";
type Vote = TimedVote & { reasons:string[] };
type ParticipantRisk = { user:string; total:number; fast:number; fastShare:number; maxBurst:number; dominantShare:number; reasons:string[] };
const ratings = ["Vote Up", "Vote Down"] as const;
const thresholdChoices = Array.from({ length: 51 }, (_, step) => step / 10);
const percent = (n:number,d:number) => d ? (n/d*100).toFixed(1)+"%" : "N/A";
const csvCell = (v:string|number|null) => '"' + String(v ?? "").replace(/"/g,'""') + '"';
const button = "rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800";
function downloadFile(contents: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
const comparisonColumns = [
  { key: "humor", label: "Humor" },
  { key: "original", label: "Original funny %" },
  { key: "filtered", label: "Filtered funny %" },
  { key: "change", label: "Change" },
  { key: "originalRank", label: "Original rank" },
  { key: "filteredRank", label: "Filtered rank" },
  { key: "rankShift", label: "Rank shift" },
  { key: "votesLeft", label: "Votes left" },
  { key: "result", label: "Result" },
] as const;
type ComparisonSortKey = (typeof comparisonColumns)[number]["key"];

export function RealVoteAudit({votes: allVotes,studyId,isDemo = false}:{votes:AuditVote[];studyId:number;isDemo?:boolean}) {
  const [tab,setTab] = useState<"charts"|"participants"|"review"|"overview">("charts");
  const [dateFrom, setDateFrom] = useState("");
  const [dateThrough, setDateThrough] = useState("");
  const votes = useMemo(() => {
    if (!dateFrom && !dateThrough) return allVotes;
    return allVotes.filter(vote => {
      const day = voteDay(vote.at);
      return day && (!dateFrom || day >= dateFrom) && (!dateThrough || day <= dateThrough);
    });
  }, [allVotes, dateFrom, dateThrough]);
  const humorLabels = useMemo(() => {
    const ids = Array.from(new Set(allVotes.map(v => v.caption)));
    return new Map(ids.map((id, index) => [id, "Humor " + (index + 1)]));
  }, [allVotes]);
  const [participantQuery, setParticipantQuery] = useState("");
  const [participantRule, setParticipantRule] = useState("any");
  const [voteRule, setVoteRule] = useState("any");
  const [voteRating, setVoteRating] = useState("any");
  const [lastBulk, setLastBulk] = useState<{kind:"participants"; ids:string[]} | {kind:"votes"; ids:number[]} | null>(null);
  const [chartPage,setChartPage] = useState(0);
  const [cutoffs, setCutoffs] = useState([1, 0.5, 2]);
  const [activeIndex, setActiveIndex] = useState(0);
  const seconds = cutoffs[activeIndex];
  const [burst,setBurst] = useState(8);
  const [removeBurst,setRemoveBurst] = useState(false);
  const [excluded,setExcluded] = useState<number[]>([]);
  const [excludedUsers,setExcludedUsers] = useState<string[]>([]);
  const fullResults = useRef<HTMLDetailsElement>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const [fileBusy, setFileBusy] = useState(false);
  const [fileStatus, setFileStatus] = useState<{ message: string; error?: boolean }>();
  const [participantFilter,setParticipantFilter] = useState<"flagged"|"all"|"excluded">("flagged");
  const [reviewUser, setReviewUser] = useState<string | null>(null);
  const [query,setQuery] = useState("");
  const [page,setPage] = useState(0);
  const [reviewFilter,setReviewFilter] = useState<"flagged"|"all"|"excluded"|"included">("flagged");
  const [comparisonSort,setComparisonSort] = useState<{key:ComparisonSortKey; direction:"asc"|"desc"}>({key:"humor",direction:"asc"});
  const manual = useMemo(()=>new Set(excluded),[excluded]);
  const timedVotes = useMemo(() => countNearbyVotes(votes), [votes]);
  const analyzed = useMemo(() => timedVotes.map(vote => {
    const reasons: string[] = [];
    if (fasterThan(vote, seconds)) reasons.push(`Response time ${((vote.timeMs ?? 0) / 1000).toFixed(3)} s · below ${seconds.toFixed(1)} s`);
    if (vote.nearbyVotes >= burst) reasons.push(`${vote.nearbyVotes} votes within 30 s either side · cutoff ${burst}`);
    return { ...vote, reasons };
  }), [timedVotes, seconds, burst]);
  const flagged=analyzed.filter(v=>v.reasons.length>0);
  // A participant is a review candidate when they exhibit sustained fast votes,
  // a 60-second voting burst, or nearly identical vote directions.
  // No participant is automatically excluded from the study.
  const participants=useMemo<ParticipantRisk[]>(()=>{
    const groups=new Map<string,Vote[]>();
    for(const vote of analyzed) {
      const rows=groups.get(vote.user)??[];
      rows.push(vote);
      groups.set(vote.user,rows);
    }
    return Array.from(groups,([user,rows])=>{
      const total=rows.length;
      const fast=rows.filter(v=>fasterThan(v, seconds)).length;
      const fastShare=total ? fast/total : 0;
      const positive=rows.filter(isPositive).length;
      const dominantShare=total ? Math.max(positive,total-positive)/total : 0;
      const timestamps=rows.map(v=>Date.parse(v.at)).filter(Number.isFinite).sort((a,b)=>a-b);
      let start=0,maxBurst=0;
      for(let end=0;end<timestamps.length;end++){
        while(timestamps[end]-timestamps[start]>60000)start++;
        maxBurst=Math.max(maxBurst,end-start+1);
      }
      const reasons=[
        ...(total>=5 && seconds>0 && fastShare>=0.6 ? [`${fast}/${total} votes below ${seconds.toFixed(1)} s · cutoff 60% (min. 5 votes)`]:[]),
        ...(maxBurst>=burst ? [`${maxBurst} votes in 60 s · cutoff ${burst}`]:[]),
        ...(total>=8 && dominantShare>=0.9 ? [`${Math.max(positive,total-positive)}/${total} votes in one direction · cutoff 90% (min. 8 votes)`]:[])
      ];
      return {user,total,fast,fastShare,maxBurst,dominantShare,reasons};
    }).sort((a,b)=>b.reasons.length-a.reasons.length||b.total-a.total||a.user.localeCompare(b.user));
  },[analyzed,seconds,burst]);
  const flaggedParticipants=participants.filter(p=>p.reasons.length>0);
  const excludedUserSet = useMemo(() => new Set(excludedUsers), [excludedUsers]);
  const fixedReasons = useMemo(() => {
    const byVote = new Map<number, string[]>();
    for (const vote of analyzed) {
      const reasons: string[] = [];
      if (manual.has(vote.id)) reasons.push("Manually excluded");
      if (excludedUserSet.has(vote.user)) reasons.push("Participant excluded");
      if (removeBurst && vote.nearbyVotes >= burst) reasons.push("High-frequency filter");
      if (reasons.length) byVote.set(vote.id, reasons);
    }
    return byVote;
  }, [manual, excludedUserSet, analyzed, removeBurst, burst]);
  const fixedExclusions = useMemo(() => new Set(fixedReasons.keys()), [fixedReasons]);
  const included = useMemo(() => retainedAtThreshold(analyzed, fixedExclusions, seconds),
    [analyzed, fixedExclusions, seconds]);
  const remainingByUser = useMemo(() => {
    const counts = new Map<string, number>();
    for (const vote of included) counts.set(vote.user, (counts.get(vote.user) ?? 0) + 1);
    return counts;
  }, [included]);
  const effectiveExcluded = useMemo(() => {
    const ids = new Set(analyzed.map(v => v.id));
    for (const vote of included) ids.delete(vote.id);
    return ids;
  }, [analyzed, included]);
  const originalCounts = useMemo(() => {
    const counts = new Map<string, [number, number]>();
    for (const vote of votes) {
      const pair = counts.get(vote.caption) ?? [0, 0];
      pair[isPositive(vote) ? 0 : 1]++;
      counts.set(vote.caption, pair);
    }
    return counts;
  }, [votes]);
  const originalRanks = useMemo(() => rankHumors(originalCounts), [originalCounts]);
  const scenarios = useMemo(() => {
    const retained = cutoffs.map((value, index) =>
      index === activeIndex ? included : retainedAtThreshold(analyzed, fixedExclusions, value)
    );
    return retained.map(rows => {
      const counts = new Map<string, [number, number]>();
      let positive = 0;
      let peak = 0;
      for (const vote of rows) {
        const pair = counts.get(vote.caption) ?? [0, 0];
        const direction = isPositive(vote) ? 0 : 1;
        pair[direction]++;
        counts.set(vote.caption, pair);
        if (direction === 0) positive++;
        peak = Math.max(peak, pair[direction]);
      }
      return { ...summarizeImpact(originalCounts, originalRanks, counts), counts, peak, kept: rows.length, funny: percent(positive, rows.length) };
    });
  }, [included, cutoffs, activeIndex, analyzed, fixedExclusions, originalCounts, originalRanks]);
  function changeCutoff(index: number, value: number) {
    setCutoffs(previous => previous.map((old, i) => i === index ? value : old));
    setActiveIndex(index);
  }
  function thresholdHeaders(location: "Summary" | "Heatmap") {
    const heatmap = location === "Heatmap";
    return cutoffs.map((cutoff, index) => {
      const selected = index === activeIndex;
      const label = `Threshold ${index + 1}`;
      return <th key={index} scope={heatmap ? "colgroup" : "col"} colSpan={heatmap ? 2 : 1}
        className={`rounded px-2 py-2 ${selected ? "bg-indigo-50 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200" : "bg-slate-50 dark:bg-slate-800"}`}>
        <label className="mb-1 inline-flex cursor-pointer items-center gap-1.5">
          <input type="radio" name={`${location}-active-threshold`} checked={selected}
            aria-label={`Use ${label} in ${location}`} onChange={() => setActiveIndex(index)} className="accent-indigo-600"/>
          {label}
        </label>
        <div className="flex flex-wrap items-center justify-center gap-1">
          <select aria-label={`${location} ${label} seconds`} value={cutoff}
            className="rounded border bg-white px-1 py-1 tabular-nums dark:bg-slate-900"
            onChange={event => changeCutoff(index, Number(event.target.value))}>
            {thresholdChoices.map(choice => <option key={choice} value={choice}>{choice.toFixed(1)} s</option>)}
          </select>
          {selected && <span className="text-xs font-semibold">Active</span>}
        </div>
      </th>;
    });
  }
  const stats=useMemo(()=>{
    const flagCounts = new Map<string, number>();
    for (const vote of analyzed) {
      if (vote.reasons.length) flagCounts.set(vote.caption, (flagCounts.get(vote.caption) ?? 0) + 1);
    }
    const active = scenarios[activeIndex];
    return Array.from(originalCounts, ([id, [originalPositive, originalOther]]) => {
      const total = originalPositive + originalOther;
      const [positive, other] = active.counts.get(id) ?? [0, 0];
      const kept = positive + other;
      const before = 100 * originalPositive / total;
      const after = kept ? 100 * positive / kept : null;
      const beforeRank = originalRanks.get(id)!;
      const afterRank = active.ranks.get(id) ?? null;
      return {
        id, label: humorLabels.get(id)!, total, originalPositive, positive, kept, before, after, beforeRank, afterRank,
        flagged: flagCounts.get(id) ?? 0, delta: after === null ? null : after - before,
        rankChange: afterRank === null ? null : beforeRank - afterRank,
      };
    });
  }, [analyzed, scenarios, activeIndex, originalCounts, originalRanks, humorLabels]);
  const sortedStats=useMemo(()=>{
    const value=(row:(typeof stats)[number]):number|null=>{
      switch(comparisonSort.key){
        case "humor": return Number(row.label.slice("Humor ".length));
        case "original": return row.before;
        case "filtered": return row.after;
        case "change": return row.delta;
        case "originalRank": return row.beforeRank;
        case "filteredRank": return row.afterRank;
        case "rankShift": return row.rankChange;
        case "votesLeft": return row.kept;
        case "result": return row.after===null ? null : row.after>=50 ? 1 : 0;
      }
    };
    return [...stats].sort((a,b)=>{
      const left=value(a),right=value(b);
      // No remaining votes means N/A; keep these rows last in either direction.
      if(left===null || right===null){
        if(left===right)return Number(a.label.slice(6))-Number(b.label.slice(6));
        return left===null ? 1 : -1;
      }
      const comparison=(left-right)*(comparisonSort.direction==="asc"?1:-1);
      return comparison || Number(a.label.slice(6))-Number(b.label.slice(6));
    });
  },[stats,comparisonSort]);
  const heatmapPeak = Math.max(1, ...scenarios.map(scenario => scenario.peak));
  const chartPageSize=20;
  const chartPageCount=Math.max(1,Math.ceil(stats.length/chartPageSize));
  const currentChartPage=Math.min(chartPage,chartPageCount-1);
  const chartStart=currentChartPage*chartPageSize;
  const shownStats=stats.slice(chartStart,chartStart+chartPageSize);
  const overallBefore=percent(analyzed.filter(isPositive).length,analyzed.length);
  const overallAfter = scenarios[activeIndex].funny;
  const exportCsv=()=>{
    const header=["caption_id","total_votes","included_votes","flagged_votes","original_positive_pct","filtered_positive_pct","difference_pp","original_rank","filtered_rank","rank_change","fast_vote_threshold_seconds","remove_high_frequency","excluded_participants","high_frequency_threshold","manual_vote_exclusions","period_start_utc","period_end_utc"];
    const lines=stats.map(s=>[s.id,s.total,s.kept,s.flagged,s.before.toFixed(2),s.after?.toFixed(2)??"",s.delta?.toFixed(2)??"",s.beforeRank??"",s.afterRank??"",s.rankChange??"",seconds,String(removeBurst),excludedUsers.length,burst,excluded.length,dateFrom,dateThrough].map(csvCell).join(","));
    downloadFile([header.join(","),...lines].join("\r\n"), `study-${studyId}-humor-comparison.csv`, "text/csv;charset=utf-8");
  };
  async function exportSettings() {
    setFileBusy(true);
    setFileStatus(undefined);
    try {
      const snapshot = await createAuditSnapshot({ studyId, isDemo }, allVotes, {
        dateFrom: dateFrom || undefined, dateThrough: dateThrough || undefined,
        seconds, burst, removeBurst, excludedVotes: excluded, excludedUsers, activeIndex,
        comparisonSeconds: cutoffs.filter((_, i) => i !== activeIndex),
      });
      downloadFile(JSON.stringify(snapshot, null, 2), `${isDemo ? "demo" : `study-${studyId}`}-vote-audit.json`, "application/json");
      setFileStatus({ message: "Preview settings exported." });
    } catch {
      setFileStatus({ message: "Could not export preview settings. Try again.", error: true });
    } finally {
      setFileBusy(false);
    }
  }

  async function importSettings(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setFileBusy(true);
    setFileStatus(undefined);
    try {
      const restored = await restoreAuditSnapshot(await file.text(), { studyId, isDemo }, allVotes);
      const selected = restored.activeIndex ?? 0;
      const values = [...(restored.comparisonSeconds ?? [0.5, 2])];
      values.splice(selected, 0, restored.seconds);
      setCutoffs(values);
      setActiveIndex(selected);
      setDateFrom(restored.dateFrom ?? "");
      setDateThrough(restored.dateThrough ?? "");
      setLastBulk(null);
      setChartPage(0);
      setBurst(restored.burst);
      setRemoveBurst(restored.removeBurst);
      setExcluded(restored.excludedVotes);
      setExcludedUsers(restored.excludedUsers);
      setPage(0);
      setFileStatus({ message: "Preview settings restored." });
    } catch (error) {
      setFileStatus({ message: error instanceof Error ? error.message : "Could not restore preview settings.", error: true });
    } finally {
      setFileBusy(false);
    }
  }

  function viewParticipantVotes(user: string) {
    setReviewUser(user);
    setVoteRule("any");
    setVoteRating("any");
    setReviewFilter("all");
    setQuery("");
    setPage(0);
    setTab("review");
  }
  const matchingParticipants = participants.filter(p => {
    if (!p.user.toLowerCase().includes(participantQuery.trim().toLowerCase())) return false;
    if (participantFilter === "flagged" && !p.reasons.length) return false;
    if (participantFilter === "excluded" && !excludedUserSet.has(p.user)) return false;
    if (participantRule === "fast") return p.total >= 5 && p.fastShare >= 0.6;
    if (participantRule === "burst") return p.maxBurst >= burst;
    if (participantRule === "same") return p.total >= 8 && p.dominantShare >= 0.9;
    return true;
  });
  const filtered=analyzed.filter(v=>{
    if (reviewFilter === "included" && effectiveExcluded.has(v.id)) return false;
    if (voteRule === "fast" && !fasterThan(v, seconds)) return false;
    if (voteRule === "burst" && v.nearbyVotes < burst) return false;
    if (voteRating !== "any" && isPositive(v) !== (voteRating === "up")) return false;
    if (reviewUser !== null && v.user !== reviewUser) return false;
    if(reviewFilter==="flagged" && !v.reasons.length) return false;
    if(reviewFilter==="excluded" && !effectiveExcluded.has(v.id)) return false;
    return !query || [String(v.id),v.user,v.caption,humorLabels.get(v.caption) ?? "",v.value].some(s=>s.toLowerCase().includes(query.toLowerCase()));
  });
  const newUsers = matchingParticipants.filter(p => !excludedUserSet.has(p.user)).map(p => p.user);
  const newVotes = filtered.filter(v => !manual.has(v.id)).map(v => v.id);
  function excludeMatchingUsers() {
    setExcludedUsers(old => Array.from(new Set([...old, ...newUsers])));
    setLastBulk({kind: "participants", ids: newUsers});
  }
  function excludeMatchingVotes() {
    setExcluded(old => Array.from(new Set([...old, ...newVotes])));
    setLastBulk({kind: "votes", ids: newVotes});
  }
  function undoBulk() {
    if (lastBulk?.kind === "votes") {
      const ids = new Set(lastBulk.ids);
      setExcluded(old => old.filter(id => !ids.has(id)));
    } else if (lastBulk?.kind === "participants") {
      const ids = new Set(lastBulk.ids);
      setExcludedUsers(old => old.filter(id => !ids.has(id)));
    }
    setLastBulk(null);
  }
  const detectionSettings = <AuditDetectionSettings seconds={seconds} burst={burst}
    onSeconds={n => changeCutoff(activeIndex, n)} onBurst={setBurst}/>;
  const excludedParticipantCount = participants.filter(p => excludedUserSet.has(p.user)).length;
  const pageCount=Math.max(1,Math.ceil(filtered.length/20));
  const current=Math.min(page,pageCount-1);
  const visible=filtered.slice(current*20,current*20+20);
  const rankImprovements=stats.filter(s=>s.rankChange!==null && s.rankChange>0).sort((a,b)=>(b.rankChange??0)-(a.rankChange??0)).slice(0,5);
  const rankDeclines=stats.filter(s=>s.rankChange!==null && s.rankChange<0).sort((a,b)=>(a.rankChange??0)-(b.rankChange??0)).slice(0,5);
  return <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-900 dark:bg-slate-950 dark:text-slate-100 sm:px-8">
    <div className="mx-auto max-w-7xl space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div><p className="text-xs font-semibold uppercase tracking-widest text-indigo-600">Humor Study Analytics / Study {studyId}</p><h1 className="mt-1 text-3xl font-bold tracking-tight">Humor rating analysis</h1><p className="mt-1 text-sm text-slate-500">Detect suspicious voting patterns, review participants, and compare study results before and after filtering.</p></div>
        <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800">{isDemo?"SYNTHETIC TEST DATA":"Research study"}</span>
      </header>
      <nav className="flex flex-wrap gap-2 border-b border-slate-200 pb-3 dark:border-slate-800" aria-label="Dashboard sections">
        {([["charts","Charts & comparison"],["participants","Review participants"],["review","Review votes"],["overview","Overview"]] as const).map(([id,label])=><button key={id} onClick={()=>setTab(id)} aria-current={tab===id?"page":undefined} className={`rounded-lg px-4 py-2.5 text-sm font-semibold ${tab===id?"bg-indigo-600 text-white":"bg-white text-slate-600 dark:bg-slate-900 dark:text-slate-300"}`}>{label}</button>)}
      </nav>

      <AuditDateFilter votes={allVotes} from={dateFrom} through={dateThrough} count={votes.length}
        onRange={(from, through) => {setDateFrom(from); setDateThrough(through); setChartPage(0); setPage(0);}}/>
      {lastBulk && <div role="status" className="flex items-center justify-between rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2 text-sm text-indigo-900">
        <span>{lastBulk.ids.length.toLocaleString("en-US")} {lastBulk.kind} added to exclusions.</span>
        <button onClick={undoBulk} className="rounded px-2 py-1 font-semibold underline">Undo</button>
      </div>}
      {tab==="charts" && <>
        <nav aria-label="Chart sections" className="flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium text-indigo-700 dark:text-indigo-300">
          <a href="#threshold-comparison">Compare thresholds</a><a href="#vote-distribution">Vote distribution</a>
          <a href="#rank-changes">Ranking changes</a><a href="#item-results" onClick={() => { if (fullResults.current) fullResults.current.open = true; }}>All humor results</a>
        </nav>
        <section className="grid gap-6 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:p-6 lg:grid-cols-2">
          <div>
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Exclude votes faster than</h2><p className="text-sm text-slate-500">Votes below the active cutoff are excluded from this period.</p></div><strong className="rounded-xl bg-indigo-50 px-4 py-2 text-2xl tabular-nums text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">{seconds.toFixed(1)} s</strong></div>
          <input aria-label="Minimum response time in seconds" type="range" min="0" max="5" step="0.1" value={seconds} onChange={e=>changeCutoff(activeIndex, Number(e.target.value))} className="mt-5 w-full cursor-pointer accent-indigo-600"/>
          <div className="mt-1 flex justify-between text-xs text-slate-500"><span>0 s (no time filter)</span><span>2.5 s</span><span>5 s</span></div>
          <label className="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={removeBurst} onChange={e=>setRemoveBurst(e.target.checked)} className="h-4 w-4 accent-indigo-600"/>Also exclude high-frequency votes (≥ {burst} votes / 60 s)</label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {([["Remaining votes",included.length],["Excluded votes",effectiveExcluded.size],["Original funny rate",overallBefore],["Filtered funny rate",overallAfter]] as const).map(([label,value])=><div key={label} className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p></div>)}
          </div>
        </section>
        <section id="threshold-comparison" className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:p-6">
            <h3 className="font-semibold">Compare response-time thresholds</h3>
            <p className="mt-1 text-sm text-slate-500">Change a time to use it immediately. To switch to an existing time, select its radio button.</p>
            <div className="mt-3 overflow-x-auto">
              <table aria-label="Response-time threshold comparison" className="w-full min-w-[480px] text-left text-sm tabular-nums">
                <thead className="bg-slate-50 dark:bg-slate-800">
                  <tr>
                    <th scope="col" className="p-3">Measure</th>
                    {thresholdHeaders("Summary")}
                  </tr>
                </thead>
                <tbody>
                  {[
                    { label: "Excluded votes", values: scenarios.map(s => votes.length - s.kept) },
                    { label: "Remaining votes", values: scenarios.map(s => s.kept) },
                    { label: "Filtered funny rate", values: scenarios.map(s => s.funny) },
                    { label: "Humors with a funny-rate change of ≥10 percentage points", values: scenarios.map(s => s.rateChanges) },
                    { label: "Humors with a rank change of ≥10 places", values: scenarios.map(s => s.rankChanges) },
                  ].map(row => <tr key={row.label} className="border-b border-slate-100 dark:border-slate-800">
                    <th scope="row" className="p-3 font-medium">{row.label}</th>
                    {row.values.map((value, index) => <td key={index} className="p-3">{value.toLocaleString("en-US")}</td>)}
                  </tr>)}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-slate-500">Changes are measured in either direction from the unfiltered period ({originalCounts.size} humor items). Items with no remaining votes have no filtered rate or rank and are omitted from both counts.</p>
        </section>

        <section id="vote-distribution" className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h2 className="text-lg font-semibold">Humor × vote: Up / Down distribution</h2><p className="mt-1 text-sm text-slate-500">Read across each humor to compare its remaining Vote Up and Vote Down counts at all three cutoffs.</p></div>
            <button className={button} onClick={exportCsv} disabled={!stats.length}>Download active results ↓</button>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
              <span className="flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-blue-600"/>Vote Up · Funny or Very Funny</span>
              <span className="flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-orange-500"/>Vote Down · All other ratings, including neutral responses</span>
              <span>Darker cells mean more votes; each cell shows its count.</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 text-sm tabular-nums text-slate-500">Humors {stats.length ? chartStart+1 : 0}–{Math.min(chartStart+chartPageSize,stats.length)} of {stats.length}</span>
              <button className={button} onClick={()=>setChartPage(p=>Math.max(0,p-1))} disabled={currentChartPage===0} aria-label="Show previous 20 humors">Previous</button>
              <button className={button} onClick={()=>setChartPage(p=>Math.min(chartPageCount-1,p+1))} disabled={currentChartPage>=chartPageCount-1} aria-label="Show next 20 humors">Next</button>
            </div>
          </div>
          {shownStats.length > 0 ? <div className="mt-3 overflow-x-auto">
            <table aria-label="Vote counts by humor and response-time threshold" className="w-full min-w-[440px] border-separate border-spacing-1 text-center text-sm tabular-nums">
              <thead>
                <tr>
                  <th rowSpan={2} scope="col" className="sticky left-0 z-10 bg-white px-1 text-left dark:bg-slate-900">Humor</th>
                  {thresholdHeaders("Heatmap")}
                </tr>
                <tr>{scenarios.map((_, i) => ratings.map((rating, direction) =>
                  <th key={i + rating} scope="col" className={direction === 0 ? "text-blue-700 dark:text-blue-300" : "text-orange-800 dark:text-orange-300"}>{rating}</th>
                ))}</tr>
              </thead>
              <tbody>{shownStats.map(humor => <tr key={humor.id}>
                <th scope="row" className="sticky left-0 z-10 whitespace-nowrap bg-white px-1 text-left font-medium dark:bg-slate-900">{humor.label}</th>
                {scenarios.map((scenario, i) => ratings.map((rating, direction) => {
                  const count = scenario.counts.get(humor.id)?.[direction] ?? 0;
                  const intensity = count / heatmapPeak;
                  const lightness = 97 - intensity * 68;
                  return <td key={i + rating} className="rounded py-1 font-semibold"
                    style={{ backgroundColor: `hsl(${direction === 0 ? 216 : 26} 80% ${lightness}%)`, color: lightness < (direction === 0 ? 58 : 42) ? "#fff" : "#101827" }}>
                    {count.toLocaleString("en-US")}
                  </td>;
                }))}
              </tr>)}</tbody>
            </table>
          </div> : <p className="py-16 text-center text-sm text-slate-500">No vote ratings available.</p>}
          <p className="mt-2 text-xs text-slate-500">Color intensity uses one scale across all three cutoffs and all pages.</p>
        </section>

        <section id="rank-changes" className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:p-6">
          <div className="mb-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">At a glance</p>
            <h2 className="mt-1 text-lg font-semibold">Biggest ranking changes after filtering</h2>
            <p className="mt-1 text-sm text-slate-500">Select a humor to see which ratings were excluded and how its funny rate changed.</p>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {[
              {title:"Moved up the most", items:rankImprovements, color:"bg-emerald-500", tone:"text-emerald-700 dark:text-emerald-300", empty:"No humors moved up at this threshold."},
              {title:"Moved down the most", items:rankDeclines, color:"bg-rose-500", tone:"text-rose-700 dark:text-rose-300", empty:"No humors moved down at this threshold."}
            ].map(group=>{
              const maxShift=Math.max(1,...group.items.map(s=>Math.abs(s.rankChange??0)));
              return <div key={group.title} className="rounded-lg border border-slate-200 p-4 dark:border-slate-700">
                <h3 className="font-semibold">{group.title}</h3>
                {group.items.length ? <ol className="mt-3 space-y-3">
                  {group.items.map(s=>{
                    const shift=s.rankChange??0;
                    return <li key={s.id}>
                      <details name="rank-breakdown" className="group rounded-lg border border-slate-200 dark:border-slate-700">
                        <summary className="cursor-pointer list-none rounded-lg p-3 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-500 dark:hover:bg-slate-800 [&::-webkit-details-marker]:hidden">
                          <span className="flex items-center justify-between gap-2 text-sm">
                            <span className="font-semibold">{s.label}</span>
                            <span className="ml-auto tabular-nums">#{s.beforeRank} → #{s.afterRank}</span>
                            <span aria-hidden="true" className="text-indigo-600 group-open:rotate-180">▾</span>
                          </span>
                          <span aria-hidden="true" className="mt-1.5 block h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                            <span className={`block h-full rounded-full ${group.color}`} style={{width:`${Math.max(8,Math.round(Math.abs(shift)/maxShift*100))}%`}}/>
                          </span>
                          <span className={`mt-1 block text-xs font-medium ${group.tone}`}>{shift>0?`↑ Improved ${shift} places`:`↓ Fell ${Math.abs(shift)} places`} · {s.kept.toLocaleString("en-US")} {s.kept === 1 ? "vote" : "votes"} remaining</span>
                        </summary>
                        <div className="border-t border-slate-200 px-3 py-3 dark:border-slate-700">
                          <table aria-label={`${s.label} vote breakdown`} className="w-full text-right text-xs tabular-nums">
                            <thead className="text-slate-600 dark:text-slate-300">
                              <tr>{["Votes", "Funny", "Other", "Total"].map((label, index) =>
                                <th key={label} scope="col" className={index === 0 ? "pb-2 text-left" : "pb-2"}>{label}</th>
                              )}</tr>
                            </thead>
                            <tbody>
                              {[
                                { label: "Before", total: s.total, funny: s.originalPositive },
                                { label: "After", total: s.kept, funny: s.positive },
                                { label: "Excluded", total: s.total - s.kept, funny: s.originalPositive - s.positive },
                              ].map(({ label, total, funny }) => <tr key={label} className="border-t border-slate-100 dark:border-slate-800">
                                <th scope="row" className="py-2 text-left font-medium">{label}</th>
                                {[funny, total - funny].map((count, index) => <td key={index} className="py-2">
                                  <span className="block font-semibold">{count.toLocaleString("en-US")}</span>
                                  <span className="text-slate-500">{percent(count, total)}</span>
                                </td>)}
                                <td className="font-semibold">{total.toLocaleString("en-US")}</td>
                              </tr>)}
                            </tbody>
                          </table>
                          <p className="mt-2 text-xs text-slate-500">Funny includes Funny and Very Funny. Other includes all remaining ratings, including neutral. Percentages are shares of each row.</p>
                        </div>
                      </details>
                    </li>;
                  })}
                </ol> : <p className="mt-3 rounded-md bg-slate-50 p-3 text-sm text-slate-500 dark:bg-slate-800/60">{group.empty}</p>}
              </div>;
            })}
          </div>
        </section>

        <details ref={fullResults} id="item-results" className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <summary className="cursor-pointer px-5 py-4 text-lg font-semibold">All humor results ({stats.length})</summary>
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 pb-4"><div><p className="text-sm text-slate-500">Compare positive rates and rank movement. Click a column heading to sort; click again to reverse. “Insufficient” means no votes remain.</p></div><button className={button} onClick={exportCsv} disabled={!stats.length}>Export results</button></div>
          <div className="overflow-x-auto"><table className="w-full min-w-[850px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800"><tr>{comparisonColumns.map(({key,label})=><th className="px-3 py-3" key={key} scope="col" aria-sort={comparisonSort.key===key?(comparisonSort.direction==="asc"?"ascending":"descending"):"none"}><button type="button" className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm text-left font-semibold hover:text-indigo-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 dark:hover:text-indigo-400" onClick={()=>setComparisonSort(old=>({key,direction:old.key===key?(old.direction==="asc"?"desc":"asc"):(key==="humor"?"asc":"desc")}))}>{label}<span aria-hidden="true" className={comparisonSort.key===key?"text-indigo-600 dark:text-indigo-400":"text-slate-400"}>{comparisonSort.key===key?(comparisonSort.direction==="asc"?"↑":"↓"):"↕"}</span></button></th>)}</tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{sortedStats.map(s=><tr key={s.id}><td className="px-4 py-3 font-medium" title={s.id}>{s.label}</td><td className="px-4 py-3">{s.before.toFixed(1)}%</td><td className="px-4 py-3 font-semibold">{s.after===null?"N/A":s.after.toFixed(1)+"%"}</td><td className="px-4 py-3">{s.delta===null?"—":(s.delta>0?"+":"")+s.delta.toFixed(1)+" pp"}</td><td className="px-4 py-3">#{s.beforeRank}</td><td className="px-4 py-3">{s.afterRank===null?"N/A":"#"+s.afterRank}</td><td className="px-4 py-3 font-semibold">{s.rankChange===null?"—":s.rankChange>0?"↑ "+s.rankChange:s.rankChange<0?"↓ "+Math.abs(s.rankChange):"No change"}</td><td className="px-4 py-3">{s.kept} / {s.total}</td><td className="px-4 py-3"><span className={`rounded-md px-2 py-1 text-xs font-semibold ${s.after===null?"bg-slate-100 text-slate-600":s.after>=50?"bg-emerald-50 text-emerald-700":"bg-rose-50 text-rose-700"}`}>{s.after===null?"Insufficient":s.after>=50?"Rated funny":"Below 50% funny"}</span></td></tr>)}</tbody></table>{!stats.length&&<p className="p-8 text-center text-sm text-slate-500">No humor ratings available.</p>}</div>
        </details>
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">Save or restore a preview</h2>
              <p className="mt-1 max-w-2xl text-sm text-slate-500">Export the study period, thresholds and selected exclusions. Import the JSON file to restore those settings on the same study and vote data.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={button} disabled={fileBusy} onClick={exportSettings}>Export settings</button>
              <button type="button" className={button} disabled={fileBusy} onClick={()=>importInput.current?.click()}>Import settings</button>
              <input ref={importInput} type="file" accept=".json,application/json" hidden onChange={importSettings}/>
            </div>
          </div>
          {fileStatus && <p role={fileStatus.error?"alert":"status"} className={`mt-3 text-sm ${fileStatus.error?"text-rose-700 dark:text-rose-300":"text-emerald-700 dark:text-emerald-300"}`}>{fileStatus.message}</p>}
        </section>

      </>}

      {tab==="participants" && <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-3 p-5">
          <div><h2 className="text-lg font-semibold">Suspicious participant detection</h2>
            <p className="mt-1 max-w-3xl text-sm text-slate-500">Flag participants with at least 60% responses faster than the time threshold (minimum 5 votes), at least {burst} votes within 60 seconds, or at least 90% of votes in one direction (minimum 8 votes). These are review signals, not proof of misconduct.</p>
          </div>
        </div>
        {detectionSettings}
        <div className="flex flex-wrap items-end gap-3 border-y border-slate-100 p-4 dark:border-slate-800">
          <label className="grid gap-1 text-xs font-medium">Participants
            <select className={filterInput} value={participantFilter} onChange={e => setParticipantFilter(e.target.value as typeof participantFilter)}>
              <option value="flagged">Flagged ({flaggedParticipants.length})</option><option value="all">All participants ({participants.length})</option>
              <option value="excluded">Excluded ({excludedParticipantCount})</option>
            </select>
          </label>
          <label className="grid gap-1 text-xs font-medium">Participant flag
            <select className={filterInput} value={participantRule} onChange={e => setParticipantRule(e.target.value)}>
              <option value="any">Any flag</option><option value="fast">Mostly fast responses</option>
              <option value="burst">High-frequency burst</option><option value="same">Mostly one direction</option>
            </select>
          </label>
          <label className="grid gap-1 text-xs font-medium">Participant ID
            <input className={filterInput} type="search" value={participantQuery} placeholder="Search participants" onChange={e => setParticipantQuery(e.target.value)}/>
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <span className="text-sm">{matchingParticipants.length} matching participants</span>
          <div className="flex flex-wrap gap-2"><button className={button} disabled={!newUsers.length} onClick={excludeMatchingUsers}>Exclude all matching participants ({matchingParticipants.length})</button>
          <button className={button} disabled={!excludedUsers.length} onClick={() => {setExcludedUsers([]); setLastBulk(null);}}>Restore all participants</button></div>
        </div>
        <p className="px-4 pb-3 text-xs text-slate-500">Excluding a participant excludes all of their votes across study dates.</p>
        <div className="overflow-x-auto"><table className="w-full min-w-[920px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800"><tr>{["Participant","Votes","Fast votes","Max in 60 s","Same-direction votes","Detection reasons","Exclude participant"].map(h=><th key={h} className="px-3 py-3">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{matchingParticipants.map(p=><tr key={p.user} className={excludedUsers.includes(p.user)?"bg-amber-50/60 dark:bg-amber-900/10":""}>
            <td className="sticky left-0 z-10 bg-white px-3 py-3 dark:bg-slate-900">
              <span className="block max-w-32 truncate font-mono text-xs" title={p.user}>{p.user}</span>
              <button className="py-1 text-xs font-medium text-indigo-700 underline dark:text-indigo-300" aria-label={`View votes for ${p.user}`} onClick={() => viewParticipantVotes(p.user)}>View votes</button>
            </td>
            <td className="px-3 py-3">{p.total}</td><td className="px-3 py-3">{p.fast} ({(100*p.fastShare).toFixed(0)}%)</td>
            <td className="px-3 py-3">{p.maxBurst}</td><td className="px-3 py-3">{(100*p.dominantShare).toFixed(0)}%</td>
            <td className="px-3 py-3 text-amber-700 dark:text-amber-300">{p.reasons.join("; ")||"No rule triggered"}</td>
            <td className="px-3 py-3"><label className="flex items-center gap-2"><input aria-label={"Exclude participant "+p.user} type="checkbox" checked={excludedUsers.includes(p.user)} onChange={e=>{const checked=e.target.checked; setLastBulk(null); setExcludedUsers(old=>checked?[...old,p.user]:old.filter(id=>id!==p.user));}}/>Exclude all votes</label>
              <span className="mt-1 block text-xs text-slate-500">{excludedUserSet.has(p.user) ? "Participant excluded" : `${remainingByUser.get(p.user) ?? 0} additional votes`}</span>
            </td>
          </tr>)}</tbody></table></div>
        {!matchingParticipants.length&&<p className="p-8 text-center text-sm text-slate-500">No participants match these filters.</p>}
      </section>}

      {tab==="review" && <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 p-5"><div><h2 className="text-lg font-semibold">Review individual votes</h2><p className="text-sm text-slate-500">Status shows whether a vote counts in the charts. Manual exclusions apply alongside the current filters.</p></div><button className={button} disabled={!excluded.length} onClick={()=>{setLastBulk(null);setExcluded([]);}}>Reset manual exclusions</button></div>
        {detectionSettings}
        {reviewUser !== null && <div className="flex flex-wrap items-center gap-3 px-5 pb-3 text-sm">
          <span className="rounded bg-indigo-50 px-2 py-1 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">Participant: {reviewUser}</span>
          <button className={button} onClick={() => { setReviewUser(null); setPage(0); }}>Clear participant filter</button>
        </div>}
        <div className="flex flex-wrap gap-3 border-y border-slate-100 p-4 dark:border-slate-800">
          {(["flagged","all","included","excluded"] as const).map(id=><button key={id} className={button+(reviewFilter===id?" bg-indigo-50 text-indigo-700":"")} onClick={()=>{setReviewFilter(id);setPage(0)}}>{id==="flagged"?"Needs review":id==="all"?"All votes":id==="included"?"Included":"Excluded"}</button>)}
          <label className="flex items-center gap-2 text-sm">Vote flag<select className={filterInput} value={voteRule} onChange={e => {setVoteRule(e.target.value); setPage(0);}}>
            <option value="any">Any flag</option><option value="fast">Fast response</option><option value="burst">High frequency</option>
          </select></label>
          <label className="flex items-center gap-2 text-sm">Vote direction<select className={filterInput} value={voteRating} onChange={e => {setVoteRating(e.target.value); setPage(0);}}>
            <option value="any">Any rating</option><option value="up">Vote Up</option><option value="down">Vote Down</option>
          </select></label>
          <input aria-label="Search votes" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}} placeholder="Search ID or rating…" className="ml-auto rounded-lg border border-slate-200 px-3 py-2 text-sm dark:bg-slate-900"/>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <span className="text-sm">{filtered.length.toLocaleString("en-US")} votes across all matching pages</span>
          <button className={button} disabled={!newVotes.length} onClick={excludeMatchingVotes}>Exclude all matching votes ({filtered.length})</button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800"><tr>
              <th scope="col" className="sticky left-0 z-10 bg-slate-50 px-3 py-3 dark:bg-slate-800">Humor</th>
              {["Vote", "Date (UTC)", "Participant", "Rating", "Response time", "Review flags", "Status", "Manual exclusion"].map(h => <th key={h} scope="col" className="px-3 py-3">{h}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {visible.map(v => {
                const reasons = [...(fixedReasons.get(v.id) ?? [])];
                if (fasterThan(v, seconds)) reasons.push(`Under ${seconds.toFixed(1)} s`);
                return <tr key={v.id}>
                  <th scope="row" className="sticky left-0 z-10 whitespace-nowrap bg-white px-3 py-3 font-medium dark:bg-slate-900" title={v.caption}>{humorLabels.get(v.caption)}</th>
                  <td className="px-3 py-3">#{v.id}</td>
                  <td className="whitespace-nowrap px-3 py-3 tabular-nums">{voteDay(v.at) || "Unknown"}</td>
                  <td className="px-3 py-3"><span className="block max-w-32 truncate font-mono text-xs" title={v.user}>{v.user}</span></td>
                  <td className="px-3 py-3">{v.value}</td>
                  <td className="px-3 py-3">{v.timeMs === null ? "N/A" : (v.timeMs / 1000).toFixed(2) + " s"}</td>
                  <td className="px-3 py-3">{v.reasons.join(", ") || "None"}</td>
                  <td className="px-3 py-3">
                    <span className={reasons.length ? "font-semibold text-amber-800 dark:text-amber-300" : "font-medium text-emerald-700 dark:text-emerald-300"}>{reasons.length ? "Excluded" : "Included"}</span>
                    {reasons.map(reason => <span key={reason} className="block text-xs text-slate-600 dark:text-slate-300">{reason}</span>)}
                  </td>
                  <td className="px-3 py-3"><input aria-label={`Exclude vote ${v.id}`} type="checkbox" checked={manual.has(v.id)} onChange={() => {setLastBulk(null); setExcluded(old => old.includes(v.id) ? old.filter(id => id !== v.id) : [...old, v.id]);}}/></td>
                </tr>;
              })}
            </tbody>
          </table>
          {!visible.length && <p className="p-5 text-sm text-slate-500">No votes match the current filters.</p>}
        </div>
        <div className="flex items-center justify-between p-4 text-sm"><span>{filtered.length} matching votes</span><div className="flex items-center gap-3"><button className={button} disabled={current===0} onClick={()=>setPage(p=>p-1)}>Previous</button><span>{current+1} / {pageCount}</span><button className={button} disabled={current+1>=pageCount} onClick={()=>setPage(p=>p+1)}>Next</button></div></div>
      </section>}

      {tab==="overview" && <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{([["Total votes",votes.length],["Flagged votes",flagged.length],["Flagged participants",flaggedParticipants.length],["Excluded votes",effectiveExcluded.size],["Included votes",included.length]] as const).map(([label,n])=><div key={label} className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"><p className="text-sm text-slate-500">{label}</p><p className="mt-2 text-3xl font-semibold">{n}</p></div>)}</section>}
      <p className="pb-5 text-xs text-slate-500">All filtering, including participant exclusions, is a temporary analysis preview. Original votes remain unchanged. Flagged patterns require researcher review. {isDemo?"All records shown here are synthetic test data.":""}</p>
    </div>
  </main>;
}
