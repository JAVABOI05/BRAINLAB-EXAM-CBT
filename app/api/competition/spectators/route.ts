import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServerClient, getUserFromRequest, resolveAdminRole } from "@/app/lib/supabaseServer";

export async function GET(req: NextRequest) {
  try {
    const user = await getUserFromRequest(req);
    if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    const role = await resolveAdminRole(user.id);
    if (!["super_admin", "platform_admin", "competition_admin", "competition_moderator"].includes(role || "")) {
      return NextResponse.json({ error: "Arena administrator access is required." }, { status: 403 });
    }
    const supabase = getSupabaseServerClient();

    // Fetch active matches that are in progress
    const { data: matches, error } = await supabase
      .from("competition_matches")
      .select(`
        id, match_type, status, score_a, score_b,
        participant_a_id, participant_b_id,
        duration_seconds, started_at, spectator_delay_seconds, metadata
      `)
      .eq("status", "in_progress")
      .order("started_at", { ascending: false })
      .limit(20);

    if (error) throw error;

    // Fetch spectator counts
    const matchIds = matches?.map((m) => m.id) || [];
    const countsMap: Record<string, number> = {};

    if (matchIds.length > 0) {
      const { data: sessions, error: sessionsError } = await supabase
        .from("competition_spectator_sessions")
        .select("match_id")
        .in("match_id", matchIds)
        .is("left_at", null);
      if (sessionsError) throw sessionsError;

      if (sessions) {
        sessions.forEach((s) => {
          countsMap[s.match_id] = (countsMap[s.match_id] || 0) + 1;
        });
      }
    }

    const liveMatches = (matches || []).map((m) => ({
      ...m,
      spectators_count: countsMap[m.id] || 0,
    }));

    return NextResponse.json({ matches: liveMatches });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Error listing spectator matches";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getUserFromRequest(req);
    const body = await req.json();
    const { match_id, action = "join" } = body;

    if (!match_id) {
      return NextResponse.json({ error: "Missing match_id" }, { status: 400 });
    }

    const supabase = getSupabaseServerClient();
    const { data: match, error: matchError } = await supabase
      .from("competition_matches")
      .select("id, status, competition_id")
      .eq("id", match_id)
      .maybeSingle();
    if (matchError) throw matchError;
    if (!match) return NextResponse.json({ error: "Match not found." }, { status: 404 });
    if (match.status !== "in_progress") {
      return NextResponse.json({ error: "Only live matches accept spectator sessions." }, { status: 409 });
    }

    let competition: { visibility?: string; allow_spectators?: boolean } | null = null;
    if (match.competition_id) {
      const { data, error: competitionError } = await supabase
        .from("competitions")
        .select("visibility, allow_spectators")
        .eq("id", match.competition_id)
        .maybeSingle();
      if (competitionError) throw competitionError;
      competition = data;
    }
    const role = user ? await resolveAdminRole(user.id) : null;
    const isAdmin = ["super_admin", "platform_admin", "competition_admin", "competition_moderator"].includes(role || "");
    if (!isAdmin && (!competition || competition.visibility !== "public" || competition.allow_spectators !== true)) {
      return NextResponse.json({ error: "Spectator access is not enabled for this match." }, { status: 403 });
    }

    if (action === "join") {
      if (user) {
        const { data: existing, error: existingError } = await supabase
          .from("competition_spectator_sessions")
          .select("id")
          .eq("match_id", match_id)
          .eq("user_id", user.id)
          .is("left_at", null)
          .maybeSingle();
        if (existingError) throw existingError;
        if (existing) return NextResponse.json({ ok: true, session_id: existing.id, alreadyJoined: true });
      }

      const { data: session, error } = await supabase
        .from("competition_spectator_sessions")
        .insert({ match_id, user_id: user?.id || null })
        .select("id")
        .single();
      if (error) throw error;
      return NextResponse.json({ ok: true, session_id: session.id });
    }

    if (action === "react") {
      const { session_id } = body;
      if (typeof session_id !== "string" || !session_id) {
        return NextResponse.json({ error: "A spectator session is required." }, { status: 400 });
      }
      const { data: session, error: sessionError } = await supabase
        .from("competition_spectator_sessions")
        .select("id, user_id, reactions_count, left_at")
        .eq("id", session_id)
        .eq("match_id", match_id)
        .maybeSingle();
      if (sessionError) throw sessionError;
      if (!session || session.left_at) return NextResponse.json({ error: "Spectator session is no longer active." }, { status: 404 });
      if (session.user_id && session.user_id !== user?.id) {
        return NextResponse.json({ error: "This spectator session belongs to another user." }, { status: 403 });
      }
      const { data: updated, error: updateError } = await supabase
        .from("competition_spectator_sessions")
        .update({ reactions_count: Number(session.reactions_count || 0) + 1 })
        .eq("id", session_id)
        .eq("reactions_count", Number(session.reactions_count || 0))
        .is("left_at", null)
        .select("id")
        .maybeSingle();
      if (updateError) throw updateError;
      if (!updated) return NextResponse.json({ error: "Reaction could not be recorded; please retry." }, { status: 409 });
      return NextResponse.json({ ok: true });
    }

    if (action === "leave") {
      const { session_id } = body;
      if (typeof session_id !== "string" || !session_id) {
        return NextResponse.json({ error: "A spectator session is required." }, { status: 400 });
      }
      let leaveQuery = supabase.from("competition_spectator_sessions")
        .update({ left_at: new Date().toISOString() })
        .eq("id", session_id)
        .eq("match_id", match_id)
        .is("left_at", null);
      if (user) leaveQuery = leaveQuery.eq("user_id", user.id);
      const { data: left, error: leaveError } = await leaveQuery.select("id").maybeSingle();
      if (leaveError) throw leaveError;
      if (!left) return NextResponse.json({ error: "Active spectator session not found." }, { status: 404 });
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Error with spectator action";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
