-- ROLLBACK (not a migration; never place this file in supabase/migrations).
-- Restores the previous, unnecessary TRUNCATE / TRIGGER / REFERENCES privileges for signed-in users.
grant truncate, references, trigger on table public.learning_assessments to authenticated;
