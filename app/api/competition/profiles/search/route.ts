import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServerClient, getUserFromRequest } from "@/app/lib/supabaseServer";

export async function GET(req: NextRequest) {
  try {
    const user = await getUserFromRequest(req);
    if (!user) return NextResponse.json({ error: "Sign in to browse BrainLab members." }, { status: 401 });

    const query = (req.nextUrl.searchParams.get("q") || "").trim();
    if (query.length > 60) return NextResponse.json({ error: "Search is too long." }, { status: 400 });

    const supabase = getSupabaseServerClient();
    let profileQuery = supabase
      .from("competition_public_profiles")
      .select("display_name, slug, avatar_url")
      .eq("is_available", true)
      .neq("user_id", user.id)
      .order("display_name", { ascending: true })
      .limit(100);

    // An empty query returns the first page of registered BrainLab members;
    // a supplied query searches private and public profiles by display name.
    if (query) profileQuery = profileQuery.ilike("display_name", `%${query}%`);

    const { data, error } = await profileQuery;
    if (error) throw error;
    return NextResponse.json({
      players: data || [],
      has_more: (data || []).length === 100,
    }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to load BrainLab members." }, { status: 500 });
  }
}
