-- Keep quest-specific completion checks, but send the XP transaction through
-- the canonical idempotent award primitive.
BEGIN;

CREATE OR REPLACE FUNCTION public.claim_quest_reward(
  p_quest_id uuid,
  p_user_id uuid DEFAULT auth.uid()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_caller_id uuid;
  v_quest record;
  v_progress record;
  v_idempotency_key text;
  v_now timestamptz := now();
  v_award jsonb;
  v_xp_earned integer;
BEGIN
  v_caller_id := coalesce(p_user_id, auth.uid());

  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'unauthorized',
      'message', 'Authentication required to claim quest rewards.'
    );
  END IF;

  IF auth.uid() IS NOT NULL
     AND auth.uid() IS DISTINCT FROM v_caller_id
     AND coalesce(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'forbidden',
      'message', 'You cannot claim quest rewards for another candidate.'
    );
  END IF;

  SELECT id, title, target_count, xp_reward, is_active, expires_at
  INTO v_quest
  FROM public.learning_quests
  WHERE id = p_quest_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'quest_not_found', 'message', 'The requested quest could not be found.');
  END IF;

  IF NOT v_quest.is_active THEN
    RETURN jsonb_build_object('ok', false, 'error', 'quest_inactive', 'message', 'This quest is currently inactive.');
  END IF;

  IF v_quest.expires_at IS NOT NULL AND v_quest.expires_at <= v_now THEN
    RETURN jsonb_build_object('ok', false, 'error', 'quest_expired', 'message', 'This quest deadline has passed.');
  END IF;

  SELECT id, current_count, is_completed, is_claimed, completed_at
  INTO v_progress
  FROM public.user_quest_progress
  WHERE user_id = v_caller_id
    AND quest_id = p_quest_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'quest_incomplete',
      'message', 'No progress record exists for this quest. Target has not been met.',
      'current_count', 0,
      'target_count', v_quest.target_count
    );
  END IF;

  IF v_progress.is_claimed THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_claimed', 'message', 'This quest reward has already been claimed.');
  END IF;

  IF NOT v_progress.is_completed
     AND coalesce(v_progress.current_count, 0) < v_quest.target_count THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'quest_incomplete',
      'message', 'Quest target has not yet been achieved.',
      'current_count', v_progress.current_count,
      'target_count', v_quest.target_count
    );
  END IF;

  v_idempotency_key := 'quest_claim:' || v_caller_id::text || ':' || p_quest_id::text;

  IF EXISTS (
    SELECT 1
    FROM public.user_xp_ledger
    WHERE idempotency_key = v_idempotency_key
  ) THEN
    UPDATE public.user_quest_progress
    SET is_claimed = true,
        claimed_at = coalesce(claimed_at, v_now),
        updated_at = v_now
    WHERE id = v_progress.id;

    RETURN jsonb_build_object('ok', false, 'error', 'already_claimed', 'message', 'XP reward has already been credited for this quest.');
  END IF;

  UPDATE public.user_quest_progress
  SET is_completed = true,
      completed_at = coalesce(v_progress.completed_at, v_now),
      is_claimed = true,
      claimed_at = v_now,
      updated_at = v_now
  WHERE id = v_progress.id;

  v_award := public.award_user_xp(
    v_caller_id,
    v_quest.xp_reward,
    'quest_complete',
    v_idempotency_key,
    'Daily Quest Completed: ' || v_quest.title,
    jsonb_build_object(
      'quest_id', p_quest_id,
      'quest_title', v_quest.title,
      'claimed_at', v_now
    )
  );

  IF coalesce((v_award ->> 'ok')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Quest XP award failed: %', coalesce(v_award ->> 'error', 'unknown_error');
  END IF;

  v_xp_earned := CASE
    WHEN coalesce((v_award ->> 'idempotent_skip')::boolean, false)
      THEN coalesce((v_award ->> 'existing_awarded_xp')::integer, v_quest.xp_reward)
    ELSE coalesce((v_award ->> 'awarded_xp')::integer, v_quest.xp_reward)
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'xp_earned', v_xp_earned,
    'lifetime_xp', (v_award ->> 'lifetime_xp')::integer,
    'current_level', (v_award ->> 'current_level')::integer,
    'level_name', v_award ->> 'level_name',
    'leveled_up', coalesce((v_award ->> 'leveled_up')::boolean, false)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_quest_reward(uuid, uuid)
  FROM public, anon;
GRANT EXECUTE ON FUNCTION public.claim_quest_reward(uuid, uuid)
  TO authenticated, service_role;

COMMIT;
