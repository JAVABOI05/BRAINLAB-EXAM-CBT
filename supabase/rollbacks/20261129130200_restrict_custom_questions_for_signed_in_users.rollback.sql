-- ROLLBACK (not a migration; never place this file in supabase/migrations).
-- Restores table-wide SELECT for signed-in users, INCLUDING custom_questions (answer keys).
-- WARNING: this re-opens finding F2.
grant select on table public.learning_assessments to authenticated;
