import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/app/lib/adminAuth";
import { getSupabaseServerClient } from "@/app/lib/supabaseServer";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await getAdminSession(request);
    if (!admin) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const resolved = await params;
    const assessmentId = resolved.id;
    if (!assessmentId) {
      return NextResponse.json({ ok: false, error: "Missing assessment id" }, { status: 400 });
    }

    const supabase = getSupabaseServerClient();
    const { data: assessment, error } = await supabase
      .from("learning_assessments")
      .select("*")
      .eq("id", assessmentId)
      .maybeSingle();

    if (error || !assessment) {
      return NextResponse.json({ ok: false, error: "Assessment not found" }, { status: 404 });
    }

    // Get attempts summary
    const { data: attempts } = await supabase
      .from("learning_practice_attempts")
      .select("id, user_id, status, score, started_at, submitted_at")
      .eq("assessment_id", assessmentId)
      .order("started_at", { ascending: false })
      .limit(100);

    return NextResponse.json({
      ok: true,
      assessment,
      attempts: attempts || [],
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Internal error loading assessment" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await getAdminSession(request);
    if (!admin) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const resolved = await params;
    const assessmentId = resolved.id;
    if (!assessmentId) {
      return NextResponse.json({ ok: false, error: "Missing assessment id" }, { status: 400 });
    }

    const body = await request.json().catch(() => ({}));
    const supabase = getSupabaseServerClient();

    // Read the existing lifecycle state so every admin update also repairs
    // legacy rows where publication and status have drifted apart.
    const { data: current, error: currentError } = await supabase
      .from("learning_assessments")
      .select("id,status,is_published")
      .eq("id", assessmentId)
      .maybeSingle();

    if (currentError) {
      return NextResponse.json({ ok: false, error: currentError.message }, { status: 500 });
    }
    if (!current) {
      return NextResponse.json({ ok: false, error: "Assessment not found." }, { status: 404 });
    }

    const validStatuses = ["draft", "open", "closed"] as const;
    const requestedStatus = body.status === undefined ? undefined : String(body.status).toLowerCase();
    if (requestedStatus !== undefined && !validStatuses.includes(requestedStatus as typeof validStatuses[number])) {
      return NextResponse.json({ ok: false, error: "Invalid assessment status. Use draft, open, or closed." }, { status: 400 });
    }
    if (body.is_published !== undefined && typeof body.is_published !== "boolean") {
      return NextResponse.json({ ok: false, error: "Publication state must be a boolean." }, { status: 400 });
    }
    if (requestedStatus !== undefined && body.is_published !== undefined &&
      body.is_published !== (requestedStatus === "open")) {
      return NextResponse.json({ ok: false, error: "Assessment status and publication state conflict. An assessment is published only when its status is open." }, { status: 400 });
    }

    // Explicit status takes precedence; otherwise an explicit publication
    // toggle determines status. For ordinary edits, preserve closed records
    // and repair any inconsistent legacy publication state.
    const lifecycleStatus = requestedStatus !== undefined
      ? requestedStatus
      : body.is_published !== undefined
        ? (body.is_published ? "open" : "draft")
        : current.status === "closed"
          ? "closed"
          : current.is_published === true
            ? "open"
            : "draft";

    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
      status: lifecycleStatus,
      is_published: lifecycleStatus === "open",
    };

    if (body.title !== undefined) updates.title = String(body.title).trim();
    if (body.description !== undefined) updates.description = String(body.description).trim() || null;
    if (body.instructions !== undefined) updates.instructions = String(body.instructions).trim() || null;
    if (body.question_count !== undefined) updates.question_count = Math.max(1, parseInt(body.question_count, 10));
    if (body.duration_minutes !== undefined) {
      const mins = parseInt(body.duration_minutes, 10);
      updates.duration_seconds = mins > 0 ? mins * 60 : null;
    }
    if (body.duration_seconds !== undefined) updates.duration_seconds = body.duration_seconds;
    if (body.pass_percentage !== undefined) updates.pass_percentage = Math.min(100, Math.max(0, parseInt(body.pass_percentage, 10)));
    if (body.max_attempts !== undefined) updates.max_attempts = Math.max(1, parseInt(body.max_attempts, 10));
    if (body.shuffle_questions !== undefined) updates.shuffle_questions = Boolean(body.shuffle_questions);
    if (body.access_code_required !== undefined) updates.access_code_required = Boolean(body.access_code_required);
    if (body.result_release !== undefined) {
      const release = String(body.result_release);
      if (!["after_submit", "after_close", "admin_only"].includes(release)) {
        return NextResponse.json({ ok: false, error: "Invalid result-release setting." }, { status: 400 });
      }
      updates.result_release = release;
    }
    if (body.starts_at !== undefined) updates.starts_at = body.starts_at ? new Date(body.starts_at).toISOString() : null;
    if (body.ends_at !== undefined) updates.ends_at = body.ends_at ? new Date(body.ends_at).toISOString() : null;
    if (body.custom_questions !== undefined) updates.custom_questions = body.custom_questions;
    if (body.leaderboard_enabled !== undefined) updates.leaderboard_enabled = body.leaderboard_enabled === true;

    const { data: updated, error: updateError } = await supabase
      .from("learning_assessments")
      .update(updates)
      .eq("id", assessmentId)
      .select()
      .maybeSingle();

    if (updateError) {
      console.error("[api/admin/assessments/[id]] Update error:", updateError);
      return NextResponse.json({ ok: false, error: updateError.message }, { status: 500 });
    }

    if (!updated) {
      return NextResponse.json({ ok: false, error: "Assessment was not updated. Check administrator permissions and try again." }, { status: 403 });
    }

    try {
      await supabase.from("configuration_audit_logs").insert({
        admin_email: admin.email,
        entity_type: "learning_assessment",
        entity_id: assessmentId,
        action: "updated",
        new_value: updates,
        change_reason: `Admin updated assessment ${assessmentId}`,
      });
    } catch {}

    return NextResponse.json({
      ok: true,
      assessment: updated,
      message: "Assessment updated successfully.",
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Internal error updating assessment" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await getAdminSession(request);
    if (!admin) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const resolved = await params;
    const assessmentId = resolved.id;
    if (!assessmentId) {
      return NextResponse.json({ ok: false, error: "Missing assessment id" }, { status: 400 });
    }

    const supabase = getSupabaseServerClient();

    const { error: delError } = await supabase
      .from("learning_assessments")
      .delete()
      .eq("id", assessmentId);

    if (delError) {
      return NextResponse.json({ ok: false, error: delError.message }, { status: 500 });
    }

    try {
      await supabase.from("configuration_audit_logs").insert({
        admin_email: admin.email,
        entity_type: "learning_assessment",
        entity_id: assessmentId,
        action: "deleted",
        change_reason: `Admin deleted assessment ${assessmentId}`,
      });
    } catch {}

    return NextResponse.json({
      ok: true,
      message: "Assessment deleted successfully.",
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Internal error deleting assessment" },
      { status: 500 }
    );
  }
}
