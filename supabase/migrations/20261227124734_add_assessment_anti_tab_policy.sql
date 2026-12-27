-- Per-assessment focus-loss policy. Defaults preserve the current no-enforcement behavior.
ALTER TABLE public.learning_assessments
  ADD COLUMN IF NOT EXISTS anti_tab_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS anti_tab_grace_seconds integer NOT NULL DEFAULT 15;

ALTER TABLE public.learning_assessments
  DROP CONSTRAINT IF EXISTS learning_assessments_anti_tab_grace_seconds_check;

ALTER TABLE public.learning_assessments
  ADD CONSTRAINT learning_assessments_anti_tab_grace_seconds_check
  CHECK (anti_tab_grace_seconds BETWEEN 5 AND 120);
