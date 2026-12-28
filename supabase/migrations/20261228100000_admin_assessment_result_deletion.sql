-- Allow authorised assessment administrators to remove one result or all results
-- for a selected assessment. The assessment and its configuration are never deleted.

CREATE OR REPLACE FUNCTION public.delete_organisation_assessment_result(p_attempt_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_attempt public.learning_practice_attempts%rowtype;
  v_assessment public.learning_assessments%rowtype;
  v_email text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING errcode = '42501';
  END IF;

  SELECT * INTO v_attempt
  FROM public.learning_practice_attempts
  WHERE id = p_attempt_id
    AND attempt_type IN ('organisation_quiz', 'competition')
  FOR UPDATE;

  IF NOT FOUND OR v_attempt.assessment_id IS NULL THEN
    RETURN public._err('result_missing', 'Assessment result not found.');
  END IF;

  SELECT * INTO v_assessment
  FROM public.learning_assessments
  WHERE id = v_attempt.assessment_id;

  IF NOT FOUND THEN
    RETURN public._err('assessment_missing', 'The assessment for this result no longer exists.');
  END IF;

  IF NOT (
    public.learning_can_manage_all()
    OR (v_assessment.organisation_id IS NOT NULL AND public.learning_can_manage_organisation(v_assessment.organisation_id))
    OR public.admin_has_permission('analytics.read')
    OR public.admin_has_permission('cbt.results.read')
  ) THEN
    RAISE EXCEPTION 'Insufficient permission' USING errcode = '42501';
  END IF;

  SELECT email INTO v_email FROM auth.users WHERE id = v_actor;

  DELETE FROM public.learning_practice_attempts WHERE id = v_attempt.id;

  INSERT INTO public.audit_logs(admin_email, action, target_table, target_id, details)
  VALUES (
    v_email,
    'assessment_result_deleted',
    'learning_practice_attempts',
    v_attempt.id::text,
    jsonb_build_object(
      'assessment_id', v_attempt.assessment_id,
      'assessment_title', v_assessment.title,
      'candidate_user_id', v_attempt.user_id,
      'attempt_number', v_attempt.attempt_number
    )
  );

  RETURN jsonb_build_object('ok', true, 'deleted_count', 1, 'attempt_id', v_attempt.id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.delete_organisation_assessment_results(p_assessment_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_assessment public.learning_assessments%rowtype;
  v_deleted integer := 0;
  v_email text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING errcode = '42501';
  END IF;

  SELECT * INTO v_assessment
  FROM public.learning_assessments
  WHERE id = p_assessment_id
  FOR SHARE;

  IF NOT FOUND THEN
    RETURN public._err('assessment_missing', 'Assessment not found.');
  END IF;

  IF NOT (
    public.learning_can_manage_all()
    OR (v_assessment.organisation_id IS NOT NULL AND public.learning_can_manage_organisation(v_assessment.organisation_id))
    OR public.admin_has_permission('analytics.read')
    OR public.admin_has_permission('cbt.results.read')
  ) THEN
    RAISE EXCEPTION 'Insufficient permission' USING errcode = '42501';
  END IF;

  SELECT email INTO v_email FROM auth.users WHERE id = v_actor;

  DELETE FROM public.learning_practice_attempts
  WHERE assessment_id = v_assessment.id
    AND attempt_type IN ('organisation_quiz', 'competition');
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  INSERT INTO public.audit_logs(admin_email, action, target_table, target_id, details)
  VALUES (
    v_email,
    'assessment_results_bulk_deleted',
    'learning_practice_attempts',
    v_assessment.id::text,
    jsonb_build_object(
      'assessment_id', v_assessment.id,
      'assessment_title', v_assessment.title,
      'deleted_count', v_deleted
    )
  );

  RETURN jsonb_build_object('ok', true, 'deleted_count', v_deleted, 'assessment_id', v_assessment.id);
END;
$function$;

REVOKE ALL ON FUNCTION public.delete_organisation_assessment_result(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_organisation_assessment_results(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_organisation_assessment_result(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.delete_organisation_assessment_results(uuid) TO authenticated, service_role;
