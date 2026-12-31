-- Exclude Super Admin governance accounts from student-facing leaderboards.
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
        AND NOT EXISTS (
          SELECT 1 FROM public.admin_profiles AS admin_profile
          WHERE admin_profile.user_id = ledger.user_id AND admin_profile.role = 'super_admin'
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.admin_users AS admin_user
          WHERE admin_user.id = ledger.user_id AND admin_user.role = 'super_admin'
        )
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
        AND NOT EXISTS (
          SELECT 1 FROM public.admin_profiles AS admin_profile
          WHERE admin_profile.user_id = ledger.user_id AND admin_profile.role = 'super_admin'
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.admin_users AS admin_user
          WHERE admin_user.id = ledger.user_id AND admin_user.role = 'super_admin'
        )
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
      WHERE NOT EXISTS (
        SELECT 1 FROM public.admin_profiles AS admin_profile
        WHERE admin_profile.user_id = profile.user_id AND admin_profile.role = 'super_admin'
      )
        AND NOT EXISTS (
          SELECT 1 FROM public.admin_users AS admin_user
          WHERE admin_user.id = profile.user_id AND admin_user.role = 'super_admin'
        )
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


-- 1. COHORT LEADERBOARD RPC
CREATE OR REPLACE FUNCTION public.get_cohort_leaderboard(
  p_group_id UUID,
  p_scope TEXT DEFAULT 'weekly',
  p_limit INTEGER DEFAULT 50
)
RETURNS TABLE (
  rank BIGINT,
  user_id UUID,
  masked_handle TEXT,
  score NUMERIC(5,2),
  percentage NUMERIC(5,2),
  time_spent_seconds INTEGER,
  submitted_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_start_time TIMESTAMPTZ;
BEGIN
  IF p_scope = 'daily' THEN
    v_start_time := date_trunc('day', timezone('utc', now()));
  ELSIF p_scope = 'weekly' THEN
    v_start_time := date_trunc('week', timezone('utc', now()));
  ELSE
    v_start_time := '1970-01-01'::timestamptz;
  END IF;

  RETURN QUERY
  WITH best_attempts AS (
    SELECT DISTINCT ON (a.user_id)
      a.user_id,
      a.score,
      a.percentage,
      a.time_spent_seconds,
      a.submitted_at
    FROM public.group_assessment_attempts a
    WHERE a.group_id = p_group_id
      AND a.status = 'completed'
      AND a.submitted_at >= v_start_time
      AND NOT EXISTS (
        SELECT 1 FROM public.admin_profiles AS admin_profile
        WHERE admin_profile.user_id = a.user_id AND admin_profile.role = 'super_admin'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.admin_users AS admin_user
        WHERE admin_user.id = a.user_id AND admin_user.role = 'super_admin'
      )
    ORDER BY a.user_id, a.score DESC, a.time_spent_seconds ASC, a.submitted_at ASC
  )
  SELECT
    ROW_NUMBER() OVER (ORDER BY b.score DESC, b.time_spent_seconds ASC, b.submitted_at ASC) AS rank,
    b.user_id,
    'Candidate #BL-' || UPPER(SUBSTRING(b.user_id::text FROM 33 FOR 4)) AS masked_handle,
    b.score,
    b.percentage,
    b.time_spent_seconds,
    b.submitted_at
  FROM best_attempts b
  ORDER BY rank ASC
  LIMIT LEAST(p_limit, 100);
END;
$$;

-- Grant execution to authenticated and anon users (read-only safe with masked handles)
GRANT EXECUTE ON FUNCTION public.get_cohort_leaderboard(UUID, TEXT, INTEGER) TO authenticated, anon;


COMMIT;
