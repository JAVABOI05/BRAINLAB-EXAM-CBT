import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/app/lib/supabaseServer";
import {
  getCompetitionActor,
  hasPermissionInScope,
  logCompetitionAuditEvent,
} from "@/app/lib/competitionRbac";

export async function GET(req: NextRequest) {
  try {
    const actor = await getCompetitionActor(req);
    if (!actor) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    if (!hasPermissionInScope(actor, "competition.manage_participants").allowed) {
      return NextResponse.json({ error: "Participant-management permission is required." }, { status: 403 });
    }

    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("competition_participants")
      .select("id, competition_id, user_id, display_name, status, score, joined_at, registration_review_reason, competitions(title, code, creator_id)")
      .eq("status", "pending_approval")
      .order("joined_at", { ascending: true })
      .limit(200);
    if (error) throw error;

    return NextResponse.json({ participants: data || [] });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unable to load pending registrations." },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const actor = await getCompetitionActor(req);
    if (!actor) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

    const body = await req.json();
    const participantId = typeof body.participant_id === "string" ? body.participant_id : "";
    const decision = body.decision;
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    if (!participantId) return NextResponse.json({ error: "A participant ID is required." }, { status: 400 });
    if (decision !== "approved" && decision !== "rejected") {
      return NextResponse.json({ error: "Decision must be approved or rejected." }, { status: 400 });
    }

    const supabase = getSupabaseServerClient();
    const { data: participant, error: participantError } = await supabase
      .from("competition_participants")
      .select("id, competition_id, user_id, display_name, status")
      .eq("id", participantId)
      .maybeSingle();
    if (participantError) throw participantError;
    if (!participant) return NextResponse.json({ error: "Registration not found." }, { status: 404 });

    if (!hasPermissionInScope(actor, "competition.manage_participants", {
      scopeType: "competition",
      scopeId: participant.competition_id,
    }).allowed) {
      return NextResponse.json({ error: "You do not have permission to review this competition's registrations." }, { status: 403 });
    }

    const { data: reviewed, error: reviewError } = await supabase.rpc("review_competition_participant_atomic", {
      p_participant_id: participantId,
      p_reviewer_id: actor.id,
      p_decision: decision,
      p_reason: reason || null,
    });
    if (reviewError) {
      const message = reviewError.message || "Unable to review registration.";
      if (/already been reviewed|reviewed by another/i.test(message)) {
        return NextResponse.json({ error: message }, { status: 409 });
      }
      throw reviewError;
    }

    await logCompetitionAuditEvent({
      action: decision === "approved" ? "competition_registration_approved" : "competition_registration_rejected",
      resourceType: "competition_participants",
      resourceId: participantId,
      actorId: actor.id,
      actorEmail: actor.email,
      details: { competitionId: participant.competition_id, participantUserId: participant.user_id, reason },
    });

    const { error: notificationError } = await supabase.from("notifications").insert({
      user_id: participant.user_id,
      title: decision === "approved" ? "Competition registration approved" : "Competition registration declined",
      message: decision === "approved"
        ? "Your registration has been approved. You can now enter the competition."
        : (reason || "Your registration request was declined by the competition organiser."),
      type: "competition_registration_review",
      metadata: { competition_id: participant.competition_id, participant_id: participantId, decision },
    });
    if (notificationError) console.warn("[Competition Arena] Registration notification failed:", notificationError);

    return NextResponse.json({ ok: true, participant: reviewed, decision });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unable to review registration." },
      { status: 500 }
    );
  }
}
