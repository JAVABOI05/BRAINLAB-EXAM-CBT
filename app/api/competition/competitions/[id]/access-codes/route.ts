import { randomBytes, createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServerClient, getUserFromRequest, resolveAdminRole } from "@/app/lib/supabaseServer";

type Params = { params: Promise<{ id: string }> };
const ADMIN_ROLES = new Set(["super_admin", "platform_admin", "competition_admin"]);

async function requireArenaAdmin(req: NextRequest) {
  const user = await getUserFromRequest(req);
  if (!user) return { error: NextResponse.json({ error: "Unauthorized." }, { status: 401 }), user: null, role: null };
  const role = await resolveAdminRole(user.id);
  if (!ADMIN_ROLES.has(role || "")) return { error: NextResponse.json({ error: "Arena administrator access is required." }, { status: 403 }), user: null, role };
  return { error: null, user, role };
}

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const auth = await requireArenaAdmin(req);
    if (auth.error || !auth.user) return auth.error || NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    const { id } = await params;
    const supabase = getSupabaseServerClient();

    if (req.nextUrl.searchParams.get("participants") === "1") {
      if (auth.role !== "super_admin") {
        return NextResponse.json({ error: "Only the Super Admin can view the registered participant directory." }, { status: 403 });
      }
      const query = (req.nextUrl.searchParams.get("q") || "").trim().slice(0, 60);
      let profileQuery = supabase
        .from("competition_public_profiles")
        .select("user_id, slug, display_name, avatar_url, visibility, is_available")
        .eq("is_available", true)
        .order("display_name", { ascending: true })
        .limit(100);
      if (query) profileQuery = profileQuery.ilike("display_name", `${query}%`);
      const { data: profiles, error: profilesError } = await profileQuery;
      if (profilesError) throw profilesError;
      return NextResponse.json({ participants: profiles || [] });
    }

    const { data, error } = await supabase
      .from("competition_access_codes")
      .select("id, competition_id, round_id, label, expires_at, max_uses, used_count, is_active, created_at, assigned_user_id, redeemed_by_user_id, redeemed_at")
      .eq("competition_id", id)
      .order("created_at", { ascending: false });
    if (error) throw error;
    const assignedIds = Array.from(new Set((data || []).map((row) => row.assigned_user_id).filter(Boolean)));
    const { data: profiles, error: profileError } = assignedIds.length
      ? await supabase.from("competition_public_profiles").select("user_id, display_name").in("user_id", assignedIds)
      : { data: [], error: null };
    if (profileError) throw profileError;
    const profileMap = new Map((profiles || []).map((profile) => [profile.user_id, profile.display_name]));
    return NextResponse.json({
      codes: (data || []).map((row) => ({
        ...row,
        assigned_participant_name: row.assigned_user_id ? profileMap.get(row.assigned_user_id) || "Registered participant" : null,
        status: !row.is_active ? "revoked" : row.redeemed_at ? "redeemed" : row.expires_at && new Date(row.expires_at) <= new Date() ? "expired" : "unused",
      })),
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to load access codes." }, { status: 500 });
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const auth = await requireArenaAdmin(req);
    if (auth.error) return auth.error;
    const { id } = await params;
    const body = await req.json();
    const label = typeof body.label === "string" ? body.label.trim().slice(0, 100) : "";
    const roundId = typeof body.round_id === "string" && body.round_id ? body.round_id : null;
    const expiresAt = body.expires_at ? new Date(body.expires_at) : null;
    const assignedUserIds = Array.isArray(body.user_ids)
      ? Array.from(new Set(body.user_ids.filter((value: unknown): value is string => typeof value === "string" && value.length <= 64)))
      : [];

    if (assignedUserIds.length > 0) {
      if (auth.role !== "super_admin") {
        return NextResponse.json({ error: "Only the Super Admin can issue participant-specific access codes." }, { status: 403 });
      }
      if (assignedUserIds.length > 200) {
        return NextResponse.json({ error: "Generate no more than 200 individual codes per batch." }, { status: 400 });
      }
      if (roundId) {
        return NextResponse.json({ error: "Individual participant codes are issued for the whole competition, not a single round." }, { status: 400 });
      }
      if (expiresAt && Number.isNaN(expiresAt.getTime())) {
        return NextResponse.json({ error: "Invalid expiry date." }, { status: 400 });
      }

      const supabase = getSupabaseServerClient();
      const { data: competition, error: competitionError } = await supabase
        .from("competitions").select("id, access_mode").eq("id", id).maybeSingle();
      if (competitionError) throw competitionError;
      if (!competition) return NextResponse.json({ error: "Competition not found." }, { status: 404 });
      if (competition.access_mode !== "code") {
        return NextResponse.json({ error: "Set this competition's access mode to Access Code Required before issuing individual codes." }, { status: 409 });
      }

      const { data: participants, error: participantsError } = await supabase
        .from("competition_public_profiles")
        .select("user_id, display_name")
        .in("user_id", assignedUserIds)
        .eq("is_available", true);
      if (participantsError) throw participantsError;
      if (!participants || participants.length !== assignedUserIds.length) {
        return NextResponse.json({ error: "One or more selected accounts are unavailable. Refresh the participant directory and try again." }, { status: 409 });
      }

      const { data: existingCodes, error: existingCodesError } = await supabase
        .from("competition_access_codes")
        .select("assigned_user_id")
        .eq("competition_id", id)
        .eq("is_active", true)
        .in("assigned_user_id", assignedUserIds);
      if (existingCodesError) throw existingCodesError;
      if (existingCodes?.length) {
        const existingIds = existingCodes.map((row) => row.assigned_user_id);
        return NextResponse.json({
          error: "Some selected participants already have an active access code. Revoke the old code before generating a replacement.",
          existing_user_ids: existingIds,
        }, { status: 409 });
      }

      const profileMap = new Map(participants.map((participant) => [participant.user_id, participant.display_name]));
      const generated = assignedUserIds.map((userId) => {
        const redeemableCode = `BLARENA-${randomBytes(6).toString("hex").toUpperCase()}`;
        return {
          userId,
          redeemableCode,
          codeHash: createHash("sha256").update(redeemableCode).digest("hex"),
          displayName: profileMap.get(userId) || "Registered participant",
        };
      });
      const { data: inserted, error: insertError } = await supabase
        .from("competition_access_codes")
        .insert(generated.map((item) => ({
          competition_id: id,
          round_id: roundId,
          code_hash: item.codeHash,
          label: label || item.displayName,
          expires_at: expiresAt?.toISOString() || null,
          max_uses: 1,
          used_count: 0,
          assigned_user_id: item.userId,
          created_by: auth.user.id,
        })))
        .select("id, assigned_user_id, expires_at, max_uses, used_count, is_active, created_at");
      if (insertError) throw insertError;

      const insertedMap = new Map((inserted || []).map((row) => [row.assigned_user_id, row]));
      return NextResponse.json({
        ok: true,
        codes: generated.map((item) => ({
          ...insertedMap.get(item.userId),
          assigned_participant_name: item.displayName,
          redeemable_code: item.redeemableCode,
          status: "unused",
        })),
        warning: "Each code is tied to its assigned account, can be redeemed once, and is shown only in this response. Copy and distribute each code securely.",
      }, { status: 201 });
    }

    const maxUses = body.single_use === true ? 1 : (body.max_uses === null ? null : Number(body.max_uses));
    if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 100000)) {
      return NextResponse.json({ error: "Maximum uses must be a positive integer, or null for reusable codes." }, { status: 400 });
    }
    if (expiresAt && Number.isNaN(expiresAt.getTime())) {
      return NextResponse.json({ error: "Invalid expiry date." }, { status: 400 });
    }

    const supabase = getSupabaseServerClient();
    const { data: competition, error: competitionError } = await supabase
      .from("competitions").select("id").eq("id", id).maybeSingle();
    if (competitionError) throw competitionError;
    if (!competition) return NextResponse.json({ error: "Competition not found." }, { status: 404 });

    if (roundId) {
      const { data: round, error: roundError } = await supabase
        .from("competition_rounds").select("id").eq("id", roundId).eq("competition_id", id).maybeSingle();
      if (roundError) throw roundError;
      if (!round) return NextResponse.json({ error: "The selected round does not belong to this competition." }, { status: 400 });
    }

    const rawCode = `BLARENA-${randomBytes(6).toString("hex").toUpperCase()}`;
    const codeHash = createHash("sha256").update(rawCode).digest("hex");
    const { data: code, error } = await supabase
      .from("competition_access_codes")
      .insert({
        competition_id: id,
        round_id: roundId,
        code_hash: codeHash,
        label: label || null,
        expires_at: expiresAt?.toISOString() || null,
        max_uses: maxUses,
        created_by: auth.user.id,
      })
      .select("id, competition_id, round_id, label, expires_at, max_uses, used_count, is_active, created_at")
      .single();
    if (error) throw error;

    return NextResponse.json({ ok: true, code, redeemable_code: rawCode, warning: "This code is shown once. Copy and distribute it securely; only its hash is stored." }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to create access code." }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const auth = await requireArenaAdmin(req);
    if (auth.error) return auth.error;
    const { id } = await params;
    const body = await req.json();
    const codeId = typeof body.code_id === "string" ? body.code_id : "";
    if (!codeId) return NextResponse.json({ error: "Access code ID is required." }, { status: 400 });

    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("competition_access_codes")
      .update({ is_active: body.is_active === true })
      .eq("id", codeId)
      .eq("competition_id", id)
      .select("id, is_active, used_count, max_uses")
      .maybeSingle();
    if (error) throw error;
    if (!data) return NextResponse.json({ error: "Access code not found." }, { status: 404 });
    return NextResponse.json({ ok: true, code: data });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to update access code." }, { status: 500 });
  }
}
