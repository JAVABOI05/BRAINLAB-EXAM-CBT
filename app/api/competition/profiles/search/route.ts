import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRoleClient, getUserFromRequest } from "@/app/lib/supabaseServer";

export async function GET(req: NextRequest) {
  try {
    const user = await getUserFromRequest(req);
    if (!user) return NextResponse.json({ error: "Sign in to browse BrainLab members." }, { status: 401 });

    const query = (req.nextUrl.searchParams.get("q") || "").trim();
    if (query.length > 60) return NextResponse.json({ error: "Search is too long." }, { status: 400 });

    // Arena discovery must not depend on an optional public-profile row. The
    // current database has registered accounts but no competition_public_profiles
    // rows, which made every squad search return an empty list.
    const service = getSupabaseServiceRoleClient();
    const [{ data: authData, error: usersError }, { data: admins, error: adminsError }, { data: legacyAdmins, error: legacyAdminsError }] = await Promise.all([
      service.auth.admin.listUsers({ page: 1, perPage: 1000 }),
      service.from("admin_profiles").select("user_id"),
      service.from("admin_users").select("id"),
    ]);
    if (usersError) throw usersError;
    if (adminsError) throw adminsError;
    if (legacyAdminsError) throw legacyAdminsError;

    const adminIds = new Set([
      ...(admins || []).map((row) => row.user_id),
      ...(legacyAdmins || []).map((row) => row.id),
    ]);
    const normalizedQuery = query.toLocaleLowerCase();
    const players = (authData.users || [])
      .filter((candidate) => {
        if (candidate.id === user.id || adminIds.has(candidate.id)) return false;
        if (!candidate.email_confirmed_at && !candidate.phone_confirmed_at) return false;
        if (candidate.banned_until && new Date(candidate.banned_until).getTime() > Date.now()) return false;
        const metadata = candidate.user_metadata || {};
        const displayName = [metadata.full_name, metadata.name, metadata.preferred_name]
          .find((value) => typeof value === "string" && value.trim().length >= 2);
        if (!displayName) return false;
        return !normalizedQuery || displayName.toLocaleLowerCase().includes(normalizedQuery);
      })
      .map((candidate) => {
        const metadata = candidate.user_metadata || {};
        const displayName = [metadata.full_name, metadata.name, metadata.preferred_name]
          .find((value) => typeof value === "string" && value.trim().length >= 2) as string;
        return {
          display_name: displayName.trim().slice(0, 80),
          // The stable auth UUID is used as an opaque selection key. No email
          // address or private account metadata is returned to the browser.
          slug: candidate.id,
          avatar_url: typeof metadata.avatar_url === "string" ? metadata.avatar_url : null,
        };
      })
      .sort((a, b) => a.display_name.localeCompare(b.display_name))
      .slice(0, 100);

    return NextResponse.json({ players, has_more: players.length === 100 }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to load BrainLab members." }, { status: 500 });
  }
}
