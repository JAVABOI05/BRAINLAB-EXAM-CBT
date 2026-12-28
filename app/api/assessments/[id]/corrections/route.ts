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
      return NextResponse.json({ ok: false, error: "Sign in to view your corrections." }, { status: 401 });
    }

    const { id: assessmentId } = await params;
    if (!assessmentId) {
      return NextResponse.json({ ok: false, error: "Assessment ID is required." }, { status: 400 });
    }

    const supabase = getSupabaseServiceRoleClient();
    const { data: assessment, error: assessmentError } = await supabase
      .from("learning_assessments")
      .select("id,title,result_release,ends_at,is_published")
      .eq("id", assessmentId)
      .maybeSingle();

    if (assessmentError || !assessment) {
      return NextResponse.json({ ok: false, error: "Assessment not found." }, { status: 404 });
    }

    const released = assessment.result_release === "after_submit" ||
      (assessment.result_release === "after_close" && Boolean(assessment.ends_at) && Date.now() >= new Date(assessment.ends_at).getTime());
    if (!released) {
      return NextResponse.json({
        ok: false,
        available: false,
        error: assessment.result_release === "admin_only"
          ? "The administrator has not released corrections for this assessment yet."
          : "Corrections will be available after the assessment closes.",
      }, { status: 403 });
    }

    const { data: attempt, error: attemptError } = await supabase
      .from("learning_practice_attempts")
      .select("id,attempt_number,status,score,total,submitted_at,updated_at,answers,question_snapshot")
      .eq("assessment_id", assessmentId)
      .eq("user_id", user.id)
      .in("status", ["submitted", "auto_submitted", "completed"])
      .order("attempt_number", { ascending: false })
      .order("submitted_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (attemptError) {
      console.error("[assessment corrections] Latest attempt query failed:", attemptError);
      return NextResponse.json({ ok: false, error: "Could not load your latest corrections." }, { status: 500 });
    }
    if (!attempt) {
      return NextResponse.json({ ok: false, available: false, error: "No completed attempt was found for your account." }, { status: 404 });
    }

    const answers = (attempt.answers && typeof attempt.answers === "object" ? attempt.answers : {}) as Record<string, string>;
    const snapshot = Array.isArray(attempt.question_snapshot) ? attempt.question_snapshot as Record<string, unknown>[] : [];
    const items = snapshot.map((item) => {
      const id = String(item.id ?? "");
      const options = (item.options && typeof item.options === "object" ? item.options : {}) as Record<string, string>;
      const correctAnswer = String(item.correct_answer ?? "");
      const userAnswer = String(answers[id] ?? "");
      return {
        id,
        subject: String(item.subject ?? assessment.title),
        type: String(item.section ?? "General"),
        text: String(item.question ?? item.prompt ?? ""),
        questionImageUrl: item.question_image_url ?? item.image_url ?? null,
        questionImageAlt: String(item.question_image_alt ?? ""),
        optionImages: {
          A: (item.option_a_image_url as string | null) ?? null,
          B: (item.option_b_image_url as string | null) ?? null,
          C: (item.option_c_image_url as string | null) ?? null,
          D: (item.option_d_image_url as string | null) ?? null,
          E: (item.option_e_image_url as string | null) ?? null,
        },
        explanationImageAlt: String(item.explanation_image_alt ?? ""),
        options: {
          A: String(options.A ?? item.option_a ?? ""),
          B: String(options.B ?? item.option_b ?? ""),
          C: String(options.C ?? item.option_c ?? ""),
          D: String(options.D ?? item.option_d ?? ""),
          E: String(options.E ?? item.option_e ?? ""),
        },
        correctAnswer,
        userAnswer,
        isCorrect: userAnswer.toUpperCase() === correctAnswer.toUpperCase(),
        explanation: String(item.explanation ?? ""),
        explanationImageUrl: item.explanation_image_url ?? null,
        explanationImageAlt: String(item.explanation_image_alt ?? ""),
        marks: Number(item.marks ?? 1),
      };
    });

    return NextResponse.json({
      ok: true,
      available: true,
      assessment_title: assessment.title,
      attempt_number: attempt.attempt_number,
      score: Number(attempt.score ?? 0),
      total: Number(attempt.total ?? 0),
      percentage: Number(attempt.total) > 0 ? Math.round((Number(attempt.score ?? 0) / Number(attempt.total)) * 10000) / 100 : 0,
      submitted_at: attempt.submitted_at ?? attempt.updated_at,
      items,
    });
  } catch (error) {
    console.error("[assessment corrections] Unexpected error:", error);
    return NextResponse.json({ ok: false, error: "Could not load your corrections." }, { status: 500 });
  }
}
