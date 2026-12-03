# Consolidated Learning-Assessment & CBT Security Findings (Updated)

**Date:** 2026-12-04  
**Status:** Proposed remediation prepared on review branch `fix/learning-assessment-security-remediation` (NO SQL applied to staging or production; NO push/merge/deploy performed).  
**Supersedes:** Prior draft findings in [`docs/SECURITY-RECONCILIATION.md`](file:///C:/Users/hp/Downloads/BRAINLAB-EXAM-CBT/docs/SECURITY-RECONCILIATION.md) (retained intact for historical audit trail; superseded where noted below).

---

## 1. Provenance Correction (F1 Legacy Exam-Code Fallback)

Earlier handoff notes attributed the legacy CBT exam-code fallback in `start_organisation_assessment` ambiguously. Fresh migration-history verification confirms:

- **Actual Provenance:** The fallback branch querying `public.access_codes` inside `start_organisation_assessment` was introduced in **`supabase/migrations/20261103213000_learning_assessment_hub_enhancements.sql`** (the Learning Assessment Hub overhaul), without a documented compatibility requirement.
- **Live Staging Verification:** Read-only aggregate checks on `BrainLabCBT-Staging` (`eusgwsuoloomphebrepe`) confirmed 0 code-required assessments, 0 attempts on code-required assessments, 0 legacy codes consumed by assessments, and 0 `learning_access_codes` issued. All app code-issuance paths write `learning_access_codes`.
- **Remediation (F1):** [`20261129130000_remove_legacy_exam_code_fallback_from_assessment_start.sql`](file:///C:/Users/hp/Downloads/BRAINLAB-EXAM-CBT-handoff/supabase/migrations/20261129130000_remove_legacy_exam_code_fallback_from_assessment_start.sql) removes the `access_codes` fallback branch while preserving the rest of the live `start_organisation_assessment` definition byte-for-byte.

---

## 2. Consolidated Findings & Remediation Status

| ID | Domain | Finding | Severity | Status on Review Branch |
|---|---|---|---|---|
| **F1** | Learning Assessments | `start_organisation_assessment` accepted and consumed unused legacy CBT `access_codes` when no scoped `learning_access_codes` matched | High | **Proposed migration + PGlite tests** (`20261129130000`) |
| **F2** | Learning Assessments | `authenticated` held table-wide `SELECT` on `learning_assessments`, exposing `custom_questions` (answer keys) via PostgREST | High | **Proposed migration + PGlite tests** (`20261129130200`) |
| **F3** | Learning Assessments | `authenticated` held unused `TRUNCATE`, `TRIGGER`, and `REFERENCES` privileges on `learning_assessments` | Medium | **Proposed migration + PGlite tests** (`20261129130100`) |
| **S1** | Assessment Scheduling | `submit_organisation_assessment` merged late `p_answers` after `deadline_at` with no cutoff; `start_organisation_assessment` did not cap `deadline_at` at `ends_at`; `save_organisation_assessment_progress` did not check `ends_at` | Medium | **Proposed migration + PGlite tests** (`20261204000000`) |
| **D2** | Assessment Entry | Non-member candidates with a valid scoped code cannot load `learning_assessments` metadata due to org-member RLS | Medium | **Design documented** (`get_assessment_entry` RPC; separate PR) |
| **C1–C5** | Legacy CBT Exam Start | Hardcoded staging master-code fallback in routes (C1, dormant); public execute grants on `mark_access_code_used` (C2) & `validate_and_use_access_code` (C3); phone-only throttle on `check_access_code` (C4); non-constant-time compare (C5) | Medium–High | **7-day Staging API log investigation completed** (see Section 3); design ready for separate PR |

---

## 3. Seven-Day Legacy API-Log Investigation (`BrainLabCBT-Staging`)

Executed read-only against `BrainLabCBT-Staging` (`eusgwsuoloomphebrepe`) across **7 consecutive 24-hour UTC windows** (`2026-11-26T23:15:32Z` → `2026-12-03T23:15:32Z`) using `supabase logs --remote --service edge`:

- **`validate_and_use_access_code`:** **0 calls** across all 7 days. Confirms no active internal or external caller on Staging.
- **`mark_access_code_used`:** **15 calls** (all on `2026-11-28` between `19:00:12Z` and `20:16:46Z`). Every call returned `200`, originated from `user_agent = node`, `x_client_info = brainlab-cbt-ai-generator`, and authenticated with `role = service_role` (matching `app/api/exam/start/route.ts`). **0 `anon` or `authenticated` calls** were observed.

*Note:* Production (`bupkyppvtkrmzmluzjmf`) logs were not queried under the strict read/change boundary for this handoff. Before revoking `anon`/`authenticated` execute on `validate_and_use_access_code` or `mark_access_code_used` in Production, run the same 7-day read-only `edge` log check against `bupkyppvtkrmzmluzjmf` with explicit approval.

---

## 4. Rollback & Release Safety

- All proposed migrations live in `supabase/migrations/` and all rollback scripts live in `supabase/rollbacks/` (outside `supabase/migrations/`).
- No SQL has been executed against Staging or Production.
- Existing CBT exam flows, authentication, payments, and assessment scoring remain untouched.
