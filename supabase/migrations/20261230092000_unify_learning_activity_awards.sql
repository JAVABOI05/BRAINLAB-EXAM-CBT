-- Route generic verified learning activity through the single atomic XP primitive.
-- Counters/streaks only advance when the idempotent award is newly inserted.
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
  v_today date := current_date;
  v_profile public.user_gamification_profiles%rowtype;
  v_streak integer := 1;
  v_longest integer := 1;
  v_xp_base integer := 10;
  v_xp_bonus integer := 0;
  v_total_awarded integer := 0;
  v_idemp_key text;
  v_award_res jsonb;
  v_new_badges text[] := '{}';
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
    jsonb_build_object('ref_id', p_reference_id, 'score', p_score_percent)
  );

  IF coalesce((v_award_res ->> 'ok')::boolean, false) IS NOT TRUE THEN
    RETURN v_award_res;
  END IF;

  IF coalesce((v_award_res ->> 'idempotent_skip')::boolean, false) THEN
    RETURN v_award_res || jsonb_build_object(
      'already_awarded', true,
      'streak_days', (v_award_res ->> 'profile_streak')::integer
    );
  END IF;

  SELECT *
  INTO v_profile
  FROM public.user_gamification_profiles
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF v_profile.last_activity_date IS NULL THEN
    v_streak := 1;
  ELSIF v_profile.last_activity_date = v_today THEN
    v_streak := v_profile.current_streak_days;
  ELSIF v_profile.last_activity_date = v_today - 1 THEN
    v_streak := v_profile.current_streak_days + 1;
  ELSE
    v_streak := 1;
  END IF;

  v_longest := greatest(v_streak, v_profile.longest_streak_days);

  UPDATE public.user_gamification_profiles
  SET current_streak_days = v_streak,
      longest_streak_days = v_longest,
      last_activity_date = v_today,
      quizzes_completed_count = CASE
        WHEN p_activity_type IN ('quiz_complete', 'competition', 'topic_mcq')
          THEN quizzes_completed_count + 1
        ELSE quizzes_completed_count
      END,
      perfect_scores_count = CASE
        WHEN p_score_percent >= 100 THEN perfect_scores_count + 1
        ELSE perfect_scores_count
      END,
      updated_at = now()
  WHERE user_id = p_user_id;

  IF p_score_percent >= 100 THEN
    INSERT INTO public.user_badge_awards (user_id, badge_id, provenance)
    VALUES (p_user_id, 'perfect_score', jsonb_build_object('event', p_activity_type, 'ref', p_reference_id))
    ON CONFLICT (user_id, badge_id) DO NOTHING;
    v_new_badges := array_append(v_new_badges, 'perfect_score');
  END IF;

  IF v_streak >= 7 THEN
    INSERT INTO public.user_badge_awards (user_id, badge_id, provenance)
    VALUES (p_user_id, 'unstoppable', jsonb_build_object('streak_days', v_streak))
    ON CONFLICT (user_id, badge_id) DO NOTHING;
    v_new_badges := array_append(v_new_badges, 'unstoppable');
  END IF;

  IF (v_profile.quizzes_completed_count + CASE
       WHEN p_activity_type IN ('quiz_complete', 'competition', 'topic_mcq') THEN 1 ELSE 0 END) >= 100 THEN
    INSERT INTO public.user_badge_awards (user_id, badge_id, provenance)
    VALUES (
      p_user_id,
      '100_quizzes',
      jsonb_build_object('total_quizzes', v_profile.quizzes_completed_count + 1)
    )
    ON CONFLICT (user_id, badge_id) DO NOTHING;
    v_new_badges := array_append(v_new_badges, '100_quizzes');
  END IF;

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

  RETURN v_award_res || jsonb_build_object(
    'already_awarded', false,
    'streak_days', v_streak,
    'longest_streak', v_longest,
    'xp_awarded', v_total_awarded,
    'new_badges', v_new_badges,
    'profile', (
      SELECT row_to_json(profile)
      FROM public.user_gamification_profiles AS profile
      WHERE profile.user_id = p_user_id
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.record_learning_activity(uuid, text, text, numeric)
  FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_learning_activity(uuid, text, text, numeric)
  TO service_role;

COMMIT;
