import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRoleClient, getUserFromRequest } from "@/app/lib/supabaseServer";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const user = await getUserFromRequest(request);
    if (!user) {
      return NextResponse.json({ ok: false, error: "Sign in to view assessments." }, { status: 401 });
    }

    const supabase = getSupabaseServiceRoleClient();
    const [{ data: organisations, error: organisationsError }, { data: assessments, error: assessmentsError }] =
      await Promise.all([
        supabase.from("learning_organisations").select("id").eq("status", "active"),
        supabase
          .from("learning_assessments")
          .select("id,assessment_type,title,description,organisation_id,question_count,duration_seconds,max_attempts,starts_at,ends_at,access_code_required,result_release,leaderboard_enabled,status")
          .eq("is_published", true)
          .order("starts_at", { ascending: true })
          .limit(500),
      ]);

    if (organisationsError || assessmentsError) {
      console.error("[candidate assessments] Listing query failed:", organisationsError || assessmentsError);
      return NextResponse.json({ ok: false, error: "Could not load published assessments." }, { status: 500 });
    }

    const activeOrganisationIds = new Set((organisations || []).map((organisation) => organisation.id));
    const visibleAssessments = (assessments || [])
      .filter((assessment) => !assessment.organisation_id || activeOrganisationIds.has(assessment.organisation_id))
      .map((assessment) => ({
        id: assessment.id,
        assessment_type: assessment.assessment_type,
        title: assessment.title,
        description: assessment.description,
        organisation_id: assessment.organisation_id,
        question_count: assessment.question_count,
        duration_seconds: assessment.duration_seconds,
        max_attempts: assessment.max_attempts,
        starts_at: assessment.starts_at,
        ends_at: assessment.ends_at,
        access_code_required: assessment.access_code_required,
        result_release: assessment.result_release,
        leaderboard_enabled: assessment.leaderboard_enabled,
        status: assessment.status,
      }));

    return NextResponse.json({ ok: true, assessments: visibleAssessments });
  } catch (error) {
    console.error("[candidate assessments] Unexpected error:", error);
    return NextResponse.json({ ok: false, error: "Could not load published assessments." }, { status: 500 });
  }
}
