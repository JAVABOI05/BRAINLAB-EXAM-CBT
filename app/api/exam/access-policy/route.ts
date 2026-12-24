import { NextResponse } from "next/server";
import { getSupabaseServiceRoleClient } from "@/app/lib/supabaseServer";

export const dynamic = "force-dynamic";

function parseBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true") return true;
    if (normalized === "false") return false;
  }
  return null;
}

/**
 * Public, non-sensitive CBT access policy. Never cache this response: an admin
 * change must affect the next candidate launch rather than waiting for a stale
 * browser/session cache to expire.
 */
export async function GET() {
  try {
    // This endpoint is public, so it cannot rely on authenticated-user RLS.
    // Use a strictly configured service-role client; never silently fall back
    // to anon, which would return zero rows under exam_config SELECT policies.
    const supabase = getSupabaseServiceRoleClient();
    const { data, error } = await supabase
      .from("exam_config")
      .select("config_key, config_value")
      .in("config_key", ["access_code_required", "premium_mock_only"]);

    if (error) {
      console.error("[exam/access-policy] Could not load access policy:", error.message);
      return NextResponse.json(
        { ok: false, error: "access_policy_unavailable", message: "Exam access settings are temporarily unavailable." },
        { status: 503, headers: { "Cache-Control": "no-store, max-age=0" } }
      );
    }

    const values = new Map((data || []).map((row) => [row.config_key, row.config_value]));
    const accessCodeRequired = parseBoolean(values.get("access_code_required"));
    const premiumMockOnly = parseBoolean(values.get("premium_mock_only"));

    // Missing or malformed rows must never be mistaken for valid defaults.
    if (accessCodeRequired === null || premiumMockOnly === null) {
      console.error("[exam/access-policy] Required access-policy rows are missing or malformed.");
      return NextResponse.json(
        { ok: false, error: "access_policy_incomplete", message: "Exam access settings are not configured correctly." },
        { status: 503, headers: { "Cache-Control": "no-store, max-age=0" } }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        access_code_required: accessCodeRequired,
        premium_mock_only: premiumMockOnly,
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (error) {
    console.error("[exam/access-policy] Unexpected policy error:", error);
    return NextResponse.json(
      { ok: false, error: "access_policy_unavailable", message: "Exam access settings are temporarily unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  }
}
