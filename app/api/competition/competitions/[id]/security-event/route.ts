import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRoleClient, getUserFromRequest } from "@/app/lib/supabaseServer";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    const { id: competitionId } = await params;
    const body = await req.json().catch(() => ({}));
    const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
    const guestSessionId = typeof body.guestSessionId === "string" ? body.guestSessionId : null;
    const eventType = body.eventType;
    if (!sessionId) return NextResponse.json({ error: "Attempt session is required." }, { status: 400 });
    if (eventType !== "focus_lost" && eventType !== "tab_hidden") {
      return NextResponse.json({ error: "Unsupported security event." }, { status: 400 });
    }

    const user = await getUserFromRequest(req);
    const service = getSupabaseServiceRoleClient();
    const { data: snapshot, error: snapshotError } = await service
      .from("competition_attempt_snapshots")
      .select("session_id, competition_id, user_id, guest_session_id")
      .eq("session_id", sessionId)
      .eq("competition_id", competitionId)
      .maybeSingle();
    if (snapshotError) throw snapshotError;
    if (!snapshot) return NextResponse.json({ error: "Active attempt not found." }, { status: 404 });

    const ownsAttempt = user
      ? snapshot.user_id === user.id && !snapshot.guest_session_id
      : !snapshot.user_id && Boolean(snapshot.guest_session_id) &&
        Boolean(guestSessionId) && snapshot.guest_session_id === guestSessionId;
    if (!ownsAttempt) return NextResponse.json({ error: "This attempt does not belong to this session." }, { status: 403 });
    if (snapshot.user_id && snapshot.guest_session_id) {
      return NextResponse.json({ error: "Attempt ownership is invalid." }, { status: 409 });
    }

    const { data: competition, error: competitionError } = await service
      .from("competitions")
      .select("rules")
      .eq("id", competitionId)
      .single();
    if (competitionError) throw competitionError;

    const rules = competition.rules && typeof competition.rules === "object"
      ? competition.rules as Record<string, unknown>
      : {};
    const antiCheat = rules.anti_cheat && typeof rules.anti_cheat === "object"
      ? rules.anti_cheat as Record<string, unknown>
      : {};
    if (antiCheat.enabled === false || rules.tab_switch_security_enabled === false) {
      return NextResponse.json({ ok: true, disabled: true, violation_count: 0, violation_limit: 0 });
    }
    const configuredLimit = Number(antiCheat.tab_switch_limit ?? rules.tab_switch_limit);
    const violationLimit = Number.isFinite(configuredLimit) && configuredLimit >= 1
      ? Math.min(Math.floor(configuredLimit), 10)
      : 3;

    const { error: insertError } = await service
      .from("competition_attempt_security_events")
      .insert({
        competition_id: competitionId,
        session_id: sessionId,
        user_id: user?.id || null,
        guest_session_id: snapshot.guest_session_id || null,
        event_type: eventType,
      });
    if (insertError) throw insertError;

    const { count, error: countError } = await service
      .from("competition_attempt_security_events")
      .select("id", { count: "exact", head: true })
      .eq("session_id", sessionId);
    if (countError) throw countError;

    const violationCount = Number(count || 0);
    return NextResponse.json({
      ok: true,
      violation_count: violationCount,
      violation_limit: violationLimit,
      warning: violationCount < violationLimit,
      auto_submit: violationCount >= violationLimit,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unable to record competition security event.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
