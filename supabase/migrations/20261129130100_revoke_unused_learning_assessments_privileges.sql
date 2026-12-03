-- PROPOSED - NOT APPLIED. Requires explicit approval before running on any database.
--
-- F3: remove table privileges that signed-in users hold on learning_assessments but never need.
--
-- Staging audit (read-only): learning_assessments is the only one of 140 public tables where the
-- 'authenticated' role holds TRUNCATE, TRIGGER and REFERENCES (left over from a blanket GRANT ALL in
-- 20261103213000). These privileges are not governed by row-level security. The Data API cannot issue
-- TRUNCATE, so this is defence in depth, not an open hole.
--
-- The application only uses SELECT / INSERT / UPDATE / DELETE, which are NOT touched here
-- (row-level security continues to govern them). Idempotent.
--
-- Rollback: supabase/rollbacks/20261129130100_revoke_unused_learning_assessments_privileges.rollback.sql

revoke truncate, references, trigger on table public.learning_assessments from authenticated;
