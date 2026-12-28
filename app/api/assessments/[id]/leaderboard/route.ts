import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRoleClient, getUserFromRequest } from "@/app/lib/supabaseServer";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getUserFromRequest(request);
    if (!user) {
      return NextResponse.json({ ok: false, error: "Sign in to view this leaderboard." }, { status: 401 });
    }

    const { id: assessmentId } = await params;
    if (!assessmentId) {
      return NextResponse.json({ ok: false, error: "Assessment ID is required." }, { status: 400 });
    }

    const supabase = getSupabaseServiceRoleClient();
    const { data: assessment, error: assessmentError } = await supabase
      .from("learning_assessments")
      .select("id,title,is_published,leaderboard_enabled")
      .eq("id", assessmentId)
      .maybeSingle();

    if (assessmentError || !assessment) {
      return NextResponse.json({ ok: false, error: "Assessment not found." }, { status: 404 });
    }
    if (!assessment.is_published) {
      return NextResponse.json({ ok: false, error: "This assessment is not published." }, { status: 404 });
    }
    if (assessment.leaderboard_enabled !== true) {
      return NextResponse.json({ ok: false, error: "The administrator has not enabled this assessment's leaderboard." }, { status: 403 });
    }
    const { data: priorAttempt, error: priorAttemptError } = await supabase
      .from("learning_practice_attempts")
      .select("id")
      .eq("assessment_id", assessmentId)
      .eq("user_id", user.id)
      .in("status", ["submitted", "auto_submitted", "completed"])
      .limit(1)
      .maybeSingle();

    if (priorAttemptError) {
      console.error("[assessment leaderboard] Candidate access check failed:", priorAttemptError);
      return NextResponse.json({ ok: false, error: "Could not verify your assessment participation." }, { status: 500 });
    }
    if (!priorAttempt) {
      return NextResponse.json({ ok: false, error: "Complete this assessment before viewing its leaderboard." }, { status: 403 });
    }

    const { data: attempts, error: attemptsError } = await supabase
      .from("learning_practice_attempts")
      .select("id,user_id,score,total,started_at,submitted_at,updated_at")
      .eq("assessment_id", assessmentId)
      .in("status", ["submitted", "auto_submitted", "completed"])
      .not("score", "is", null)
      .not("total", "is", null)
      .order("submitted_at", { ascending: true })
      .limit(10000);

    if (attemptsError) {
      console.error("[assessment leaderboard] Attempts query failed:", attemptsError);
      return NextResponse.json({ ok: false, error: "Could not load leaderboard results." }, { status: 500 });
    }

    // Keep each candidate's best percentage; break that candidate's own ties by time.
    const bestByUser = new Map<string, {
      id: string; user_id: string; score: number; total: number;
      percentage: number; duration_seconds: number; submitted_at: string;
    }>();

    for (const attempt of attempts || []) {
      const score = Number(attempt.score || 0);
      const total = Number(attempt.total || 0);
      if (!attempt.user_id || total <= 0) continue;
      const start = new Date(attempt.started_at).getTime();
      const submittedAt = attempt.submitted_at || attempt.updated_at;
      const end = new Date(submittedAt).getTime();
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;

      const candidate = {
        id: attempt.id,
        user_id: attempt.user_id,
        score,
        total,
        percentage: Math.round((score / total) * 10000) / 100,
        duration_seconds: Math.max(1, Math.round((end - start) / 1000)),
        submitted_at: submittedAt,
      };
      const previous = bestByUser.get(attempt.user_id);
      if (!previous || candidate.percentage > previous.percentage ||
        (candidate.percentage === previous.percentage && candidate.duration_seconds < previous.duration_seconds)) {
        bestByUser.set(attempt.user_id, candidate);
      }
    }

    const ranked = Array.from(bestByUser.values())
      .sort((a, b) => b.percentage - a.percentage || a.duration_seconds - b.duration_seconds)
      .map((entry, index) => ({
        rank: index + 1,
        score: entry.score,
        total_score: entry.total,
        percentage: entry.percentage,
        duration_seconds: entry.duration_seconds,
        submitted_at: entry.submitted_at,
        is_current_user: entry.user_id === user.id,
        // Do not expose candidate names, emails, account IDs, or attempt IDs.
        masked_handle: entry.user_id === user.id
          ? "You"
          : `Candidate #BL-${entry.id.replace(/-/g, "").slice(0, 4).toUpperCase()}`,
      }));

    return NextResponse.json({
      ok: true,
      assessment_title: assessment.title,
      entries: ranked,
      current_user_rank: ranked.find((entry) => entry.is_current_user)?.rank ?? null,
    });
  } catch (error) {
    console.error("[assessment leaderboard] Unexpected error:", error);
    return NextResponse.json({ ok: false, error: "Could not load this leaderboard." }, { status: 500 });
  }
}
