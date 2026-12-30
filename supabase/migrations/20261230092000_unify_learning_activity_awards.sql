-- Generic verified learning activity delegates all profile metrics and XP writes
-- to award_user_xp; only subscription badge maintenance remains here.
BEGIN;

CREATE OR REPLACE FUNCTION public.record_learning_activity(
  p_user_id uuid,
  p_activity_type text,
  p_reference_id text,
  p_score_percent numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_xp_base integer := 10;
  v_xp_bonus integer := 0;
  v_total_awarded integer := 0;
  v_idemp_key text;
  v_award_res jsonb;
  v_new_badges text[] := '{}';
  v_already_awarded boolean := false;
BEGIN
  IF p_user_id IS NULL
     OR (
       auth.uid() IS DISTINCT FROM p_user_id
       AND coalesce(auth.jwt() ->> 'role', '') <> 'service_role'
     ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthorized');
  END IF;

  IF p_activity_type IS NULL
     OR p_activity_type NOT IN ('lesson_complete', 'quiz_complete', 'topic_mcq', 'competition')
     OR nullif(trim(coalesce(p_reference_id, '')), '') IS NULL
     OR (p_score_percent IS NOT NULL AND (p_score_percent < 0 OR p_score_percent > 100)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_activity');
  END IF;

  IF p_activity_type = 'lesson_complete' THEN
    v_xp_base := 10;
  ELSIF p_activity_type IN ('quiz_complete', 'topic_mcq') THEN
    v_xp_base := 5;
    IF p_score_percent >= 80 THEN v_xp_bonus := 15; END IF;
    IF p_score_percent >= 100 THEN v_xp_bonus := 25; END IF;
  ELSIF p_activity_type = 'competition' THEN
    v_xp_base := 20;
    IF p_score_percent >= 100 THEN v_xp_bonus := 30; END IF;
  END IF;

  v_total_awarded := v_xp_base + v_xp_bonus;
  v_idemp_key := format('xp_%s_%s_%s', p_user_id, p_activity_type, p_reference_id);

  v_award_res := public.award_user_xp(
    p_user_id,
    v_total_awarded,
    p_activity_type,
    v_idemp_key,
    format('%s completed (%s%%)', p_activity_type, coalesce(p_score_percent::text, '100')),
    jsonb_build_object('ref_id', p_reference_id, 'score', p_score_percent, 'percentage', p_score_percent)
  );

  IF coalesce((v_award_res ->> 'ok')::boolean, false) IS NOT TRUE THEN
    RETURN v_award_res;
  END IF;

  v_already_awarded := coalesce((v_award_res ->> 'idempotent_skip')::boolean, false);

  IF NOT v_already_awarded THEN
    IF EXISTS (
      SELECT 1
      FROM public.user_subscriptions
      WHERE user_id = p_user_id
        AND status = 'active'
        AND current_period_end > now()
    ) THEN
      INSERT INTO public.user_badge_awards (user_id, badge_id, provenance)
      VALUES (p_user_id, 'premium_member', jsonb_build_object('source', 'subscription_verified'))
      ON CONFLICT (user_id, badge_id) DO NOTHING;
    ELSE
      DELETE FROM public.user_badge_awards
      WHERE user_id = p_user_id AND badge_id = 'premium_member';
    END IF;
  END IF;

  RETURN v_award_res || jsonb_build_object(
    'already_awarded', v_already_awarded,
    'xp_awarded', CASE WHEN v_already_awarded THEN 0 ELSE v_total_awarded END,
    'new_badges', v_new_badges
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.record_learning_activity(uuid, text, text, numeric)
  FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_learning_activity(uuid, text, text, numeric)
  TO service_role;

COMMIT;
