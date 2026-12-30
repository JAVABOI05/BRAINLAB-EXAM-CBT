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


## Expanded award-source inventory (verified on implementation branch)

| Source | Current path | Current behavior / risk |
|---|---|---|
| CBT result page | `app/result/page.tsx` | Client calculates 50–125 XP and calls `awardStudentXp`; result ID may fall back to a timestamp. |
| CBT exam submission | `app/api/exam/submit/route.ts` | Separately matches a user by candidate name/phone and directly increments `lifetime_xp`; no XP ledger insert or stable idempotency. The submitted-session retry path invokes this helper again. |
| Self-practice | `app/self-practice/page.tsx` | Client calculates 20–40 XP and calls `awardStudentXp` after receiving the result. |
| Diagnostic | `app/cbt/diagnostic/page.tsx` | Client awards fixed 60 XP using a timestamp reference, so retries can create new references. |
| Challenge Arena competition | `app/challenge-arena/page.tsx` + `app/api/competition/competitions/[id]/submit-attempt/route.ts` | The client calls `awardStudentXp` after submit, while the server route already increments profile XP and inserts a separate ledger row. This is a potential double-award path; the server key includes `Date.now()`. |
| Verified assessment RPC | `record_verified_assessment_activity` in `20261029160000_verified_gamification_awards.sql` | Authenticated user-owned submitted attempt is verified and event-deduplicated before calling the generic activity function. This is the strongest existing verified path and should be retained/adapted. |
| Lesson/topic/quiz generic RPC | `record_learning_activity` | The privileged function computes fixed XP rules and calls atomic `award_user_xp`; however it is generic and accepts a caller-supplied reference/score. The later migration revokes authenticated direct execution, leaving service-role execution and the verified wrapper. |
| Daily quest reward | `claim_quest_reward` in `20261118190000_atomic_claim_quest_reward.sql` | Atomic quest-progress lock, ledger insert, profile increment and level recalculation exist. App service falls back to separate client-side writes when the RPC errors; remove that fallback as an award authority. |
| Arena individual/team matches | `20261107132000_arena_atomic_individual_match_finalization.sql`, `20261107115000_arena_atomic_team_match_finalization.sql`, and later policy migrations | Match-finalization SQL writes XP ledger entries with stable match-based keys. Must verify whether those SQL paths also update lifetime profile totals; ledger-only awards currently risk weekly/monthly inclusion without all-time lifetime inclusion. |
| Admin/backfill | `app/admin/gamification/page.tsx`, `scripts/backfill-candidate-gamification.ts` | Admin page reads ledger. Backfill script writes profile totals; it is not a live award path and must remain separate from routine awarding. |

### Additional confirmed findings
- `app/api/gamification/award/route.ts` uses service-role access, trusts `body.userId` when no authenticated user is present, trusts `body.amount`, and separately upserts profile and ledger. It uses a different 10-level ladder (150–5,000 XP).
- `app/api/exam/submit/route.ts` independently calculates XP and writes profile totals without writing the XP ledger. Its user matching by name/phone is not sufficient to establish authenticated ownership of the exam session.
- CBT result page and exam submission route both award XP for a CBT completion through separate mechanisms; the same completion may therefore be credited twice.
- Challenge Arena submit route already awards XP server-side, then the page calls the generic client award helper again. The two award paths use different idempotency schemes.
- The initial database migration's `award_user_xp` is transactionally useful (ledger + profile update) but performs a pre-check followed by a plain insert. The unique key prevents duplicate ledger rows, but concurrent retries can surface a uniqueness error rather than return the original award result.
- The initial leaderboard RPC uses rolling `now() - interval '7 days'` and `30 days'` for weekly/monthly totals. The inner query orders by score, but the outer `jsonb_agg` has no explicit `ORDER BY`; result order is therefore not guaranteed. Ties have no deterministic secondary sort.
- All-time leaderboard reads `user_gamification_profiles.lifetime_xp`, while weekly/monthly read `user_xp_ledger`. Any direct profile-only award is missing from weekly/monthly; any ledger-only Arena award is missing from all-time unless its match function also increments the profile.
- The leaderboard UI still contains obsolete prize-pool and “Play Arena (+2x XP)” claims. Both must be removed; no prize programme or 2x multiplier is currently approved.
- `getUserGamificationProfile` fabricates a 100 XP starter profile when no server profile/cache is found and asynchronously upserts it. This can introduce unearned XP and must be corrected without overwriting existing records.
- Current `user_profiles.xp` backward-compatibility consumers and any other profile-field dependencies must be mapped before removing or changing that mirror.

## Revised implementation sequence
1. Finish the award-source and read-consumer inventory, including match-finalization SQL and `user_profiles.xp` consumers.
2. Define one trusted atomic award contract that preserves existing profile lifetime XP and supports source-specific verification, stable idempotency, counters/streaks, and level recalculation.
3. Migrate CBT, self-practice, diagnostic, competition and quest flows to the trusted contract; remove duplicate client awards and fail-open fallback writes.
4. Align Arena match-finalization functions with the same lifetime aggregate and ledger accounting without re-awarding existing matches.
5. Update the agreed ten-level thresholds and leaderboard RPC ordering/window definitions; remove fabricated leaderboard data and obsolete UI claims.
6. Add unit, route and database tests; compare existing balances and period totals read-only before proposing any production migration.


## Verification notes for source migration design

- Self-practice is already submitted through `submit_self_practice(p_attempt_id, p_attempt_token, p_answers)`, which validates attempt ownership and token and calculates the result in PostgreSQL. This is a viable trusted point to award the existing 20–40 XP rule once, provided the current function's complete body and return contract are preserved.
- Legacy CBT uses `submit_exam(p_session, p_token, p_answers, p_auto, p_flagged)`. The server route receives a token and the database RPC validates/submits the session. The current post-submit helper separately identifies an account by matching candidate name/phone, which is not a sound award identity. The trusted award should be tied to the submitted session and the actual account owner, if one is securely associated.
- Organisation quizzes/competitions already have an attempt-bound verification RPC. Reuse this approach for other attempt types rather than adding a generic client-controlled award endpoint.
- Diagnostic currently has no persisted server-verified attempt reference in the visible client flow; its current timestamp-based reference and client-side fixed award are not adequate evidence. Need inspect the diagnostic data flow and design a server-created, user-owned completion record before migrating this source.
- Individual Arena match finalisation inserts ledger XP with stable match/user keys, but the inspected function contains no matching `user_gamification_profiles.lifetime_xp` update. Team finalisation migrations also show ledger writes; verify the latest deployed team function's profile behavior before changing it. Do not replay old matches or backfill totals automatically.
- The only identified writes to legacy `user_profiles.xp` are compatibility mirrors in `app/lib/gamification.ts` and the Challenge Arena submission route. No consumer read of this XP field was found in the repository search. Keep it until a complete schema/consumer check confirms removal is safe; preferably update it atomically from the canonical profile if still needed.
- The client helper currently performs an optimistic local cache update and fires endpoint, generic RPC, direct profile upsert, and compatibility mirror without awaiting or reconciling their results. It must become a server-confirmed cache refresh only, not an award authority.
- The fallback profile initializer uses 100 XP and a default completed-quiz count of 1 when no profile/cache exists. New profiles should start at 0 XP and counters should remain 0; existing stored profiles must never be overwritten by this initialization path.


## Implementation status on `fix/unified-xp-leaderboard`

Implemented in branch source (not applied to Supabase or production):
- Agreed ten-level ladder and level metadata recalculation without changing lifetime XP values.
- Canonical `award_user_xp` transaction with unique-key conflict handling, profile row locking, lifetime XP increment, level recalculation and badge reward.
- Generic verified learning activity now uses the canonical primitive and only increments counters/streaks on a newly inserted award.
- Self-practice award is performed in the same transaction as token/owner-verified grading.
- CBT sessions are bound to the authenticated user at launch; submission awards use the stored session owner and a stable session key.
- Competition attempts use the canonical primitive with the verified participant attempt ID; duplicate client award was removed.
- Individual and team Arena match finalizers now call the canonical primitive with stable match/user keys.
- Quest reward SQL calls the canonical primitive; the application no longer falls back to separate client-side ledger/profile writes.
- Diagnostic question bank is shared with server code; authenticated diagnostic attempts store a server-owned answer key and are awarded once after a complete verified submission.
- The client-controlled generic award endpoint is disabled.
- Leaderboard RPC now explicitly orders JSON aggregation with deterministic tie-breaks; period windows remain rolling 7-day and 30-day.
- Fabricated leaderboard entries and obsolete prize/multiplier claims are removed; leaderboard errors are no longer presented as a genuine empty period.

### Important limitations requiring review
- Historical lifetime balances are intentionally untouched. Earlier read-only reconciliation found lifetime XP greater than ledger totals for many profiles, so the missing historical awards cannot safely be inferred or backfilled from the ledger alone. All-time remains based on preserved `lifetime_xp`; weekly/monthly become fully consistent for awards after this cutover, while historical period totals may omit legacy profile-only awards.
- Historical Arena match ledger rows written before this cutover may not have been reflected in lifetime profiles. They are not replayed or backfilled automatically because doing so could double-credit users.
- Pre-migration CBT sessions have no authenticated `user_id` binding and therefore will not receive a new account XP award on completion. New sessions are bound at launch.
- The diagnostic reward is still the existing fixed 60 XP, but now requires a server-created attempt, all 10 answers and a minimum 30-second elapsed time; it is limited to one registered attempt per user per day.
- The `user_profiles` table is not present in the inspected production schema, so it is deliberately not part of the canonical write transaction. `user_gamification_profiles` is the XP profile authority.

### Verification gate
- A static regression script is added to `npm run test:xp` and the repository `verify` script.
- Full test/typecheck/build execution has not yet been confirmed. GitHub source edits are branch-only; a local clone attempt could not resolve GitHub from the execution environment.
- No Supabase migration has been executed, no production data has been changed, and no merge or deployment has occurred.
- Before merge: run CI/typecheck/build, inspect every SQL migration against the live schema, perform read-only pre/post XP reconciliation, and review migration order/rollback implications.


### Final accounting refinements
- The canonical award primitive now updates lifetime XP, level, streak, longest streak, quiz count, perfect-score count and competition wins atomically with the ledger insert. Source wrappers no longer repeat those profile metric updates.
- CBT, self-practice and competition use their former stable client idempotency key formats where possible, preventing a retry after cutover from re-awarding an activity that already has a legacy ledger row. Competition also recognizes the old timestamp-key server rows by their stored competition metadata.
- Diagnostic submission checks for an existing legacy diagnostic ledger award on the same day before issuing the new server-owned attempt reward.
- The legacy backfill script is now read-only unless explicitly passed `--apply`, uses the agreed ten levels, removes its arbitrary 25 XP starter award, and inserts only missing profiles rather than overwriting existing balances.
