import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const read = (file: string) => fs.readFileSync(path.resolve(process.cwd(), file), "utf8");
const startRoute = read("app/api/exam/start/route.ts");
const resolveRoute = read("app/api/exam/resolve-code/route.ts");
const adminAction = read("app/api/admin/sessions/[id]/action/route.ts");
const examPage = read("app/exam/page.tsx");
const accessPage = read("app/access/page.tsx");
const adminConfigPage = read("app/admin/config/page.tsx");
const accessPolicySaveRoute = read("app/api/admin/exam-access-policy/route.ts");
const accessPolicyReadRoute = read("app/api/exam/access-policy/route.ts");
const serverSupabase = read("app/lib/supabaseServer.ts");
const migration = read("supabase/migrations/20261121205732_candidate_session_recovery.sql");
const authClient = read("app/lib/supabase.ts");

function check(name: string, condition: boolean) {
  assert.ok(condition, name);
  console.log("✓ " + name);
}

console.log("BRAINLAB CBT — CANDIDATE SESSION RECOVERY CHECKS");



check(
  "Admin configuration loads only the required keys instead of scanning every exam_config row",
  adminConfigPage.includes('.select("config_key, config_value")') &&
    adminConfigPage.includes('.in("config_key", [') &&
    !adminConfigPage.includes('.select("*")')
);

check(
  "Admin configuration requests are bounded and abort instead of leaving the page loading indefinitely",
  adminConfigPage.includes("new AbortController()") &&
    adminConfigPage.includes("setTimeout(() => controller.abort(), 15000)") &&
    adminConfigPage.includes(".abortSignal(controller.signal)") &&
    adminConfigPage.includes("Configuration loading timed out after 15 seconds.")
);



check(
  "Admin refresh loads Open Mock and Premium-only flags from the uncached server policy, not browser-side exam_config rows",
  adminConfigPage.includes('fetch("/api/exam/access-policy", {') &&
    adminConfigPage.includes('cache: "no-store"') &&
    adminConfigPage.includes("setAccessCodeRequired(policy.access_code_required === true)") &&
    adminConfigPage.includes("setPremiumMockOnly(policy.premium_mock_only === true)") &&
    !adminConfigPage.includes('row.config_key === "access_code_required"') &&
    !adminConfigPage.includes('row.config_key === "premium_mock_only"')
);

check(
  "Public exam access policy uses a strict service-role client and never falls back to anon under RLS",
  accessPolicyReadRoute.includes("getSupabaseServiceRoleClient()") &&
    !accessPolicyReadRoute.includes("getSupabaseServerClient()") &&
    serverSupabase.includes("export function getSupabaseServiceRoleClient()") &&
    serverSupabase.includes("const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY") &&
    !serverSupabase.includes("serviceRoleKey || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY")
);

check(
  "Access-policy endpoint returns an error for missing or malformed rows instead of silently substituting defaults",
  accessPolicyReadRoute.includes("accessCodeRequired === null || premiumMockOnly === null") &&
    accessPolicyReadRoute.includes("access_policy_incomplete") &&
    !accessPolicyReadRoute.includes("parseBoolean(values.get(\"access_code_required\"), true)")
);

check(
  "Admin save verifies both access-setting writes by reading the saved Postgres row back before returning success",
  accessPolicySaveRoute.includes("Read the value back from Postgres before reporting success") &&
    accessPolicySaveRoute.includes(".select(\"config_key, config_value, updated_at\")") &&
    accessPolicySaveRoute.includes("savedRow.config_value !== value") &&
    accessPolicySaveRoute.includes("persisted: true") &&
    accessPolicySaveRoute.includes("await permissionClient") &&
    !accessPolicySaveRoute.includes("await serviceClient")
);

check(
  "Admin configuration re-reads the authoritative policy after saving so the switches show persisted values",
  adminConfigPage.includes("Re-read the persisted values after the save") &&
    adminConfigPage.includes("Settings were submitted but could not be reloaded for verification.")
);

check(
  "Open Mock and server-entitled premium/admin candidates bypass the access-code page using the no-store server policy",
  accessPage.includes('fetch("/api/exam/access-policy", { cache: "no-store" })') &&
    accessPage.includes('policy.access_code_required !== true || hasPremiumMockAccess') &&
    accessPage.includes('fetch("/api/subscription/entitlements"') &&
    accessPage.includes('Authorization: `Bearer ${accessToken}`')
);

check(
  "Open/premium bypass clears stale local access codes and never falls back to legacy code validation",
  accessPage.includes('localStorage.removeItem("access_code")') &&
    !accessPage.includes("checkAccessCode") &&
    !accessPage.includes("Fallback to legacy")
);



check(
  "Open Mock ignores every supplied/stale code and stores the shared OPEN-CBT marker without consuming a voucher",
  startRoute.includes('if (!accessCodeRequired || hasPremiumMockAccess) cleanCode = "";') &&
    startRoute.includes('sessionCode = cleanCode || "OPEN-CBT";') &&
    startRoute.includes('if (cleanCode && !isMasterCode)') &&
    startRoute.includes('if (!isMasterCode && cleanCode && cleanCode !== "OPEN-CBT")')
);

check(
  "Premium-only mode is enforced server-side before any exam paper or session is created",
  startRoute.includes('if (premiumMockOnly && !hasPremiumMockAccess)') &&
    startRoute.indexOf('if (premiumMockOnly && !hasPremiumMockAccess)') <
      startRoute.indexOf('const attemptToken = crypto.randomUUID()')
);

check(
  "Candidate start route looks up the same phone + PIN active attempt before PIN consumption",
  startRoute.indexOf("Recovery takes precedence over access-code consumption") < startRoute.indexOf("Consume a normal access code") &&
    startRoute.includes('.eq("phone", cleanPhone)') &&
    startRoute.includes('.eq("access_code", sessionCode)')
);

check(
  "Candidate start route calls resume_exam and returns the original attempt instead of generating a new paper",
  startRoute.includes('supabase.rpc("resume_exam"') &&
    startRoute.includes("last_saved_at: existingSession.last_saved_at") &&
    startRoute.includes("recovered.questions") &&
    startRoute.includes("existingSession.is_master_code") &&
    startRoute.includes('sessionCode === "OPEN-CBT"')
);

check(
  "Used voucher PIN can be revalidated only when the same phone has an active session",
  resolveRoute.includes("hasRecoverableAttempt") &&
    resolveRoute.includes('.eq("phone", phone)') &&
    resolveRoute.includes('codeRecord.is_used && !hasRecoverableAttempt')
);

const masterCodeBlock = resolveRoute.split("// 2. CHECK INSTRUCTOR / ORG ASSESSMENT CODES")[0] || "";
check(
  "Shared master code cannot authorise recovery by phone number alone",
  masterCodeBlock.includes("The master code is shared") &&
    masterCodeBlock.includes("const resumedAttempt = false") &&
    !masterCodeBlock.includes(".eq(\"access_code\", cleanCode)")
);

const syncBlock = adminAction.split('if (action === "sync_session") {')[1]?.split('// 3. RESTORE')[0] || "";
const restoreBlock = adminAction.split('if (action === "restore_session" || action === "unlock") {')[1]?.split('// 4. FORCE SUBMIT')[0] || "";

check(
  "Admin sync is read-only and never calls the potentially finalizing resume_exam RPC",
  syncBlock.includes("questionsAnswered") &&
    syncBlock.includes("deadlineElapsed") &&
    !syncBlock.includes('supabase.rpc("resume_exam"') &&
    !syncBlock.includes("attempt_token")
);

check(
  "Admin restore checks the original deadline and paper without mutating the exam session",
  restoreBlock.includes("recovery_authorized: true") &&
    restoreBlock.includes("timeLeftSeconds") &&
    restoreBlock.includes("session.attempt_token") &&
    !restoreBlock.includes('supabase.rpc("resume_exam"') &&
    !restoreBlock.includes('status: "in_progress"')
);

check(
  "Admin restore keeps the canonical started status and does not write in_progress",
  adminAction.includes('action === "restore_session" || action === "unlock"') &&
    adminAction.includes("recovery_authorized: true") &&
    !adminAction.includes('status: "in_progress"')
);

check(
  "Time extension updates the authoritative deadline, not only the cached countdown",
  adminAction.includes("deadline_at: newDeadlineAt") &&
    adminAction.includes("time_left_seconds: newSeconds")
);

check(
  "Force submit uses the secure submit_exam RPC rather than an unsupported status update",
  adminAction.includes('supabase.rpc("submit_exam"') &&
    !adminAction.includes('status: "completed"')
);

check(
  "Active papers are not discarded because their question count differs from 180",
  !examPage.includes("questions.length < 180") &&
    examPage.includes("if (started && questions.length > 0)")
);

check(
  "Candidate recovery handles already-finished attempts and restores newer queued offline answers",
  examPage.includes("if (res.finished)") &&
    examPage.includes("getQueuedProgress()") &&
    examPage.includes("queuedProgress.timestamp > serverSavedAt") &&
    examPage.includes("firstUnanswered >= 0 ? firstUnanswered : 0")
);

check(
  "Recovery migration locks the session and exposes last_saved_at for conflict-safe reconciliation",
  migration.includes("FOR UPDATE") &&
    migration.includes("'last_saved_at', s.last_saved_at") &&
    migration.includes("s.status IN ('submitted', 'expired')")
);

check(
  "Logout cleanup does not erase the durable offline progress queue",
  !authClient.includes("brainlab_offline_exam_progress") &&
    !authClient.includes("brainlab_offline_exam_submission")
);

console.log("All candidate session recovery source checks passed.");
