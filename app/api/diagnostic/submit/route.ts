import { NextRequest, NextResponse } from "next/server";
import { getUserFromRequest, getSupabaseServerClient } from "@/app/lib/supabaseServer";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const user = await getUserFromRequest(request);
    if (!user) {
      return NextResponse.json({ ok: false, error: "authentication_required" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const attemptId = String(body.attemptId || "");
    const attemptToken = String(body.attemptToken || "");
    const answers = body.answers || {};

    if (!attemptId || !attemptToken || !answers || typeof answers !== "object" || Array.isArray(answers)) {
      return NextResponse.json({ ok: false, error: "invalid_request" }, { status: 400 });
    }

    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase.rpc("submit_diagnostic_attempt", {
      p_attempt_id: attemptId,
      p_attempt_token: attemptToken,
      p_user_id: user.id,
      p_answers: answers,
    });

    if (error || !data?.ok) {
      return NextResponse.json({
        ok: false,
        error: data?.error || "diagnostic_submission_failed",
        message: data?.message || error?.message || "The diagnostic could not be verified.",
      }, { status: error ? 503 : 409 });
    }

    return NextResponse.json(data);
  } catch (error) {
    console.error("[diagnostic/submit] Failed to submit attempt:", error);
    return NextResponse.json({ ok: false, error: "server_error" }, { status: 500 });
  }
}
