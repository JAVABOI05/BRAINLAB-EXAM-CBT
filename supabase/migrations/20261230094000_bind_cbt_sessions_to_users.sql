-- Bind registered CBT mock sessions to the authenticated learner who launched them.
-- Existing/guest sessions remain NULL and retain their current exam behavior.
BEGIN;

ALTER TABLE public.exam_sessions
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_exam_sessions_user_id
  ON public.exam_sessions(user_id)
  WHERE user_id IS NOT NULL;

COMMENT ON COLUMN public.exam_sessions.user_id IS
  'Authenticated learner bound by the server at session creation; used for verified gamification awards.';

COMMIT;
