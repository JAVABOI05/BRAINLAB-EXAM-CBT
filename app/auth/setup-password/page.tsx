"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { sanitizeRedirectUrl } from "../../lib/authRedirect";
import PasswordStrengthMeter from "@/app/components/ui/PasswordStrengthMeter";
import { evaluatePasswordStrength } from "../../lib/passwordStrength";

export default function SetupPasswordPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!active) return;
      const session = data.session;
      if (sessionError || !session?.user?.email) {
        setError("Your Google sign-in session could not be verified. Please sign in again.");
        return;
      }
      setEmail(session.user.email);
      setReady(true);
    });
    return () => { active = false; };
  }, []);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    if (password !== confirm) {
      setError("Your passwords do not match.");
      return;
    }
    const strength = evaluatePasswordStrength(password, "student");
    if (!strength.isValid) {
      setError(strength.feedback || "Choose a stronger password.");
      return;
    }
    setBusy(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const target = sanitizeRedirectUrl(params.get("redirect"), "/dashboard");
    window.location.replace(target.startsWith("/admin") ? "/dashboard" : target);
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-slate-950 px-4 py-10 text-white">
      <section className="w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900 p-7 shadow-2xl">
        <div className="mb-5 text-xs font-bold uppercase tracking-widest text-sky-400">BrainLab Academy · Account setup</div>
        <h1 className="text-2xl font-black">Create your email password</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-300">
          Your Google account is ready{email ? ` for ${email}` : ""}. Add a password so you can also sign in with your email address whenever you prefer.
        </p>
        <p className="mt-3 text-xs leading-relaxed text-amber-200">
          If you already use an email password for this account, saving a new one here will replace it. You can continue with Google without changing your existing password.
        </p>
        {error && <p role="alert" className="mt-4 rounded-xl border border-rose-500/40 bg-rose-950/50 p-3 text-sm text-rose-200">{error}</p>}
        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="new-password" className="mb-1.5 block text-xs font-bold text-slate-300">Create password</label>
            <div className="relative">
              <input id="new-password" type={showPassword ? "text" : "password"} autoComplete="new-password" required minLength={8} disabled={!ready || busy} value={password} onChange={e => setPassword(e.target.value)} placeholder="At least 8 characters" className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-3 pr-12 text-sm outline-none focus:border-blue-500" />
              <button type="button" onClick={() => setShowPassword(v => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">{showPassword ? "Hide" : "Show"}</button>
            </div>
            <PasswordStrengthMeter password={password} role="student" />
          </div>
          <div>
            <label htmlFor="confirm-password" className="mb-1.5 block text-xs font-bold text-slate-300">Confirm password</label>
            <input id="confirm-password" type="password" autoComplete="new-password" required minLength={8} disabled={!ready || busy} value={confirm} onChange={e => setConfirm(e.target.value)} placeholder="Enter it again" className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-3 text-sm outline-none focus:border-blue-500" />
          </div>
          <button type="submit" disabled={!ready || busy || password.length < 8 || password !== confirm} className="w-full rounded-xl bg-blue-600 px-4 py-3 text-sm font-black text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50">
            {busy ? "Saving password…" : "Save password and continue"}
          </button>
        </form>
        <p className="mt-5 text-center text-xs text-slate-500">Your Google sign-in will continue to work.</p>
        <button
          type="button"
          onClick={() => {
            const params = new URLSearchParams(window.location.search);
            const target = sanitizeRedirectUrl(params.get("redirect"), "/dashboard");
            window.location.replace(target.startsWith("/admin") ? "/dashboard" : target);
          }}
          disabled={!ready || busy}
          className="mt-3 w-full rounded-xl border border-slate-700 px-4 py-3 text-xs font-bold text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
        >
          Continue with Google only
        </button>
        <div className="mt-5 text-center"><Link href="/login?mode=signin" className="text-xs font-bold text-sky-400 hover:underline">Return to sign in</Link></div>
      </section>
    </main>
  );
}
