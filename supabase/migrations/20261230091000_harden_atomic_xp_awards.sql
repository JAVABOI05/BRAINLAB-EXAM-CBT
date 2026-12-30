-- Make the existing XP primitive safe under concurrent retries and keep
-- the ledger, lifetime profile, level and activity metrics in one transaction.
BEGIN;

CREATE OR REPLACE FUNCTION public.award_user_xp(
  p_user_id uuid,
  p_amount integer,
  p_activity_type text,
  p_idempotency_key text,
  p_description text DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_ledger_id uuid;
  v_existing public.user_xp_ledger%rowtype;
  v_profile public.user_gamification_profiles%rowtype;
  v_new_lifetime_xp integer;
  v_new_level integer := 1;
  v_new_level_name text := 'Beginner';
  v_old_level integer := 1;
  v_reward_badge_id text;
  v_leveled_up boolean := false;
  v_today date := current_date;
  v_streak integer := 1;
  v_longest integer := 1;
  v_score_percent numeric;
  v_quiz_increment integer := 0;
  v_perfect_increment integer := 0;
  v_competition_win_increment integer := 0;
  v_new_quiz_count integer := 0;
  v_new_badges text[] := '{}';
BEGIN
  IF p_user_id IS NULL
     OR p_amount IS NULL
     OR p_amount <= 0
     OR nullif(trim(coalesce(p_activity_type, '')), '') IS NULL
     OR nullif(trim(coalesce(p_idempotency_key, '')), '') IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'invalid_award',
      'message', 'A learner, positive XP amount, activity type and stable idempotency key are required.'
    );
  END IF;

  -- Legacy Challenge Arena server awards used a timestamp key but stored the
  -- competition ID in metadata. Recognize those rows so a retry after cutover
  -- cannot credit the same single-attempt competition twice.
  IF p_activity_type = 'competition'
     AND coalesce(p_metadata, '{}'::jsonb) ? 'competitionId' THEN
    SELECT *
    INTO v_existing
    FROM public.user_xp_ledger
    WHERE user_id = p_user_id
      AND activity_type = 'competition'
      AND metadata ->> 'competitionId' = p_metadata ->> 'competitionId'
    ORDER BY created_at ASC
    LIMIT 1;

    IF FOUND THEN
      SELECT *
      INTO v_profile
      FROM public.user_gamification_profiles
      WHERE user_id = p_user_id;

      RETURN jsonb_build_object(
        'ok', true,
        'idempotent_skip', true,
        'awarded_xp', 0,
        'existing_awarded_xp', v_existing.amount,
        'lifetime_xp', coalesce(v_profile.lifetime_xp, 0),
        'current_level', coalesce(v_profile.current_level, 1),
        'level_name', coalesce(v_profile.level_name, 'Beginner'),
        'streak_days', coalesce(v_profile.current_streak_days, 0),
        'longest_streak', coalesce(v_profile.longest_streak_days, 0),
        'quizzes_completed_count', coalesce(v_profile.quizzes_completed_count, 0),
        'perfect_scores_count', coalesce(v_profile.perfect_scores_count, 0),
        'competitions_won_count', coalesce(v_profile.competitions_won_count, 0),
        'new_badges', '[]'::jsonb,
        'leveled_up', false
      );
    END IF;
  END IF;

  -- The unique ledger key is the concurrency gate. Only the transaction that
  -- inserts the key may increment the lifetime profile or activity metrics.
  INSERT INTO public.user_xp_ledger (
    user_id, amount, activity_type, idempotency_key, description, metadata
  )
  VALUES (
    p_user_id, p_amount, p_activity_type, p_idempotency_key,
    p_description, coalesce(p_metadata, '{}'::jsonb)
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO v_ledger_id;

  IF v_ledger_id IS NULL THEN
    SELECT *
    INTO v_existing
    FROM public.user_xp_ledger
    WHERE idempotency_key = p_idempotency_key;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'idempotency_retry_required');
    END IF;

    IF v_existing.user_id IS DISTINCT FROM p_user_id
       OR v_existing.activity_type IS DISTINCT FROM p_activity_type THEN
      RETURN jsonb_build_object('ok', false, 'error', 'idempotency_key_conflict');
    END IF;

    SELECT *
    INTO v_profile
    FROM public.user_gamification_profiles
    WHERE user_id = p_user_id;

    RETURN jsonb_build_object(
      'ok', true,
      'idempotent_skip', true,
      'awarded_xp', 0,
      'existing_awarded_xp', v_existing.amount,
      'lifetime_xp', coalesce(v_profile.lifetime_xp, 0),
      'current_level', coalesce(v_profile.current_level, 1),
      'level_name', coalesce(v_profile.level_name, 'Beginner'),
      'streak_days', coalesce(v_profile.current_streak_days, 0),
      'longest_streak', coalesce(v_profile.longest_streak_days, 0),
      'quizzes_completed_count', coalesce(v_profile.quizzes_completed_count, 0),
      'perfect_scores_count', coalesce(v_profile.perfect_scores_count, 0),
      'competitions_won_count', coalesce(v_profile.competitions_won_count, 0),
      'new_badges', to_jsonb(v_new_badges),
      'leveled_up', false
    );
  END IF;

  INSERT INTO public.user_gamification_profiles (
    user_id, lifetime_xp, current_level, level_name,
    current_streak_days, longest_streak_days,
    quizzes_completed_count, perfect_scores_count, competitions_won_count
  )
  VALUES (p_user_id, 0, 1, 'Beginner', 0, 0, 0, 0, 0)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT *
  INTO v_profile
  FROM public.user_gamification_profiles
  WHERE user_id = p_user_id
  FOR UPDATE;

  v_old_level := coalesce(v_profile.current_level, 1);
  v_new_lifetime_xp := coalesce(v_profile.lifetime_xp, 0) + p_amount;

  SELECT level, name, badge_reward_id
  INTO v_new_level, v_new_level_name, v_reward_badge_id
  FROM public.gamification_levels
  WHERE min_xp <= v_new_lifetime_xp
  ORDER BY min_xp DESC
  LIMIT 1;

  v_new_level := coalesce(v_new_level, 1);
  v_new_level_name := coalesce(v_new_level_name, 'Beginner');
  v_leveled_up := v_new_level > v_old_level;

  -- Parse only server-authored score metadata.
  BEGIN
    v_score_percent := coalesce(
      nullif(coalesce(p_metadata, '{}'::jsonb) ->> 'percentage', '')::numeric,
      nullif(coalesce(p_metadata, '{}'::jsonb) ->> 'score', '')::numeric
    );
  EXCEPTION WHEN invalid_text_representation THEN
    v_score_percent := NULL;
  END;

  v_quiz_increment := CASE
    WHEN p_activity_type IN (
      'quiz_complete', 'topic_mcq', 'competition',
      'exam_complete', 'practice_complete', 'diagnostic_complete'
    ) THEN 1
    ELSE 0
  END;

  v_perfect_increment := CASE
    WHEN v_quiz_increment = 1 AND v_score_percent >= 100 THEN 1
    ELSE 0
  END;

  v_competition_win_increment := CASE
    WHEN p_activity_type IN ('competition_match', 'competition_team_match')
      AND coalesce(p_metadata ->> 'outcome', '') = 'win' THEN 1
    ELSE 0
  END;

  IF v_profile.last_activity_date IS NULL THEN
    v_streak := 1;
  ELSIF v_profile.last_activity_date = v_today THEN
    v_streak := greatest(1, coalesce(v_profile.current_streak_days, 1));
  ELSIF v_profile.last_activity_date = v_today - 1 THEN
    v_streak := coalesce(v_profile.current_streak_days, 0) + 1;
  ELSE
    v_streak := 1;
  END IF;

  v_longest := greatest(v_streak, coalesce(v_profile.longest_streak_days, 0));
  v_new_quiz_count := coalesce(v_profile.quizzes_completed_count, 0) + v_quiz_increment;

  UPDATE public.user_gamification_profiles
  SET lifetime_xp = v_new_lifetime_xp,
      current_level = v_new_level,
      level_name = v_new_level_name,
      current_streak_days = v_streak,
      longest_streak_days = v_longest,
      last_activity_date = v_today,
      quizzes_completed_count = v_new_quiz_count,
      perfect_scores_count = coalesce(perfect_scores_count, 0) + v_perfect_increment,
      competitions_won_count = coalesce(competitions_won_count, 0) + v_competition_win_increment,
      updated_at = now()
  WHERE user_id = p_user_id;

  IF v_leveled_up AND v_reward_badge_id IS NOT NULL THEN
    INSERT INTO public.user_badge_awards (user_id, badge_id, provenance)
    VALUES (
      p_user_id,
      v_reward_badge_id,
      jsonb_build_object('event', 'level_up', 'level', v_new_level)
    )
    ON CONFLICT (user_id, badge_id) DO NOTHING;
    v_new_badges := array_append(v_new_badges, v_reward_badge_id);
  END IF;

  IF v_perfect_increment > 0 THEN
    INSERT INTO public.user_badge_awards (user_id, badge_id, provenance)
    VALUES (
      p_user_id,
      'perfect_score',
      jsonb_build_object('event', p_activity_type, 'metadata', coalesce(p_metadata, '{}'::jsonb))
    )
    ON CONFLICT (user_id, badge_id) DO NOTHING;
    v_new_badges := array_append(v_new_badges, 'perfect_score');
  END IF;

  IF v_streak >= 7 THEN
    INSERT INTO public.user_badge_awards (user_id, badge_id, provenance)
    VALUES (p_user_id, 'unstoppable', jsonb_build_object('streak_days', v_streak))
    ON CONFLICT (user_id, badge_id) DO NOTHING;
    v_new_badges := array_append(v_new_badges, 'unstoppable');
  END IF;

  IF v_new_quiz_count >= 100 THEN
    INSERT INTO public.user_badge_awards (user_id, badge_id, provenance)
    VALUES (p_user_id, '100_quizzes', jsonb_build_object('total_quizzes', v_new_quiz_count))
    ON CONFLICT (user_id, badge_id) DO NOTHING;
    v_new_badges := array_append(v_new_badges, '100_quizzes');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent_skip', false,
    'awarded_xp', p_amount,
    'lifetime_xp', v_new_lifetime_xp,
    'current_level', v_new_level,
    'level_name', v_new_level_name,
    'streak_days', v_streak,
    'longest_streak', v_longest,
    'quizzes_completed_count', v_new_quiz_count,
    'perfect_scores_count', coalesce(v_profile.perfect_scores_count, 0) + v_perfect_increment,
    'competitions_won_count', coalesce(v_profile.competitions_won_count, 0) + v_competition_win_increment,
    'new_badges', to_jsonb(v_new_badges),
    'leveled_up', v_leveled_up
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.award_user_xp(uuid, integer, text, text, text, jsonb)
  FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.award_user_xp(uuid, integer, text, text, text, jsonb)
  TO service_role;

COMMIT;
