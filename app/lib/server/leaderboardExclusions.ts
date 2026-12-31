import { getSupabaseServiceRoleClient } from "@/app/lib/supabaseServer";

/** Resolve Super Admin identities from both supported admin registries. */
export async function getSuperAdminUserIds(): Promise<Set<string>> {
  const supabase = getSupabaseServiceRoleClient();
  const [profiles, legacyUsers] = await Promise.all([
    supabase.from("admin_profiles").select("user_id").eq("role", "super_admin"),
    supabase.from("admin_users").select("id").eq("role", "super_admin"),
  ]);
  if (profiles.error) throw profiles.error;
  if (legacyUsers.error) throw legacyUsers.error;
  return new Set([
    ...(profiles.data || []).map((row) => row.user_id),
    ...(legacyUsers.data || []).map((row) => row.id),
  ].filter((id): id is string => typeof id === "string" && id.length > 0));
}
