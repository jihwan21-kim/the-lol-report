"use client";

import { type ChangeEvent, useMemo, useRef, useState } from "react";
import {
  type AuditVote,
  compareResponseThresholds,
  countNearbyVotes,
  createAuditSnapshot,
  defaultAuditSettings,
  getExclusionReasons,
  isFast,
  isPositive,
  restoreAuditSnapshot,
} from "@/utils/vote-audit";

export type { AuditVote } from "@/utils/vote-audit";

type ParticipantRisk = { user:string; total:number; fast:number; fastShare:number; maxBurst:number; dominantShare:number; reasons:string[] };
const percent = (n:number,d:number) => d ? (n/d*100).toFixed(1)+"%" : "N/A";
const csvCell = (v:string|number|null) => '"' + String(v ?? "").replace(/"/g,'""') + '"';
const button = "rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800";
const ratings = ["Vote Up", "Vote Down"];
const count = new Intl.NumberFormat("en-US");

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

export function RealVoteAudit({ votes, studyId, isDemo = false }: { votes: AuditVote[]; studyId: number; isDemo?: boolean }) {
  const [tab,setTab] = useState<"charts"|"participants"|"review"|"overview">("charts");
  const [chartPage,setChartPage] = useState(0);
  const [settings, setSettings] = useState(defaultAuditSettings);
  const { seconds, burst, removeBurst, excludedVotes, excludedUsers } = settings;
  const importInput = useRef<HTMLInputElement>(null);
  const [fileBusy, setFileBusy] = useState(false);
  const [fileStatus, setFileStatus] = useState<{ message: string; error?: boolean }>();
  const [participantFilter,setParticipantFilter] = useState<"flagged"|"all">("flagged");
  const [query,setQuery] = useState("");
  const [page,setPage] = useState(0);
  const [reviewFilter,setReviewFilter] = useState<"flagged"|"all"|"excluded">("flagged");
  const [comparisonSort,setComparisonSort] = useState<{key:ComparisonSortKey; direction:"asc"|"desc"}>({key:"humor",direction:"asc"});
  const manual = useMemo(() => new Set(excludedVotes), [excludedVotes]);
  const excludedUserIds = useMemo(() => new Set(excludedUsers), [excludedUsers]);
  const timedVotes = useMemo(() => countNearbyVotes(votes), [votes]);
  const analyzed = useMemo(() => timedVotes.map(vote => {
    const reasons: string[] = [];
    if (isFast(vote, seconds)) reasons.push(`Response time ${((vote.timeMs ?? 0) / 1000).toFixed(3)} s · below ${seconds.toFixed(1)} s`);
    if (vote.nearbyVotes >= burst) reasons.push(`${vote.nearbyVotes} votes within 30 s either side · cutoff ${burst}`);
    return { ...vote, reasons };
  }), [timedVotes, seconds, burst]);
  const flagged=analyzed.filter(v=>v.reasons.length>0);
  // A participant is a review candidate when they exhibit sustained fast votes,
  // a 60-second voting burst, or nearly identical vote directions.
  // No participant is automatically excluded from the study.
  const participants=useMemo<ParticipantRisk[]>(()=>{
    const groups=new Map<string,AuditVote[]>();
    for(const vote of votes) {
      const rows=groups.get(vote.user)??[];
      rows.push(vote);
      groups.set(vote.user,rows);
    }
    return Array.from(groups,([user,rows])=>{
      const total=rows.length;
      const fast=rows.filter(v=>isFast(v, seconds)).length;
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
  },[votes,seconds,burst]);
  const flaggedParticipants=participants.filter(p=>p.reasons.length>0);
  const effectiveExcluded = useMemo(() => {
    const exclusions = new Map<number, string[]>();
    for (const vote of timedVotes) {
      const reasons = getExclusionReasons(vote, settings, manual, excludedUserIds);
      if (reasons.length) exclusions.set(vote.id, reasons);
    }
    return exclusions;
  }, [timedVotes, settings, manual, excludedUserIds]);
  const included=useMemo(()=>analyzed.filter(v=>!effectiveExcluded.has(v.id)),[analyzed,effectiveExcluded]);
  const thresholdComparison = useMemo(
    () => compareResponseThresholds(timedVotes, settings, manual, excludedUserIds),
    [timedVotes, settings, manual, excludedUserIds],
  );
  const stats=useMemo(()=>{
    const groups=new Map<string,typeof analyzed>();
    for(const vote of analyzed) {
      const rows = groups.get(vote.caption) ?? [];
      rows.push(vote);
      groups.set(vote.caption, rows);
    }
    const base=Array.from(groups,([id,rows],index)=>{
      const kept=rows.filter(v=>!effectiveExcluded.has(v.id));
      const before=100*rows.filter(isPositive).length/rows.length;
      const after=kept.length ? 100*kept.filter(isPositive).length/kept.length : null;
      return {id,label:"Humor "+(index+1),total:rows.length,kept:kept.length,flagged:rows.filter(v=>v.reasons.length).length,before,after,delta:after===null?null:after-before};
    });
    // Ranks use descending positive-vote percentage and a stable ID tie-break.
    // A humor with no retained votes has no filtered rank.
    const beforeRanks=new Map([...base].sort((a,b)=>b.before-a.before||a.id.localeCompare(b.id)).map((s,i)=>[s.id,i+1]));
    const afterRanks=new Map(base.filter(s=>s.after!==null).sort((a,b)=>(b.after??0)-(a.after??0)||a.id.localeCompare(b.id)).map((s,i)=>[s.id,i+1]));
    return base.map(s=>({
      ...s,beforeRank:beforeRanks.get(s.id)??null,afterRank:afterRanks.get(s.id)??null,
      rankChange:beforeRanks.has(s.id)&&afterRanks.has(s.id)?(beforeRanks.get(s.id)??0)-(afterRanks.get(s.id)??0):null
    })).sort((a,b)=>a.label.localeCompare(b.label,undefined,{numeric:true}));
  },[analyzed,effectiveExcluded]);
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
  const bubbleCounts = useMemo(() => {
    const counts = new Map<string, [number, number]>();
    for (const vote of included) {
      const row = counts.get(vote.caption) ?? [0, 0];
      row[isPositive(vote) ? 0 : 1]++;
      counts.set(vote.caption, row);
    }
    return stats.map(s => counts.get(s.id) ?? [0, 0]);
  }, [stats, included]);
  const maxBubble = Math.max(1,...bubbleCounts.flat());
  const chartPageSize=20;
  const chartPageCount=Math.max(1,Math.ceil(stats.length/chartPageSize));
  const currentChartPage=Math.min(chartPage,chartPageCount-1);
  const chartStart=currentChartPage*chartPageSize;
  const shownStats=stats.slice(chartStart,chartStart+chartPageSize);
  const shownBubbleCounts=shownStats.map((_,i)=>bubbleCounts[chartStart+i]??[0,0]);
  const overallBefore=percent(analyzed.filter(isPositive).length,analyzed.length);
  const overallAfter=percent(included.filter(isPositive).length,included.length);
  const exportCsv=()=>{
    const header=["caption_id","total_votes","included_votes","flagged_votes","original_positive_pct","filtered_positive_pct","difference_pp","original_rank","filtered_rank","rank_change","fast_vote_threshold_seconds","remove_high_frequency","excluded_participants","high_frequency_threshold","manual_vote_exclusions"];
    const lines=stats.map(s=>[s.id,s.total,s.kept,s.flagged,s.before.toFixed(2),s.after?.toFixed(2)??"",s.delta?.toFixed(2)??"",s.beforeRank??"",s.afterRank??"",s.rankChange??"",seconds,String(removeBurst),excludedUsers.length,burst,excludedVotes.length].map(csvCell).join(","));
    downloadFile([header.join(","),...lines].join("\r\n"), `study-${studyId}-humor-comparison.csv`, "text/csv;charset=utf-8");
  };
  async function exportSettings() {
    setFileBusy(true);
    setFileStatus(undefined);
    try {
      const snapshot = await createAuditSnapshot({ studyId, isDemo }, votes, settings);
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
      const restored = await restoreAuditSnapshot(await file.text(), { studyId, isDemo }, votes);
      setSettings(restored);
      setPage(0);
      setFileStatus({ message: "Preview settings restored." });
    } catch (error) {
      setFileStatus({ message: error instanceof Error ? error.message : "Could not restore preview settings.", error: true });
    } finally {
      setFileBusy(false);
    }
  }
  const filtered=analyzed.filter(v=>{
    if(reviewFilter==="flagged" && !v.reasons.length) return false;
    if(reviewFilter==="excluded" && !effectiveExcluded.has(v.id)) return false;
    return !query || [String(v.id),v.user,v.caption,v.value].some(s=>s.toLowerCase().includes(query.toLowerCase()));
  });
  const pageCount=Math.max(1,Math.ceil(filtered.length/20));
  const current=Math.min(page,pageCount-1);
  const visible=filtered.slice(current*20,current*20+20);
  const width=1100,left=120,right=20,top=28,bottom=38;
  const rowH=70;
  const height=top+bottom+Math.max(1,ratings.length)*rowH;
  const plotW=width-left-right;
  const colW=plotW/Math.max(1,shownStats.length);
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

      {tab==="charts" && <>
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Exclude votes faster than</h2><p className="text-sm text-slate-500">Move the slider. Preview changes instantly; participant exclusions can be controlled in Review participants.</p></div><strong className="rounded-xl bg-indigo-50 px-4 py-2 text-2xl tabular-nums text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">{seconds.toFixed(1)} s</strong></div>
          <input aria-label="Minimum response time in seconds" type="range" min="0" max="5" step="0.1" value={seconds} onChange={e=>setSettings(old=>({...old,seconds:Number(e.target.value)}))} className="mt-5 w-full cursor-pointer accent-indigo-600"/>
          <div className="mt-1 flex justify-between text-xs text-slate-500"><span>0 s (time filter off)</span><span>2.5 s</span><span>5 s</span></div>
          <label className="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={removeBurst} onChange={e=>setSettings(old=>({...old,removeBurst:e.target.checked}))} className="h-4 w-4 accent-indigo-600"/>Also exclude high-frequency votes (≥ {burst} votes by the same participant within 30 s either side)</label>
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {([["Total votes",votes.length],["Flagged participants",flaggedParticipants.length],["Excluded participants",excludedUsers.length],["Excluded votes",effectiveExcluded.size],["Original funny rate",overallBefore],["Filtered funny rate",overallAfter]] as const).map(([label,value])=><div key={label} className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p></div>)}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:p-6" aria-labelledby="threshold-comparison">
          <h2 className="text-lg font-semibold" id="threshold-comparison">Compare response-time thresholds</h2>
          <p className="mt-1 text-sm text-slate-500">Each row uses your other current exclusions. Apply a threshold to inspect its effect on individual humor ratings and rankings below.</p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[540px] text-left text-sm" aria-labelledby="threshold-comparison">
              <thead className="bg-slate-50 dark:bg-slate-800">
                <tr>{["Threshold", "Votes included", "Votes excluded", "Filtered funny rate", "Preview"].map(label=><th className="px-3 py-2 font-semibold" scope="col" key={label}>{label}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
                {thresholdComparison.map(row => (
                  <tr key={row.seconds} className={row.seconds === seconds ? "bg-indigo-50 dark:bg-indigo-950/50" : ""}>
                    <th scope="row" className="px-3 py-2 font-medium">{row.seconds.toFixed(1)} s</th>
                    <td className="px-3 py-2">{count.format(row.included)}</td>
                    <td className="px-3 py-2">{count.format(row.excluded)}</td>
                    <td className="px-3 py-2">{percent(row.positive,row.included)}</td>
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        className={button + (row.seconds === seconds ? " text-indigo-700 dark:text-indigo-300" : "")}
                        aria-label={`Apply ${row.seconds.toFixed(1)} second threshold`}
                        aria-pressed={row.seconds === seconds}
                        onClick={()=>setSettings(old=>old.seconds===row.seconds?old:{...old,seconds:row.seconds})}
                      >
                        {row.seconds === seconds ? "Active" : "Apply"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">Save or restore a preview</h2>
              <p className="mt-1 max-w-2xl text-sm text-slate-500">Export the thresholds and selected exclusions. Import the JSON file to restore those settings on the same study and vote data.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={button} disabled={fileBusy} onClick={exportSettings}>Export settings</button>
              <button type="button" className={button} disabled={fileBusy} onClick={()=>importInput.current?.click()}>Import settings</button>
              <input ref={importInput} type="file" accept=".json,application/json" hidden onChange={importSettings}/>
            </div>
          </div>
          {fileStatus && <p role={fileStatus.error?"alert":"status"} className={`mt-3 text-sm ${fileStatus.error?"text-rose-700 dark:text-rose-300":"text-emerald-700 dark:text-emerald-300"}`}>{fileStatus.message}</p>}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h2 className="text-lg font-semibold">Humor × vote: Up / Down distribution</h2><p className="mt-1 text-sm text-slate-500">A paged heatmap shows the included vote count for each humor and direction. Use the controls to view 20 humors at a time.</p></div>
            <button className={button} onClick={exportCsv} disabled={!stats.length}>Download CSV ↓</button>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
              <span className="flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-blue-600"/>Vote Up</span>
              <span className="flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-orange-500"/>Vote Down</span>
              <span>Darker cells mean more votes; each cell shows its count.</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 text-sm tabular-nums text-slate-500">Humors {stats.length ? chartStart+1 : 0}–{Math.min(chartStart+chartPageSize,stats.length)} of {stats.length}</span>
              <button className={button} onClick={()=>setChartPage(p=>Math.max(0,p-1))} disabled={currentChartPage===0} aria-label="Show previous 20 humors">Previous</button>
              <button className={button} onClick={()=>setChartPage(p=>Math.min(chartPageCount-1,p+1))} disabled={currentChartPage>=chartPageCount-1} aria-label="Show next 20 humors">Next</button>
            </div>
          </div>
          {stats.length && ratings.length ? <div className="mt-3 overflow-x-auto rounded-lg bg-slate-50 p-2 dark:bg-slate-950/40">
            <svg viewBox={`0 0 ${width} ${height}`} className="block h-auto w-full min-w-[920px]" role="img" aria-label={`Heatmap showing included Vote Up and Vote Down counts for humors ${chartStart+1} through ${Math.min(chartStart+chartPageSize,stats.length)}`}>
              {ratings.map((rating,j)=>{
                const y=top+j*rowH;
                return <g key={rating}>
                  <rect x={left} y={y+3} width={plotW} height={rowH-6} rx="8" fill={j===0?"#eff6ff":"#fff7ed"} opacity=".8"/>
                  <text x={left-14} y={y+rowH/2+5} textAnchor="end" fontSize="14" fontWeight="600" fill="currentColor">{rating}</text>
                </g>;
              })}
              {shownStats.map((s,i)=>{
                const cx=left+(i+.5)*colW;
                return <g key={s.id}>
                  <text x={cx} y={height-bottom+22} textAnchor="middle" fontSize="12" fontWeight="600" fill="currentColor">{s.label.replace("Humor ","")}</text>
                </g>;
              })}
              {shownStats.map((s,i)=>ratings.map((rating,j)=>{
                const count=shownBubbleCounts[i]?.[j]??0;
                const x=left+(i+.5)*colW-colW*.43;
                const y=top+j*rowH+8;
                const cellWidth=colW*.86;
                const color=j===0?"#2563eb":"#f97316";
                const opacity=count===0 ? 0.12 : 0.2+0.8*(count/maxBubble);
                return <g key={s.id+rating}>
                  <rect x={x} y={y} width={cellWidth} height={rowH-24} rx="6" fill={color} fillOpacity={opacity} stroke={color} strokeOpacity=".5">
                    <title>{`${s.label} · ${rating}: ${count} included votes`}</title>
                  </rect>
                  <text x={x+cellWidth/2} y={y+(rowH-24)/2+5} textAnchor="middle" fontSize="13" fontWeight="700" fill={count===0?"#475569":"white"}>{count}</text>
                </g>;
              }))}
              <text x={width/2} y={height-7} textAnchor="middle" fontSize="13" fontWeight="600" fill="currentColor">Humor number</text>
            </svg>
          </div> : <p className="py-16 text-center text-sm text-slate-500">No vote ratings available.</p>}
          <p className="mt-2 text-xs text-slate-500">Color intensity uses one shared scale across the full study. {isDemo && "Synthetic votes are grouped into Up (funny) and Down (not funny)."}</p>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:p-6">
          <div className="mb-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">At a glance</p>
            <h2 className="mt-1 text-lg font-semibold">Biggest ranking changes after filtering</h2>
            <p className="mt-1 text-sm text-slate-500">Compare each humor&apos;s original rank with its filtered rank. Up means it moved closer to #1; down means it moved lower.</p>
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
                      <div className="flex items-center justify-between gap-3 text-sm">
                        <span className="font-medium">{s.label}</span>
                        <span className="shrink-0 tabular-nums text-slate-500">#{s.beforeRank} → #{s.afterRank}</span>
                      </div>
                      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" role="img" aria-label={`${s.label} changed ${Math.abs(shift)} ranking places`}>
                        <div className={`h-full rounded-full ${group.color}`} style={{width:`${Math.max(8,Math.round(Math.abs(shift)/maxShift*100))}%`}}/>
                      </div>
                      <p className={`mt-1 text-xs font-medium ${group.tone}`}>{shift>0?`↑ Improved ${shift} places`:`↓ Fell ${Math.abs(shift)} places`}</p>
                    </li>;
                  })}
                </ol> : <p className="mt-3 rounded-md bg-slate-50 p-3 text-sm text-slate-500 dark:bg-slate-800/60">{group.empty}</p>}
              </div>;
            })}
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 p-5"><div><h2 className="text-lg font-semibold">Is each humor rated funny?</h2><p className="text-sm text-slate-500">Compare positive rates and rank movement. Click a column heading to sort; click again to reverse. “Insufficient” means no votes remain.</p></div><button className={button} onClick={exportCsv} disabled={!stats.length}>Export results</button></div>
          <div className="overflow-x-auto"><table className="w-full min-w-[850px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800"><tr>{comparisonColumns.map(({key,label})=><th className="px-3 py-3" key={key} scope="col" aria-sort={comparisonSort.key===key?(comparisonSort.direction==="asc"?"ascending":"descending"):"none"}><button type="button" className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm text-left font-semibold hover:text-indigo-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 dark:hover:text-indigo-400" onClick={()=>setComparisonSort(old=>({key,direction:old.key===key?(old.direction==="asc"?"desc":"asc"):(key==="humor"?"asc":"desc")}))}>{label}<span aria-hidden="true" className={comparisonSort.key===key?"text-indigo-600 dark:text-indigo-400":"text-slate-400"}>{comparisonSort.key===key?(comparisonSort.direction==="asc"?"↑":"↓"):"↕"}</span></button></th>)}</tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{sortedStats.map(s=><tr key={s.id}><td className="px-4 py-3 font-medium" title={s.id}>{s.label}</td><td className="px-4 py-3">{s.before.toFixed(1)}%</td><td className="px-4 py-3 font-semibold">{s.after===null?"N/A":s.after.toFixed(1)+"%"}</td><td className="px-4 py-3">{s.delta===null?"—":(s.delta>0?"+":"")+s.delta.toFixed(1)+" pp"}</td><td className="px-4 py-3">#{s.beforeRank}</td><td className="px-4 py-3">{s.afterRank===null?"N/A":"#"+s.afterRank}</td><td className="px-4 py-3 font-semibold">{s.rankChange===null?"—":s.rankChange>0?"↑ "+s.rankChange:s.rankChange<0?"↓ "+Math.abs(s.rankChange):"No change"}</td><td className="px-4 py-3">{s.kept} / {s.total}</td><td className="px-4 py-3"><span className={`rounded-md px-2 py-1 text-xs font-semibold ${s.after===null?"bg-slate-100 text-slate-600":s.after>=50?"bg-emerald-50 text-emerald-700":"bg-rose-50 text-rose-700"}`}>{s.after===null?"Insufficient":s.after>=50?"Rated funny":"Rated not funny"}</span></td></tr>)}</tbody></table>{!stats.length&&<p className="p-8 text-center text-sm text-slate-500">No humor ratings available.</p>}</div>
        </section>
      </>}

      {tab==="participants" && <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-3 p-5">
          <div><h2 className="text-lg font-semibold">Suspicious participant detection</h2>
            <p className="mt-1 max-w-3xl text-sm text-slate-500">Flag participants with at least 60% responses faster than the time threshold (minimum 5 votes), at least {burst} votes within 60 seconds, or at least 90% of votes in one direction (minimum 8 votes). These are review signals, not proof of misconduct.</p>
          </div>
          <div className="flex flex-wrap gap-2"><button className={button} disabled={!flaggedParticipants.length} onClick={()=>setSettings(old=>({...old,excludedUsers:[...new Set([...old.excludedUsers,...flaggedParticipants.map(p=>p.user)])]}))}>Exclude flagged participants</button><button className={button} disabled={!excludedUsers.length} onClick={()=>setSettings(old=>({...old,excludedUsers:[]}))}>Restore participants</button></div>
        </div>
        <div className="flex flex-wrap items-center gap-3 border-y border-slate-100 p-4 dark:border-slate-800">
          <button className={button+(participantFilter==="flagged"?" bg-indigo-50 text-indigo-700":"")} onClick={()=>setParticipantFilter("flagged")}>Flagged ({flaggedParticipants.length})</button>
          <button className={button+(participantFilter==="all"?" bg-indigo-50 text-indigo-700":"")} onClick={()=>setParticipantFilter("all")}>All participants ({participants.length})</button>
          <span className="ml-auto text-sm text-slate-500">{excludedUsers.length} participants excluded; original study records unchanged</span>
        </div>
        <div className="overflow-x-auto"><table className="w-full min-w-[920px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800"><tr>{["Participant","Votes","Fast votes","Max in 60 s","Same-direction votes","Detection reasons","Exclude participant"].map(h=><th key={h} className="px-3 py-3">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{participants.filter(p=>participantFilter==="all"||p.reasons.length).map(p=><tr key={p.user} className={excludedUserIds.has(p.user)?"bg-amber-50/60 dark:bg-amber-900/10":""}>
            <td className="px-3 py-3 font-mono text-xs" title={p.user}>{p.user.length>18?p.user.slice(0,14)+"…":p.user}</td>
            <td className="px-3 py-3">{p.total}</td><td className="px-3 py-3">{p.fast} ({(100*p.fastShare).toFixed(0)}%)</td>
            <td className="px-3 py-3">{p.maxBurst}</td><td className="px-3 py-3">{(100*p.dominantShare).toFixed(0)}%</td>
            <td className="px-3 py-3 text-amber-700 dark:text-amber-300">{p.reasons.length ? p.reasons.map(reason=><div key={reason}>{reason}</div>) : "No rule triggered"}</td>
            <td className="px-3 py-3"><label className="flex items-center gap-2"><input aria-label={"Exclude participant "+p.user} type="checkbox" checked={excludedUserIds.has(p.user)} onChange={e=>setSettings(old=>({...old,excludedUsers:e.target.checked?[...old.excludedUsers,p.user]:old.excludedUsers.filter(id=>id!==p.user)}))}/>Exclude all votes</label></td>
          </tr>)}</tbody></table></div>
        {participantFilter==="flagged"&&!flaggedParticipants.length&&<p className="p-8 text-center text-sm text-slate-500">No participants meet the current detection rules. Adjust the time or frequency thresholds in Charts or Overview.</p>}
      </section>}

      {tab==="review" && <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 p-5"><div><h2 className="text-lg font-semibold">Review individual votes</h2><p className="text-sm text-slate-500">A vote stays excluded while any listed exclusion reason applies.</p></div><button className={button} disabled={!excludedVotes.length} onClick={()=>setSettings(old=>({...old,excludedVotes:[]}))}>Reset manual exclusions</button></div>
        <div className="flex flex-wrap gap-3 border-y border-slate-100 p-4 dark:border-slate-800">
          {(["flagged","all","excluded"] as const).map(id=><button key={id} className={button+(reviewFilter===id?" bg-indigo-50 text-indigo-700":"")} onClick={()=>{setReviewFilter(id);setPage(0)}}>{id==="flagged"?"Needs review":id==="all"?"All votes":"Excluded"}</button>)}
          <input aria-label="Search votes" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}} placeholder="Search ID or rating…" className="ml-auto rounded-lg border border-slate-200 px-3 py-2 text-sm dark:bg-slate-900"/>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800"><tr>{["Vote","Participant","Caption","Rating","Response time","Flag evidence","Preview status","Manual exclusion"].map(h=><th scope="col" className="px-3 py-3" key={h}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {visible.map(v => {
                const exclusions = effectiveExcluded.get(v.id);
                return <tr key={v.id}>
                  <td className="px-3 py-3">#{v.id}</td>
                  <td className="px-3 py-3 font-mono text-xs" title={v.user}>{v.user.length>8?v.user.slice(0,8)+"…":v.user}</td>
                  <td className="px-3 py-3 font-mono text-xs" title={v.caption}>{v.caption.length>8?v.caption.slice(0,8)+"…":v.caption}</td>
                  <td className="px-3 py-3">{v.value}</td>
                  <td className="px-3 py-3">{v.timeMs===null?"N/A":(v.timeMs/1000).toFixed(3)+" s"}</td>
                  <td className="px-3 py-3 text-amber-700 dark:text-amber-300">{v.reasons.length?v.reasons.map(reason=><div key={reason}>{reason}</div>):"No rule triggered"}</td>
                  <td className="px-3 py-3">
                    <span className="font-semibold">{exclusions?"Excluded":"Included"}</span>
                    {exclusions?.map(reason=><div key={reason} className="text-slate-500 dark:text-slate-400">{reason}</div>)}
                  </td>
                  <td className="px-3 py-3"><input aria-label={`Exclude vote ${v.id}`} type="checkbox" checked={manual.has(v.id)} onChange={()=>setSettings(old=>({...old,excludedVotes:old.excludedVotes.includes(v.id)?old.excludedVotes.filter(id=>id!==v.id):[...old.excludedVotes,v.id]}))}/></td>
                </tr>;
              })}
            </tbody>
          </table>
          {!visible.length && <p className="p-6 text-center text-sm text-slate-500">No votes match this view.</p>}
        </div>
        <div className="flex items-center justify-between p-4 text-sm"><span>{filtered.length} matching votes</span><div className="flex items-center gap-3"><button className={button} disabled={current===0} onClick={()=>setPage(p=>p-1)}>Previous</button><span>{current+1} / {pageCount}</span><button className={button} disabled={current+1>=pageCount} onClick={()=>setPage(p=>p+1)}>Next</button></div></div>
      </section>}

      {tab==="overview" && <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{([["Total votes",votes.length],["Flagged votes",flagged.length],["Flagged participants",flaggedParticipants.length],["Excluded votes",effectiveExcluded.size],["Included votes",included.length]] as const).map(([label,n])=><div key={label} className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"><p className="text-sm text-slate-500">{label}</p><p className="mt-2 text-3xl font-semibold">{n}</p></div>)}<div className="col-span-full rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"><h2 className="font-semibold">Detection settings</h2><label className="mt-3 block text-sm">High-frequency threshold: {burst} votes in 60 seconds<input className="mt-2 block w-full accent-indigo-600" type="range" min="3" max="20" step="1" value={burst} onChange={e=>setSettings(old=>({...old,burst:Number(e.target.value)}))}/></label></div></section>}
      <p className="pb-5 text-xs text-slate-500">All filtering, including participant exclusions, is a temporary analysis preview. Original votes remain unchanged. Flagged patterns require researcher review.</p>
    </div>
  </main>;
}
