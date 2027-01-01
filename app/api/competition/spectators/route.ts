import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServerClient, getUserFromRequest, resolveAdminRole } from "@/app/lib/supabaseServer";

export async function GET(req: NextRequest) {
  try {
    const user = await getUserFromRequest(req);
    const role = user ? await resolveAdminRole(user.id) : null;
    const isAdmin = ["super_admin", "platform_admin", "competition_admin", "competition_moderator"].includes(role || "");
    const supabase = getSupabaseServerClient();

    // Fetch live matches, then enforce competition visibility before returning
    // anything to a public spectator. Administrators may inspect all live matches.
    const { data: matches, error } = await supabase
      .from("competition_matches")
      .select(`
        id, competition_id, match_type, status, score_a, score_b,
        participant_a_id, participant_b_id,
        duration_seconds, started_at, spectator_delay_seconds, metadata
      `)
      .eq("status", "in_progress")
      .order("started_at", { ascending: false })
      .limit(50);

    if (error) throw error;

    const competitionIds = Array.from(new Set((matches || []).map((match) => match.competition_id).filter(Boolean)));
    const { data: competitions, error: competitionsError } = competitionIds.length
      ? await supabase.from("competitions")
          .select("id, visibility, allow_spectators, spectator_scoreboard_visible, results_visibility")
          .in("id", competitionIds)
      : { data: [], error: null };
    if (competitionsError) throw competitionsError;
    const competitionMap = new Map((competitions || []).map((competition) => [competition.id, competition]));
    // Standalone 1v1 challenges do not belong to a competition row. They are
    // Arena broadcasts and must remain discoverable; team/official matches
    // still require an explicitly public competition spectator setting.
    const visibleMatches = isAdmin
      ? (matches || [])
      : (matches || []).filter((match) => {
          if (!match.competition_id) return match.match_type !== "team_vs_team";
          const competition = competitionMap.get(match.competition_id);
          return competition?.visibility === "public" && competition.allow_spectators === true;
        });

    // Resolve only public competition identities. Do not expose auth IDs or
    // private metadata in the spectator directory.
    const participantIds = Array.from(new Set(visibleMatches.flatMap((match) =>
      [match.participant_a_id, match.participant_b_id].filter((id): id is string => Boolean(id))
    )));
    const { data: publicProfiles, error: profilesError } = participantIds.length
      ? await supabase.from("competition_public_profiles")
          .select("user_id, display_name")
          .in("user_id", participantIds)
          .eq("visibility", "public")
      : { data: [], error: null };
    if (profilesError) throw profilesError;
    const profileNames = new Map((publicProfiles || []).map((profile) => [profile.user_id, profile.display_name]));

    // Fetch spectator counts and delayed score snapshots for standalone 1v1 broadcasts.
    const matchIds = visibleMatches.map((m) => m.id);
    const countsMap: Record<string, number> = {};
    const duelMatchIds = visibleMatches
      .filter((match) => !match.competition_id && match.match_type === "1v1" && Number(match.spectator_delay_seconds) > 0)
      .map((match) => match.id);
    const delayedAnswersByMatch = new Map<string, Array<{ user_id: string; points_awarded: number; submitted_at: string }>>();
    if (duelMatchIds.length > 0) {
      const { data: delayedAnswers, error: delayedAnswersError } = await supabase
        .from("competition_match_answers")
        .select("match_id, user_id, points_awarded, submitted_at")
        .in("match_id", duelMatchIds);
      if (delayedAnswersError) throw delayedAnswersError;
      for (const answer of delayedAnswers || []) {
        const rows = delayedAnswersByMatch.get(answer.match_id) || [];
        rows.push(answer);
        delayedAnswersByMatch.set(answer.match_id, rows);
      }
    }

    if (matchIds.length > 0) {
      const { data: sessions, error: sessionsError } = await supabase
        .from("competition_spectator_sessions")
        .select("match_id")
        .in("match_id", matchIds)
        .is("left_at", null)
        .gte("joined_at", new Date(Date.now() - 90_000).toISOString());
      if (sessionsError) throw sessionsError;

      if (sessions) {
        sessions.forEach((s) => {
          countsMap[s.match_id] = (countsMap[s.match_id] || 0) + 1;
        });
      }
    }

    const liveMatches = visibleMatches.map((match) => {
      const competition = match.competition_id ? competitionMap.get(match.competition_id) : undefined;
      const isStandaloneDuel = !match.competition_id && match.match_type !== "team_vs_team";
      const canShowScores = isAdmin || isStandaloneDuel || (
        competition?.spectator_scoreboard_visible === true &&
        competition.results_visibility === "public"
      );
      const {
        participant_a_id: _participantAId,
        participant_b_id: _participantBId,
        metadata: _privateMetadata,
        competition_id: _competitionId,
        ...safeMatch
      } = match;
      const metadata = match.metadata && typeof match.metadata === "object" ? match.metadata as Record<string, unknown> : {};
      const delaySeconds = Number(match.spectator_delay_seconds) || 0;
      const delayedCutoff = Date.now() - delaySeconds * 1000;
      const delayedAnswers = (delayedAnswersByMatch.get(match.id) || [])
        .filter((answer) => new Date(answer.submitted_at).getTime() <= delayedCutoff);
      const delayedScore = (userId: string | null) => userId
        ? delayedAnswers
            .filter((answer) => answer.user_id === userId)
            .reduce((total, answer) => total + Number(answer.points_awarded || 0), 0)
        : 0;
      return {
        ...safeMatch,
        metadata: {
          subject: typeof metadata.subject === "string" ? metadata.subject : "General",
          player_a_name: profileNames.get(match.participant_a_id) || "Private player",
          player_b_name: profileNames.get(match.participant_b_id) || "Private player",
        },
        score_a: canShowScores ? (isStandaloneDuel && delaySeconds > 0 ? delayedScore(match.participant_a_id) : match.score_a) : null,
        score_b: canShowScores ? (isStandaloneDuel && delaySeconds > 0 ? delayedScore(match.participant_b_id) : match.score_b) : null,
        spectators_count: countsMap[match.id] || 0,
      };
    });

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
      .select("id, status, competition_id, match_type")
      .eq("id", match_id)
      .maybeSingle();
    if (matchError) throw matchError;
    if (!match) return NextResponse.json({ error: "Match not found." }, { status: 404 });
    if (action !== "leave" && match.status !== "in_progress") {
      return NextResponse.json({ error: "Only matches already in progress accept spectator sessions." }, { status: 409 });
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
    const isStandaloneDuel = !match.competition_id && match.match_type !== "team_vs_team";
    if (action !== "leave" && !isAdmin && !isStandaloneDuel && (!competition || competition.visibility !== "public" || competition.allow_spectators !== true)) {
      return NextResponse.json({ error: "Spectator access is not enabled for this match." }, { status: 403 });
    }

    if (action === "heartbeat") {
      const { session_id } = body;
      if (typeof session_id !== "string" || !session_id) {
        return NextResponse.json({ error: "A spectator session is required." }, { status: 400 });
      }
      let heartbeatQuery = supabase
        .from("competition_spectator_sessions")
        .update({ joined_at: new Date().toISOString() })
        .eq("id", session_id)
        .eq("match_id", match_id)
        .is("left_at", null);
      heartbeatQuery = user ? heartbeatQuery.eq("user_id", user.id) : heartbeatQuery.is("user_id", null);
      const { data: activeSession, error: heartbeatError } = await heartbeatQuery.select("id").maybeSingle();
      if (heartbeatError) throw heartbeatError;
      if (!activeSession) return NextResponse.json({ error: "Spectator session is no longer active." }, { status: 404 });
      return NextResponse.json({ ok: true });
    }

    if (action === "join") {
      // Each browser tab gets its own session so one tab leaving cannot
      // accidentally close another tab's active spectator presence.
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
      if (session.user_id !== (user?.id || null)) {
        return NextResponse.json({ error: "This spectator session belongs to another viewer." }, { status: 403 });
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
