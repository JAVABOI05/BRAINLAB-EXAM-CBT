# Unified XP and Leaderboard Upgrade — Implementation Audit

Status: implementation branch opened; no application or database code changed yet.

## Product decisions
- Preserve every student's existing lifetime XP. No resets or automatic balance reductions.
- Lifetime XP is the all-time leaderboard score.
- Weekly and monthly leaderboards rank XP earned within their respective rolling periods, using the same trusted XP-award ledger.
- Agreed level thresholds:
  1. Beginner — 0
  2. Learner — 100
  3. Achiever — 300
  4. Scholar — 700
  5. Elite Scholar — 1,500
  6. BrainLab Legend — 3,000
  7. Master Scholar — 4,000
  8. Grand Scholar — 5,500
  9. Apex Scholar — 7,500
  10. BrainLab Luminary — 10,000
- No leaderboard prizes are currently offered. Do not show prize claims.

## Confirmed code risks on main
1. `app/lib/gamification.ts` calculates a different 10-level ladder (200–35,000 XP) from the database's existing six-level ladder. This function is also used by quest fallback logic.
2. `awardStudentXp` optimistically changes local cache, then fires three independent persistence paths: `/api/gamification/award`, `record_learning_activity`, and a direct profile upsert. These are not a safe single-award transaction and can create duplicate or divergent accounting.
3. `awardStudentXp` accepts a client-provided amount and optional user ID. The server must derive identity from the authenticated session and validate the completed activity/result; never trust a client amount or recipient ID.
4. `awardStudentXp` reports a successful local award before persistence completes, so failed server writes can leave the UI showing XP that was never stored.
5. `getGamificationLeaderboard` substitutes fabricated sample learners when the RPC returns an empty list. Empty/error states must not invent leaderboard members.
6. The competition submit route directly increments profile lifetime XP and separately inserts a ledger row using a timestamp-based idempotency key. The pair is not atomic and retry protection is weak.
7. Quest reward code contains a client-side fallback that independently inserts the ledger and updates the profile; this must not remain an alternate XP-awarding authority if the primary RPC fails.
8. The leaderboard RPC must be inspected and corrected so aggregation explicitly orders JSON rows and applies deterministic tie-breakers. Podium and table must use the same ordered dataset.
9. Weekly/monthly calculations can only be trustworthy when every award source writes to the same ledger once, with consistent UTC window boundaries and a documented definition (rolling 7/30 days).

## Required architecture
- One trusted server/database award primitive for every XP source.
- Award amount derived from trusted server-side result/configuration, not a client-supplied integer.
- Authenticated actor identity and activity ownership validated server-side.
- Atomic transaction: idempotency claim + ledger insert + profile aggregate/level update + streak/count update.
- Unique stable idempotency key per user and source activity/result. Repeated submissions return the original award without adding XP again.
- Ledger insert and lifetime profile update succeed or fail together.
- Profile lifetime XP remains compatible with existing stored balances; reconciliation/backfill is report-only until separately approved.
- Admin corrections, if any, must be separately authorised and auditable with actor and reason.

## Acceptance tests
- Each supported XP source (CBT exam, diagnostic, self-practice, learning quiz/lesson, competition individual/team, quest, any other live award source) contributes to lifetime XP and ledger exactly once.
- Replaying an activity, retrying a request, or double-clicking does not duplicate XP.
- Concurrent distinct awards do not lose increments.
- Failed persistence does not display a confirmed award.
- Weekly/monthly totals include all award sources exactly once and exclude awards outside the period.
- All-time podium and table share the same deterministic order; tie-breaking is stable.
- Empty/error leaderboard states show a truthful empty/error state, not sample students.
- All ten level names/thresholds agree in database, API and UI; progression tests cover every boundary.
- Existing XP totals and unrelated profile fields remain unchanged during the rollout.

## Rollout safety
- Build and test on this branch first.
- Add/adjust SQL migrations and tests in source control only after full call-site and schema review.
- Do not execute migrations against the production database, merge, or deploy without explicit review/approval.
- Shadow-check new weekly/monthly calculations against existing data before switching the UI.
