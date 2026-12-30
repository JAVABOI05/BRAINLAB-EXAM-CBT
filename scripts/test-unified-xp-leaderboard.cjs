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
const competitionRoute = read("app/api/competition/competitions/[id]/submit-attempt/route.ts");
const leaderboard = read("app/leaderboard/page.tsx");
const migration = read("supabase/migrations/20261230090000_unified_gamification_levels.sql");

for (const [level, name, xp] of levels) {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  assert.match(gamification, new RegExp(`level: ${level}, name: "${escapedName}", min_xp: ${xp}`));
  assert.match(awardRoute, new RegExp(`level: ${level}, name: "${escapedName}", min_xp: ${xp}`));
  assert.ok(migration.includes(`(${level}, '${name}', ${xp})`), `Migration missing level ${level}`);
}
assert.match(examRoute, /BrainLab Luminary/);
assert.match(competitionRoute, /BrainLab Luminary/);

assert.doesNotMatch(gamification, /Chidinma O\.|Amina Y\.|Tobi B\.|peer-1/);
assert.doesNotMatch(leaderboard, /Prize Pool|prize pool|\+2x XP|1-Month Premium CBT Access/);
assert.match(migration, /lifetime_xp/);
assert.doesNotMatch(migration, /SET\s+lifetime_xp\s*=/i);

console.log("Unified XP/leaderboard static checks passed.");
