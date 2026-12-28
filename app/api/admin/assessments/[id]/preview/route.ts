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
        .select("id, subject, question, option_a, option_b, option_c, option_d, question_image_url, question_image_alt")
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
    } else if (assessment.question_source === "custom_builder" || assessment.question_source === "csv_import") {
      const customQuestions = Array.isArray(assessment.custom_questions) ? assessment.custom_questions : [];
      questions = customQuestions
        .slice(0, Math.min(20, Math.max(1, Number(assessment.question_count) || 5)))
        .map((item: Record<string, unknown>, index: number) => {
          const options = item.options && typeof item.options === "object" ? item.options as Record<string, unknown> : {};
          return {
            id: String(item.id || `custom-${index + 1}`),
            subject: String(item.subject || assessment.title),
            question: String(item.prompt || item.question || ""),
            question_image_url: typeof item.image_url === "string" ? item.image_url : (typeof item.question_image_url === "string" ? item.question_image_url : null),
            question_image_alt: typeof item.image_alt === "string" ? item.image_alt : (typeof item.question_image_alt === "string" ? item.question_image_alt : null),
            option_a: String(options.A || item.option_a || ""),
            option_b: String(options.B || item.option_b || ""),
            option_c: String(options.C || item.option_c || ""),
            option_d: String(options.D || item.option_d || ""),
          };
        })
        .filter((item) => item.question && item.option_a && item.option_b && item.option_c && item.option_d);
    } else {
      return NextResponse.json({ ok: false, error: "This draft uses an unsupported question source." }, { status: 422 });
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
