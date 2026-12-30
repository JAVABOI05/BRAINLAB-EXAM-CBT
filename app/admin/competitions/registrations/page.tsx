"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { arenaApiFetch } from "@/app/lib/arenaApiClient";
import { toast } from "@/app/lib/toast";
import ArenaThemeToggle from "@/app/components/arena/ArenaThemeToggle";

type PendingParticipant = {
  id: string;
  competition_id: string;
  user_id: string;
  display_name: string;
  status: string;
  joined_at: string;
  competitions?: { title?: string; code?: string } | null;
};

export default function CompetitionRegistrationsPage() {
  const [participants, setParticipants] = useState<PendingParticipant[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState("");

  const load = useCallback(async () => {
    try {
      setLoadError("");
      const response = await arenaApiFetch("/api/competition/registrations", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Unable to load pending registrations.");
      setParticipants(Array.isArray(data.participants) ? data.participants : []);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Unable to load pending registrations.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const review = async (participant: PendingParticipant, decision: "approved" | "rejected") => {
    if (decision === "rejected" && !reasons[participant.id]?.trim()) {
      toast.error("Add a short reason before declining a registration.");
      return;
    }
    setBusyId(participant.id);
    try {
      const response = await arenaApiFetch("/api/competition/registrations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participant_id: participant.id,
          decision,
          reason: reasons[participant.id] || "",
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Unable to review registration.");
      toast.success(decision === "approved" ? "Registration approved." : "Registration declined.");
      setParticipants((current) => current.filter((item) => item.id !== participant.id));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to review registration.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-900 dark:bg-[#071226] dark:text-white sm:px-6 lg:px-10">
      <div className="mx-auto max-w-5xl">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link href="/admin/competitions" className="text-sm font-semibold text-blue-600 hover:underline">← Competition Arena Admin</Link>
            <h1 className="mt-2 text-2xl font-black">Registration approvals</h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Review candidates waiting for manual approval to enter a competition.</p>
          </div>
          <ArenaThemeToggle />
        </div>

        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900 sm:p-6">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold">Pending registrations</h2>
            <button type="button" onClick={() => void load()} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-800">Refresh</button>
          </div>

          {loading ? <p className="py-10 text-center text-sm text-slate-500">Loading registrations…</p> : null}
          {!loading && loadError ? <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-200">{loadError}</p> : null}
          {!loading && !loadError && participants.length === 0 ? <p className="py-10 text-center text-sm text-slate-500">There are no registrations waiting for approval.</p> : null}

          <div className="space-y-4">
            {participants.map((participant) => (
              <article key={participant.id} className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-bold">{participant.display_name || "Candidate"}</h3>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{participant.competitions?.title || "Competition"}</p>
                    <p className="mt-1 text-xs text-slate-500">Submitted {new Date(participant.joined_at).toLocaleString()}</p>
                  </div>
                  <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">Awaiting approval</span>
                </div>
                <label className="mt-4 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Decline reason (required when declining)
                  <textarea
                    value={reasons[participant.id] || ""}
                    onChange={(event) => setReasons((current) => ({ ...current, [participant.id]: event.target.value }))}
                    maxLength={500}
                    rows={2}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-950 dark:text-white"
                    placeholder="Explain what the candidate needs to correct…"
                  />
                </label>
                <div className="mt-3 flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    disabled={busyId === participant.id}
                    onClick={() => void review(participant, "rejected")}
                    className="rounded-lg border border-red-300 px-4 py-2 text-sm font-bold text-red-700 disabled:opacity-50 dark:border-red-800 dark:text-red-300"
                  >Decline</button>
                  <button
                    type="button"
                    disabled={busyId === participant.id}
                    onClick={() => void review(participant, "approved")}
                    className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                  >{busyId === participant.id ? "Saving…" : "Approve registration"}</button>
                </div>
              </article>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
