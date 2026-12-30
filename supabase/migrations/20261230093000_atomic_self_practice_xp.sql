-- Award self-practice XP inside the verified attempt submission transaction.
-- The attempt token, owner and server-calculated score are the only source of truth.
BEGIN;

CREATE OR REPLACE FUNCTION public.submit_self_practice(
  p_attempt_id uuid,
  p_attempt_token uuid,
  p_answers jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_attempt public.learning_practice_attempts%rowtype;
  v_result jsonb;
  v_award jsonb;
  v_score numeric;
  v_total numeric;
  v_percentage numeric;
  v_xp integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN public._err('authentication_required', 'Sign in to submit practice.');
  END IF;

  SELECT *
  INTO v_attempt
  FROM public.learning_practice_attempts
  WHERE id = p_attempt_id
    AND user_id = auth.uid()
    AND attempt_type = 'self_practice'
    AND attempt_token = p_attempt_token
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN public._err('invalid_attempt', 'Attempt not found.');
  END IF;

  v_result := public.submit_self_practice_internal(p_attempt_id, p_attempt_token, p_answers);

  IF coalesce((v_result ->> 'ok')::boolean, false) IS NOT TRUE THEN
    RETURN v_result;
  END IF;

  v_score := coalesce((v_result ->> 'score')::numeric, 0);
  v_total := coalesce((v_result ->> 'total')::numeric, 0);
  IF v_total <= 0 OR v_score < 0 OR v_score > v_total THEN
    RAISE EXCEPTION 'Invalid verified self-practice score; XP was not awarded.';
  END IF;

  v_percentage := round((v_score / v_total) * 100, 2);
  v_xp := greatest(20, round((v_score / v_total) * 40)::integer);

  v_award := public.award_user_xp(
    auth.uid(),
    v_xp,
    'practice_complete',
    'xp_' || auth.uid()::text || '_practice_complete_' || p_attempt_id::text,
    format('Self-Practice - Score %s/%s', v_score, v_total),
    jsonb_build_object('attempt_id', p_attempt_id, 'score', v_score, 'total', v_total, 'percentage', v_percentage)
  );

  IF coalesce((v_award ->> 'ok')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Self-practice XP award failed: %', coalesce(v_award ->> 'error', 'unknown_error');
  END IF;


  RETURN v_result || jsonb_build_object(
    'xp_earned', CASE
      WHEN coalesce((v_award ->> 'idempotent_skip')::boolean, false)
        THEN coalesce((v_award ->> 'existing_awarded_xp')::integer, v_xp)
      ELSE coalesce((v_award ->> 'awarded_xp')::integer, v_xp)
    END,
    'lifetime_xp', (v_award ->> 'lifetime_xp')::integer,
    'current_level', (v_award ->> 'current_level')::integer,
    'level_name', v_award ->> 'level_name',
    'leveled_up', coalesce((v_award ->> 'leveled_up')::boolean, false),
    'streak_days', (v_award ->> 'streak_days')::integer,
    'longest_streak', (v_award ->> 'longest_streak')::integer
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_self_practice(uuid, uuid, jsonb)
  FROM public, anon;
GRANT EXECUTE ON FUNCTION public.submit_self_practice(uuid, uuid, jsonb)
  TO authenticated, service_role;

COMMIT;
