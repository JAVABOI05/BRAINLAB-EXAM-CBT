-- Align the live gamification catalog and every existing profile with the
-- agreed 10-level BrainLab progression. Lifetime XP and all other profile
-- statistics are intentionally preserved.

INSERT INTO public.gamification_levels (level, name, min_xp, badge_reward_id)
VALUES
  (1, 'Beginner', 0, NULL),
  (2, 'Learner', 100, NULL),
  (3, 'Achiever', 300, NULL),
  (4, 'Scholar', 700, NULL),
  (5, 'Elite Scholar', 1500, NULL),
  (6, 'BrainLab Legend', 3000, NULL),
  (7, 'Master Scholar', 4000, NULL),
  (8, 'Grand Scholar', 5500, NULL),
  (9, 'Apex Scholar', 7500, NULL),
  (10, 'BrainLab Luminary', 10000, NULL)
ON CONFLICT (level) DO UPDATE
SET name = EXCLUDED.name,
    min_xp = EXCLUDED.min_xp;

-- Reclassify profiles from their existing lifetime XP only. No XP ledger
-- entries or lifetime_xp balances are changed by this migration.
UPDATE public.user_gamification_profiles AS profile
SET current_level = level_def.level,
    level_name = level_def.name,
    updated_at = now()
FROM LATERAL (
  SELECT levels.level, levels.name
  FROM public.gamification_levels AS levels
  WHERE levels.min_xp <= greatest(0, coalesce(profile.lifetime_xp, 0))
  ORDER BY levels.min_xp DESC
  LIMIT 1
) AS level_def
WHERE profile.current_level IS DISTINCT FROM level_def.level
   OR profile.level_name IS DISTINCT FROM level_def.name;
