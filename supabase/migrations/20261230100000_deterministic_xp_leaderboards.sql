-- Deterministic, ledger-backed period leaderboards and lifetime-XP all-time ranking.
-- Weekly/monthly retain the existing rolling 7-day / 30-day windows.
BEGIN;

CREATE INDEX IF NOT EXISTS idx_user_xp_ledger_created_user
  ON public.user_xp_ledger(created_at DESC, user_id);

CREATE OR REPLACE FUNCTION public.get_gamification_leaderboard(
  p_period text DEFAULT 'all_time',
  p_limit integer DEFAULT 50
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_results jsonb;
  v_caller_id uuid := auth.uid();
  v_period text := lower(trim(coalesce(p_period, 'all_time')));
  v_limit integer := greatest(1, least(coalesce(p_limit, 50), 100));
BEGIN
  IF v_period NOT IN ('all_time', 'monthly', 'weekly') THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'invalid_period',
      'leaderboard', '[]'::jsonb
    );
  END IF;

  IF v_period = 'weekly' THEN
    SELECT coalesce(
      jsonb_agg(
        jsonb_build_object(
          'user_id', ranked.user_id,
          'display_name', coalesce(
            nullif(trim(auth_user.raw_user_meta_data ->> 'full_name'), ''),
            split_part(auth_user.email, '@', 1)
          ),
          'score', ranked.period_xp,
          'current_level', coalesce(profile.current_level, 1),
          'level_name', coalesce(profile.level_name, 'Beginner'),
          'streak_days', coalesce(profile.current_streak_days, 0),
          'is_caller', ranked.user_id = v_caller_id
        )
        ORDER BY ranked.period_xp DESC, ranked.user_id ASC
      ),
      '[]'::jsonb
    )
    INTO v_results
    FROM (
      SELECT ledger.user_id, sum(ledger.amount)::bigint AS period_xp
      FROM public.user_xp_ledger AS ledger
      WHERE ledger.created_at >= now() - interval '7 days'
        AND ledger.created_at <= now()
      GROUP BY ledger.user_id
      ORDER BY sum(ledger.amount) DESC, ledger.user_id ASC
      LIMIT v_limit
    ) AS ranked
    JOIN auth.users AS auth_user ON auth_user.id = ranked.user_id
    LEFT JOIN public.user_gamification_profiles AS profile ON profile.user_id = ranked.user_id;

  ELSIF v_period = 'monthly' THEN
    SELECT coalesce(
      jsonb_agg(
        jsonb_build_object(
          'user_id', ranked.user_id,
          'display_name', coalesce(
            nullif(trim(auth_user.raw_user_meta_data ->> 'full_name'), ''),
            split_part(auth_user.email, '@', 1)
          ),
          'score', ranked.period_xp,
          'current_level', coalesce(profile.current_level, 1),
          'level_name', coalesce(profile.level_name, 'Beginner'),
          'streak_days', coalesce(profile.current_streak_days, 0),
          'is_caller', ranked.user_id = v_caller_id
        )
        ORDER BY ranked.period_xp DESC, ranked.user_id ASC
      ),
      '[]'::jsonb
    )
    INTO v_results
    FROM (
      SELECT ledger.user_id, sum(ledger.amount)::bigint AS period_xp
      FROM public.user_xp_ledger AS ledger
      WHERE ledger.created_at >= now() - interval '30 days'
        AND ledger.created_at <= now()
      GROUP BY ledger.user_id
      ORDER BY sum(ledger.amount) DESC, ledger.user_id ASC
      LIMIT v_limit
    ) AS ranked
    JOIN auth.users AS auth_user ON auth_user.id = ranked.user_id
    LEFT JOIN public.user_gamification_profiles AS profile ON profile.user_id = ranked.user_id;

  ELSE
    SELECT coalesce(
      jsonb_agg(
        jsonb_build_object(
          'user_id', ranked.user_id,
          'display_name', coalesce(
            nullif(trim(auth_user.raw_user_meta_data ->> 'full_name'), ''),
            split_part(auth_user.email, '@', 1)
          ),
          'score', ranked.lifetime_xp,
          'current_level', coalesce(ranked.current_level, 1),
          'level_name', coalesce(ranked.level_name, 'Beginner'),
          'streak_days', coalesce(ranked.current_streak_days, 0),
          'is_caller', ranked.user_id = v_caller_id
        )
        ORDER BY ranked.lifetime_xp DESC, ranked.user_id ASC
      ),
      '[]'::jsonb
    )
    INTO v_results
    FROM (
      SELECT profile.user_id,
             profile.lifetime_xp,
             profile.current_level,
             profile.level_name,
             profile.current_streak_days
      FROM public.user_gamification_profiles AS profile
      ORDER BY profile.lifetime_xp DESC, profile.user_id ASC
      LIMIT v_limit
    ) AS ranked
    JOIN auth.users AS auth_user ON auth_user.id = ranked.user_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'period', v_period, 'leaderboard', coalesce(v_results, '[]'::jsonb));
END;
$function$;

REVOKE ALL ON FUNCTION public.get_gamification_leaderboard(text, integer)
  FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_gamification_leaderboard(text, integer)
  TO anon, authenticated, service_role;

COMMIT;
