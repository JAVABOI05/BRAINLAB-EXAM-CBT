-- Unified BrainLab progression thresholds.
-- This migration preserves lifetime_xp balances and only aligns level metadata.
BEGIN;

INSERT INTO public.gamification_levels (level, name, min_xp)
VALUES
  (1, 'Beginner', 0),
  (2, 'Learner', 100),
  (3, 'Achiever', 300),
  (4, 'Scholar', 700),
  (5, 'Elite Scholar', 1500),
  (6, 'BrainLab Legend', 3000),
  (7, 'Master Scholar', 4000),
  (8, 'Grand Scholar', 5500),
  (9, 'Apex Scholar', 7500),
  (10, 'BrainLab Luminary', 10000)
ON CONFLICT (level) DO UPDATE
SET name = EXCLUDED.name,
    min_xp = EXCLUDED.min_xp;

-- Recalculate only level metadata from each learner's existing lifetime XP.
-- No XP balance, ledger row, streak, or activity count is changed.
UPDATE public.user_gamification_profiles AS profile
SET current_level = coalesce((
      SELECT level.level
      FROM public.gamification_levels AS level
      WHERE level.min_xp <= coalesce(profile.lifetime_xp, 0)
      ORDER BY level.min_xp DESC
      LIMIT 1
    ), 1),
    level_name = coalesce((
      SELECT level.name
      FROM public.gamification_levels AS level
      WHERE level.min_xp <= coalesce(profile.lifetime_xp, 0)
      ORDER BY level.min_xp DESC
      LIMIT 1
    ), 'Beginner')
WHERE profile.current_level IS DISTINCT FROM coalesce((
        SELECT level.level
        FROM public.gamification_levels AS level
        WHERE level.min_xp <= coalesce(profile.lifetime_xp, 0)
        ORDER BY level.min_xp DESC
        LIMIT 1
      ), 1)
   OR profile.level_name IS DISTINCT FROM coalesce((
        SELECT level.name
        FROM public.gamification_levels AS level
        WHERE level.min_xp <= coalesce(profile.lifetime_xp, 0)
        ORDER BY level.min_xp DESC
        LIMIT 1
      ), 'Beginner');

COMMIT;
