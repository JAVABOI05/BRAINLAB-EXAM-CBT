import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/app/lib/supabaseServer";
import { CompetitionActor, getCompetitionActor, hasPermissionInScope, logCompetitionAuditEvent } from "@/app/lib/competitionRbac";

interface RouteParams {
  params: Promise<{ id: string }>;
}

type AuthorizedCompetition =
  | { ok: true; actor: CompetitionActor; competition: { id: string; title: string; creator_id: string }; supabase: ReturnType<typeof getSupabaseServerClient> }
  | { ok: false; response: NextResponse };

async function resolveAuthorizedCompetition(req: NextRequest, competitionId: string): Promise<AuthorizedCompetition> {
  const actor = await getCompetitionActor(req);
  if (!actor) {
    return { ok: false, response: NextResponse.json({ error: "Unauthorized." }, { status: 401 }) };
  }

  const supabase = getSupabaseServerClient();
  const { data: competition, error } = await supabase
    .from("competitions")
    .select("id, title, creator_id")
    .eq("id", competitionId)
    .maybeSingle();

  if (error) {
    return { ok: false, response: NextResponse.json({ error: "Unable to load competition." }, { status: 500 }) };
  }
  if (!competition) {
    return { ok: false, response: NextResponse.json({ error: "Competition not found." }, { status: 404 }) };
  }

  const permission = hasPermissionInScope(actor, "competition.manage_participants", {
    scopeType: "competition",
    scopeId: competitionId,
    ownerId: competition.creator_id,
  });
  if (!permission.allowed) {
    return { ok: false, response: NextResponse.json({ error: permission.reason || "Forbidden." }, { status: 403 }) };
  }

  return { ok: true, actor, competition, supabase };
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const access = await resolveAuthorizedCompetition(req, id);
    if (!access.ok) return access.response;

    const { data, error } = await access.supabase
      .from("competition_participants")
      .select("id, user_id, display_name, status, joined_at")
      .eq("competition_id", id)
      .eq("status", "pending_approval")
      .order("joined_at", { ascending: true });

    if (error) throw error;
    return NextResponse.json({ participants: data || [] });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to load pending registrations.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const access = await resolveAuthorizedCompetition(req, id);
    if (access.ok === false) return access.response;

    const body = await req.json().catch(() => ({}));
    const participantId = typeof body.participantId === "string" ? body.participantId : "";
    const decision = body.decision;
    if (!participantId || !["approve", "reject"].includes(decision)) {
      return NextResponse.json({ error: "A participant ID and valid approve/reject decision are required." }, { status: 400 });
    }

    const nextStatus = decision === "approve" ? "registered" : "rejected";
    const { data: participant, error } = await access.supabase
      .from("competition_participants")
      .update({ status: nextStatus })
      .eq("id", participantId)
      .eq("competition_id", id)
      .eq("status", "pending_approval")
      .select("id, user_id, display_name, status")
      .maybeSingle();

    if (error) throw error;
    if (!participant) {
      return NextResponse.json({ error: "This registration is no longer pending. Refresh the list and try again." }, { status: 409 });
    }

    await logCompetitionAuditEvent({
      actorId: access.actor.id,
      actorEmail: access.actor.email,
      action: decision === "approve" ? "participant.registration_approved" : "participant.registration_rejected",
      resourceType: "competition_participant",
      resourceId: participant.id,
      details: { competition_id: id, participant_user_id: participant.user_id, decision },
    });

    return NextResponse.json({ ok: true, participant, message: decision === "approve" ? "Participant approved." : "Registration rejected." });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to update participant registration.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
