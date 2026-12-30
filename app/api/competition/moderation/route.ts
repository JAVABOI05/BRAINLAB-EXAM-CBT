import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/app/lib/supabaseServer";
import {
  CompetitionActor,
  getCompetitionActor,
  canApproveResultCorrection,
  canApprovePublication,
  hasPermissionInScope,
  logCompetitionAuditEvent,
} from "@/app/lib/competitionRbac";

export async function GET(req: NextRequest) {
  try {
    const actor = await getCompetitionActor(req);
    if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const supabase = getSupabaseServerClient();
    let query = supabase
      .from("competition_moderation_cases")
      .select("*, competitions(title)")
      .order("created_at", { ascending: false });

    // Only reviewers may see the moderation queue. Other signed-in users
    // may see reports they personally submitted, never the global case list.
    const canReview = hasPermissionInScope(actor, "question_bank.moderate").allowed ||
      ["super_admin", "platform_admin", "competition_admin"].includes(actor.role);
    if (!canReview) query = query.eq("reporter_id", actor.id);

    const { data: cases, error } = await query;
    if (error) throw error;

    return NextResponse.json({ cases: cases || [] });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Error listing moderation cases";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await getCompetitionActor(req);
    if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json();
    const { action = "create_case" } = body;
    const supabase = getSupabaseServerClient();

    if (action === "create_case") {
      const { competitionId, questionId, reportedParticipantId, caseType, description, recommendedAction } = body;

      if (!competitionId || !caseType || !description) {
        return NextResponse.json({ error: "competitionId, caseType, and description are required" }, { status: 400 });
      }

      const { data: newCase, error: insertErr } = await supabase
        .from("competition_moderation_cases")
        .insert({
          competition_id: competitionId,
          question_id: questionId || null,
          reporter_id: actor.id,
          reported_participant_id: reportedParticipantId || null,
          case_type: caseType,
          description: description.trim(),
          recommended_action: recommendedAction || null,
          status: "pending",
          assigned_moderator_id: actor.role === "competition_moderator" ? actor.id : null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .select()
        .single();

      if (insertErr) throw insertErr;

      await logCompetitionAuditEvent({
        action: "moderation_case_created",
        resourceType: "competition_moderation_cases",
        resourceId: newCase.id,
        actorId: actor.id,
        actorEmail: actor.email,
        details: { caseType, competitionId, questionId },
      });

      return NextResponse.json({ case: newCase }, { status: 201 });
    } else if (action === "resolve_case") {
      const { caseId, resolution, notes } = body; // resolution: 'approved_by_admin' | 'rejected_by_admin' | 'resolved'
      if (!caseId || !resolution) {
        return NextResponse.json({ error: "caseId and resolution are required" }, { status: 400 });
      }

      if (!["approved_by_admin", "rejected_by_admin", "resolved"].includes(resolution)) {
        return NextResponse.json({ error: "Unsupported moderation resolution." }, { status: 400 });
      }

      const { data: modCase, error: caseReadError } = await supabase
        .from("competition_moderation_cases")
        .select("*")
        .eq("id", caseId)
        .maybeSingle();
      if (caseReadError) throw caseReadError;
      if (!modCase) return NextResponse.json({ error: "Moderation case not found" }, { status: 404 });
      if (!["pending", "under_review"].includes(modCase.status)) {
        return NextResponse.json({ error: "This moderation case has already reached a final state." }, { status: 409 });
      }

      // Apply case-specific authority and separation-of-duties rules.
      if (modCase.case_type === "score_dispute" || modCase.case_type === "cheating_misconduct") {
        const canApprove = canApproveResultCorrection(actor, modCase.reporter_id);
        if (!canApprove.allowed) return NextResponse.json({ error: canApprove.reason || "Forbidden" }, { status: 403 });
      } else if (modCase.case_type === "publication_request") {
        const { data: competition, error: competitionError } = await supabase
          .from("competitions")
          .select("creator_id")
          .eq("id", modCase.competition_id)
          .maybeSingle();
        if (competitionError) throw competitionError;
        if (!competition) return NextResponse.json({ error: "The competition linked to this case no longer exists." }, { status: 404 });
        const canApprove = canApprovePublication(actor, competition.creator_id);
        if (!canApprove.allowed) return NextResponse.json({ error: canApprove.reason || "Forbidden" }, { status: 403 });
      } else if (modCase.case_type === "flagged_question") {
        if (!hasPermissionInScope(actor, "question_bank.moderate").allowed) {
          return NextResponse.json({ error: "Question-bank moderation permission is required." }, { status: 403 });
        }
      } else {
        return NextResponse.json({ error: "Unsupported moderation case type." }, { status: 400 });
      }

      const { data: updatedCase, error: updateErr } = await supabase
        .from("competition_moderation_cases")
        .update({
          status: resolution,
          resolved_by_admin_id: actor.id,
          resolution_notes: typeof notes === "string" ? notes.trim() : null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", caseId)
        .eq("status", modCase.status)
        .select()
        .maybeSingle();

      if (updateErr) throw updateErr;
      if (!updatedCase) return NextResponse.json({ error: "This moderation case was changed by another reviewer. Refresh and try again." }, { status: 409 });

      await logCompetitionAuditEvent({
        action: "moderation_case_resolved",
        resourceType: "competition_moderation_cases",
        resourceId: caseId,
        actorId: actor.id,
        actorEmail: actor.email,
        details: { caseType: modCase.case_type, resolution, notes },
      });

      return NextResponse.json({ case: updatedCase });
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Error handling moderation case";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
