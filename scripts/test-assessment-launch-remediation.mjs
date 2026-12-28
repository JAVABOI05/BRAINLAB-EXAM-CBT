import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const runner = read("app/assessments/[id]/page.tsx");
const adminPage = read("app/admin/organised-assessments/page.tsx");
const createRoute = read("app/api/admin/assessments/route.ts");
const previewRoute = read("app/api/admin/assessments/[id]/preview/route.ts");
const draftPreviewPage = read("app/admin/organised-assessments/[id]/preview/page.tsx");
const leaderboardApi = read("app/api/assessments/[id]/leaderboard/route.ts");
const correctionsApi = read("app/api/assessments/[id]/corrections/route.ts");

// Timer submission must read the live answer ref, not a render-time closure.
assert.match(runner, /const answersRef = useRef<Record<string, string>>\(\{\}\)/);
assert.match(runner, /answersRef\.current = nextAnswers/);
assert.match(runner, /p_answers: answersRef\.current/);
assert.match(runner, /submitInFlightRef\.current/);
assert.match(runner, /if \(isPreview \|\| !attemptId \|\| !attemptToken \|\| submitInFlightRef\.current\) return/);
assert.match(runner, /if \(isPreview\) return/);
assert.match(runner, /searchParams\.get\("preview"\) === "1"/);
const previewLoadBranch = runner.split('if (searchParams.get("preview") === "1") {')[1]?.split('const { data, error: err }')[0] || "";
assert.ok(previewLoadBranch.length > 0, "Protected preview branch must exist");
assert.doesNotMatch(previewLoadBranch, /supabase\.rpc|save_organisation_assessment_progress|submit_organisation_assessment/);
assert.match(runner, /Preview only · Submission disabled/);
assert.match(runner, /clearTimeout\(autoSaveTimerRef\.current\)/);
assert.match(runner, /remaining <= 0/);
assert.match(runner, /\[phase, deadline, handleAutoSubmit, isPreview\]/);
assert.match(runner, /\}, \[attemptId, attemptToken, isPreview\]\)/);

// Draft preview uses the actual candidate runner, but is admin-only and cannot create or mutate attempts.
assert.match(previewRoute, /isGovernanceAdminRole\(admin\.role\)/);
assert.match(previewRoute, /\.eq\("is_published", false\)/);
assert.match(previewRoute, /\.eq\("status", "draft"\)/);
assert.doesNotMatch(previewRoute, /correct_answer|answer_key/i);
assert.match(draftPreviewPage, /\/assessments\/\$\{encodeURIComponent\(id\)\}\?preview=1/);
assert.match(runner, /if \(isPreview \|\| phase !== "running" \|\| !deadline\) return/);
assert.match(runner, /if \(isPreview\) return/);

// A post-submit XP/activity failure must not revert an already committed attempt.
assert.match(runner, /submission is already committed/i);
assert.match(runner, /catch \(awardException\)/);
assert.match(runner, /setPhase\("completed"\)/);

// Both direct-copy and WhatsApp sharing must lead to the actual assessment and carry its code.
assert.match(adminPage, /assessments\/\$\{newlyCreatedCode\.id\}\?code=/);
assert.doesNotMatch(adminPage, /Link: https:\/\/www\.brainlabacademy\.com\.ng\/cbt/);
assert.match(adminPage, /body: JSON\.stringify\(\{ is_published: nextPublished \}\)/);

// A required code failure must be confirmed, compensated, and returned as an error.
assert.match(createRoute, /if \(codeInsertError\)/);
assert.match(createRoute, /\.eq\("assessment_id", created\.id\)/);
assert.match(createRoute, /\.eq\("code_hash", codeHash\)/);
assert.match(createRoute, /confirmationError/);
assert.match(createRoute, /if \(confirmationError\)/);
assert.match(createRoute, /Access-code creation could not be verified/);
assert.match(createRoute, /\.update\(\{ is_published: false, status: "draft" \}\)/);
assert.match(createRoute, /\.from\("learning_assessments"\)\s*\.delete\(\)/);
assert.match(createRoute, /\.select\("id"\)\s*\.maybeSingle\(\)/);
assert.match(createRoute, /Assessment was not created because its required access code could not be provisioned/);


assert.match(adminPage, /method: "PATCH"/);
assert.match(adminPage, /data\.assessment\.status !== expectedStatus/);
assert.match(leaderboardApi, /attempt_number", \{ ascending: true \}/);
assert.match(leaderboardApi, /firstAttemptByUser/);
assert.doesNotMatch(leaderboardApi, /bestByUser/);
assert.match(correctionsApi, /\.eq\("user_id", user\.id\)/);
assert.match(correctionsApi, /\.order\("attempt_number", \{ ascending: false \}\)/);
assert.match(correctionsApi, /question_snapshot/);
assert.match(correctionsApi, /assessment\.result_release === "after_submit"/);
assert.match(adminPage, /setAssessmentResultRelease/);
assert.match(adminPage, /Withhold Results & Corrections/);
assert.match(adminPage, /Release Results & Corrections/);
assert.match(adminPage, /body: JSON\.stringify\(\{ result_release: release \}\)/);
assert.match(leaderboardApi, /leaderboard_enabled: false/);
assert.match(read("app/assessments/[id]/leaderboard/page.tsx"), /Personal answer review/);
assert.match(read("app/assessments/[id]/leaderboard/page.tsx"), /Your latest attempt corrections/);
assert.match(read("app/api/admin/assessments/[id]/route.ts"), /Invalid result-release setting/);
assert.match(read("app/api/admin/assessments/[id]/route.ts"), /Assessment was not updated/);
assert.match(read("app/assessments/[id]/leaderboard/page.tsx"), /Your latest attempt corrections/);

console.log("Assessment launch remediation source checks passed.");
