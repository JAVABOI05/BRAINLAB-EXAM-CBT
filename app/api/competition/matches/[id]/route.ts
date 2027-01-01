import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServerClient, getSupabaseServiceRoleClient, getUserFromRequest, resolveAdminRole } from "@/app/lib/supabaseServer";

interface MatchParams {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, { params }: MatchParams) {
  try {
    const { id: matchId } = await params;
    const user = await getUserFromRequest(req);
    const supabase = getSupabaseServerClient();
    const searchParams = req.nextUrl.searchParams;
    const isSpectator = searchParams.get("spectator") === "true";

    // Fetch match
    const { data: initialMatch, error: matchErr } = await supabase
      .from("competition_matches")
      .select(`
        id, competition_id, round_id, match_number, match_type, status,
        participant_a_id, participant_b_id, team_a_id, team_b_id,
        score_a, score_b, winner_id, winner_team_id,
        duration_seconds, started_at, ended_at, paused_at,
        remaining_seconds_at_pause, spectator_delay_seconds,
        questions_snapshot, answer_keys_snapshot, metadata, created_at
      `)
      .eq("id", matchId)
      .single();

    let match = initialMatch;
    if (matchErr || !match) {
      return NextResponse.json({ error: "Match not found" }, { status: 404 });
    }

    // Load competition visibility/reveal policy before exposing any match payload.
    let competition: Record<string, unknown> | null = null;
    if (match.competition_id) {
      const { data: competitionRow, error: competitionError } = await supabase
        .from("competitions")
        .select("id, visibility, allow_spectators, spectator_questions_visible, spectator_scoreboard_visible, results_visibility, answer_reveal_mode, status")
        .eq("id", match.competition_id)
        .maybeSingle();
      if (competitionError) throw competitionError;
      competition = competitionRow;
    }

    // Fetch participants
    const { data: participants, error: partErr } = await supabase
      .from("competition_match_participants")
      .select("*")
      .eq("match_id", matchId);

    if (partErr) throw partErr;

    const isParticipant = Boolean(user && participants?.some((participant) => participant.user_id === user.id));
    const adminRole = user ? await resolveAdminRole(user.id) : null;
    const isAdmin = ["super_admin", "platform_admin", "competition_admin", "competition_moderator"].includes(adminRole || "");
    if (isSpectator && !["in_progress", "completed"].includes(match.status)) {
      return NextResponse.json({ error: "This match is not available for spectator viewing." }, { status: 410 });
    }
    const canViewAsSpectator = Boolean(
      isSpectator && ((competition && competition.visibility === "public" && competition.allow_spectators === true) ||
        (!match.competition_id && match.match_type !== "team_vs_team"))
    );
    if (!isParticipant && !isAdmin && !canViewAsSpectator) {
      return NextResponse.json({ error: "You are not authorised to view this match. Spectator access is not enabled for this event." }, { status: 403 });
    }

    // Recover completed individual matches whose final-answer request raced or
    // failed after the answer transaction committed. The database finalizer is
    // row-locked and idempotent, so polling can safely retry this transition.
    const totalSnapshotQuestions = Array.isArray(match.questions_snapshot) ? match.questions_snapshot.length : 0;
    if ((isParticipant || isAdmin) && match.status === "in_progress" &&
        match.match_type !== "team_vs_team" && totalSnapshotQuestions > 0 &&
        participants?.length === 2) {
      const { data: persistedAnswers, error: persistedAnswersError } = await supabase
        .from("competition_match_answers")
        .select("participant_id")
        .eq("match_id", matchId);
      if (persistedAnswersError) throw persistedAnswersError;

      const answerCounts = new Map<string, number>();
      for (const answer of persistedAnswers || []) {
        answerCounts.set(answer.participant_id, (answerCounts.get(answer.participant_id) || 0) + 1);
      }
      const everyPlayerFinished = participants.every(
        (participant) => (answerCounts.get(participant.id) || 0) === totalSnapshotQuestions
      );

      if (everyPlayerFinished) {
        await finalizeMatch(matchId, supabase);
        const { data: refreshedMatch, error: refreshError } = await supabase
          .from("competition_matches")
          .select(`
            id, competition_id, round_id, match_number, match_type, status,
            participant_a_id, participant_b_id, team_a_id, team_b_id,
            score_a, score_b, winner_id, winner_team_id,
            duration_seconds, started_at, ended_at, paused_at,
            remaining_seconds_at_pause, spectator_delay_seconds,
            questions_snapshot, answer_keys_snapshot, metadata, created_at
          `)
          .eq("id", matchId)
          .single();
        if (refreshError) throw refreshError;
        match = refreshedMatch;
      }
    }

    // Only a match participant or authorised Arena administrator may trigger
    // expiry finalization. A public/anonymous spectator GET must remain read-only.
    if ((isParticipant || isAdmin) && match.status === "in_progress" && match.started_at &&
        Date.now() >= new Date(match.started_at).getTime() + Number(match.duration_seconds) * 1000) {
      await finalizeMatch(matchId, supabase);
      const { data: refreshedMatch, error: refreshError } = await supabase
        .from("competition_matches")
        .select(`
          id, competition_id, round_id, match_number, match_type, status,
          participant_a_id, participant_b_id, team_a_id, team_b_id,
          score_a, score_b, winner_id, winner_team_id,
          duration_seconds, started_at, ended_at, paused_at,
          remaining_seconds_at_pause, spectator_delay_seconds,
          questions_snapshot, answer_keys_snapshot, metadata, created_at
        `)
        .eq("id", matchId)
        .single();
      if (refreshError) throw refreshError;
      match = refreshedMatch;
    }
    if (!match) {
      return NextResponse.json({ error: "Match not found after finalization." }, { status: 404 });
    }

    // Fetch profiles for participants
    const userIds = participants?.map((p) => p.user_id) || [];
    let profilesMap: Record<string, { full_name?: string; username?: string; avatar_url?: string }> = {};
    if (userIds.length > 0) {
      let profileQuery = supabase
        .from("competition_public_profiles")
        .select("user_id, display_name, avatar_url, visibility")
        .in("user_id", userIds);
      // Spectators receive profile details only where the player explicitly made the Arena profile public.
      if (isSpectator) profileQuery = profileQuery.eq("visibility", "public");
      const { data: profiles } = await profileQuery;

      if (profiles) {
        profilesMap = Object.fromEntries(profiles.map((profile) => [profile.user_id, {
          full_name: profile.display_name,
          username: profile.display_name,
          avatar_url: profile.avatar_url || undefined,
        }]));
      }

      // A participant's stored Arena name is the first fallback. For older
      // matches where that field was saved as "Private player", resolve only
      // the public-facing name metadata from Auth (never contact details).
      const service = getSupabaseServiceRoleClient();
      const unresolvedIds = userIds.filter((id) =>
        !profilesMap[id] || !profilesMap[id].full_name || profilesMap[id].full_name === "Private player"
      );
      const authUsers = await Promise.all(unresolvedIds.map((id) => service.auth.admin.getUserById(id)));
      unresolvedIds.forEach((id, index) => {
        const metadata = authUsers[index]?.data?.user?.user_metadata || {};
        const displayName = [metadata.full_name, metadata.name, metadata.preferred_name, metadata.username]
          .find((value) => typeof value === "string" && value.trim().length >= 2);
        if (typeof displayName === "string") {
          profilesMap[id] = {
            ...profilesMap[id],
            full_name: displayName.trim().slice(0, 80),
            username: displayName.trim().slice(0, 80),
          };
        }
      });
    }

    // Apply result visibility before returning participant scores.
    const resultsVisibility = String(competition?.results_visibility || match.metadata?.results_visibility || "after_completion");
    const isStandaloneDuel = !match.competition_id && match.match_type !== "team_vs_team";
    const canSeeScores = isAdmin || (isSpectator
      ? (isStandaloneDuel || competition?.spectator_scoreboard_visible === true) &&
        (isStandaloneDuel || resultsVisibility === "public" || (resultsVisibility === "after_completion" && match.status === "completed"))
      : resultsVisibility === "public" ||
        (isParticipant && resultsVisibility === "participants") ||
        (isParticipant && resultsVisibility === "after_completion" && match.status === "completed"));

    // Standalone 1v1 spectators receive an answer-derived scoreboard delayed by
    // the match's configured spectator_delay_seconds, rather than live scores.
    const delayedScoresByUser: Record<string, number> = {};
    const spectatorDelaySeconds = Number(match.spectator_delay_seconds) || 0;
    if (isSpectator && isStandaloneDuel && spectatorDelaySeconds > 0) {
      const delayedCutoff = new Date(Date.now() - spectatorDelaySeconds * 1000).toISOString();
      const { data: delayedAnswers, error: delayedAnswersError } = await supabase
        .from("competition_match_answers")
        .select("user_id, points_awarded")
        .eq("match_id", matchId)
        .lte("submitted_at", delayedCutoff);
      if (delayedAnswersError) throw delayedAnswersError;
      for (const answer of delayedAnswers || []) {
        delayedScoresByUser[answer.user_id] = (delayedScoresByUser[answer.user_id] || 0) + Number(answer.points_awarded || 0);
      }
    }

    // Enriched participants. Hidden results are not sent to the browser.
    const enrichedParticipants = (participants || []).map((participant) => {
      const { user_id: _privateUserId, ...publicParticipant } = participant;
      return {
        ...publicParticipant,
        display_name: profilesMap[participant.user_id]?.full_name ||
          (participant.display_name && participant.display_name !== "Private player" ? participant.display_name : "BrainLab competitor"),
        seat: participant.team_id && participant.team_id === match.team_a_id
          ? "A"
          : participant.team_id && participant.team_id === match.team_b_id
            ? "B"
            : participant.user_id === match.participant_a_id ? "A" : "B",
        is_me: Boolean(user && participant.user_id === user.id),
        score: canSeeScores || Boolean(user && participant.user_id === user.id)
          ? (isSpectator && isStandaloneDuel && spectatorDelaySeconds > 0
            ? delayedScoresByUser[participant.user_id] || 0
            : participant.score)
          : null,
        profile: profilesMap[participant.user_id] || {
          full_name: participant.display_name && participant.display_name !== "Private player"
            ? participant.display_name
            : "BrainLab competitor",
        },
      };
    });

    // Calculate server authoritative remaining time
    let remainingSeconds = match.duration_seconds;
    if (match.status === "in_progress" && match.started_at) {
      const elapsed = Math.floor((Date.now() - new Date(match.started_at).getTime()) / 1000);
      remainingSeconds = Math.max(0, match.duration_seconds - elapsed);
    } else if (match.status === "paused" && match.remaining_seconds_at_pause !== null) {
      remainingSeconds = match.remaining_seconds_at_pause;
    } else if (match.status === "completed") {
      remainingSeconds = 0;
    }

    // If user is a player in this match, fetch their submitted answers
    let myAnswers: Record<string, string> = {};
    if (user) {
      const myParticipant = participants?.find((p) => p.user_id === user.id);
      if (myParticipant) {
        const { data: ans } = await supabase
          .from("competition_match_answers")
          .select("question_id, selected_option")
          .eq("match_id", matchId)
          .eq("participant_id", myParticipant.id);

        if (ans) {
          myAnswers = Object.fromEntries(ans.map((a) => [a.question_id, a.selected_option]));
        }
      }
    }

    const revealMode = String(competition?.answer_reveal_mode || match.metadata?.answer_reveal_mode || "after_match");
    const competitionCompleted = competition?.status === "concluded";
    const safeQuestions = isSpectator && competition?.spectator_questions_visible !== true
      ? []
      : (Array.isArray(match.questions_snapshot) ? match.questions_snapshot : []).map((item: Record<string, unknown>) => {
      const questionId = String(item.id ?? item.question_id ?? "");
      const questionWasAnswered = Boolean(myAnswers[questionId]);
      const canRevealThisQuestion = isAdmin ||
        (revealMode === "after_question" && isParticipant && questionWasAnswered) ||
        (revealMode === "after_match" && match.status === "completed") ||
        (revealMode === "after_round" && match.status === "completed") ||
        (revealMode === "after_competition" && competitionCompleted);

      const safeItem = { ...item };
      const answerKeys = match.answer_keys_snapshot && typeof match.answer_keys_snapshot === "object"
        ? match.answer_keys_snapshot as Record<string, string>
        : {};
      if (canRevealThisQuestion && revealMode !== "never" && answerKeys[questionId]) {
        safeItem.correct_answer = String(answerKeys[questionId]).trim().toUpperCase();
      }
      if (!canRevealThisQuestion || revealMode === "never") {
        delete safeItem.correct_answer;
        delete safeItem.answer;
        delete safeItem.explanation;
      }
      return safeItem;
    });

    const {
      participant_a_id: _participantAId,
      participant_b_id: _participantBId,
      winner_id: _privateWinnerId,
      answer_keys_snapshot: _privateAnswerKeysSnapshot,
      ...publicMatch
    } = match;
    const safeMatch = {
      ...publicMatch,
      winner_is_me: Boolean(canSeeScores && user && match.winner_id && match.winner_id === user.id),
      winner_team_is_mine: Boolean(canSeeScores && user && match.winner_team_id &&
        participants?.some((participant) => participant.user_id === user.id && participant.team_id === match.winner_team_id)),
      has_winner: Boolean(canSeeScores && (match.winner_id || match.winner_team_id)),
      score_a: canSeeScores
        ? (isSpectator && isStandaloneDuel && spectatorDelaySeconds > 0
          ? (match.participant_a_id ? delayedScoresByUser[match.participant_a_id] || 0 : 0)
          : match.score_a)
        : null,
      score_b: canSeeScores
        ? (isSpectator && isStandaloneDuel && spectatorDelaySeconds > 0
          ? (match.participant_b_id ? delayedScoresByUser[match.participant_b_id] || 0 : 0)
          : match.score_b)
        : null,
      questions_snapshot: safeQuestions,
      remaining_seconds: remainingSeconds,
    };

    return NextResponse.json({
      match: safeMatch,
      participants: enrichedParticipants,
      my_answers: myAnswers,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Error loading match";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest, { params }: MatchParams) {
  try {
    const { id: matchId } = await params;
    const user = await getUserFromRequest(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const { action } = body;
    const supabase = getSupabaseServerClient();

    const { data: globalControls } = await supabase
      .from("competition_emergency_controls")
      .select("is_paused, maintenance_mode")
      .eq("scope", "global")
      .eq("target_id", "all")
      .maybeSingle();
    const { data: matchControls } = await supabase
      .from("competition_emergency_controls")
      .select("is_paused, maintenance_mode")
      .eq("scope", "match")
      .eq("target_id", matchId)
      .maybeSingle();
    if (action !== "heartbeat" &&
        (globalControls?.is_paused || globalControls?.maintenance_mode ||
         matchControls?.is_paused || matchControls?.maintenance_mode)) {
      return NextResponse.json({ error: "This match is temporarily paused by Arena administration." }, { status: 423 });
    }

    // Fetch match
    const { data: match, error: matchErr } = await supabase
      .from("competition_matches")
      .select("*")
      .eq("id", matchId)
      .single();

    if (matchErr || !match) {
      return NextResponse.json({ error: "Match not found" }, { status: 404 });
    }

    // Fetch participant
    const { data: myParticipant, error: partErr } = await supabase
      .from("competition_match_participants")
      .select("*")
      .eq("match_id", matchId)
      .eq("user_id", user.id)
      .maybeSingle();

    // ACTION: SECURITY EVENT — the browser reports focus loss, but the server
    // owns the count and enforcement threshold. Client-provided counts are ignored.
    if (action === "security_event") {
      if (!myParticipant) {
        return NextResponse.json({ error: "Only match participants can report match security events." }, { status: 403 });
      }
      if (match.status !== "in_progress") {
        return NextResponse.json({ error: "Security events are accepted only during a live match." }, { status: 409 });
      }
      const eventType = body.event_type === "focus_lost" ? "focus_lost" : "tab_hidden";
      const { error: eventError } = await supabase.from("competition_match_security_events").insert({
        match_id: matchId,
        user_id: user.id,
        event_type: eventType,
      });
      if (eventError) throw eventError;

      const { count, error: countError } = await supabase
        .from("competition_match_security_events")
        .select("id", { count: "exact", head: true })
        .eq("match_id", matchId)
        .eq("user_id", user.id)
        .in("event_type", ["tab_hidden", "focus_lost"]);
      if (countError) throw countError;

      const metadata = match.metadata && typeof match.metadata === "object"
        ? match.metadata as Record<string, unknown>
        : {};
      const antiCheat = metadata.anti_cheat && typeof metadata.anti_cheat === "object"
        ? metadata.anti_cheat as Record<string, unknown>
        : {};
      const configuredLimit = Number(antiCheat.tab_switch_limit);
      const violationLimit = Number.isFinite(configuredLimit) && configuredLimit >= 1
        ? Math.min(Math.floor(configuredLimit), 10)
        : 3;
      const violationCount = Number(count || 0);
      if (violationCount >= violationLimit) {
        return NextResponse.json({
          ok: true,
          violation_count: violationCount,
          violation_limit: violationLimit,
          auto_submit_required: true,
          message: "The tab-switch limit has been reached. The match will submit after the security countdown.",
        });
      }
      return NextResponse.json({
        ok: true,
        violation_count: violationCount,
        violation_limit: violationLimit,
        warning: true,
      });
    }

    // ACTION: SECURITY AUTO-SUBMIT after the visible warning countdown.
    if (action === "security_auto_submit") {
      if (!myParticipant) return NextResponse.json({ error: "Only match participants can auto-submit." }, { status: 403 });
      if (match.status !== "in_progress") return NextResponse.json({ error: "Match is no longer active." }, { status: 409 });
      await finalizeMatch(matchId, supabase);
      return NextResponse.json({ ok: true, auto_submitted: true });
    }

    // ACTION: HEARTBEAT
    if (action === "heartbeat") {
      if (myParticipant) {
        await supabase
          .from("competition_match_participants")
          .update({
            last_heartbeat: new Date().toISOString(),
            connected: true,
            ping_ms: Math.min(Math.max(Number(body.ping_ms) || 0, 1), 999),
          })
          .eq("id", myParticipant.id);
      }
      return NextResponse.json({ ok: true });
    }

    // ACTION: TOGGLE READY
    if (action === "toggle_ready") {
      if (!myParticipant) {
        return NextResponse.json({ error: "You are not a participant in this match" }, { status: 403 });
      }

      if (match.status !== "lobby" && match.status !== "waiting") {
        return NextResponse.json({ error: "Match is already started or completed" }, { status: 400 });
      }

      const nextReady = !myParticipant.is_ready;
      await supabase
        .from("competition_match_participants")
        .update({ is_ready: nextReady })
        .eq("id", myParticipant.id);

      // Check if both participants are ready
      const { data: allParts } = await supabase
        .from("competition_match_participants")
        .select("id, is_ready, user_id")
        .eq("match_id", matchId);

      const allReady = allParts && allParts.length >= 2 && allParts.every((p) => p.is_ready || p.id === myParticipant.id && nextReady);

      if (allReady) {
        // Start the match!
        const now = new Date().toISOString();
        const { data: startedMatch, error: startError } = await supabase
          .from("competition_matches")
          .update({ status: "in_progress", started_at: now })
          .eq("id", matchId)
          .in("status", ["lobby", "waiting"])
          .select("id")
          .maybeSingle();
        if (startError) throw startError;

        if (startedMatch) {
          const { error: clockError } = await supabase
            .from("competition_match_participants")
            .update({ current_question_started_at: now })
            .eq("match_id", matchId)
            .eq("current_question_index", 0);
          if (clockError) throw clockError;
          return NextResponse.json({
            ok: true,
            match_status: "in_progress",
            started_at: now,
            message: "Every locked player is ready. Match started.",
          });
        }

        const { data: latestMatch } = await supabase
          .from("competition_matches")
          .select("status, started_at")
          .eq("id", matchId)
          .maybeSingle();
        return NextResponse.json({
          ok: true,
          match_status: latestMatch?.status || "lobby",
          started_at: latestMatch?.started_at || null,
          is_ready: nextReady,
        });
      }

      return NextResponse.json({
        ok: true,
        match_status: "lobby",
        is_ready: nextReady,
      });
    }

    // ACTION: SUBMIT ANSWER
    if (action === "submit_answer") {
      if (!myParticipant) {
        return NextResponse.json({ error: "You are not a participant in this match" }, { status: 403 });
      }

      if (match.status !== "in_progress") {
        return NextResponse.json({ error: `Cannot submit answer. Match status is ${match.status}.` }, { status: 400 });
      }

      // Check if elapsed time has exceeded duration + 5s grace period
      if (match.started_at) {
        const elapsed = (Date.now() - new Date(match.started_at).getTime()) / 1000;
        if (elapsed > match.duration_seconds + 5) {
          // Finalize match as time expired
          await finalizeMatch(matchId, supabase);
          return NextResponse.json({ error: "Time expired for this match" }, { status: 400 });
        }
      }

      const { question_id, selected_option } = body;
      if (!question_id || !selected_option) {
        return NextResponse.json({ error: "Missing question_id or selected_option" }, { status: 400 });
      }

      const snapshotQuestions: Record<string, unknown>[] = Array.isArray(match.questions_snapshot)
        ? match.questions_snapshot
        : [];
      const snapshotQuestion = snapshotQuestions.find(
        (item) => String(item.id ?? item.question_id ?? "") === String(question_id)
      );
      if (!snapshotQuestion) {
        return NextResponse.json({ error: "Question does not belong to this match" }, { status: 403 });
      }

      const studentAnswer = String(selected_option).trim().toUpperCase();
      if (!["A", "B", "C", "D", "E"].includes(studentAnswer)) {
        return NextResponse.json({ error: "Invalid answer option" }, { status: 400 });
      }

      // Check if already answered
      const { data: existingAns } = await supabase
        .from("competition_match_answers")
        .select("id")
        .eq("match_id", matchId)
        .eq("participant_id", myParticipant.id)
        .eq("question_id", String(question_id))
        .maybeSingle();

      if (existingAns) {
        return NextResponse.json({ error: "Question already answered" }, { status: 400 });
      }

      // Validate against server answer_keys_snapshot
      const answerKeys: Record<string, string> = match.answer_keys_snapshot || {};
      const correctAnswer = String(answerKeys[String(question_id)] || "").trim().toUpperCase();
      const isCorrect = correctAnswer.length > 0 && correctAnswer === studentAnswer;

      // Time is measured from the server's match clock. Ignore any timing value
      // supplied by the browser so clients cannot manufacture speed bonuses.
      if (!match.started_at) {
        return NextResponse.json({ error: "Match clock has not started" }, { status: 409 });
      }
      const questionStartedAt = myParticipant.current_question_started_at || match.started_at;
      const questionStartMs = new Date(questionStartedAt).getTime();
      if (!Number.isFinite(questionStartMs)) {
        return NextResponse.json({ error: "The server question clock is unavailable. Please reconnect before submitting." }, { status: 409 });
      }
      const questionElapsedSeconds = Math.max(0, Math.floor((Date.now() - questionStartMs) / 1000));
      const timeTaken = Math.max(0, Math.min(Number(match.duration_seconds) || 0, questionElapsedSeconds));

      // Use the marks frozen into this match's question snapshot. No client-side
      // score or timing input is trusted.
      const configuredMarks = Number(snapshotQuestion.marks);
      const basePoints = Number.isFinite(configuredMarks) && configuredMarks > 0 ? configuredMarks : 10;
      const matchMetadata = match.metadata && typeof match.metadata === "object"
        ? match.metadata as Record<string, unknown>
        : {};
      let scoringConfig = matchMetadata.scoring_config && typeof matchMetadata.scoring_config === "object"
        ? matchMetadata.scoring_config as Record<string, unknown>
        : {};
      const competitionIdForScoring = typeof match.competition_id === "string"
        ? match.competition_id
        : typeof matchMetadata.competition_id === "string" ? matchMetadata.competition_id : null;
      if (Object.keys(scoringConfig).length === 0 && competitionIdForScoring) {
        const { data: competitionConfig } = await supabase
          .from("competitions")
          .select("scoring_config")
          .eq("id", competitionIdForScoring)
          .maybeSingle();
        if (competitionConfig?.scoring_config && typeof competitionConfig.scoring_config === "object") {
          scoringConfig = competitionConfig.scoring_config as Record<string, unknown>;
        }
      }

      const negativeMarkingEnabled = scoringConfig.negative_marking_enabled === true;
      const configuredPenalty = Number(scoringConfig.negative_marking_value);
      const negativePenalty = Number.isFinite(configuredPenalty) && configuredPenalty > 0
        ? Math.min(configuredPenalty, basePoints)
        : 0;
      const speedBonusEnabled = scoringConfig.speed_bonus_enabled === true;
      const configuredSpeedBonus = Number(scoringConfig.speed_bonus_max_points);
      const configuredSpeedWindow = Number(scoringConfig.speed_bonus_window_seconds);
      const speedBonusMax = Number.isFinite(configuredSpeedBonus) && configuredSpeedBonus > 0 ? configuredSpeedBonus : 0;
      const speedBonusWindow = Number.isFinite(configuredSpeedWindow) && configuredSpeedWindow > 0 ? configuredSpeedWindow : 30;
      const speedBonus = speedBonusEnabled && isCorrect && speedBonusMax > 0
        ? Math.max(0, speedBonusMax * (1 - Math.min(timeTaken, speedBonusWindow) / speedBonusWindow))
        : 0;
      const pointsAwarded = isCorrect
        ? basePoints + speedBonus
        : negativeMarkingEnabled ? -negativePenalty : 0;

      // One database transaction inserts the answer and atomically advances the
      // participant and match scores. Duplicate submissions roll back completely.
      const { data: progressRows, error: progressError } = await supabase.rpc("record_competition_match_answer", {
        p_match_id: matchId,
        p_participant_id: myParticipant.id,
        p_user_id: user.id,
        p_question_id: String(question_id),
        p_selected_option: studentAnswer,
        p_is_correct: isCorrect,
        p_points_awarded: pointsAwarded,
        p_time_taken_seconds: timeTaken,
      });
      if (progressError) {
        if (progressError.code === "23505") {
          return NextResponse.json({ error: "Question already answered" }, { status: 409 });
        }
        if (progressError.message?.includes("Match is not accepting answers")) {
          return NextResponse.json({ error: progressError.message }, { status: 409 });
        }
        throw progressError;
      }
      const progress = Array.isArray(progressRows) ? progressRows[0] : progressRows;
      const nextIndex = Number(progress?.current_question_index) || 0;

      // Check if both players have answered all questions
      const totalQuestionsCount = Array.isArray(match.questions_snapshot) ? match.questions_snapshot.length : 10;
      const { data: allParts } = await supabase
        .from("competition_match_participants")
        .select("id, current_question_index, user_id, score")
        .eq("match_id", matchId);

      const allFinished = allParts && allParts.length >= 2 && allParts.every((p) => p.current_question_index >= totalQuestionsCount);

      if (allFinished) {
        await finalizeMatch(matchId, supabase);
      }

      return NextResponse.json({
        ok: true,
        submitted: true,
        next_question_index: nextIndex,
        score: Number(progress?.score ?? myParticipant.score ?? 0),
        points_awarded: Number(progress?.points_awarded ?? pointsAwarded),
        is_correct: isCorrect,
      });
    }

    // ACTION: FINISH EARLY (only after the persisted answer rows prove completion)
    if (action === "finish") {
      if (!myParticipant) {
        return NextResponse.json({ error: "You are not a participant in this match." }, { status: 403 });
      }
      if (match.status !== "in_progress") {
        return NextResponse.json({ error: "Only an active match can be finished." }, { status: 409 });
      }

      const totalQuestionsCount = Array.isArray(match.questions_snapshot) ? match.questions_snapshot.length : 0;
      if (totalQuestionsCount < 1) {
        return NextResponse.json({ error: "This match has no valid question snapshot." }, { status: 409 });
      }

      const { data: answerRows, error: answerCountError } = await supabase
        .from("competition_match_answers")
        .select("participant_id")
        .eq("match_id", matchId);
      if (answerCountError) throw answerCountError;

      const answerCounts = new Map<string, number>();
      for (const answer of answerRows || []) {
        answerCounts.set(answer.participant_id, (answerCounts.get(answer.participant_id) || 0) + 1);
      }
      const myAnswerCount = answerCounts.get(myParticipant.id) || 0;
      if (myAnswerCount !== totalQuestionsCount) {
        return NextResponse.json({
          error: "You must submit every question before finishing this match.",
          answered: myAnswerCount,
          total: totalQuestionsCount,
        }, { status: 409 });
      }

      const { data: allParts, error: participantsError } = await supabase
        .from("competition_match_participants")
        .select("id")
        .eq("match_id", matchId);
      if (participantsError) throw participantsError;

      const allDone = allParts?.length === 2 &&
        allParts.every((participant) => (answerCounts.get(participant.id) || 0) === totalQuestionsCount);
      if (allDone) {
        await finalizeMatch(matchId, supabase);
      }

      return NextResponse.json({
        ok: true,
        message: allDone ? "All players have completed the match." : "Your answers are submitted. Waiting for the other player.",
        completed: allDone,
      });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Error processing match action";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// Server-authoritative match finalization with Elo & XP calculations
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function finalizeMatch(matchId: string, supabase: any) {
  const { data: match, error: matchError } = await supabase
    .from("competition_matches")
    .select("id, match_type")
    .eq("id", matchId)
    .single();

  if (matchError) throw matchError;
  if (!match) throw new Error("Match not found");

  const rpcName = match.match_type === "team_vs_team"
    ? "finalize_competition_team_match_atomic"
    : "finalize_competition_individual_match_atomic";

  const { data: finalization, error: finalizationError } = await supabase.rpc(
    rpcName,
    { p_match_id: matchId }
  );
  if (finalizationError) throw finalizationError;
  return finalization;
}
