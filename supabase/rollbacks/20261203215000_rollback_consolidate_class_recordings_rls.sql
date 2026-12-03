-- Rollback: restore previous class_recordings_tutor_manage policy

BEGIN;

DROP POLICY IF EXISTS "class_recordings_insert_owner_or_admin" ON public.class_recordings;
DROP POLICY IF EXISTS "class_recordings_update_owner_or_admin" ON public.class_recordings;
DROP POLICY IF EXISTS "class_recordings_delete_admin_only" ON public.class_recordings;

DROP POLICY IF EXISTS "class_recordings_tutor_manage" ON public.class_recordings;
CREATE POLICY "class_recordings_tutor_manage"
  ON public.class_recordings FOR ALL
  TO authenticated
  USING (
    created_by = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.live_classes lc
      WHERE lc.id = class_recordings.class_id AND lc.tutor_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.admin_users a
      WHERE a.id = auth.uid() AND a.role IN ('super_admin', 'platform_admin')
    )
  )
  WITH CHECK (
    created_by = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.live_classes lc
      WHERE lc.id = class_recordings.class_id AND lc.tutor_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.admin_users a
      WHERE a.id = auth.uid() AND a.role IN ('super_admin', 'platform_admin')
    )
  );

COMMIT;
