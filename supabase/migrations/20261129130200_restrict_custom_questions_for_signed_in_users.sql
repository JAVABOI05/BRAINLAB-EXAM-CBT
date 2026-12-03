-- PROPOSED - NOT APPLIED. Requires explicit approval before running on any database.
--
-- F2: stop signed-in users from reading assessment answer keys through the Data API.
--
-- Problem: learning_assessments.custom_questions stores each custom question with its correct_answer.
-- The signed-in read policy returns whole rows, so any signed-in learner (public assessments) or active
-- organisation member (organisation assessments) could request custom_questions directly.
--
-- Change: 'authenticated' keeps SELECT on every column EXCEPT custom_questions (column-level grants).
-- Unaffected: SECURITY DEFINER RPCs (start/save/submit read the column as the function owner),
-- service_role and the admin API routes (server-side service-role client), all browser call sites
-- (every one uses an explicit column list without custom_questions).
-- Fail-closed: a column added later is NOT readable by 'authenticated' until it is granted explicitly.
-- Idempotent: the grant list is rebuilt from the live column list on every run.
--
-- Rollback: supabase/rollbacks/20261129130200_restrict_custom_questions_for_signed_in_users.rollback.sql

do $$
declare
  v_columns text;
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'learning_assessments' and column_name = 'custom_questions'
  ) then
    raise notice 'learning_assessments.custom_questions not found; nothing to restrict';
    return;
  end if;

  select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
    into v_columns
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'learning_assessments'
    and column_name <> 'custom_questions';

  -- Clears table-level and column-level SELECT for authenticated, then re-grants the safe columns.
  revoke select on table public.learning_assessments from authenticated;
  execute format('grant select (%s) on table public.learning_assessments to authenticated', v_columns);
end
$$;
