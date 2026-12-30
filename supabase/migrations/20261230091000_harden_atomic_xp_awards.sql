-- Make the existing XP primitive safe under concurrent retries and keep the
-- lifetime profile, ledger, level and legacy XP mirror in one transaction.
-- Source-specific verification remains the responsibility of trusted wrappers.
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

  -- The unique ledger key is the concurrency gate. Only the transaction that
  -- inserts the key may increment the lifetime profile.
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

    IF v_existing.user_id IS DISTINCT FROM p_user_id THEN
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
      'leveled_up', false
    );
  END IF;

  INSERT INTO public.user_gamification_profiles (
    user_id, lifetime_xp, current_level, level_name
  )
  VALUES (p_user_id, 0, 1, 'Beginner')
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

  UPDATE public.user_gamification_profiles
  SET lifetime_xp = v_new_lifetime_xp,
      current_level = v_new_level,
      level_name = v_new_level_name,
      updated_at = now()
  WHERE user_id = p_user_id;

  -- Keep the legacy XP mirror synchronized while existing consumers are audited.
  UPDATE public.user_profiles
  SET xp = v_new_lifetime_xp
  WHERE id = p_user_id;

  IF v_leveled_up AND v_reward_badge_id IS NOT NULL THEN
    INSERT INTO public.user_badge_awards (user_id, badge_id, provenance)
    VALUES (
      p_user_id,
      v_reward_badge_id,
      jsonb_build_object('event', 'level_up', 'level', v_new_level)
    )
    ON CONFLICT (user_id, badge_id) DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent_skip', false,
    'awarded_xp', p_amount,
    'lifetime_xp', v_new_lifetime_xp,
    'current_level', v_new_level,
    'level_name', v_new_level_name,
    'leveled_up', v_leveled_up
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.award_user_xp(uuid, integer, text, text, text, jsonb)
  FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.award_user_xp(uuid, integer, text, text, text, jsonb)
  TO service_role;

COMMIT;
