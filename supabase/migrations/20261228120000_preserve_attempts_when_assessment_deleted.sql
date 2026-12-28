-- Preserve assessment attempt history when an assessment is deleted.
-- learning_practice_attempts.assessment_id uses ON DELETE SET NULL so historical
-- attempts remain available. The original check constraint rejected that FK
-- action because it required every organisation/competition attempt to retain
-- a live assessment_id.

ALTER TABLE public.learning_practice_attempts
  DROP CONSTRAINT IF EXISTS learning_practice_attempt_assessment_type_check;

ALTER TABLE public.learning_practice_attempts
  ADD CONSTRAINT learning_practice_attempt_assessment_type_check
  CHECK (
    (attempt_type = 'self_practice' AND assessment_id IS NULL)
    OR attempt_type IN ('organisation_quiz', 'competition')
  );

-- New organisation/competition attempts must still reference a real assessment.
-- The only permitted transition to a null assessment_id is the FK's ON DELETE
-- SET NULL action on an already-existing attempt, preserving its history.
CREATE OR REPLACE FUNCTION public.guard_learning_practice_attempt_assessment_link()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.attempt_type IN ('organisation_quiz', 'competition') THEN
    IF TG_OP = 'INSERT' AND NEW.assessment_id IS NULL THEN
      RAISE EXCEPTION 'Organisation and competition attempts require an assessment.';
    END IF;

    IF TG_OP = 'UPDATE'
       AND NEW.assessment_id IS NULL
       AND OLD.assessment_id IS NULL THEN
      RAISE EXCEPTION 'Organisation and competition attempts require an assessment.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_learning_practice_attempt_assessment_link
  ON public.learning_practice_attempts;

CREATE TRIGGER guard_learning_practice_attempt_assessment_link
BEFORE INSERT OR UPDATE OF attempt_type, assessment_id
ON public.learning_practice_attempts
FOR EACH ROW
EXECUTE FUNCTION public.guard_learning_practice_attempt_assessment_link();
