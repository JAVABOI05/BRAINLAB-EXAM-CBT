-- Custom assessment question IDs are local to the assessment snapshot, not
-- public.questions IDs. Do not write them to question_exposure_history, whose
-- question_id has a foreign key to public.questions(id).

create or replace function public.record_learning_attempt_question_exposure()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_surface text;
begin
  -- Custom Builder and CSV questions use assessment-local sequential IDs.
  -- Tracking those IDs as Question Bank exposure can violate the FK (or,
  -- worse, collide with unrelated Question Bank IDs).
  if new.assessment_id is not null and exists (
    select 1
    from public.learning_assessments a
    where a.id = new.assessment_id
      and a.question_source in ('custom_builder', 'csv_import')
  ) then
    return new;
  end if;

  v_surface := case
    when new.attempt_type = 'self_practice' then 'self_practice'
    when new.attempt_type = 'competition' then 'competition'
    else 'organisation_quiz'
  end;

  insert into public.question_exposure_history (
    user_id,
    question_id,
    surface,
    attempt_id
  )
  select new.user_id, q.qid, v_surface, new.id
  from unnest(new.selected_question_ids) as q(qid)
  on conflict (user_id, question_id, surface, attempt_id) do nothing;

  return new;
end;
$function$;
