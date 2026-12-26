-- Store the administrator-selected visual theme on each assessment.
-- The theme is presentation-only and does not affect scoring or exam rules.
ALTER TABLE public.learning_assessments
  ADD COLUMN IF NOT EXISTS theme text NOT NULL DEFAULT 'blue';

ALTER TABLE public.learning_assessments
  DROP CONSTRAINT IF EXISTS learning_assessments_theme_check;

ALTER TABLE public.learning_assessments
  ADD CONSTRAINT learning_assessments_theme_check
  CHECK (theme IN ('blue', 'red', 'gold'));
