-- Assessment-specific public leaderboard switch.
-- New assessments have leaderboards enabled by default; admins can disable per assessment.
alter table public.learning_assessments
  add column if not exists leaderboard_enabled boolean not null default true;

create index if not exists idx_learning_practice_attempts_assessment_leaderboard
  on public.learning_practice_attempts (assessment_id, status, submitted_at)
  where assessment_id is not null
    and status in ('submitted', 'auto_submitted', 'completed');
