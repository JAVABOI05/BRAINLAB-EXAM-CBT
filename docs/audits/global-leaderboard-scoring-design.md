# Global Leaderboard and Gamification Scoring — Audit Design

## Status
Design and safety specification only. This document does not authorize production database changes, historical XP edits, or deployment.

## Product principles
1. Academic performance is the primary basis of academic ranking.
2. Consistency and meaningful participation are secondary.
3. XP remains a separate activity/reward currency and must not be presented as an academic score.
4. Levels describe progression; streaks describe consistency; badges recognise achievements.
5. No leaderboard prizes or prize claims are currently offered. Remove obsolete prize messaging when the UI change is approved.
6. Preserve all historical XP, profiles, badges, streaks, and assessment records during migration.

## Proposed ranking model
Academic Achievement Index (AAI), proposed weighting:
- 80% verified academic performance.
- 20% learning consistency.

The weighting is a product proposal, not an implementation-ready formula. Before coding, define:
- Eligible assessment types and minimum evidence requirements.
- Normalisation across assessment lengths, difficulty, and subject mix.
- Treatment of retakes, incomplete/invalid attempts, and collusion/abuse signals.
- Time windows and decay/recency policy for All-Time, Monthly, and Weekly.
- Minimum sample size and provisional/unranked states for new learners.
- Deterministic tie-breakers.
- Privacy-safe display and student visibility rules.

Do not derive AAI from historical lifetime XP. Historical XP is not sufficient evidence of academic performance.

## XP accounting target architecture
- One trusted server-side award service.
- Client requests identify a completed activity; clients never choose recipient IDs or award amounts.
- Award amount is calculated from trusted server-side result data and a versioned rule set.
- Award, idempotency claim, ledger insert, and profile aggregate update occur atomically in one database transaction.
- Unique idempotency key per user + source activity/result; retries return the original award without incrementing balances.
- Ledger is the auditable source of truth; lifetime and period totals are transactionally maintained or derived consistently.
- Admin adjustments, if supported, require explicit reason, actor, audit record, and separate adjustment activity type.
- No arbitrary client-side direct updates to lifetime XP.

## Existing data findings to preserve for reconciliation
Read-only inspection of the connected project found:
- 206 gamification profiles.
- 421 XP ledger rows totalling 13,574 XP.
- Profile lifetime XP totals 28,866.
- 70 profiles have lifetime XP greater than their ledger sum; aggregate difference is 15,292 XP.
- 241 verified award events (239 quiz events, 2 competition events).
- No duplicate non-empty ledger idempotency keys in the inspected snapshot.
- All inspected ledger rows had positive amounts.
These figures are a dated audit snapshot and must be rechecked immediately before any migration. The difference is not proof of fraud or invalid awards; it may include legitimate legacy/unlogged awards.

## Required reconciliation process
1. Export and securely retain a read-only snapshot of profile balances, ledger entries, verified award events, relevant exam/quiz/practice/competition result records, and timestamps.
2. Classify profile-ledger differences as explainable legacy, legitimate unlogged award, duplicate/incorrect award, or unresolved.
3. Do not reduce balances or delete ledger rows automatically.
4. Where evidence is incomplete, preserve the existing displayed XP and mark the balance internally as legacy/unreconciled; do not use it as AAI evidence.
5. Produce a per-user reconciliation report for review before any backfill.
6. Any backfill must be idempotent, reversible where possible, and separately approved.

## Security and correctness requirements
- Authenticate and authorise the acting user on every award request.
- Never accept a target user ID or XP amount as authoritative from an untrusted client.
- Validate ownership of the completed activity and its final server-stored result.
- Enforce database uniqueness for idempotency.
- Use transaction-safe updates to prevent ledger/profile drift.
- Rate-limit and log suspicious repeat requests.
- Ensure retries, duplicate callbacks, and concurrent requests cannot double-award.
- Add tests for unauthenticated calls, cross-user attempts, forged amounts, duplicate attempts, concurrent retries, and failed transactions.

## Leaderboard requirements
- SQL must explicitly order aggregate arrays at the aggregation step, not rely on subquery order.
- Use a deterministic secondary sort (for example, stable user identifier) after score.
- Podium and table must consume the same ordered result.
- All-Time, Monthly, and Weekly must clearly state which score they display.
- Period calculations must use consistent timezone and boundary rules.
- Empty, tied, new, and out-of-top-50 users must be handled.
- The current user must be able to locate their own position without changing global rank ordering.

## Rollout sequence
1. Finish source inventory and reconciliation report.
2. Agree exact AAI formula and eligibility rules.
3. Implement central XP service and atomic database operation behind tests.
4. Add read-only shadow AAI calculation and compare outputs without affecting rankings.
5. Fix leaderboard ordering and labels.
6. Remove obsolete prize banner and unverified multiplier claims.
7. Validate on staging/test accounts and obtain owner review.
8. Only after explicit approval, plan production migration and rollout.

## Explicit non-goals
- No production SQL execution or migration in this audit stage.
- No reset or mass rewrite of XP, levels, badges, or streaks.
- No automatic award of prizes.
- No deployment or merge without review and approval.
