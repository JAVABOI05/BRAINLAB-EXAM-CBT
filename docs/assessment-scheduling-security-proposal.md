# Assessment Scheduling Security Proposal (Approved Decisions & Autosave Inspection)

**Status:** Implementation & rollback prepared for review (`20261204000000_enforce_assessment_scheduling_deadlines.sql`). NOT applied to any database.

---

## 1. Approved Security Decisions Applied

1. **10-Second Submission Grace Period:** `submit_organisation_assessment` merges incoming `p_answers` only when `v_effective_deadline IS NULL OR now() <= v_effective_deadline + interval '10 seconds'`. Beyond `v_effective_deadline + 10s`, incoming `p_answers` are ignored and scoring runs strictly on already-saved `a.answers` (`auto_submitted = true`).
2. **Absolute Hard Stop at `ends_at`:**
   - `start_organisation_assessment` caps `deadline_at` at `ends_at`.
   - `save_organisation_assessment_progress` rejects saves when `now() >= a.deadline_at` (`attempt_expired`) OR `now() >= cfg.ends_at` (`assessment_closed`).
   - `submit_organisation_assessment` computes `v_effective_deadline = LEAST(a.deadline_at, cfg.ends_at)` (falling back to whichever is non-null).
3. **Null Duration Uses `ends_at`:** When `duration_seconds IS NULL` and `ends_at IS NOT NULL`, `deadline_at = a.ends_at`.
4. **Unlimited Duration Preserved Only When Both Are Null:** `deadline_at` is `NULL` only when both `duration_seconds IS NULL` and `ends_at IS NULL`.

---

## 2. Frontend Autosave Inspection (`app/assessments/[id]/page.tsx`)

Inspected `handleSelectOption` and `submitAttempt` in `app/assessments/[id]/page.tsx`:
- **Autosave Cadence:** `handleSelectOption` debounces `save_organisation_assessment_progress` by **`1200ms`** (`1.2s`) after each option click (`autoSaveTimerRef.current`).
- **Why the 10s Grace Period Is Essential:** If a candidate selects an answer within the final `< 1.2s` before `deadline_at`, the debounced autosave has not yet fired when the countdown timer triggers `submitAttempt()`. Without the 10-second submission grace period, that final answer (present in `p_answers` on `submit_organisation_assessment`) would be silently dropped.
- **Race-Condition Fix:** `submitAttempt()` previously did not cancel a pending `autoSaveTimerRef.current` timeout before calling `submit_organisation_assessment`. Cancelling `autoSaveTimerRef.current` on submit prevents a stale `save_organisation_assessment_progress` RPC from firing concurrently with submission.

---

## 3. Optional In-Progress Backfill (Requires Explicit Approval)

If any `in_progress` attempts exist in Staging/Production that started before this migration with `deadline_at IS NULL` or `deadline_at > ends_at`, run the read-only count first before any data backfill:

```sql
SELECT count(*)
FROM public.learning_practice_attempts p
JOIN public.learning_assessments a ON a.id = p.assessment_id
WHERE p.status = 'in_progress'
  AND a.ends_at IS NOT NULL
  AND (p.deadline_at IS NULL OR p.deadline_at > a.ends_at);
```
