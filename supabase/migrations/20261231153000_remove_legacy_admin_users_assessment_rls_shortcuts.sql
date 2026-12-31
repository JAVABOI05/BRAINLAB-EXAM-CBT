-- Remove legacy admin_users-based RLS shortcuts from Learning assessments.
-- Administrator access must be resolved through the current scoped permission
-- helpers; the legacy admin_users table is not an authoritative role source.

DROP POLICY IF EXISTS learning_assessments_manage_admin ON public.learning_assessments;

DROP POLICY IF EXISTS learning_assessments_read_published_scoped ON public.learning_assessments;
CREATE POLICY learning_assessments_read_published_scoped
ON public.learning_assessments
FOR SELECT
TO authenticated
USING (
  learning_can_manage_all()
  OR (
    organisation_id IS NOT NULL
    AND learning_can_manage_organisation(organisation_id)
  )
  OR (
    is_published IS TRUE
    AND (
      organisation_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.learning_organisation_members AS member
        WHERE member.organisation_id = learning_assessments.organisation_id
          AND member.user_id = (SELECT auth.uid())
          AND member.status = 'active'
      )
    )
  )
);

-- The owner-only policies remain the learner's read boundary. Remove the
-- duplicate policies that widened SELECT to any legacy admin_users row.
DROP POLICY IF EXISTS learning_test_attempts_select_own_or_admin ON public.learning_test_attempts;
DROP POLICY IF EXISTS learning_test_answers_select_own_or_admin ON public.learning_test_answers;

DROP POLICY IF EXISTS learning_test_attempt_questions_select_own_or_admin ON public.learning_test_attempt_questions;
CREATE POLICY learning_test_attempt_questions_select_own
ON public.learning_test_attempt_questions
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.learning_test_attempts AS attempt
    WHERE attempt.id = learning_test_attempt_questions.attempt_id
      AND attempt.student_id = (SELECT auth.uid())
  )
);

DROP POLICY IF EXISTS learning_entitlements_read_own_or_admin ON public.learning_entitlements;
CREATE POLICY learning_entitlements_read_own
ON public.learning_entitlements
FOR SELECT
TO authenticated
USING (user_id = (SELECT auth.uid()));

COMMENT ON POLICY learning_assessments_read_published_scoped ON public.learning_assessments IS
  'Published candidate access plus explicitly scoped organisation or platform management; does not trust legacy admin_users rows.';
