"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/app/lib/supabase";

type PreviewQuestion = {
  id: number;
  subject: string;
  question: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  question_image_url?: string | null;
  question_image_alt?: string | null;
};

type PreviewPayload = {
  ok: boolean;
  error?: string;
  assessment?: {
    id: string;
    title: string;
    description: string | null;
    theme: "blue" | "red" | "gold";
    question_count: number;
  };
  questions?: PreviewQuestion[];
  previewOnly?: boolean;
};

const palettes = {
  blue: { accent: "#1356e8", soft: "#eff6ff", border: "#bfdbfe", label: "Blue & Ash" },
  red: { accent: "#b91c1c", soft: "#fef2f2", border: "#fecaca", label: "Red & White" },
  gold: { accent: "#a87918", soft: "#fffbeb", border: "#f3dfaa", label: "Gold & White" },
};

export default function AssessmentDraftPreviewPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const [payload, setPayload] = useState<PreviewPayload | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function loadPreview() {
      try {
        const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
        const accessToken = sessionData.session?.access_token;
        if (sessionError || !accessToken) {
          if (active) setPayload({ ok: false, error: "Your administrator session is missing or expired. Please sign in again." });
          return;
        }
        const response = await fetch(`/api/admin/assessments/${encodeURIComponent(id)}/preview`, {
          cache: "no-store",
          credentials: "same-origin",
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        const data = await response.json() as PreviewPayload;
        if (active) setPayload(data);
      } catch {
        if (active) setPayload({ ok: false, error: "Could not connect to the preview service. Refresh and try again." });
      } finally {
        if (active) setLoading(false);
      }
    }
    if (id) void loadPreview();
    return () => { active = false; };
  }, [id]);

  if (loading) {
    return <main className="min-h-screen flex items-center justify-center bg-slate-50 p-6"><p className="text-sm font-semibold text-slate-600">Preparing secure draft preview…</p></main>;
  }

  if (!payload?.ok || !payload.assessment || !payload.questions?.length) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
        <section className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-7 shadow-sm">
          <h1 className="text-xl font-black text-slate-900">Draft preview unavailable</h1>
          <p className="mt-2 text-sm text-slate-600">{payload?.error || "Administrator access could not be verified."}</p>
          <Link href="/admin/organised-assessments" className="mt-5 inline-flex rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white">Back to Organised Assessments</Link>
        </section>
      </main>
    );
  }

  const assessment = payload.assessment;
  const palette = palettes[assessment.theme];

  return (
    <main
      data-assessment-theme={assessment.theme}
      className="min-h-screen bg-slate-100 px-4 py-8 text-slate-900 sm:px-6"
      style={{ ["--preview-accent" as string]: palette.accent, ["--preview-soft" as string]: palette.soft, ["--preview-border" as string]: palette.border }}
    >
      <div className="mx-auto max-w-4xl">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <Link href="/admin/organised-assessments" className="text-sm font-bold text-slate-600 hover:text-slate-950">← Organised Assessments</Link>
          <div className="flex flex-wrap items-center gap-3">
            <Link href={`/assessments/${encodeURIComponent(id)}?preview=1`} className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-700">
              Open full candidate runner →
            </Link>
            <span className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] font-black uppercase tracking-wide text-amber-900">Administrator preview · Draft only</span>
          </div>
        </div>

        <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="p-7 sm:p-10" style={{ borderTop: `7px solid ${palette.accent}` }}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full px-3 py-1 text-[11px] font-black uppercase tracking-wide" style={{ background: palette.soft, color: palette.accent, border: `1px solid ${palette.border}` }}>{palette.label}</span>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-[11px] font-black uppercase tracking-wide text-slate-600">Visual preview</span>
            </div>
            <h1 className="mt-5 text-3xl font-black tracking-tight text-slate-950">{assessment.title}</h1>
            <p className="mt-2 text-sm leading-6 text-slate-600">{assessment.description || "Review the appearance and question layout before publishing this assessment."}</p>
            <div className="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4"><p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Questions in draft</p><p className="mt-1 text-2xl font-black">{assessment.question_count}</p></div>
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4"><p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Preview samples</p><p className="mt-1 text-2xl font-black">{payload.questions.length}</p></div>
              <div className="col-span-2 rounded-2xl border p-4 sm:col-span-1" style={{ background: palette.soft, borderColor: palette.border }}><p className="text-[10px] font-bold uppercase tracking-wide" style={{ color: palette.accent }}>Candidate theme</p><p className="mt-1 text-sm font-black" style={{ color: palette.accent }}>{palette.label}</p></div>
            </div>
          </div>
        </section>

        <div className="mt-6 space-y-4">
          {payload.questions.map((question, index) => (
            <section key={question.id} className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-black uppercase tracking-wider" style={{ color: palette.accent }}>{question.subject || "Assessment"}</span>
                <span className="text-xs font-bold text-slate-400">Question {index + 1}</span>
              </div>
              <h2 className="mt-4 text-base font-semibold leading-7 text-slate-950 sm:text-lg">{question.question}</h2>
              {question.question_image_url ? <img src={question.question_image_url} alt={question.question_image_alt || "Question illustration"} className="mt-4 max-h-[min(65vh,34rem)] w-full rounded-xl border border-slate-200 bg-slate-50 object-contain p-2" /> : null}
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                {([
                  ["A", question.option_a], ["B", question.option_b],
                  ["C", question.option_c], ["D", question.option_d],
                ] as const).map(([letter, option]) => (
                  <div key={letter} className="flex min-h-14 items-start gap-3 rounded-2xl border p-4" style={{ borderColor: palette.border, background: palette.soft }}>
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-black text-white" style={{ background: palette.accent }}>{letter}</span>
                    <span className="pt-1 text-sm font-medium text-slate-800">{option}</span>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        <p className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs leading-5 text-amber-950">
          This is a visual-only administrator preview. It does not start an attempt, save answers, reveal correct answers, change the draft, or publish it.
        </p>
      </div>
    </main>
  );
}
