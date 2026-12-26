import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const runner = read("app/assessments/[id]/page.tsx");
const adminPage = read("app/admin/organised-assessments/page.tsx");
const createRoute = read("app/api/admin/assessments/route.ts");

// Timer submission must read the live answer ref, not a render-time closure.
assert.match(runner, /const answersRef = useRef<Record<string, string>>\(\{\}\)/);
assert.match(runner, /answersRef\.current = nextAnswers/);
assert.match(runner, /p_answers: answersRef\.current/);
assert.match(runner, /submitInFlightRef\.current/);
assert.match(runner, /if \(!attemptId \|\| !attemptToken \|\| submitInFlightRef\.current\) return/);
assert.match(runner, /clearTimeout\(autoSaveTimerRef\.current\)/);
assert.match(runner, /remaining <= 0/);
assert.match(runner, /\[phase, deadline, handleAutoSubmit\]/);
assert.match(runner, /\}, \[attemptId, attemptToken\]\)/);

// A post-submit XP/activity failure must not revert an already committed attempt.
assert.match(runner, /submission is already committed/i);
assert.match(runner, /catch \(awardException\)/);
assert.match(runner, /setPhase\("completed"\)/);

// Both direct-copy and WhatsApp sharing must lead to the actual assessment and carry its code.
assert.match(adminPage, /assessments\/\$\{newlyCreatedCode\.id\}\?code=/);
assert.doesNotMatch(adminPage, /Link: https:\/\/www\.brainlabacademy\.com\.ng\/cbt/);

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

console.log("Assessment launch remediation source checks passed.");
