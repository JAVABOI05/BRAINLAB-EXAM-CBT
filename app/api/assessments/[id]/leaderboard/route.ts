import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRoleClient, getUserFromRequest } from "@/app/lib/supabaseServer";
import { getSuperAdminUserIds } from "@/app/lib/server/leaderboardExclusions";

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
      // Keep this endpoint available so candidates can still access their own
      // released results/corrections from the same page when rankings are hidden.
      return NextResponse.json({
        ok: true,
        leaderboard_enabled: false,
        assessment_title: assessment.title,
        participant_count: 0,
        entries: [],
        current_user_rank: null,
      });
    }
    const superAdminIds = await getSuperAdminUserIds();
    let attemptsQuery = supabase
      .from("learning_practice_attempts")
      .select("id,user_id,attempt_number,score,total,started_at,submitted_at,updated_at")
      .eq("assessment_id", assessmentId)
      .in("status", ["submitted", "auto_submitted", "completed"])
      .order("attempt_number", { ascending: true })
      .order("submitted_at", { ascending: true });
    if (superAdminIds.size > 0) {
      attemptsQuery = attemptsQuery.not("user_id", "in", `(${Array.from(superAdminIds).join(",")})`);
    }
    const { data: attempts, error: attemptsError } = await attemptsQuery.limit(10000);

    if (attemptsError) {
      console.error("[assessment leaderboard] Attempts query failed:", attemptsError);
      return NextResponse.json({ ok: false, error: "Could not load leaderboard results." }, { status: 500 });
    }

    // Count distinct candidates who have completed the assessment, including
    // completed submissions that cannot be ranked because their score is unavailable.
    const participantIds = new Set((attempts || []).map((attempt) => attempt.user_id).filter(Boolean));

    // Resolve participant names from Supabase Auth metadata.
    // The production database does not have a public.user_profiles table;
    // signup stores full_name and username in auth.users.raw_user_meta_data.
    // Never expose email addresses or internal account/attempt identifiers.
    const participantIdList = Array.from(participantIds);
    const displayNames = new Map<string, string>();
    const missingNameIds = new Set(participantIdList);

    // Fetch Auth users in batches. A name lookup failure must not take down
    // the scoreboard; unknown names safely fall back to "Candidate".
    for (let page = 1; missingNameIds.size > 0 && page <= 100; page += 1) {
      const { data: authData, error: authError } = await supabase.auth.admin.listUsers({
        page,
        perPage: 1000,
      });
      if (authError) {
        console.error("[assessment leaderboard] Auth name lookup failed:", authError);
        break;
      }
      for (const authUser of authData.users) {
        if (!missingNameIds.has(authUser.id)) continue;
        const metadata = authUser.user_metadata || {};
        const name = [metadata.full_name, metadata.name, metadata.username]
          .find((value) => typeof value === "string" && value.trim());
        if (typeof name === "string") {
          displayNames.set(authUser.id, name.trim().slice(0, 80));
        }
        missingNameIds.delete(authUser.id);
      }
      if (authData.users.length < 1000) break;
    }
    for (const userId of missingNameIds) displayNames.set(userId, "Candidate");

    // The scoreboard is permanently based on each candidate's first completed attempt.
    // Later attempts are intentionally excluded from rankings; corrections use the latest attempt separately.
    const firstAttemptByUser = new Map<string, {
      id: string; user_id: string; score: number; total: number;
      percentage: number; duration_seconds: number; submitted_at: string;
    }>();

    for (const attempt of attempts || []) {
      if (!attempt.user_id || firstAttemptByUser.has(attempt.user_id)) continue;
      const score = Number(attempt.score || 0);
      const total = Number(attempt.total || 0);
      if (total <= 0) continue;
      const start = new Date(attempt.started_at).getTime();
      const submittedAt = attempt.submitted_at || attempt.updated_at;
      const end = new Date(submittedAt).getTime();
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;

      firstAttemptByUser.set(attempt.user_id, {
        id: attempt.id,
        user_id: attempt.user_id,
        score,
        total,
        percentage: Math.round((score / total) * 10000) / 100,
        duration_seconds: Math.max(1, Math.round((end - start) / 1000)),
        submitted_at: submittedAt,
      });
    }

    const ranked = Array.from(firstAttemptByUser.values())
      .sort((a, b) => b.percentage - a.percentage || a.duration_seconds - b.duration_seconds)
      .map((entry, index) => ({
        rank: index + 1,
        score: entry.score,
        total_score: entry.total,
        percentage: entry.percentage,
        duration_seconds: entry.duration_seconds,
        submitted_at: entry.submitted_at,
        is_current_user: entry.user_id === user.id,
        display_name: displayNames.get(entry.user_id) || "Candidate",
      }));

    return NextResponse.json({
      ok: true,
      assessment_title: assessment.title,
      participant_count: participantIds.size,
      entries: ranked,
      current_user_rank: ranked.find((entry) => entry.is_current_user)?.rank ?? null,
    });
  } catch (error) {
    console.error("[assessment leaderboard] Unexpected error:", error);
    return NextResponse.json({ ok: false, error: "Could not load this leaderboard." }, { status: 500 });
  }
}
