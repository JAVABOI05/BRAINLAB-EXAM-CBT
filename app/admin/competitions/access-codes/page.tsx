"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/app/lib/supabase";

type Competition = { id: string; title: string; code: string };
type AccessCode = { id: string; label?: string | null; expires_at?: string | null; max_uses: number | null; used_count: number; is_active: boolean; created_at: string; round_id?: string | null; assigned_user_id?: string | null; assigned_participant_name?: string | null; redeemed_at?: string | null; status?: "unused" | "redeemed" | "expired" | "revoked" };
type ParticipantOption = { user_id: string; slug: string; display_name: string; avatar_url?: string | null; visibility: string };

export default function ArenaAccessCodesPage() {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [competitions, setCompetitions] = useState<Competition[]>([]);
  const [competitionId, setCompetitionId] = useState("");
  const [codes, setCodes] = useState<AccessCode[]>([]);
  const [label, setLabel] = useState("");
  const [maxUses, setMaxUses] = useState("1");
  const [singleUse, setSingleUse] = useState(true);
  const [expiresAt, setExpiresAt] = useState("");
  const [newCodes, setNewCodes] = useState<Array<{ assigned_participant_name: string; redeemable_code: string }>>([]);
  const [participants, setParticipants] = useState<ParticipantOption[]>([]);
  const [selectedParticipantIds, setSelectedParticipantIds] = useState<string[]>([]);
  const [participantSearch, setParticipantSearch] = useState("");
  const [participantBusy, setParticipantBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadCodes = useCallback(async (accessToken: string, id: string) => {
    if (!id) { setCodes([]); return; }
    const response = await fetch(`/api/competition/competitions/${id}/access-codes`, { headers: { Authorization: `Bearer ${accessToken}` } });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to load codes.");
    setCodes(data.codes || []);
  }, []);

  const loadParticipants = useCallback(async (accessToken: string, id: string, query = "") => {
    if (!id) { setParticipants([]); return; }
    setParticipantBusy(true);
    try {
      const params = new URLSearchParams({ participants: "1" });
      if (query.trim()) params.set("q", query.trim());
      const response = await fetch(`/api/competition/competitions/${id}/access-codes?${params.toString()}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load registered participants.");
      setParticipants(Array.isArray(data.participants) ? data.participants : []);
    } finally {
      setParticipantBusy(false);
    }
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      const accessToken = data.session?.access_token || "";
      if (!accessToken) { router.replace("/auth/signin?redirect=/admin/competitions/access-codes"); return; }
      setToken(accessToken);
      const response = await fetch("/api/competition/competitions", { headers: { Authorization: `Bearer ${accessToken}` } });
      const result = await response.json();
      if (!response.ok) { setError(result.error || "Unable to load competitions."); return; }
      const list = (result.competitions || []) as Competition[];
      setCompetitions(list);
      if (list[0]) {
        setCompetitionId(list[0].id);
        try {
          await loadCodes(accessToken, list[0].id);
          await loadParticipants(accessToken, list[0].id);
        } catch (err) { setError(err instanceof Error ? err.message : "Unable to load competition access data."); }
      }
    });
  }, [loadCodes, loadParticipants, router]);

  const createCode = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!competitionId) return;
    if (selectedParticipantIds.length === 0) {
      setError("Select at least one participant to generate individual codes.");
      return;
    }
    setBusy(true); setError(""); setNotice(""); setNewCodes([]);
    try {
      const response = await fetch(`/api/competition/competitions/${competitionId}/access-codes`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ label, user_ids: selectedParticipantIds, expires_at: expiresAt ? new Date(expiresAt).toISOString() : null }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to create individual access codes.");
      setNewCodes(Array.isArray(data.codes) ? data.codes : []);
      setNotice(data.warning || "Individual access codes created. Copy and distribute them securely.");
      setLabel(""); setExpiresAt(""); setSelectedParticipantIds([]);
      await loadCodes(token, competitionId);
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to create code."); }
    finally { setBusy(false); }
  };

  const deactivate = async (codeId: string) => {
    try {
      const response = await fetch(`/api/competition/competitions/${competitionId}/access-codes`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ code_id: codeId, is_active: false }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to revoke code.");
      setNotice("Access code revoked.");
      await loadCodes(token, competitionId);
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to revoke code."); }
  };

  return (
    <main className="min-h-screen bg-slate-50 dark:bg-[#060b18] text-slate-900 dark:text-slate-100 px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <header><Link href="/admin/competitions" className="text-sm font-bold text-blue-600">← Competition Admin</Link><h1 className="mt-2 text-3xl font-black">Competition Access Codes</h1><p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Create single-use or reusable codes with expiry and usage limits. Redeemable codes are displayed only once; the database stores hashes.</p></header>
        {notice && <p role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
        {error && <p role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
        {newCodes.length > 0 && <section className="rounded-2xl border border-blue-300 bg-blue-50 p-5 text-blue-950"><p className="text-xs font-black uppercase">Copy these codes now — they will not be shown again</p><div className="mt-3 space-y-2">{newCodes.map(item => <div key={item.redeemable_code} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-white/70 p-3"><div><p className="text-xs font-bold">{item.assigned_participant_name}</p><code className="text-sm font-black tracking-wider">{item.redeemable_code}</code></div><button type="button" onClick={() => navigator.clipboard.writeText(item.redeemable_code)} className="rounded-lg bg-blue-700 px-3 py-2 text-xs font-bold text-white">Copy</button></div>)}</div><button type="button" onClick={() => navigator.clipboard.writeText(newCodes.map(item => `${item.assigned_participant_name}: ${item.redeemable_code}`).join("\n"))} className="mt-3 rounded-lg bg-blue-900 px-3 py-2 text-xs font-bold text-white">Copy all codes</button></section>}
        <form onSubmit={createCode} className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d172e] p-5 sm:p-7 space-y-4">
          <h2 className="text-lg font-black">Generate individual participant codes</h2>
          <p className="text-xs text-slate-500">Each selected BrainLab account receives a unique, single-use code that only that account can redeem. This tool is available to Super Admins.</p>
          <label className="block text-sm font-bold">Competition<select required value={competitionId} onChange={async e => { setCompetitionId(e.target.value); setSelectedParticipantIds([]); try { await Promise.all([loadCodes(token, e.target.value), loadParticipants(token, e.target.value, participantSearch)]); } catch (err) { setError(err instanceof Error ? err.message : "Unable to load competition access data."); } }} className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent p-3">{competitions.map(item => <option key={item.id} value={item.id}>{item.title} ({item.code})</option>)}</select></label>
          <label className="block text-sm font-bold">Label (optional)<input value={label} onChange={e => setLabel(e.target.value)} maxLength={100} className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent p-3" placeholder="e.g. December 2026 invited cohort" /></label>
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><label className="text-sm font-bold">Eligible registered participants</label><span className="text-xs text-slate-500">{selectedParticipantIds.length} selected</span></div>
            <input type="search" value={participantSearch} onChange={e => setParticipantSearch(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void loadParticipants(token, competitionId, participantSearch); } }} placeholder="Search registered participants by name" className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent p-3 text-sm" />
            <div className="flex flex-wrap gap-2"><button type="button" onClick={() => void loadParticipants(token, competitionId, participantSearch)} disabled={participantBusy} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold disabled:opacity-50">{participantBusy ? "Loading…" : "Search / refresh"}</button><button type="button" onClick={() => setSelectedParticipantIds(current => Array.from(new Set([...current, ...participants.map(item => item.user_id)])))} disabled={participants.length === 0} className="rounded-lg border border-blue-300 px-3 py-2 text-xs font-bold text-blue-700 disabled:opacity-50">Select visible</button><button type="button" onClick={() => setSelectedParticipantIds([])} disabled={selectedParticipantIds.length === 0} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold disabled:opacity-50">Clear selection</button></div>
            <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 p-2">
              {participants.length === 0 ? <p className="p-4 text-center text-xs text-slate-500">{participantBusy ? "Loading registered accounts…" : "No matching eligible participants. Search by name or refresh the directory."}</p> : participants.map(item => <label key={item.user_id} className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-blue-500/5"><input type="checkbox" checked={selectedParticipantIds.includes(item.user_id)} onChange={e => setSelectedParticipantIds(current => e.target.checked ? [...current, item.user_id] : current.filter(id => id !== item.user_id))} /><span className="min-w-0 flex-1 truncate font-semibold">{item.display_name}</span><span className="text-[10px] uppercase text-slate-400">{item.visibility === "public" ? "Public" : "Private profile"}</span></label>)}
            </div>
          </div>
          <label className="block text-sm font-bold">Expiry (optional)<input type="datetime-local" value={expiresAt} onChange={e => setExpiresAt(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent p-3" /></label>
          <button disabled={busy || !competitionId || selectedParticipantIds.length === 0} className="rounded-xl bg-blue-600 px-5 py-3 text-sm font-black text-white disabled:opacity-50">{busy ? "Generating…" : `Generate ${selectedParticipantIds.length || ""} individual code(s)`}</button>
        </form>
        <section className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d172e] p-5 sm:p-7">
          <h2 className="text-lg font-black">Issued codes</h2>
          <p className="mt-1 text-xs text-slate-500">Individual codes are bound to the named account and can only be redeemed once. Generic codes created previously remain listed separately.</p>
          <div className="mt-4 space-y-3">
            {codes.length === 0 && <p className="rounded-xl bg-slate-100 dark:bg-slate-900 p-5 text-sm text-slate-600 dark:text-slate-300">No access codes have been generated for this competition.</p>}
            {codes.map(code => <article key={code.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-700 p-4">
              <div><p className="font-bold">{code.assigned_participant_name || code.label || "Generic code"}</p><p className="mt-1 text-xs text-slate-500">{code.assigned_user_id ? "Assigned to one BrainLab account · " : ""}{code.used_count} / {code.max_uses ?? "∞"} uses · {code.expires_at ? `Expires ${new Date(code.expires_at).toLocaleString()}` : "No expiry"}</p><p className="mt-1 text-xs text-slate-500">{new Date(code.created_at).toLocaleString()}</p></div>
              <div className="flex items-center gap-2"><span className={`rounded-full px-3 py-1 text-xs font-bold ${code.status === "redeemed" ? "bg-blue-100 text-blue-800" : code.status === "expired" ? "bg-amber-100 text-amber-800" : code.status === "revoked" ? "bg-slate-100 text-slate-600" : "bg-emerald-100 text-emerald-800"}`}>{code.status || (code.is_active ? "unused" : "revoked")}</span>{code.is_active && <button onClick={() => deactivate(code.id)} className="rounded-lg border border-rose-300 px-3 py-2 text-xs font-bold text-rose-700">Revoke</button>}</div>
            </article>)}
          </div>
        </section>
      </div>
    </main>
  );
}
