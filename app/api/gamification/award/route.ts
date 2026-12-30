import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// Deprecated: accepting client-supplied user IDs, XP amounts or result claims
// is not a valid award authority. Each activity now uses its verified server flow.
export async function POST() {
  return NextResponse.json(
    {
      ok: false,
      error: "verified_award_required",
      message: "XP can only be awarded after the corresponding activity is verified by BrainLab's server.",
    },
    { status: 410 }
  );
}
