import { NextRequest, NextResponse } from "next/server";
import { getUserFromRequest, getSupabaseServerClient } from "@/app/lib/supabaseServer";
import { buildDiagnosticQuestionSet } from "@/app/lib/diagnosticQuestionBank";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const user = await getUserFromRequest(request);
    if (!user) {
      return NextResponse.json({ ok: false, error: "authentication_required" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const subjects = body.subjects;
    if (!Array.isArray(subjects) || subjects.length !== 4 || subjects.some((value) => typeof value !== "string" || !value.trim())) {
      return NextResponse.json({ ok: false, error: "invalid_subjects" }, { status: 400 });
    }

    const selectedSubjects = subjects.map((value: string) => value.trim()) as [string, string, string, string];
    const questions = buildDiagnosticQuestionSet(selectedSubjects);
    if (questions.length !== 10) {
      return NextResponse.json({ ok: false, error: "diagnostic_question_set_unavailable" }, { status: 503 });
    }

    const supabase = getSupabaseServerClient();
    const today = new Date().toISOString().slice(0, 10);
    const { data: existing, error: existingError } = await supabase
      .from("diagnostic_attempts")
      .select("id, attempt_token, status, selected_subjects")
      .eq("user_id", user.id)
      .eq("attempt_date", today)
      .maybeSingle();

    if (existingError) {
      return NextResponse.json({ ok: false, error: "diagnostic_attempt_lookup_failed" }, { status: 503 });
    }

    if (existing?.status === "completed") {
      return NextResponse.json({
        ok: false,
        error: "already_completed_today",
        message: "You have already completed today's baseline diagnostic.",
      }, { status: 409 });
    }

    if (existing?.status === "in_progress") {
      return NextResponse.json({
        ok: true,
        attempt_id: existing.id,
        attempt_token: existing.attempt_token,
        selected_subjects: existing.selected_subjects,
        resumed: true,
      });
    }

    const answerKey = Object.fromEntries(questions.map((question) => [String(question.id), question.correct]));
    const { data: created, error: createError } = await supabase
      .from("diagnostic_attempts")
      .insert({
        user_id: user.id,
        selected_subjects: selectedSubjects,
        answer_key: answerKey,
        total: questions.length,
      })
      .select("id, attempt_token")
      .single();

    if (createError || !created) {
      // A concurrent tab may have created today's unique attempt first.
      const { data: raced } = await supabase
        .from("diagnostic_attempts")
        .select("id, attempt_token, status, selected_subjects")
        .eq("user_id", user.id)
        .eq("attempt_date", today)
        .maybeSingle();

      if (raced?.status === "in_progress") {
        return NextResponse.json({
          ok: true,
          attempt_id: raced.id,
          attempt_token: raced.attempt_token,
          selected_subjects: raced.selected_subjects,
          resumed: true,
        });
      }
      return NextResponse.json({ ok: false, error: "diagnostic_attempt_create_failed" }, { status: 503 });
    }

    return NextResponse.json({
      ok: true,
      attempt_id: created.id,
      attempt_token: created.attempt_token,
      selected_subjects: selectedSubjects,
      resumed: false,
    });
  } catch (error) {
    console.error("[diagnostic/start] Failed to create attempt:", error);
    return NextResponse.json({ ok: false, error: "server_error" }, { status: 500 });
  }
}
