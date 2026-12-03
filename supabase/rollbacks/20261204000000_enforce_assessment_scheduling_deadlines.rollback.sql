-- Rollback for 20261204000000_enforce_assessment_scheduling_deadlines.sql
-- Restores save_organisation_assessment_progress and submit_organisation_assessment to their
-- 20261103213000 definitions. To also roll back start_organisation_assessment, run
-- 20261129130000_remove_legacy_exam_code_fallback_from_assessment_start.sql (which retains F1).

BEGIN;

CREATE OR REPLACE FUNCTION public.save_organisation_assessment_progress(
  p_attempt_id uuid,
  p_attempt_token uuid,
  p_answers jsonb
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp
AS $function$
DECLARE
  a public.learning_practice_attempts%ROWTYPE;
  cleaned jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RETURN public._err('authentication_required', 'Sign in to save this assessment.'); END IF;
  IF jsonb_typeof(coalesce(p_answers, '{}'::jsonb)) <> 'object' THEN RETURN public._err('invalid_answers', 'Answers must be an object.'); END IF;

  SELECT * INTO a
  FROM public.learning_practice_attempts
  WHERE id = p_attempt_id AND user_id = auth.uid()
  FOR UPDATE;

  IF NOT FOUND OR a.attempt_token <> p_attempt_token THEN RETURN public._err('invalid_attempt', 'Attempt not found.'); END IF;
  IF a.status <> 'in_progress' THEN RETURN public._err('attempt_closed', 'This attempt is no longer active.'); END IF;
  IF a.deadline_at IS NOT NULL AND now() >= a.deadline_at THEN RETURN public._err('attempt_expired', 'Time has expired. Submit saved answers now.'); END IF;

  SELECT coalesce(jsonb_object_agg(e.key, to_jsonb(upper(e.value #>> '{}'))), '{}'::jsonb) INTO cleaned
  FROM jsonb_each(coalesce(p_answers, '{}'::jsonb)) e
  WHERE e.key ~ '^[0-9]+$'
    AND (a.selected_question_ids IS NULL OR cardinality(a.selected_question_ids) = 0 OR e.key::bigint = ANY(a.selected_question_ids))
    AND upper(e.value #>> '{}') IN ('A', 'B', 'C', 'D', 'E');

  UPDATE public.learning_practice_attempts
  SET answers = answers || cleaned, updated_at = now()
  WHERE id = a.id;

  RETURN jsonb_build_object('ok', true, 'saved_at', now());
END;
$function$;

CREATE OR REPLACE FUNCTION public.submit_organisation_assessment(
  p_attempt_id uuid,
  p_attempt_token uuid,
  p_answers jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp
AS $function$
DECLARE
  a public.learning_practice_attempts%ROWTYPE;
  cfg public.learning_assessments%ROWTYPE;
  cleaned jsonb;
  s numeric;
  t numeric;
  items jsonb;
  release_results boolean;
BEGIN
  IF auth.uid() IS NULL THEN RETURN public._err('authentication_required', 'Sign in to submit this assessment.'); END IF;
  IF jsonb_typeof(coalesce(p_answers, '{}'::jsonb)) <> 'object' THEN RETURN public._err('invalid_answers', 'Answers must be an object.'); END IF;

  SELECT * INTO a
  FROM public.learning_practice_attempts
  WHERE id = p_attempt_id AND user_id = auth.uid()
  FOR UPDATE;

  IF NOT FOUND OR a.attempt_token <> p_attempt_token THEN RETURN public._err('invalid_attempt', 'Attempt not found.'); END IF;

  SELECT * INTO cfg FROM public.learning_assessments WHERE id = a.assessment_id;
  IF NOT FOUND THEN RETURN public._err('assessment_missing', 'Assessment configuration is unavailable.'); END IF;
  IF a.status NOT IN ('in_progress', 'submitted') THEN RETURN public._err('attempt_closed', 'This attempt cannot be submitted.'); END IF;

  IF a.status = 'in_progress' THEN
    SELECT coalesce(jsonb_object_agg(e.key, to_jsonb(upper(e.value #>> '{}'))), '{}'::jsonb) INTO cleaned
    FROM jsonb_each(coalesce(p_answers, '{}'::jsonb)) e
    WHERE e.key ~ '^[0-9]+$'
      AND (a.selected_question_ids IS NULL OR cardinality(a.selected_question_ids) = 0 OR e.key::bigint = ANY(a.selected_question_ids))
      AND upper(e.value #>> '{}') IN ('A', 'B', 'C', 'D', 'E');

    a.answers := a.answers || cleaned;

    SELECT
      coalesce(sum(CASE WHEN upper(coalesce(a.answers->>(item->>'id'), '')) = upper(coalesce(item->>'correct_answer', '')) THEN coalesce((item->>'marks')::numeric, 1) ELSE 0 END), 0),
      coalesce(sum(coalesce((item->>'marks')::numeric, 1)), 0)
    INTO s, t
    FROM jsonb_array_elements(a.question_snapshot) AS x(item);

    UPDATE public.learning_practice_attempts
    SET answers = a.answers,
        status = 'submitted',
        score = s,
        total = t,
        auto_submitted = (deadline_at IS NOT NULL AND now() >= deadline_at),
        submitted_at = now(),
        updated_at = now()
    WHERE id = a.id
    RETURNING * INTO a;
  END IF;

  release_results := cfg.result_release = 'after_submit' OR (cfg.result_release = 'after_close' AND cfg.ends_at IS NOT NULL AND now() >= cfg.ends_at);
  IF NOT release_results THEN
    RETURN jsonb_build_object(
      'ok', true,
      'status', a.status,
      'attempt_id', a.id,
      'results_available', false,
      'message', CASE WHEN cfg.result_release = 'admin_only' THEN 'Submission recorded; results are held for administrators.' ELSE 'Submission recorded; results will be available after the assessment closes.' END
    );
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', item->>'id',
    'subject', coalesce(item->>'subject', cfg.title),
    'type', coalesce(item->>'section', 'General'),
    'text', coalesce(item->>'question', item->>'prompt', ''),
    'questionImageUrl', coalesce(item->>'question_image_url', item->>'image_url'),
    'questionImageAlt', coalesce(item->>'question_image_alt', ''),
    'options', jsonb_build_object(
      'A', coalesce(item->'options'->>'A', item->>'option_a', ''),
      'B', coalesce(item->'options'->>'B', item->>'option_b', ''),
      'C', coalesce(item->'options'->>'C', item->>'option_c', ''),
      'D', coalesce(item->'options'->>'D', item->>'option_d', ''),
      'E', coalesce(item->'options'->>'E', item->>'option_e', '')
    ),
    'correctAnswer', coalesce(item->>'correct_answer', ''),
    'userAnswer', a.answers->>(item->>'id'),
    'isCorrect', upper(coalesce(a.answers->>(item->>'id'), '')) = upper(coalesce(item->>'correct_answer', '')),
    'explanation', coalesce(item->>'explanation', ''),
    'explanationImageUrl', item->>'explanation_image_url',
    'marks', coalesce((item->>'marks')::numeric, 1)
  ) ORDER BY ord), '[]'::jsonb) INTO items
  FROM jsonb_array_elements(a.question_snapshot) WITH ORDINALITY AS x(item, ord);

  RETURN jsonb_build_object(
    'ok', true,
    'status', a.status,
    'attempt_id', a.id,
    'score', a.score,
    'total', a.total,
    'percentage', CASE WHEN a.total > 0 THEN round((a.score / a.total) * 100, 1) ELSE 0 END,
    'auto_submitted', a.auto_submitted,
    'results_available', true,
    'items', items
  );
END;
$function$;

COMMIT;
