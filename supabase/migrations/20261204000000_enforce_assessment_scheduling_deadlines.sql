-- PROPOSED - NOT APPLIED. Requires explicit approval before running on any database.
--
-- Scheduling security hardening (S1):
--   1. start_organisation_assessment: cap deadline_at at ends_at; use ends_at when duration_seconds is NULL;
--      preserve NULL deadline_at only when both duration_seconds and ends_at are NULL.
--   2. save_organisation_assessment_progress: enforce both per-attempt deadline_at and assessment ends_at.
--   3. submit_organisation_assessment: enforce 10-second submission grace period past effective deadline
--      (LEAST(deadline_at, ends_at)); ignore late p_answers beyond grace and score saved answers only.
--
-- Built on top of F1 (20261129130000_remove_legacy_exam_code_fallback_from_assessment_start.sql).
-- Rollback: supabase/rollbacks/20261204000000_enforce_assessment_scheduling_deadlines.rollback.sql

CREATE OR REPLACE FUNCTION public.start_organisation_assessment(p_assessment_id uuid, p_access_code text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user UUID := auth.uid();
  a public.learning_assessments%ROWTYPE;
  c public.learning_access_codes%ROWTYPE;
  v_ids BIGINT[];
  v_selected_ids BIGINT[];
  v_snapshot JSONB;
  v_attempt public.learning_practice_attempts%ROWTYPE;
  v_number INTEGER;
  v_redeem JSONB;
  v_custom_q JSONB;
  v_custom_count INTEGER;
  v_shuffled_custom JSONB := '[]'::jsonb;
  v_paper JSONB := '[]'::jsonb;
  v_elem JSONB;
  v_idx INTEGER := 0;
  v_deadline TIMESTAMPTZ;
BEGIN
  IF v_user IS NULL THEN
    RETURN public._err('authentication_required', 'Sign in to start this assessment.');
  END IF;

  SELECT * INTO a
  FROM public.learning_assessments
  WHERE id = p_assessment_id AND is_published;

  IF NOT FOUND THEN
    RETURN public._err('assessment_unavailable', 'This assessment is not currently available or published.');
  END IF;

  IF a.starts_at IS NOT NULL AND now() < a.starts_at THEN
    RETURN public._err('assessment_not_started', 'This assessment has not opened yet.');
  END IF;

  IF a.ends_at IS NOT NULL AND now() >= a.ends_at THEN
    RETURN public._err('assessment_closed', 'This assessment has concluded and is closed.');
  END IF;

  -- Organisation checks only apply if assessment is bound to an organisation
  IF a.organisation_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.learning_organisations o WHERE o.id = a.organisation_id AND o.status = 'active') THEN
      RETURN public._err('organisation_unavailable', 'The host institution is not active.');
    END IF;

    IF NOT a.access_code_required AND NOT EXISTS (
      SELECT 1 FROM public.learning_organisation_members m
      WHERE m.organisation_id = a.organisation_id AND m.user_id = v_user AND m.status = 'active'
    ) THEN
      RETURN public._err('organisation_membership_required', 'Institutional membership is required for this assessment.');
    END IF;
  END IF;

  -- Access Code verification
  IF a.access_code_required THEN
    IF nullif(trim(coalesce(p_access_code, '')), '') IS NULL THEN
      RETURN public._err('access_code_required', 'Please enter your assessment access code or PIN.');
    END IF;

    SELECT * INTO c
    FROM public.learning_access_codes
    WHERE code_hash = encode(extensions.digest(upper(trim(p_access_code)), 'sha256'), 'hex')
      AND scope_type = 'assessment' AND assessment_id = a.id
    FOR UPDATE;

    IF NOT FOUND THEN
      -- Only codes issued for THIS assessment (learning_access_codes) are accepted.
      -- Legacy CBT exam codes (access_codes) must never unlock, or be consumed by, an assessment.
      RETURN public._err('invalid_assessment_code', 'The access code or PIN entered is invalid for this assessment.');
    ELSE
      IF c.revoked_at IS NOT NULL THEN
        RETURN public._err('code_revoked', 'This access code has been revoked.');
      END IF;
      IF NOT c.permanent AND c.expires_at <= now() THEN
        RETURN public._err('code_expired', 'This access code has expired.');
      END IF;
      IF c.redemption_count >= c.max_redemptions AND NOT EXISTS (
        SELECT 1 FROM public.learning_access_code_redemptions r
        WHERE r.access_code_id = c.id AND r.user_id = v_user
      ) THEN
        RETURN public._err('code_fully_redeemed', 'This access code has reached its maximum redemptions.');
      END IF;

      v_redeem := public.redeem_learning_access_code(p_access_code);
      IF coalesce((v_redeem->>'ok')::boolean, false) = false THEN
        RETURN v_redeem;
      END IF;
    END IF;
  END IF;

  -- Max attempts check
  SELECT count(*)::integer + 1 INTO v_number
  FROM public.learning_practice_attempts
  WHERE user_id = v_user AND assessment_id = a.id;

  IF a.max_attempts IS NOT NULL AND v_number > a.max_attempts THEN
    RETURN public._err('max_attempts_reached', 'You have reached the maximum number of attempts allowed for this assessment.');
  END IF;

  v_deadline := CASE
    WHEN a.duration_seconds IS NULL THEN a.ends_at
    WHEN a.ends_at IS NULL THEN now() + make_interval(secs => a.duration_seconds)
    ELSE LEAST(now() + make_interval(secs => a.duration_seconds), a.ends_at)
  END;

  -- =========================================================================
  -- BRANCH 1: CUSTOM QUESTIONS SOURCE (JSONB EMBEDDED QUESTIONS)
  -- =========================================================================
  v_custom_q := coalesce(a.custom_questions, '[]'::jsonb);
  IF jsonb_typeof(v_custom_q) = 'array' AND jsonb_array_length(v_custom_q) > 0 THEN
    v_custom_count := jsonb_array_length(v_custom_q);

    IF coalesce(a.shuffle_questions, true) = true THEN
      SELECT jsonb_agg(elem ORDER BY random()) INTO v_shuffled_custom
      FROM jsonb_array_elements(v_custom_q) AS elem;
    ELSE
      v_shuffled_custom := v_custom_q;
    END IF;

    -- Limit by question_count if smaller than custom array
    IF a.question_count IS NOT NULL AND a.question_count > 0 AND a.question_count < v_custom_count THEN
      SELECT jsonb_agg(sub.elem) INTO v_shuffled_custom
      FROM (
        SELECT elem FROM jsonb_array_elements(v_shuffled_custom) AS elem LIMIT a.question_count
      ) sub;
    END IF;

    -- Build snapshot (with answers) & paper (sanitized without answers)
    v_snapshot := '[]'::jsonb;
    v_paper := '[]'::jsonb;
    v_idx := 0;
    v_selected_ids := ARRAY[]::BIGINT[];

    FOR v_elem IN SELECT * FROM jsonb_array_elements(v_shuffled_custom)
    LOOP
      v_idx := v_idx + 1;
      v_selected_ids := array_append(v_selected_ids, v_idx::bigint);

      v_snapshot := v_snapshot || jsonb_build_array(jsonb_build_object(
        'id', v_idx::text,
        'subject', coalesce(v_elem->>'subject', a.title),
        'section', coalesce(v_elem->>'section', 'General'),
        'question', coalesce(v_elem->>'question', v_elem->>'prompt', ''),
        'question_image_url', v_elem->>'image_url',
        'question_image_alt', coalesce(v_elem->>'image_alt', ''),
        'option_a', coalesce(v_elem->'options'->>'A', v_elem->>'option_a', ''),
        'option_b', coalesce(v_elem->'options'->>'B', v_elem->>'option_b', ''),
        'option_c', coalesce(v_elem->'options'->>'C', v_elem->>'option_c', ''),
        'option_d', coalesce(v_elem->'options'->>'D', v_elem->>'option_d', ''),
        'option_e', coalesce(v_elem->'options'->>'E', v_elem->>'option_e', ''),
        'correct_answer', upper(coalesce(v_elem->>'correct_answer', 'A')),
        'explanation', coalesce(v_elem->>'explanation', ''),
        'marks', coalesce((v_elem->>'marks')::numeric, 1)
      ));

      v_paper := v_paper || jsonb_build_array(jsonb_build_object(
        'id', v_idx::text,
        'subject', coalesce(v_elem->>'subject', a.title),
        'section', coalesce(v_elem->>'section', 'General'),
        'question', coalesce(v_elem->>'question', v_elem->>'prompt', ''),
        'question_image_url', v_elem->>'image_url',
        'question_image_alt', coalesce(v_elem->>'image_alt', ''),
        'option_a', coalesce(v_elem->'options'->>'A', v_elem->>'option_a', ''),
        'option_b', coalesce(v_elem->'options'->>'B', v_elem->>'option_b', ''),
        'option_c', coalesce(v_elem->'options'->>'C', v_elem->>'option_c', ''),
        'option_d', coalesce(v_elem->'options'->>'D', v_elem->>'option_d', ''),
        'option_e', coalesce(v_elem->'options'->>'E', v_elem->>'option_e', ''),
        'marks', coalesce((v_elem->>'marks')::numeric, 1)
      ));
    END LOOP;

    INSERT INTO public.learning_practice_attempts(
      user_id,
      assessment_id,
      organisation_id,
      attempt_type,
      attempt_number,
      access_code_id,
      selected_question_ids,
      question_snapshot,
      deadline_at
    )
    VALUES (
      v_user,
      a.id,
      a.organisation_id,
      CASE WHEN a.assessment_type = 'competition' THEN 'competition' ELSE 'organisation_quiz' END,
      v_number,
      c.id,
      v_selected_ids,
      v_snapshot,
      v_deadline
    )
    RETURNING * INTO v_attempt;

    RETURN jsonb_build_object(
      'ok', true,
      'attempt_id', v_attempt.id,
      'attempt_token', v_attempt.attempt_token,
      'attempt_number', v_number,
      'status', v_attempt.status,
      'started_at', v_attempt.started_at,
      'deadline_at', v_attempt.deadline_at,
      'assessment_title', a.title,
      'questions', v_paper
    );

  -- =========================================================================
  -- BRANCH 2: GENERAL MAIN QUESTION BANK SOURCE
  -- =========================================================================
  ELSE
    IF coalesce(a.shuffle_questions, true) = true THEN
      SELECT array_agg(q.id ORDER BY random()) INTO v_ids FROM (
        SELECT id FROM public.questions
        WHERE is_active = true AND subject = ANY(a.subjects)
          AND (coalesce(cardinality(a.categories), 0) = 0 OR category = ANY(a.categories))
          AND NOT EXISTS (SELECT 1 FROM public.question_exposure_history h WHERE h.user_id = v_user AND h.question_id = public.questions.id)
        ORDER BY random()
        LIMIT a.question_count
      ) q;

      IF coalesce(cardinality(v_ids), 0) < a.question_count THEN
        SELECT array_agg(q.id ORDER BY random()) INTO v_ids FROM (
          SELECT id FROM public.questions
          WHERE is_active = true AND subject = ANY(a.subjects)
            AND (coalesce(cardinality(a.categories), 0) = 0 OR category = ANY(a.categories))
          ORDER BY random()
          LIMIT a.question_count
        ) q;
      END IF;
    ELSE
      -- Fixed sequential order
      SELECT array_agg(q.id ORDER BY q.id ASC) INTO v_ids FROM (
        SELECT id FROM public.questions
        WHERE is_active = true AND subject = ANY(a.subjects)
          AND (coalesce(cardinality(a.categories), 0) = 0 OR category = ANY(a.categories))
        ORDER BY id ASC
        LIMIT a.question_count
      ) q;
    END IF;

    IF coalesce(cardinality(v_ids), 0) < a.question_count THEN
      RETURN public._err('insufficient_questions', 'There are not enough active questions in the bank matching this configuration.');
    END IF;

    SELECT jsonb_agg(jsonb_build_object(
      'id', q.id, 'subject', q.subject, 'section', q.section, 'category', q.category, 'passage_id', q.passage_id, 'passage_title', q.passage_title, 'passage_text', q.passage_text,
      'question', q.question, 'question_image_url', q.question_image_url, 'question_image_alt', q.question_image_alt,
      'option_a', q.option_a, 'option_a_image_url', q.option_a_image_url, 'option_a_image_alt', q.option_a_image_alt,
      'option_b', q.option_b, 'option_b_image_url', q.option_b_image_url, 'option_b_image_alt', q.option_b_image_alt,
      'option_c', q.option_c, 'option_c_image_url', q.option_c_image_url, 'option_c_image_alt', q.option_c_image_alt,
      'option_d', q.option_d, 'option_d_image_url', q.option_d_image_url, 'option_d_image_alt', q.option_d_image_alt,
      'option_e', q.option_e, 'option_e_image_url', q.option_e_image_url, 'option_e_image_alt', q.option_e_image_alt,
      'correct_answer', q.correct_answer, 'explanation', q.explanation, 'explanation_image_url', q.explanation_image_url, 'explanation_image_alt', q.explanation_image_alt, 'marks', coalesce(q.marks, 1)
    ) ORDER BY array_position(v_ids, q.id)) INTO v_snapshot
    FROM public.questions q
    WHERE q.id = ANY(v_ids);

    INSERT INTO public.learning_practice_attempts(
      user_id,
      assessment_id,
      organisation_id,
      attempt_type,
      attempt_number,
      access_code_id,
      selected_question_ids,
      question_snapshot,
      deadline_at
    )
    VALUES (
      v_user,
      a.id,
      a.organisation_id,
      CASE WHEN a.assessment_type = 'competition' THEN 'competition' ELSE 'organisation_quiz' END,
      v_number,
      c.id,
      v_ids,
      v_snapshot,
      v_deadline
    )
    RETURNING * INTO v_attempt;

    RETURN jsonb_build_object(
      'ok', true,
      'attempt_id', v_attempt.id,
      'attempt_token', v_attempt.attempt_token,
      'attempt_number', v_number,
      'status', v_attempt.status,
      'started_at', v_attempt.started_at,
      'deadline_at', v_attempt.deadline_at,
      'assessment_title', a.title,
      'questions', public._paper_json(v_ids)
    );
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.save_organisation_assessment_progress(
  p_attempt_id uuid,
  p_attempt_token uuid,
  p_answers jsonb
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp
AS $function$
DECLARE
  a public.learning_practice_attempts%ROWTYPE;
  cfg public.learning_assessments%ROWTYPE;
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

  SELECT * INTO cfg FROM public.learning_assessments WHERE id = a.assessment_id;
  IF FOUND AND cfg.ends_at IS NOT NULL AND now() >= cfg.ends_at THEN
    RETURN public._err('assessment_closed', 'This assessment has concluded. Submit saved answers now.');
  END IF;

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
  v_effective_deadline TIMESTAMPTZ;
  v_grace INTERVAL := interval '10 seconds';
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

  v_effective_deadline := CASE
    WHEN a.deadline_at IS NULL THEN cfg.ends_at
    WHEN cfg.ends_at IS NULL THEN a.deadline_at
    ELSE LEAST(a.deadline_at, cfg.ends_at)
  END;

  IF a.status = 'in_progress' THEN
    IF v_effective_deadline IS NULL OR now() <= v_effective_deadline + v_grace THEN
      SELECT coalesce(jsonb_object_agg(e.key, to_jsonb(upper(e.value #>> '{}'))), '{}'::jsonb) INTO cleaned
      FROM jsonb_each(coalesce(p_answers, '{}'::jsonb)) e
      WHERE e.key ~ '^[0-9]+$'
        AND (a.selected_question_ids IS NULL OR cardinality(a.selected_question_ids) = 0 OR e.key::bigint = ANY(a.selected_question_ids))
        AND upper(e.value #>> '{}') IN ('A', 'B', 'C', 'D', 'E');

      a.answers := a.answers || cleaned;
    END IF;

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
        auto_submitted = (v_effective_deadline IS NOT NULL AND now() >= v_effective_deadline),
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
