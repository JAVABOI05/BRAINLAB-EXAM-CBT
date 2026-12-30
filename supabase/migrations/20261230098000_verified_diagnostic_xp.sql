-- Persist authenticated baseline diagnostic attempts and award XP only from
-- the server-owned answer key and one-time attempt token.
BEGIN;

CREATE TABLE IF NOT EXISTS public.diagnostic_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  attempt_token uuid NOT NULL DEFAULT gen_random_uuid(),
  attempt_date date NOT NULL DEFAULT current_date,
  selected_subjects text[] NOT NULL,
  answer_key jsonb NOT NULL,
  answers jsonb NOT NULL DEFAULT '{}'::jsonb,
  award_idempotency_key text,
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed')),
  score integer,
  total integer NOT NULL DEFAULT 10,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT diagnostic_attempts_answer_key_object CHECK (jsonb_typeof(answer_key) = 'object'),
  CONSTRAINT diagnostic_attempts_answers_object CHECK (jsonb_typeof(answers) = 'object'),
  CONSTRAINT diagnostic_attempts_score_valid CHECK (score IS NULL OR (score >= 0 AND score <= total))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_diagnostic_attempt_user_day
  ON public.diagnostic_attempts(user_id, attempt_date);

ALTER TABLE public.diagnostic_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.diagnostic_attempts FROM public, anon, authenticated;
GRANT ALL ON public.diagnostic_attempts TO service_role;

CREATE OR REPLACE FUNCTION public.submit_diagnostic_attempt(
  p_attempt_id uuid,
  p_attempt_token uuid,
  p_user_id uuid,
  p_answers jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_attempt public.diagnostic_attempts%rowtype;
  v_score integer;
  v_total integer;
  v_answer_count integer := 0;
  v_percentage numeric;
  v_award jsonb;
  v_xp_earned integer;
  v_idempotency_key text;
  v_legacy_duplicate boolean := false;
BEGIN
  IF p_user_id IS NULL
     OR (
       auth.uid() IS DISTINCT FROM p_user_id
       AND coalesce(auth.jwt() ->> 'role', '') <> 'service_role'
     ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthorized');
  END IF;

  IF jsonb_typeof(coalesce(p_answers, '{}'::jsonb)) <> 'object' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_answers');
  END IF;

  SELECT *
  INTO v_attempt
  FROM public.diagnostic_attempts
  WHERE id = p_attempt_id
    AND user_id = p_user_id
    AND attempt_token = p_attempt_token
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_attempt');
  END IF;

  SELECT count(*)::integer
  INTO v_total
  FROM jsonb_each(v_attempt.answer_key);

  IF v_total <> 10 THEN
    RAISE EXCEPTION 'Diagnostic attempt has an invalid server-side question set.';
  END IF;

  IF v_attempt.status = 'completed' THEN
    v_score := coalesce(v_attempt.score, 0);
    v_percentage := round((v_score::numeric / v_total::numeric) * 100, 2);
  ELSIF v_attempt.status = 'in_progress' THEN
    IF v_attempt.started_at > now() - interval '30 seconds' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'attempt_too_fast', 'message', 'Complete the diagnostic before submitting it.');
    END IF;

    SELECT count(*)::integer
    INTO v_answer_count
    FROM jsonb_each(coalesce(p_answers, '{}'::jsonb)) AS submitted(question_id, choice)
    WHERE v_attempt.answer_key ? submitted.question_id
      AND upper(submitted.choice #>> '{}') IN ('A', 'B', 'C', 'D');

    IF v_answer_count < v_total THEN
      RETURN jsonb_build_object('ok', false, 'error', 'incomplete_attempt', 'message', 'Answer all 10 diagnostic questions before submitting for XP.');
    END IF;

    SELECT count(*)::integer
    INTO v_score
    FROM jsonb_each(v_attempt.answer_key) AS answer(question_id, correct_choice)
    WHERE upper(coalesce(p_answers ->> answer.question_id, '')) = upper(answer.correct_choice #>> '{}');

    v_percentage := round((v_score::numeric / v_total::numeric) * 100, 2);
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'attempt_closed');
  END IF;

  -- Older diagnostic awards used a timestamp idempotency key. Avoid
  -- crediting a second diagnostic on the same day when one of those legacy
  -- ledger entries already exists.
  IF v_attempt.status = 'completed' THEN
    v_idempotency_key := coalesce(
      v_attempt.award_idempotency_key,
      'diagnostic:' || p_attempt_id::text
    );
    v_legacy_duplicate := v_attempt.award_idempotency_key IS NOT NULL
      AND v_attempt.award_idempotency_key NOT LIKE 'diagnostic:%';
  ELSE
    v_idempotency_key := 'diagnostic:' || p_attempt_id::text;
    SELECT idempotency_key
    INTO v_idempotency_key
    FROM public.user_xp_ledger
    WHERE user_id = p_user_id
      AND activity_type = 'diagnostic_complete'
      AND created_at >= date_trunc('day', now())
    ORDER BY created_at ASC
    LIMIT 1;

    IF FOUND THEN
      v_legacy_duplicate := true;
    ELSE
      v_idempotency_key := 'diagnostic:' || p_attempt_id::text;
    END IF;
  END IF;

  -- The diagnostic completion reward is fixed at 60 XP, as before. The score
  -- is server-verified and recorded, but does not change the reward amount.
  v_award := public.award_user_xp(
    p_user_id,
    60,
    'diagnostic_complete',
    v_idempotency_key,
    format('Baseline Diagnostic Assessment (%s/%s Correct)', v_score, v_total),
    jsonb_build_object(
      'attempt_id', p_attempt_id,
      'score', v_score,
      'total', v_total,
      'percentage', v_percentage
    )
  );

  IF coalesce((v_award ->> 'ok')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Diagnostic XP award failed: %', coalesce(v_award ->> 'error', 'unknown_error');
  END IF;

  IF v_attempt.status = 'in_progress' THEN
    UPDATE public.diagnostic_attempts
    SET status = 'completed',
        answers = coalesce(p_answers, '{}'::jsonb),
        score = v_score,
        total = v_total,
        award_idempotency_key = v_idempotency_key,
        completed_at = now(),
        updated_at = now()
    WHERE id = p_attempt_id;


  END IF;

  v_xp_earned := CASE
    WHEN v_legacy_duplicate THEN 0
    WHEN coalesce((v_award ->> 'idempotent_skip')::boolean, false)
      THEN coalesce((v_award ->> 'existing_awarded_xp')::integer, 60)
    ELSE coalesce((v_award ->> 'awarded_xp')::integer, 60)
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'attempt_id', p_attempt_id,
    'score', v_score,
    'total', v_total,
    'percentage', v_percentage,
    'xp_earned', v_xp_earned,
    'lifetime_xp', (v_award ->> 'lifetime_xp')::integer,
    'current_level', (v_award ->> 'current_level')::integer,
    'level_name', v_award ->> 'level_name',
    'leveled_up', coalesce((v_award ->> 'leveled_up')::boolean, false),
    'streak_days', (v_award ->> 'streak_days')::integer,
    'longest_streak', (v_award ->> 'longest_streak')::integer,
    'already_completed', v_attempt.status = 'completed'
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_diagnostic_attempt(uuid, uuid, uuid, jsonb)
  FROM public, anon;
GRANT EXECUTE ON FUNCTION public.submit_diagnostic_attempt(uuid, uuid, uuid, jsonb)
  TO service_role, authenticated;

COMMIT;
