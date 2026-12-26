-- Fix unsupported JSONB object length function in assessment results.
-- Keep this as a new migration so already-applied migration history remains immutable.
CREATE OR REPLACE FUNCTION public.get_organisation_assessment_results(p_assessment_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user uuid := auth.uid();
  a public.learning_assessments%rowtype;
  v_rows jsonb;
begin
  if v_user is null then
    return public._err('authentication_required','Sign in to view assessment results.');
  end if;

  select * into a from public.learning_assessments where id = p_assessment_id;
  if not found then
    return public._err('assessment_missing','Assessment not found.');
  end if;

  if not (
    public.learning_can_manage_all()
    or (a.organisation_id is not null and public.learning_can_manage_organisation(a.organisation_id))
    or public.admin_has_permission('analytics.read')
    or public.admin_has_permission('cbt.results.read')
  ) then
    raise exception 'Insufficient permission' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'attempt_id', p.id,
    'user_id', p.user_id,
    'attempt_number', p.attempt_number,
    'status', p.status,
    'score', p.score,
    'total', p.total,
    'percentage', case when coalesce(p.total, 0) > 0 then round((p.score / p.total) * 100, 2) else null end,
    'started_at', p.started_at,
    'submitted_at', p.submitted_at,
    'deadline_at', p.deadline_at,
    'auto_submitted', p.auto_submitted,
    'answer_count', (select count(*) from jsonb_object_keys(coalesce(p.answers, '{}'::jsonb)))
  ) order by p.started_at desc), '[]'::jsonb)
  into v_rows
  from public.learning_practice_attempts p
  where p.assessment_id = a.id;

  return jsonb_build_object(
    'ok', true,
    'assessment_id', a.id,
    'title', a.title,
    'result_release', a.result_release,
    'attempts', v_rows
  );
end;
$function$;

REVOKE ALL ON FUNCTION public.get_organisation_assessment_results(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_organisation_assessment_results(uuid) TO authenticated, service_role;
