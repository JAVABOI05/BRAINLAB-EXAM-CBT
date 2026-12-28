-- Access-code OFF means open access for any authenticated candidate.
-- Organisation membership must not act as a hidden second access-code requirement.
-- Access-code ON continues to require and validate a code in the existing block below.

do $migration$
declare
  v_definition text;
  v_old text := $old$
    IF NOT a.access_code_required AND NOT EXISTS (
      SELECT 1 FROM public.learning_organisation_members m
      WHERE m.organisation_id = a.organisation_id AND m.user_id = v_user AND m.status = 'active'
    ) THEN
      RETURN public._err('organisation_membership_required', 'Institutional membership is required for this assessment.');
    END IF;
$old$;
begin
  select pg_get_functiondef('public.start_organisation_assessment(uuid,text)'::regprocedure)
    into v_definition;

  if position(v_old in v_definition) = 0 then
    raise exception 'Expected organisation membership gate was not found; refusing to alter start_organisation_assessment.';
  end if;

  v_definition := replace(
    v_definition,
    v_old,
    '    -- Open-access mode: any authenticated candidate may proceed. If a code is required, it is validated below.' || E'\n'
  );

  execute v_definition;
end;
$migration$;

comment on function public.start_organisation_assessment(uuid, text) is
  'Starts an organisation assessment. Authenticated candidates may join without institutional membership when access codes are disabled; when enabled, the assessment-specific code is required and validated.';
