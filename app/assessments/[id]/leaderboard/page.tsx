"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { supabase } from "../../../lib/supabase";

interface LeaderboardEntry {
  rank: number;
  score: number;
  total_score: number;
  percentage: number;
  duration_seconds: number;
  submitted_at: string;
  is_current_user: boolean;
  display_name: string;
}

export default function AssessmentLeaderboardPage() {
  const params = useParams();
  const assessmentId = params?.id as string;

  const [assessmentTitle, setAssessmentTitle] = useState("");
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [participantCount, setParticipantCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadLeaderboard = useCallback(async () => {
    setError("");
    setLoading(true);

    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    const accessToken = sessionData.session?.access_token;
    if (sessionError || !accessToken) {
      setError("Sign in to view this assessment leaderboard.");
      setLoading(false);
      return;
    }

    const response = await fetch(`/api/assessments/${assessmentId}/leaderboard`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) {
      setError(data.error || "Could not load this assessment leaderboard.");
      setEntries([]);
      setLoading(false);
      return;
    }

    setAssessmentTitle(data.assessment_title || "");
    setEntries((data.entries || []) as LeaderboardEntry[]);
    setParticipantCount(Number(data.participant_count) || 0);
    setLoading(false);
  }, [assessmentId]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active && assessmentId) return loadLeaderboard();
    });
    return () => {
      active = false;
    };
  }, [assessmentId, loadLeaderboard]);

  function formatDuration(sec: number) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}m ${s < 10 ? "0" : ""}${s}s`;
  }

  const podium = [
    {
      entry: entries[1],
      place: "2nd",
      medal: "🥈",
      label: "Runner-up",
      card: "border-slate-300 bg-gradient-to-b from-slate-100 via-white to-slate-50 dark:border-slate-500/50 dark:from-slate-700/70 dark:via-slate-800 dark:to-slate-900",
      accent: "text-slate-700 dark:text-slate-100",
      score: "text-slate-700 dark:text-slate-100",
      ring: "ring-slate-300/80 dark:ring-slate-400/30",
      base: "from-slate-300 to-slate-400 dark:from-slate-500 dark:to-slate-600",
    },
    {
      entry: entries[0],
      place: "1st",
      medal: "👑",
      label: "Champion",
      card: "border-amber-400 bg-gradient-to-b from-amber-100 via-amber-50 to-white dark:border-amber-300/70 dark:from-amber-400/20 dark:via-amber-950/60 dark:to-slate-900",
      accent: "text-amber-900 dark:text-amber-200",
      score: "text-amber-800 dark:text-amber-200",
      ring: "ring-amber-300/80 dark:ring-amber-300/40",
      base: "from-amber-300 to-yellow-500 dark:from-amber-300 dark:to-amber-500",
    },
    {
      entry: entries[2],
      place: "3rd",
      medal: "🥉",
      label: "Second runner-up",
      card: "border-orange-300 bg-gradient-to-b from-orange-100 via-orange-50 to-white dark:border-orange-400/50 dark:from-orange-500/15 dark:via-orange-950/40 dark:to-slate-900",
      accent: "text-orange-900 dark:text-orange-200",
      score: "text-orange-800 dark:text-orange-200",
      ring: "ring-orange-300/70 dark:ring-orange-400/30",
      base: "from-orange-300 to-amber-600 dark:from-orange-400 dark:to-orange-600",
    },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-[#070d18] dark:text-slate-100">
      <main id="main" className="mx-auto w-full max-w-5xl px-4 py-7 sm:px-6 sm:py-10">
        <div className="mb-5">
          <Link
            href="/assessments"
            className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 shadow-sm transition hover:border-blue-300 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-blue-500 dark:hover:text-blue-300"
          >
            <span aria-hidden="true">←</span> Back to assessments
          </Link>
        </div>

        <header className="relative mb-8 overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0b1536] via-[#102b5d] to-[#1356e8] px-6 py-8 text-white shadow-xl shadow-blue-950/15 sm:px-9 sm:py-10">
          <div aria-hidden="true" className="pointer-events-none absolute -right-10 -top-24 h-64 w-64 rounded-full border-[30px] border-white/5" />
          <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 right-1/4 h-56 w-56 rounded-full bg-cyan-300/10 blur-3xl" />
          <div className="relative">
            <span className="inline-flex items-center gap-2 rounded-full border border-amber-200/30 bg-amber-300/10 px-3 py-1.5 text-[10px] font-black uppercase tracking-[0.18em] text-amber-200">
              <span aria-hidden="true">🏆</span> Official standings
            </span>
            <h1 className="mt-4 max-w-3xl text-2xl font-black leading-tight tracking-tight sm:text-4xl">
              {assessmentTitle ? `${assessmentTitle} leaderboard` : "Competition leaderboard"}
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-blue-100/90 sm:text-base">
              Every mark counts. See the top performances and track your position on the scoreboard.
            </p>
            <div className="mt-6 flex flex-wrap gap-3 text-xs font-semibold text-blue-100">
              <span className="rounded-full border border-white/15 bg-white/10 px-3 py-2">
                {participantCount} {participantCount === 1 ? "participant" : "participants"}
              </span>
              <span className="rounded-full border border-white/15 bg-white/10 px-3 py-2">
                Best verified attempt
              </span>
            </div>
          </div>
        </header>

        {error && (
          <div role="alert" className="mb-6 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-800 dark:border-rose-400/30 dark:bg-rose-950/40 dark:text-rose-200">
            {error}
          </div>
        )}

        {loading ? (
          <section aria-live="polite" className="rounded-3xl border border-slate-200 bg-white px-5 py-16 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="mx-auto mb-4 h-9 w-9 animate-spin rounded-full border-4 border-blue-100 border-t-blue-600 dark:border-slate-700 dark:border-t-blue-400" />
            <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">Loading the official scoreboard…</p>
          </section>
        ) : entries.length === 0 ? (
          <section className="rounded-3xl border border-dashed border-slate-300 bg-white px-5 py-16 text-center shadow-sm dark:border-slate-700 dark:bg-slate-900/70">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-blue-50 text-3xl dark:bg-blue-400/10">🏆</div>
            <h2 className="mt-5 text-lg font-black text-slate-900 dark:text-white">The podium is waiting</h2>
            <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-500 dark:text-slate-400">
              {participantCount > 0
                ? `${participantCount} ${participantCount === 1 ? "candidate has" : "candidates have"} completed this assessment, but no submission currently has a rankable score.`
                : "No completed attempts have been recorded for this assessment yet. Complete an attempt to appear on the scoreboard."}
            </p>
          </section>
        ) : (
          <>
            {entries.length >= 3 && (
              <section aria-label="Top three candidates" className="mb-8">
                <div className="mb-5 flex items-end justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.2em] text-blue-600 dark:text-blue-400">The podium</p>
                    <h2 className="mt-1 text-xl font-black tracking-tight text-slate-900 dark:text-white sm:text-2xl">Top performers</h2>
                  </div>
                  <span className="hidden rounded-full bg-slate-100 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:bg-slate-800 dark:text-slate-400 sm:inline-flex">Top 3</span>
                </div>
                <div className="grid grid-cols-3 items-end gap-2 sm:gap-5">
                  {podium.map((item) => item.entry && (
                    <div key={item.place} className="flex min-w-0 flex-col items-stretch justify-end">
                    <article
                      className={`relative flex min-w-0 flex-col items-center rounded-2xl border p-3 text-center shadow-lg shadow-slate-900/5 ring-1 ring-inset sm:rounded-[1.75rem] sm:p-6 ${item.card} ${item.ring} ${item.place === "1st" ? "z-10 -translate-y-3 pb-5 pt-5 sm:-translate-y-4 sm:pb-8 sm:pt-8" : "pb-4 pt-5 sm:pb-6 sm:pt-7"}`}
                    >
                      {item.place === "1st" && (
                        <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-gradient-to-r from-amber-400 to-yellow-300 px-3 py-1 text-[9px] font-black uppercase tracking-widest text-amber-950 shadow-md sm:text-[10px]">
                          No. 1
                        </span>
                      )}
                      <span className={`flex h-11 w-11 items-center justify-center rounded-2xl bg-white/80 text-2xl shadow-sm ring-1 ring-black/5 dark:bg-slate-950/50 sm:h-16 sm:w-16 sm:rounded-3xl sm:text-4xl ${item.place === "1st" ? "sm:h-[4.5rem] sm:w-[4.5rem]" : ""}`} aria-hidden="true">
                        {item.medal}
                      </span>
                      <span className={`mt-3 text-[9px] font-black uppercase tracking-[0.14em] sm:text-[10px] ${item.accent}`}>{item.label}</span>
                      <span className="mt-1 w-full truncate text-xs font-black text-slate-950 dark:text-white sm:mt-2 sm:text-base" title={item.entry.display_name}>
                        {item.entry.display_name}
                      </span>
                      <span className={`mt-2 text-base font-black tabular-nums sm:text-2xl ${item.score}`}>
                        {item.entry.score}<span className="ml-1 text-[9px] font-bold opacity-70 sm:text-xs">PTS</span>
                      </span>
                      <span className="mt-1 text-[10px] font-bold text-slate-500 dark:text-slate-400 sm:text-xs">
                        {item.entry.percentage}% score
                      </span>
                      <span className="mt-3 rounded-full bg-black/5 px-2.5 py-1 font-mono text-[9px] font-bold text-slate-600 dark:bg-white/10 dark:text-slate-300 sm:text-[10px]">
                        {formatDuration(item.entry.duration_seconds)}
                      </span>
                      <div className={`mt-4 h-1.5 w-full rounded-full bg-gradient-to-r ${item.base}`} />
                    </article>
                    <div
                      aria-label={`${item.place} place podium platform`}
                      className={`relative flex items-center justify-center overflow-hidden rounded-b-xl border-x border-b shadow-lg ${item.place === "1st" ? "h-16 border-amber-500/50 bg-gradient-to-b from-amber-400 to-amber-700 text-amber-950 sm:h-24" : item.place === "2nd" ? "h-10 border-slate-400/60 bg-gradient-to-b from-slate-300 to-slate-500 text-slate-900 sm:h-14" : "h-7 border-orange-500/50 bg-gradient-to-b from-orange-400 to-orange-700 text-orange-950 sm:h-10"}`}
                    >
                      <span className="text-xs font-black tracking-widest opacity-80 sm:text-sm">{item.place.toUpperCase()}</span>
                      <span aria-hidden="true" className="absolute inset-x-2 top-1 h-px bg-white/50" />
                    </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-5 dark:border-slate-800 sm:px-7">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.18em] text-blue-600 dark:text-blue-400">Full scoreboard</p>
                  <h2 className="mt-1 text-base font-black text-slate-900 dark:text-white sm:text-lg">Rankings &amp; performance</h2>
                </div>
                <span className="rounded-full bg-slate-100 px-3 py-1.5 text-[10px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {participantCount} {participantCount === 1 ? "participant" : "participants"}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[600px] text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/80">
                    <tr className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                      <th scope="col" className="px-5 py-4 sm:px-7">Rank</th>
                      <th scope="col" className="px-4 py-4">Candidate</th>
                      <th scope="col" className="px-4 py-4">Score</th>
                      <th scope="col" className="px-4 py-4">Percentage</th>
                      <th scope="col" className="px-4 py-4">Time taken</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {entries.map((entry) => (
                      <tr
                        key={entry.rank}
                        className={entry.is_current_user
                          ? "bg-blue-50/90 dark:bg-blue-500/10"
                          : "transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"}
                      >
                        <td className="whitespace-nowrap px-5 py-4 sm:px-7">
                          <span className={`inline-flex min-w-9 items-center justify-center rounded-lg px-2 py-1.5 font-mono font-black ${entry.rank === 1 ? "bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-200" : entry.rank === 2 ? "bg-slate-200 text-slate-700 dark:bg-slate-500/20 dark:text-slate-200" : entry.rank === 3 ? "bg-orange-100 text-orange-800 dark:bg-orange-400/15 dark:text-orange-200" : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"}`}>
                            {entry.rank === 1 ? "🥇 1" : entry.rank === 2 ? "🥈 2" : entry.rank === 3 ? "🥉 3" : `#${entry.rank}`}
                          </span>
                        </td>
                        <td className="px-4 py-4">
                          <div className="flex items-center gap-2">
                            <span className={`font-bold ${entry.is_current_user ? "text-blue-800 dark:text-blue-200" : "text-slate-800 dark:text-slate-100"}`}>
                              {entry.display_name}
                            </span>
                            {entry.is_current_user && (
                              <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[9px] font-black uppercase tracking-wide text-blue-700 dark:bg-blue-400/15 dark:text-blue-200">You</span>
                            )}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-4 font-black tabular-nums text-slate-900 dark:text-slate-100">
                          {entry.score}<span className="mx-1 text-slate-400 dark:text-slate-500">/</span><span className="font-semibold text-slate-500 dark:text-slate-400">{entry.total_score}</span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-4">
                          <span className="inline-flex rounded-full bg-emerald-50 px-2.5 py-1 font-black tabular-nums text-emerald-800 dark:bg-emerald-400/10 dark:text-emerald-300">
                            {entry.percentage}%
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-4 font-mono font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                          {formatDuration(entry.duration_seconds)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="border-t border-slate-100 bg-slate-50/70 px-5 py-3 dark:border-slate-800 dark:bg-slate-950/40 sm:px-7">
                <p className="text-[10px] leading-5 text-slate-500 dark:text-slate-400">
                  Candidates are displayed using the full names provided before the assessment. Rankings use each candidate&apos;s best percentage, with faster completion breaking ties.
                </p>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
