import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/app/lib/supabaseServer";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("competition_emergency_controls")
      .select("is_paused, maintenance_mode, announcement, updated_at")
      .eq("scope", "global")
      .eq("target_id", "all")
      .maybeSingle();

    if (error) throw error;

    // This endpoint intentionally exposes only the global learner-facing
    // availability notice. Scoped controls and administrator metadata remain private.
    return NextResponse.json({
      controls: {
        is_paused: data?.is_paused === true,
        maintenance_mode: data?.maintenance_mode === true,
        announcement: typeof data?.announcement === "string" ? data.announcement : "",
        updated_at: data?.updated_at || null,
      },
    }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json(
      { error: "Competition Arena availability status is temporarily unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
