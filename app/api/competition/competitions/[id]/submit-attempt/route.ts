import { NextRequest, NextResponse } from "next/server";
import { getUserFromRequest, getSupabaseServerClient } from "@/app/lib/supabaseServer";
import { logCompetitionAuditEvent } from "@/app/lib/competitionRbac";

interface RouteParams {
  params: Promise<{ id: string }>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    const { id: competitionId } = await params;
    if (!competitionId || !UUID_REGEX.test(competitionId)) {
      return NextResponse.json({ error: "Invalid competition ID format." }, { status: 400 });
    }

    const user = await getUserFromRequest(req);
    const body = await req.json().catch(() => ({}));
    const { sessionId, answers = {}, durationSpentSeconds = 0, guestSessionId } = body;

    if (!sessionId) {
      return NextResponse.json({ error: "Session ID is required to submit attempt." }, { status: 400 });
    }

    const supabase = getSupabaseServerClient();

    // 2. Fetch attempt snapshot
    const { data: snapshot, error: snapErr } = await supabase
      .from("competition_attempt_snapshots")
      .select("*")
      .eq("session_id", sessionId)
      .eq("competition_id", competitionId)
      .maybeSingle();

    if (snapErr || !snapshot) {
      return NextResponse.json(
        { error: "Attempt snapshot not found or invalid for this session." },
        { status: 404 }
      );
    }

    // 3. Verify immutable snapshot ownership before checking participant state or grading.
    if (user) {
      if (snapshot.user_id !== user.id || snapshot.guest_session_id) {
        return NextResponse.json({ error: "Unauthorized attempt snapshot." }, { status: 403 });
      }
    } else if (
      snapshot.user_id ||
      !snapshot.guest_session_id ||
      (guestSessionId && snapshot.guest_session_id !== guestSessionId)
    ) {
      // Existing guest clients submit the opaque sessionId only. The server-generated
      // guest_session_id is validated as part of the stored snapshot, while an optional
      // client value is checked when supplied.
      return NextResponse.json({ error: "Unauthorized guest attempt snapshot." }, { status: 403 });
    }

    // 4. Check for duplicate submission prevention
    let existingPartQuery = supabase
      .from("competition_participants")
      .select("id, status, score, raw_score, max_score, duration_spent_seconds")
      .eq("competition_id", competitionId);

    if (user) {
      existingPartQuery = existingPartQuery.eq("user_id", user.id);
    } else if (guestSessionId) {
      existingPartQuery = existingPartQuery.eq("guest_session_id", guestSessionId);
    }

    const { data: existingParticipant } = await existingPartQuery.maybeSingle();

    if (existingParticipant && existingParticipant.status === "submitted") {
      return NextResponse.json({
        ok: true,
        score: Number(existingParticipant.score) || 0,
        rawScore: Number(existingParticipant.raw_score) || 0,
        maxScore: Number(existingParticipant.max_score) || 100,
        durationSpentSeconds: Number(existingParticipant.duration_spent_seconds) || 0,
        alreadySubmitted: true,
        message: "This examination attempt was already submitted and verified.",
      });
    }


    // 4. Fetch competition configuration
    const { data: comp } = await supabase
      .from("competitions")
      .select("*, rewards_config")
      .eq("id", competitionId)
      .maybeSingle();

    // 5. Grade the attempt server-side against the immutable answer key snapshot
    const answerKey = (snapshot.answer_key_snapshot || {}) as Record<string, string>;
    const questions = (snapshot.questions_snapshot || []) as Array<{ id: string; marks?: number }>;

    let correctCount = 0;
    let totalMarksAwarded = 0;
    let totalAvailableMarks = 0;

    for (const q of questions) {
      const qId = q.id;
      const qMark = Number(q.marks) > 0 ? Number(q.marks) : 1;
      totalAvailableMarks += qMark;

      const expected = (answerKey[qId] || "").trim().toUpperCase();
      const candidateChoice = (answers[qId] ? String(answers[qId]) : "").trim().toUpperCase();

      if (candidateChoice && candidateChoice === expected) {
        correctCount++;
        totalMarksAwarded += qMark;
      }
    }

    if (totalAvailableMarks === 0) totalAvailableMarks = Math.max(questions.length, 1);
    const percentage = Math.min(100, Math.max(0, Math.round((totalMarksAwarded / totalAvailableMarks) * 100)));

    // 6. Update competition_participants record with persistence verification
    let participantUpdate = supabase
      .from("competition_participants")
      .update({
        status: "submitted",
        score: percentage,
        raw_score: totalMarksAwarded,
        max_score: totalAvailableMarks,
        duration_spent_seconds: Math.max(0, Number(durationSpentSeconds) || 0),
        finished_at: new Date().toISOString(),
      })
      .eq("competition_id", competitionId);

    if (user) {
      participantUpdate = participantUpdate.eq("user_id", user.id);
    } else if (guestSessionId) {
      participantUpdate = participantUpdate.eq("guest_session_id", guestSessionId);
    }

    participantUpdate = participantUpdate.eq("status", "active");
    const { data: updatedParticipants, error: updateErr } = await participantUpdate.select("id");
    if (updateErr) {
      return NextResponse.json(
        { error: `Failed to persist final examination score: ${updateErr.message}` },
        { status: 500 }
      );
    }
    if (!updatedParticipants || updatedParticipants.length !== 1) {
      return NextResponse.json({ error: "This attempt is no longer active or has already been submitted." }, { status: 409 });
    }

    // 7. Award participation & performance XP if authenticated
    const baseParticipationXp = Number(comp?.rewards_config?.xp_participation) || 25;
    const performanceBonus = percentage >= 80 ? 25 : percentage >= 50 ? 10 : 0;
    const totalXpEarned = baseParticipationXp + performanceBonus;

    if (user?.id) {
      try {
        // Direct update to user_gamification_profiles for guaranteed dashboard synchronization
        const { data: gProfile } = await supabase
          .from("user_gamification_profiles")
          .select("lifetime_xp, current_level, current_streak_days, longest_streak_days")
          .eq("user_id", user.id)
          .maybeSingle();

        const currentXp = Number(gProfile?.lifetime_xp) || 0;
        const newLifetimeXp = currentXp + totalXpEarned;
        const levelRows = [
          { level: 1, name: "Beginner", min_xp: 0 },
          { level: 2, name: "Learner", min_xp: 100 },
          { level: 3, name: "Achiever", min_xp: 300 },
          { level: 4, name: "Scholar", min_xp: 700 },
          { level: 5, name: "Elite Scholar", min_xp: 1500 },
          { level: 6, name: "BrainLab Legend", min_xp: 3000 },
          { level: 7, name: "Master Scholar", min_xp: 4000 },
          { level: 8, name: "Grand Scholar", min_xp: 5500 },
          { level: 9, name: "Apex Scholar", min_xp: 7500 },
          { level: 10, name: "BrainLab Luminary", min_xp: 10000 },
        ];
        const newLevel = levelRows.filter((row) => newLifetimeXp >= row.min_xp).slice(-1)[0]?.level || 1;
        const newLevelName = levelRows.find((row) => row.level === newLevel)?.name || "Beginner";
        const todayStr = new Date().toISOString().split("T")[0];

        await supabase.from("user_gamification_profiles").upsert(
          {
            user_id: user.id,
            lifetime_xp: newLifetimeXp,
            current_level: newLevel,
            level_name: newLevelName,
            last_activity_date: todayStr,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id" }
        );

        // Record in ledger
        await supabase.from("user_xp_ledger").insert({
          user_id: user.id,
          amount: totalXpEarned,
          activity_type: "competition",
          idempotency_key: `comp_${competitionId}_${user.id}_${Date.now()}`,
          description: `Challenge Arena attempt for ${comp.title || "competition"}`,
          metadata: { competitionId, score: percentage },
        });

        // Backward compatibility for user_profiles.xp
        await supabase
          .from("user_profiles")
          .update({ xp: newLifetimeXp })
          .eq("id", user.id);
      } catch {
        // Non-blocking fallback
      }
    }

    // 8. Audit log submission
    await logCompetitionAuditEvent({
      action: "attempt_submitted",
      resourceType: "competition_participants",
      resourceId: sessionId,
      actorId: user?.id,
      actorEmail: user?.email || `guest_${guestSessionId || sessionId.slice(0, 6)}`,
      details: {
        competitionId,
        score: percentage,
        correctCount,
        totalQuestions: questions.length,
        durationSpentSeconds,
      },
    });

    return NextResponse.json({
      ok: true,
      score: percentage,
      rawScore: totalMarksAwarded,
      maxScore: totalAvailableMarks,
      correctCount,
      totalQuestions: questions.length,
      durationSpentSeconds,
      xpEarned: totalXpEarned,
      message: "Competition attempt submitted and graded successfully!",
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Error submitting attempt";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
