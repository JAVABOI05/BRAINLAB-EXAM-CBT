import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/app/lib/adminAuth";
import { getSupabaseServerClient } from "@/app/lib/supabaseServer";
import crypto from "crypto";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await getAdminSession(request);
    if (!admin) {
      return NextResponse.json({ ok: false, error: "Unauthorized: Administrator credentials required" }, { status: 401 });
    }

    const { id: assessmentId } = await params;
    if (!assessmentId) {
      return NextResponse.json({ ok: false, error: "Missing assessment id" }, { status: 400 });
    }

    const supabase = getSupabaseServerClient();

    // Verify assessment exists
    const { data: assessment, error: aErr } = await supabase
      .from("learning_assessments")
      .select("id, title, access_code_required, starts_at, ends_at, organisation_id, is_published, created_by")
      .eq("id", assessmentId)
      .maybeSingle();

    if (aErr || !assessment) {
      return NextResponse.json({ ok: false, error: "Assessment not found" }, { status: 404 });
    }

    // Call manage_assessment_code RPC or query directly
    const { data: codeRow, error: cErr } = await supabase
      .from("learning_access_codes")
      .select("id, code_hint, scope_type, max_redemptions, redemption_count, permanent, expires_at, revoked_at, created_at")
      .eq("scope_type", "assessment")
      .eq("assessment_id", assessmentId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (cErr) {
      console.error("[api/admin/assessments/[id]/code] Lookup error:", cErr);
      return NextResponse.json({ ok: false, error: "Could not load the assessment access code." }, { status: 500 });
    }
    if (!codeRow) {
      return NextResponse.json({
        ok: true,
        has_code: false,
        access_code_required: assessment.access_code_required,
        assessment_id: assessmentId,
        title: assessment.title,
      });
    }

    const isActive = !codeRow.revoked_at &&
      (codeRow.permanent || !codeRow.expires_at || new Date(codeRow.expires_at) > new Date()) &&
      codeRow.redemption_count < codeRow.max_redemptions;

    return NextResponse.json({
      ok: true,
      has_code: true,
      code_id: codeRow.id,
      code_hint: codeRow.code_hint,
      max_redemptions: codeRow.max_redemptions,
      redemption_count: codeRow.redemption_count,
      permanent: codeRow.permanent,
      expires_at: codeRow.expires_at,
      revoked_at: codeRow.revoked_at,
      is_active: isActive,
      access_code_required: assessment.access_code_required,
      assessment_id: assessmentId,
      title: assessment.title,
    });
  } catch (err) {
    console.error("[api/admin/assessments/[id]/code] GET exception:", err);
    return NextResponse.json({ ok: false, error: "Internal error loading assessment code." }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await getAdminSession(request);
    if (!admin) {
      return NextResponse.json({ ok: false, error: "Unauthorized: Administrator credentials required" }, { status: 401 });
    }

    const { id: assessmentId } = await params;
    if (!assessmentId) {
      return NextResponse.json({ ok: false, error: "Missing assessment id" }, { status: 400 });
    }

    const body = await request.json().catch(() => ({}));
    const action = String(body.action || "generate").toLowerCase(); // 'generate' | 'set'
    const customCode = body.custom_code ? String(body.custom_code).trim().toUpperCase() : null;
    const rawMaxRedemptions = body.max_redemptions === undefined || body.max_redemptions === null || body.max_redemptions === ""
      ? 500
      : Number.parseInt(String(body.max_redemptions), 10);
    if (!Number.isFinite(rawMaxRedemptions) || rawMaxRedemptions < 1) {
      return NextResponse.json({ ok: false, error: "Maximum redemptions must be a whole number of at least 1." }, { status: 400 });
    }
    const maxRedemptions = Math.min(100000, rawMaxRedemptions);
    const expiryInput = body.expires_at ? new Date(body.expires_at) : null;
    if (expiryInput && Number.isNaN(expiryInput.getTime())) {
      return NextResponse.json({ ok: false, error: "Enter a valid access-code expiry date." }, { status: 400 });
    }
    const expiresAt = expiryInput?.toISOString() ?? null;

    const supabase = getSupabaseServerClient();

    // Verify assessment exists
    const { data: assessment, error: aErr } = await supabase
      .from("learning_assessments")
      .select("id, title, question_count, ends_at, organisation_id")
      .eq("id", assessmentId)
      .maybeSingle();

    if (aErr || !assessment) {
      return NextResponse.json({ ok: false, error: "Assessment not found" }, { status: 404 });
    }

    let finalPlainCode = "";
    if (action === "set") {
      if (!customCode || customCode.length < 4 || customCode.length > 64 || !/^[A-Z0-9-]+$/.test(customCode)) {
        return NextResponse.json({ ok: false, error: "Custom code must be 4–64 characters and use only letters, numbers, and hyphens." }, { status: 400 });
      }
      finalPlainCode = customCode;
    } else {
      // Auto-generate clean, readable PIN e.g. BLT-8X4W9M
      const randomHex = crypto.randomBytes(8).toString("hex").toUpperCase();
      finalPlainCode = `BLT-${randomHex}`;
    }

    const codeHash = crypto.createHash("sha256").update(finalPlainCode).digest("hex");
    const codeHint = finalPlainCode.slice(-4);

    // Insert new code
    const expiryDate = expiresAt || assessment.ends_at || new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
    const { data: inserted, error: insErr } = await supabase
      .from("learning_access_codes")
      .insert({
        code_hash: codeHash,
        code_hint: codeHint,
        scope_type: "assessment",
        assessment_id: assessmentId,
        organisation_id: assessment.organisation_id || null,
        max_questions: assessment.question_count || 50,
        permanent: false,
        expires_at: expiryDate,
        max_redemptions: maxRedemptions,
        redemption_count: 0,
        created_by: admin.id || null,
      })
      .select("id")
      .single();

    if (insErr || !inserted) {
      console.error("[api/admin/assessments/[id]/code] Insert error:", insErr);
      return NextResponse.json({ ok: false, error: insErr?.message || "Failed to save examination code." }, { status: 500 });
    }

    // Enable code enforcement before retiring the previous code. If this fails,
    // revoke the newly inserted code and leave the previous code untouched.
    const { error: assessmentUpdateError } = await supabase
      .from("learning_assessments")
      .update({ access_code_required: true, updated_at: new Date().toISOString() })
      .eq("id", assessmentId);
    if (assessmentUpdateError) {
      await supabase.from("learning_access_codes").update({ revoked_at: new Date().toISOString() }).eq("id", inserted.id);
      console.error("[api/admin/assessments/[id]/code] Assessment update error:", assessmentUpdateError);
      return NextResponse.json({ ok: false, error: "The code was created but could not be enabled on this assessment. The new code has been disabled; please retry." }, { status: 500 });
    }

    // Retire earlier active codes only after the replacement is safely stored and enabled.
    const { error: revokeError } = await supabase
      .from("learning_access_codes")
      .update({ revoked_at: new Date().toISOString() })
      .eq("scope_type", "assessment")
      .eq("assessment_id", assessmentId)
      .neq("id", inserted.id)
      .is("revoked_at", null);
    if (revokeError) {
      console.error("[api/admin/assessments/[id]/code] Previous-code revocation error:", revokeError);
      return NextResponse.json({ ok: false, error: "The new code is active, but an older code could not be retired. Review the code list before sharing." }, { status: 500 });
    }

    // Log configuration audit
    try {
      await supabase.from("configuration_audit_logs").insert({
        admin_email: admin.email,
        entity_type: "learning_access_code",
        entity_id: inserted.id,
        action: "created",
        new_value: {
          assessment_id: assessmentId,
          code_hint: codeHint,
          max_redemptions: maxRedemptions,
          expires_at: expiryDate,
        },
        change_reason: `Admin configured examination code for "${assessment.title}"`,
      });
    } catch {}

    return NextResponse.json({
      ok: true,
      code: finalPlainCode,
      code_hint: codeHint,
      max_redemptions: maxRedemptions,
      expires_at: expiryDate,
      message: `Examination code "${finalPlainCode}" is active and ready to share!`,
    });
  } catch (err) {
    console.error("[api/admin/assessments/[id]/code] POST exception:", err);
    return NextResponse.json({ ok: false, error: "Internal error creating examination code." }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await getAdminSession(request);
    if (!admin) {
      return NextResponse.json({ ok: false, error: "Unauthorized: Administrator credentials required" }, { status: 401 });
    }

    const { id: assessmentId } = await params;
    if (!assessmentId) {
      return NextResponse.json({ ok: false, error: "Missing assessment id" }, { status: 400 });
    }

    const supabase = getSupabaseServerClient();

    // Revoke all active codes for this assessment
    const { error: revErr } = await supabase
      .from("learning_access_codes")
      .update({ revoked_at: new Date().toISOString() })
      .eq("scope_type", "assessment")
      .eq("assessment_id", assessmentId)
      .is("revoked_at", null);

    if (revErr) {
      return NextResponse.json({ ok: false, error: revErr.message }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      message: "Examination access code revoked successfully.",
    });
  } catch (err) {
    console.error("[api/admin/assessments/[id]/code] DELETE exception:", err);
    return NextResponse.json({ ok: false, error: "Internal error revoking examination code." }, { status: 500 });
  }
}
