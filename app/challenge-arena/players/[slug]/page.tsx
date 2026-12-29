"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { arenaApiFetch } from "@/app/lib/arenaApiClient";

type ProfileResponse = {
  profile: { display_name: string; avatar_url: string | null; bio: string | null; slug: string; is_available: boolean };
  rating: { elo_rating: number; peak_elo: number; matches_played: number; matches_won: number; matches_drawn: number; matches_lost: number; tier: string } | null;
  gamification: { lifetime_xp: number; current_level: number; level_name: string } | null;
  is_owner: boolean;
};

export default function PublicArenaPlayerPage() {
  const params = useParams<{ slug: string }>();
  const [data, setData] = useState<ProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [connectionMessage, setConnectionMessage] = useState("");
  const [connectionBusy, setConnectionBusy] = useState(false);
  const [showChallengeForm, setShowChallengeForm] = useState(false);
  const [challengeSubject, setChallengeSubject] = useState("General");
  const [challengeCount, setChallengeCount] = useState(10);
  const [challengeDuration, setChallengeDuration] = useState(5);
  const [challengeDifficulty, setChallengeDifficulty] = useState("medium");
  const [challengeMode, setChallengeMode] = useState("ranked");
  const [challengeBusy, setChallengeBusy] = useState(false);

  useEffect(() => {
    let active = true;
    arenaApiFetch(`/api/competition/profiles/${encodeURIComponent(params.slug)}`)
      .then(async response => {
        if (!response.ok) throw new Error("Profile unavailable");
        return response.json();
      })
      .then(result => { if (active) setData(result); })
      .catch(() => { if (active) setUnavailable(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [params.slug]);

  if (loading) return <main className="min-h-screen bg-slate-50 p-8 dark:bg-[#060b18]"><div className="mx-auto max-w-xl rounded-2xl bg-white p-6 text-sm dark:bg-[#0d172e]">Loading player profile…</div></main>;
  if (unavailable || !data) return <main className="min-h-screen bg-slate-50 px-4 py-16 text-slate-900 dark:bg-[#060b18] dark:text-white"><div className="mx-auto max-w-xl rounded-3xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-[#0d172e]"><h1 className="text-2xl font-black">Profile unavailable</h1><p className="mt-2 text-sm text-slate-500">This player profile is private or does not exist.</p><Link href="/challenge-arena" className="mt-5 inline-flex rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white">Return to Arena</Link></div></main>;

  const { profile, rating, gamification } = data;
  const requestConnection = async () => {
    setConnectionBusy(true);
    setConnectionMessage("");
    try {
      const response = await arenaApiFetch("/api/competition/connections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target_slug: profile.slug }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to send connection request.");
      setConnectionMessage(result.message || "Connection request sent.");
    } catch (err) {
      setConnectionMessage(err instanceof Error ? err.message : "Unable to send connection request.");
    } finally {
      setConnectionBusy(false);
    }
  };
  const sendChallenge = async (event: React.FormEvent) => {
    event.preventDefault();
    setChallengeBusy(true);
    setConnectionMessage("");
    try {
      const response = await arenaApiFetch("/api/competition/challenges", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challenged_slug: profile.slug,
          subject: challengeSubject.trim() || "General",
          question_count: challengeCount,
          duration_minutes: challengeDuration,
          difficulty: challengeDifficulty,
          match_mode: challengeMode,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to send challenge.");
      setShowChallengeForm(false);
      setConnectionMessage("Your direct challenge has been sent.");
    } catch (err) {
      setConnectionMessage(err instanceof Error ? err.message : "Unable to send challenge.");
    } finally {
      setChallengeBusy(false);
    }
  };

  const winRate = rating && rating.matches_played ? Math.round((rating.matches_won / rating.matches_played) * 100) : 0;
  return <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-900 dark:bg-[#060b18] dark:text-slate-100 sm:px-6"><div className="mx-auto max-w-4xl space-y-6">
    <header><Link href="/challenge-arena" className="text-sm font-bold text-blue-600">← BrainLab Arena</Link></header>
    <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0d172e]">
      <div className="h-2 bg-gradient-to-r from-[#1356E8] via-[#FF5238] to-[#1356E8]" />
      <div className="flex flex-wrap items-center gap-5 p-6 sm:p-8">
        {profile.avatar_url ? <img src={profile.avatar_url} alt="" className="h-20 w-20 rounded-2xl object-cover" /> : <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-blue-100 text-3xl font-black text-blue-700 dark:bg-blue-950 dark:text-blue-300">{profile.display_name.slice(0,1).toUpperCase()}</div>}
        <div className="min-w-0 flex-1"><h1 className="text-3xl font-black">{profile.display_name}</h1><p className="mt-1 text-sm text-slate-500">BrainLab Arena competitor</p>{profile.bio && <p className="mt-3 max-w-2xl text-sm text-slate-700 dark:text-slate-300">{profile.bio}</p>}</div>
        <span className={`rounded-full px-3 py-1 text-xs font-bold ${profile.is_available ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"}`}>{profile.is_available ? "Available to compete" : "Currently unavailable"}</span>
        {!data.is_owner && <button onClick={requestConnection} disabled={connectionBusy} className="rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">{connectionBusy ? "Sending…" : "Connect"}</button>}
        {!data.is_owner && <button onClick={() => setShowChallengeForm(value => !value)} className="rounded-xl bg-[#FF5238] px-4 py-2.5 text-sm font-bold text-white">Challenge player</button>}
        {data.is_owner && <Link href="/challenge-arena/profile" className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-bold dark:border-slate-700">Edit profile</Link>}
      </div>
    </section>
    {connectionMessage && <p role="status" className="rounded-xl border border-blue-300 bg-blue-50 p-3 text-sm text-blue-800 dark:bg-blue-950/40 dark:text-blue-200">{connectionMessage}</p>}
    {showChallengeForm && <form onSubmit={sendChallenge} className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0d172e] sm:grid-cols-2">
      <div className="sm:col-span-2"><h2 className="text-lg font-black">Challenge {profile.display_name}</h2><p className="text-xs text-slate-500">A direct 1v1 challenge will be sent to this player for acceptance.</p></div>
      <label className="text-xs font-bold">Subject<input value={challengeSubject} onChange={e => setChallengeSubject(e.target.value)} maxLength={60} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-900" /></label>
      <label className="text-xs font-bold">Question count<select value={challengeCount} onChange={e => setChallengeCount(Number(e.target.value))} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-900"><option value={5}>5</option><option value={10}>10</option><option value={15}>15</option><option value={20}>20</option><option value={30}>30</option></select></label>
      <label className="text-xs font-bold">Duration<select value={challengeDuration} onChange={e => setChallengeDuration(Number(e.target.value))} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-900"><option value={2}>2 minutes</option><option value={5}>5 minutes</option><option value={10}>10 minutes</option><option value={15}>15 minutes</option><option value={20}>20 minutes</option></select></label>
      <label className="text-xs font-bold">Difficulty<select value={challengeDifficulty} onChange={e => setChallengeDifficulty(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-900"><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option><option value="mixed">Mixed</option></select></label>
      <label className="text-xs font-bold">Match type<select value={challengeMode} onChange={e => setChallengeMode(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-900"><option value="ranked">Ranked</option><option value="friendly">Friendly</option></select></label>
      <div className="sm:col-span-2 flex justify-end gap-2"><button type="button" onClick={() => setShowChallengeForm(false)} className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold dark:border-slate-700">Cancel</button><button disabled={challengeBusy} className="rounded-xl bg-[#FF5238] px-5 py-2 text-sm font-bold text-white disabled:opacity-50">{challengeBusy ? "Sending…" : "Send challenge"}</button></div>
    </form>}
    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0d172e]"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Arena rating</p><p className="mt-2 text-3xl font-black">{rating?.elo_rating ?? "—"}</p><p className="text-xs text-slate-500">{rating?.tier || "Unranked"}</p></div>
      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0d172e]"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Matches</p><p className="mt-2 text-3xl font-black">{rating?.matches_played ?? 0}</p><p className="text-xs text-slate-500">{rating?.matches_won ?? 0} wins · {rating?.matches_lost ?? 0} losses</p></div>
      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0d172e]"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Win rate</p><p className="mt-2 text-3xl font-black">{winRate}%</p><p className="text-xs text-slate-500">{rating?.matches_drawn ?? 0} draws</p></div>
      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0d172e]"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Lifetime XP</p><p className="mt-2 text-3xl font-black">{gamification?.lifetime_xp ?? 0}</p><p className="text-xs text-slate-500">{gamification?.level_name || `Level ${gamification?.current_level ?? 1}`}</p></div>
    </section>
    <p className="text-center text-xs text-slate-500">This profile shows only the competitor&apos;s chosen public display information and Arena statistics. Account email, phone number and internal user identifiers are not displayed.</p>
  </div></main>;
}
