import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServerClient } from "../../../lib/supabaseServer";

export const dynamic = "force-dynamic";

async function ensureAccessCodeMarkedUsed(sessionId: string) {
  try {
    const supabase = getSupabaseServerClient();
    const { data: s } = await supabase
      .from("exam_sessions")
      .select("access_code, candidate_name, is_master_code")
      .eq("id", sessionId)
      .maybeSingle();

    if (s?.access_code && s.access_code !== "OPEN-CBT" && !s.is_master_code) {
      const cleanCode = s.access_code.trim().toUpperCase();
      await supabase
        .from("access_codes")
        .update({
          is_used: true,
          used_by: s.candidate_name || "Candidate",
          exam_session_id: sessionId,
        })
        .eq("code", cleanCode);
    }
  } catch {
    // Non-fatal background sync
  }
}

async function recordExamSubmissionGamification(sessionId: string) {
  const supabase = getSupabaseServerClient();
  const { data: session, error: sessionError } = await supabase
    .from("exam_sessions")
    .select("user_id, status, score, total")
    .eq("id", sessionId)
    .maybeSingle();

  if (sessionError) throw new Error(`Could not verify submitted CBT session: ${sessionError.message}`);
  if (!session?.user_id) return null; // Guest and pre-binding legacy sessions do not receive account XP.
  if (session.status !== "submitted" && session.status !== "expired") {
    throw new Error("CBT session has not reached a verified submitted state.");
  }

  const score = Number(session.score) || 0;
  const total = Number(session.total) || 0;
  if (total <= 0 || score < 0 || score > total) {
    throw new Error("The stored CBT result is not valid for XP awarding.");
  }

  const percentage = Math.min(100, Math.max(0, Math.round((score / total) * 100)));
  const earnedXp = Math.round(50 + percentage * 0.75);
  const { data: award, error: awardError } = await supabase.rpc("award_user_xp", {
    p_user_id: session.user_id,
    p_amount: earnedXp,
    p_activity_type: "exam_complete",
    p_idempotency_key: `xp_${session.user_id}_exam_complete_${sessionId}`,
    p_description: `CBT Mock Exam - Score ${score}/${total} (${percentage}%)`,
    p_metadata: { session_id: sessionId, score, total, percentage },
  });

  if (awardError || !award?.ok) {
    throw new Error(awardError?.message || award?.error || "Could not confirm the CBT XP award.");
  }

  return {
    ...award,
    xp_earned: award.idempotent_skip ? Number(award.existing_awarded_xp) || 0 : Number(award.awarded_xp) || 0,
  };
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const sessionId = body.sessionId || body.p_session;
    const token = body.token || body.p_token;
    const answers = body.answers || body.p_answers || {};
    const auto = Boolean(body.auto || body.autoSubmitted || body.p_auto);
    const flagged = body.flagged || body.p_flagged || {};

    if (!sessionId || !token) {
      return NextResponse.json(
        { ok: false, error: "invalid_request", message: "Missing session ID or token." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseServerClient();

    // 1. Invoke the submit_exam RPC via high-speed server connection
    const { data: rpcData, error: rpcError } = await supabase.rpc("submit_exam", {
      p_session: sessionId,
      p_token: token,
      p_answers: answers,
      p_auto: auto,
      p_flagged: flagged,
    });

    if (!rpcError && rpcData && typeof rpcData === "object" && (rpcData as { ok?: boolean }).ok !== false) {
      void ensureAccessCodeMarkedUsed(sessionId);
      const xpAward = await recordExamSubmissionGamification(sessionId);
      return NextResponse.json({
        ...(rpcData as Record<string, unknown>),
        xp_awarded: Number(xpAward?.xp_earned) || 0,
      });
    }

    // 2. Resiliency recovery: If the exam was already submitted (e.g. from a prior auto-save or double click)
    // look up the existing result directly to prevent candidate lockout.
    const { data: existingResult } = await supabase
      .from("results")
      .select("id, score, total, subject_scores, created_at")
      .eq("session_id", sessionId)
      .maybeSingle();

    if (existingResult) {
      void ensureAccessCodeMarkedUsed(sessionId);
      const xpAward = await recordExamSubmissionGamification(sessionId);
      return NextResponse.json({
        ok: true,
        finished: true,
        status: "submitted",
        xp_awarded: Number(xpAward?.xp_earned) || 0,
        result_id: existingResult.id,
        score: existingResult.score,
        total: existingResult.total,
        subject_scores: existingResult.subject_scores || {},
        show_results: true,
      });
    }

    // Check if session exists and is marked as finished/submitted
    const { data: sessionRow } = await supabase
      .from("exam_sessions")
      .select("id, status, score, total")
      .eq("id", sessionId)
      .maybeSingle();

    if (sessionRow && (sessionRow.status === "submitted" || sessionRow.status === "expired")) {
      void ensureAccessCodeMarkedUsed(sessionId);
      const xpAward = await recordExamSubmissionGamification(sessionId);
      return NextResponse.json({
        ok: true,
        finished: true,
        status: sessionRow.status,
        xp_awarded: Number(xpAward?.xp_earned) || 0,
        result_id: sessionRow.id,
        score: sessionRow.score || 0,
        total: sessionRow.total || 400,
        subject_scores: {},
        show_results: true,
      });
    }

    const errorMessage = rpcError?.message || (rpcData as { message?: string })?.message || "Could not complete examination submission.";
    return NextResponse.json(
      { ok: false, error: "submit_failed", message: errorMessage },
      { status: 500 }
    );
  } catch (err) {
    console.error("[api/exam/submit] Unexpected error:", err);
    return NextResponse.json(
      {
        ok: false,
        error: "server_error",
        message: err instanceof Error ? err.message : "Exam submission failed.",
      },
      { status: 500 }
    );
  }
}
