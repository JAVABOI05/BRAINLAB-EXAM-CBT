import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServerClient, getUserFromRequest, resolveAdminRole } from "@/app/lib/supabaseServer";

export const dynamic = "force-dynamic";

const ALLOWED_KEYS = new Set(["access_code_required", "premium_mock_only"]);

export async function POST(request: NextRequest) {
  try {
    const authorization = request.headers.get("authorization") || "";
    const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
    const user = await getUserFromRequest(request);

    if (!user || !token) {
      return NextResponse.json({ ok: false, error: "unauthorized", message: "Your administrator session has expired. Please sign in again." }, { status: 401 });
    }

    const role = await resolveAdminRole(user.id, token, user.email || undefined);
    if (!role) {
      return NextResponse.json({ ok: false, error: "forbidden", message: "Administrator access is required." }, { status: 403 });
    }

    // Evaluate the same database permission used by the exam_config RLS policies.
    const permissionClient = getSupabaseServerClient(token);
    const { data: allowed, error: permissionError } = await permissionClient.rpc("admin_has_permission", {
      permission_key: "cbt.config.manage",
    });
    if (permissionError || allowed !== true) {
      return NextResponse.json({ ok: false, error: "forbidden", message: "Your administrator role cannot manage exam access settings." }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const key = typeof body?.key === "string" ? body.key : "";
    const value = body?.value;

    if (!ALLOWED_KEYS.has(key) || typeof value !== "boolean") {
      return NextResponse.json({ ok: false, error: "invalid_setting", message: "Only supported boolean exam access settings can be changed." }, { status: 400 });
    }

    // Use the same verified administrator JWT that passed the permission
    // check. The exam_config RLS policies explicitly allow authenticated
    // administrators with cbt.config.manage to insert/update these rows.
    // This avoids relying on a service-role environment variable that may
    // fall back to the anon key in getSupabaseServerClient().
    const { error: saveError } = await permissionClient
      .from("exam_config")
      .upsert(
        { config_key: key, config_value: value, updated_at: new Date().toISOString() },
        { onConflict: "config_key" }
      );

    if (saveError) {
      console.error("[admin/exam-access-policy] Save failed:", saveError.message);
      return NextResponse.json({ ok: false, error: "save_failed", message: "Could not save this exam access setting. Please try again." }, { status: 500 });
    }

    // Read the value back from Postgres before reporting success. This prevents
    // the admin UI from treating an unpersisted setting as saved.
    const { data: savedRow, error: verifyError } = await permissionClient
      .from("exam_config")
      .select("config_key, config_value, updated_at")
      .eq("config_key", key)
      .maybeSingle();

    if (verifyError || !savedRow || savedRow.config_value !== value) {
      console.error("[admin/exam-access-policy] Read-after-write verification failed:", verifyError?.message || "Persisted value did not match the requested value.");
      return NextResponse.json({ ok: false, error: "save_verification_failed", message: "The setting could not be verified after saving. Please refresh and try again." }, { status: 500 });
    }

    return NextResponse.json({ ok: true, key, value: savedRow.config_value, updated_at: savedRow.updated_at, persisted: true });
  } catch (error) {
    console.error("[admin/exam-access-policy] Unexpected save error:", error);
    return NextResponse.json({ ok: false, error: "save_failed", message: "Could not save this exam access setting. Please try again." }, { status: 500 });
  }
}
