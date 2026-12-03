-- ROLLBACK (not a migration; never place this file in supabase/migrations).
-- Restores the anonymous metadata exposure recorded in 20261127162000 / 20261127162637.
-- WARNING: this re-opens anonymous (signed-out) API access to published assessment metadata.
alter table public.learning_assessments
  drop constraint if exists learning_assessments_requires_sign_in_check;

drop policy if exists learning_assessments_read_published_anon
  on public.learning_assessments;
create policy learning_assessments_read_published_anon
  on public.learning_assessments
  for select to anon
  using (is_published is true and status = 'open' and organisation_id is null);

grant select (id, slug, title, description, instructions, assessment_type,
  question_count, duration_seconds, max_attempts, access_code_required,
  result_release, is_published)
  on table public.learning_assessments to anon;

grant select on public.public_learning_assessment_metadata to anon;
