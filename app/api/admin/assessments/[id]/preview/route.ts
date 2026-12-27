import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/app/lib/adminAuth";
import { isGovernanceAdminRole } from "@/app/lib/adminRoles";
import { getSupabaseServerClient } from "@/app/lib/supabaseServer";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext) {
  const admin = await getAdminSession(request);
  if (!admin || !isGovernanceAdminRole(admin.role)) {
    return NextResponse.json({ ok: false, error: "Administrator authentication required." }, {
      status: 401,
      headers: { "Cache-Control": "no-store" },
    });
  }

  try {
    const { id } = await context.params;
    const supabase = getSupabaseServerClient();
    const { data: assessment, error: assessmentError } = await supabase
      .from("learning_assessments")
      .select("id, title, description, assessment_type, subjects, categories, question_count, duration_seconds, max_attempts, access_code_required, result_release, theme, is_published, status, question_source, custom_questions")
      .eq("id", id)
      .eq("is_published", false)
      .eq("status", "draft")
      .maybeSingle();

    if (assessmentError) {
      console.error("[admin assessment preview] Assessment lookup failed:", assessmentError);
      return NextResponse.json({ ok: false, error: "Unable to load this draft preview." }, { status: 500 });
    }
    if (!assessment) {
      return NextResponse.json({ ok: false, error: "Draft assessment not found." }, { status: 404 });
    }

    const theme = assessment.theme === "red" || assessment.theme === "gold" ? assessment.theme : "blue";
    let questions: Array<Record<string, unknown>> = [];

    if (assessment.question_source === "legacy_questions" || assessment.question_source === "bank") {
      const subjects = Array.isArray(assessment.subjects) ? assessment.subjects.filter((s: unknown): s is string => typeof s === "string") : [];
      if (!subjects.length) {
        return NextResponse.json({ ok: false, error: "This draft has no question-bank subjects configured." }, { status: 422 });
      }

      let query = supabase
        .from("questions")
        .select("id, subject, question, option_a, option_b, option_c, option_d, question_image_url")
        .eq("is_active", true)
        .in("subject", subjects)
        .order("id", { ascending: true })
        .limit(Math.min(20, Math.max(1, Number(assessment.question_count) || 5)));

      const categories = Array.isArray(assessment.categories) ? assessment.categories.filter((c: unknown): c is string => typeof c === "string") : [];
      if (categories.length) query = query.in("category", categories);

      const { data, error } = await query;
      if (error) {
        console.error("[admin assessment preview] Question lookup failed:", error);
        return NextResponse.json({ ok: false, error: "Unable to load preview questions." }, { status: 500 });
      }
      questions = data || [];
    } else {
      return NextResponse.json({ ok: false, error: "Read-only preview currently supports question-bank drafts only." }, { status: 422 });
    }

    if (!questions.length) {
      return NextResponse.json({ ok: false, error: "No active questions match this draft's settings." }, { status: 404 });
    }

    return NextResponse.json({
      ok: true,
      assessment: {
        id: assessment.id,
        title: assessment.title,
        description: assessment.description,
        assessment_type: assessment.assessment_type,
        duration_seconds: assessment.duration_seconds,
        max_attempts: assessment.max_attempts,
        access_code_required: assessment.access_code_required,
        result_release: assessment.result_release,
        theme,
        question_count: assessment.question_count,
      },
      questions,
      previewOnly: true,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[admin assessment preview] Unexpected error:", error);
    return NextResponse.json({ ok: false, error: "Unable to prepare draft preview." }, { status: 500 });
  }
}
