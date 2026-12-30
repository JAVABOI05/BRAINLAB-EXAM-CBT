const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

const levels = [
  [1, "Beginner", 0],
  [2, "Learner", 100],
  [3, "Achiever", 300],
  [4, "Scholar", 700],
  [5, "Elite Scholar", 1500],
  [6, "BrainLab Legend", 3000],
  [7, "Master Scholar", 4000],
  [8, "Grand Scholar", 5500],
  [9, "Apex Scholar", 7500],
  [10, "BrainLab Luminary", 10000],
];

const gamification = read("app/lib/gamification.ts");
const awardRoute = read("app/api/gamification/award/route.ts");
const examRoute = read("app/api/exam/submit/route.ts");
const examStartRoute = read("app/api/exam/start/route.ts");
const competitionRoute = read("app/api/competition/competitions/[id]/submit-attempt/route.ts");
const awardCore = read("supabase/migrations/20261230091000_harden_atomic_xp_awards.sql");
const selfPractice = read("supabase/migrations/20261230093000_atomic_self_practice_xp.sql");
const diagnosticBank = read("app/lib/diagnosticQuestionBank.ts");
const diagnosticPage = read("app/cbt/diagnostic/page.tsx");
const verifiedAssessment = read("supabase/migrations/20261029160000_verified_gamification_awards.sql");
const assessmentPage = read("app/assessments/[id]/page.tsx");
const questService = read("app/lib/community/questService.ts");
const selfPracticePage = read("app/self-practice/page.tsx");
const challengePage = read("app/challenge-arena/page.tsx");
const resultPage = read("app/result/page.tsx");
const quest = read("supabase/migrations/20261230095000_unify_quest_xp_awards.sql");
const diagnostic = read("supabase/migrations/20261230098000_verified_diagnostic_xp.sql");
const arenaTeam = read("supabase/migrations/20261230096000_unify_arena_team_match_xp.sql");
const arenaIndividual = read("supabase/migrations/20261230097000_unify_arena_individual_match_xp.sql");
const leaderboardMigration = read("supabase/migrations/20261230100000_deterministic_xp_leaderboards.sql");
const leaderboard = read("app/leaderboard/page.tsx");
const backfill = read("scripts/backfill-candidate-gamification.ts");
const profileAchievements = read("app/profile/achievements/page.tsx");

for (const [level, name, xp] of levels) {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  assert.match(gamification, new RegExp(`level: ${level}, name: "${escapedName}", min_xp: ${xp}`));
  assert.ok(read("supabase/migrations/20261230090000_unified_gamification_levels.sql").includes(`(${level}, '${name}', ${xp})`), `Migration missing level ${level}`);
}

assert.match(awardCore, /ON CONFLICT \(idempotency_key\) DO NOTHING/);
assert.match(awardCore, /FOR UPDATE/);
assert.doesNotMatch(awardCore, /public\.user_profiles/);
assert.match(awardRoute, /verified_award_required/);
assert.match(awardRoute, /status:\s*410/);
assert.match(examStartRoute, /user_id:\s*registeredUser\?\.id/);
assert.match(examRoute, /award_user_xp/);
assert.match(examRoute, /exam_complete_\$\{sessionId\}/);
assert.match(competitionRoute, /award_user_xp/);
assert.match(competitionRoute, /competition_\$\{competitionId\}/);
assert.match(selfPractice, /award_user_xp/);
assert.match(selfPractice, /_practice_complete_/);
assert.match(quest, /award_user_xp/);
assert.match(verifiedAssessment, /record_learning_activity/);
assert.match(assessmentPage, /record_verified_assessment_activity/);
assert.doesNotMatch(questService, /from\(["']user_xp_ledger["']\)\.insert/);
assert.doesNotMatch(selfPracticePage, /awardStudentXp/);
assert.doesNotMatch(challengePage, /awardStudentXp/);
assert.doesNotMatch(resultPage, /awardStudentXp/);
assert.match(diagnostic, /award_user_xp/);
assert.match(diagnostic, /incomplete_attempt/);
assert.match(diagnostic, /v_legacy_duplicate/);
assert.match(diagnosticBank, /buildDiagnosticQuestionSet/);
assert.match(diagnosticPage, /\/api\/diagnostic\/submit/);
assert.doesNotMatch(diagnosticPage, /awardStudentXp/);
assert.match(arenaTeam, /award_user_xp/);
assert.match(arenaIndividual, /award_user_xp/);

assert.match(leaderboardMigration, /ORDER BY ranked\.period_xp DESC, ranked\.user_id ASC/);
assert.match(leaderboardMigration, /ORDER BY ranked\.lifetime_xp DESC, ranked\.user_id ASC/);
assert.match(leaderboardMigration, /interval '7 days'/);
assert.match(leaderboardMigration, /interval '30 days'/);
assert.match(leaderboard, /leaderboardError/);

assert.doesNotMatch(gamification, /Chidinma O\.|Amina Y\.|Tobi B\.|peer-1/);
assert.doesNotMatch(leaderboard, /Prize Pool|prize pool|\+2x XP|1-Month Premium CBT Access/);
assert.doesNotMatch(gamification, /fetch\("\/api\/gamification\/award"/);
assert.match(gamification, /verified_activity_required/);
assert.doesNotMatch(gamification, /rpc\("record_learning_activity"/);
assert.match(gamification, /lifetime_xp: 0/);
assert.match(backfill, /BrainLab Luminary/);
assert.match(backfill, /process\.argv\.includes\("--apply"\)/);
assert.match(backfill, /ignoreDuplicates:\s*true/);
assert.match(profileAchievements, /BrainLab Luminary/);

console.log("Unified XP/leaderboard static checks passed.");
