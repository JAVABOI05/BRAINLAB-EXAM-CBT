-- Consolidate overlapping class_recordings write RLS policies.
-- Drops legacy overlapping policies (including the FOR ALL policy that duplicated SELECT)
-- and replaces them with explicit INSERT, UPDATE, and DELETE policies checking both
-- admin_profiles and admin_users.

BEGIN;

DROP POLICY IF EXISTS "class_recordings_insert_tutor_or_admin" ON public.class_recordings;
DROP POLICY IF EXISTS "class_recordings_update_tutor_or_admin" ON public.class_recordings;
DROP POLICY IF EXISTS "class_recordings_tutor_manage" ON public.class_recordings;

-- INSERT: creator must be auth.uid() and either own the live class, own the Studio lesson, or be a platform admin
DROP POLICY IF EXISTS "class_recordings_insert_owner_or_admin" ON public.class_recordings;
CREATE POLICY "class_recordings_insert_owner_or_admin"
  ON public.class_recordings
  FOR INSERT
  TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND (
      (
        class_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.live_classes lc
          WHERE lc.id = class_recordings.class_id
            AND lc.tutor_id = auth.uid()
        )
      )
      OR (
        class_id IS NULL
        AND lesson_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.classroom_lessons cl
          WHERE cl.id = class_recordings.lesson_id
            AND cl.tutor_id = auth.uid()
        )
      )
      OR EXISTS (
        SELECT 1
        FROM public.admin_profiles ap
        WHERE ap.user_id = auth.uid()
          AND ap.role IN ('super_admin', 'platform_admin')
      )
      OR EXISTS (
        SELECT 1
        FROM public.admin_users au
        WHERE au.id = auth.uid()
          AND au.role IN ('super_admin', 'platform_admin')
      )
    )
  );

-- UPDATE: creator, assigned live class tutor, or platform admin
DROP POLICY IF EXISTS "class_recordings_update_owner_or_admin" ON public.class_recordings;
CREATE POLICY "class_recordings_update_owner_or_admin"
  ON public.class_recordings
  FOR UPDATE
  TO authenticated
  USING (
    created_by = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.live_classes lc
      WHERE lc.id = class_recordings.class_id
        AND lc.tutor_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1
      FROM public.admin_profiles ap
      WHERE ap.user_id = auth.uid()
        AND ap.role IN ('super_admin', 'platform_admin')
    )
    OR EXISTS (
      SELECT 1
      FROM public.admin_users au
      WHERE au.id = auth.uid()
        AND au.role IN ('super_admin', 'platform_admin')
    )
  )
  WITH CHECK (
    created_by = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.live_classes lc
      WHERE lc.id = class_recordings.class_id
        AND lc.tutor_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1
      FROM public.admin_profiles ap
      WHERE ap.user_id = auth.uid()
        AND ap.role IN ('super_admin', 'platform_admin')
    )
    OR EXISTS (
      SELECT 1
      FROM public.admin_users au
      WHERE au.id = auth.uid()
        AND au.role IN ('super_admin', 'platform_admin')
    )
  );

-- DELETE: restrict direct PostgREST deletes to platform admins; tutors delete via
-- DELETE /api/recordings (service_role) so private Storage objects are removed first.
DROP POLICY IF EXISTS "class_recordings_delete_admin_only" ON public.class_recordings;
CREATE POLICY "class_recordings_delete_admin_only"
  ON public.class_recordings
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.admin_profiles ap
      WHERE ap.user_id = auth.uid()
        AND ap.role IN ('super_admin', 'platform_admin')
    )
    OR EXISTS (
      SELECT 1
      FROM public.admin_users au
      WHERE au.id = auth.uid()
        AND au.role IN ('super_admin', 'platform_admin')
    )
  );

COMMIT;
