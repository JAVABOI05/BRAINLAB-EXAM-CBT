-- Candidate-safe assessment metadata lookup.
-- Bypasses organisation-membership RLS only for a tightly allow-listed metadata payload.
-- Question content, answer keys, access-code hashes, and administrative fields are never returned.

create or replace function public.get_candidate_assessment_metadata(p_assessment_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_assessment public.learning_assessments%rowtype;
begin
  if auth.uid() is null then
    return null;
  end if;

  select *
    into v_assessment
  from public.learning_assessments a
  where a.id = p_assessment_id
    and a.is_published is true
    and a.status = 'open'
    and (a.starts_at is null or a.starts_at <= now())
    and (a.ends_at is null or a.ends_at > now())
    and (
      a.organisation_id is null
      or exists (
        select 1
        from public.learning_organisations o
        where o.id = a.organisation_id
          and o.status = 'active'
      )
    );

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'id', v_assessment.id,
    'title', v_assessment.title,
    'description', v_assessment.description,
    'assessment_type', v_assessment.assessment_type,
    'question_count', v_assessment.question_count,
    'duration_seconds', v_assessment.duration_seconds,
    'max_attempts', v_assessment.max_attempts,
    'access_code_required', v_assessment.access_code_required,
    'result_release', v_assessment.result_release,
    'theme', v_assessment.theme,
    'anti_tab_enabled', v_assessment.anti_tab_enabled,
    'anti_tab_grace_seconds', v_assessment.anti_tab_grace_seconds,
    'leaderboard_enabled', v_assessment.leaderboard_enabled,
    'status', v_assessment.status
  );
end;
$function$;

revoke all on function public.get_candidate_assessment_metadata(uuid) from public;
revoke all on function public.get_candidate_assessment_metadata(uuid) from anon;
grant execute on function public.get_candidate_assessment_metadata(uuid) to authenticated;

comment on function public.get_candidate_assessment_metadata(uuid) is
  'Returns only candidate-safe metadata for a published, open assessment; intentionally does not require organisation membership.';
