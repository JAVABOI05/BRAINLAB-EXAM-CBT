-- Restrict calendar administration policies to signed-in users.
-- Public readers should only evaluate the published-events policy. The previous
-- admin policy targeted PUBLIC and referenced admin_profiles directly, which
-- caused anonymous calendar reads to fail with permission denied.
--
-- Reuse the existing SECURITY DEFINER get_admin_role() helper so admin_profiles
-- remains inaccessible to direct client reads. Preserve the legacy admin_users
-- and super_admin_override checks from the original policy.

BEGIN;

DROP POLICY IF EXISTS "Admins can manage all exam calendar events"
  ON public.exam_calendar_events;

CREATE POLICY "Admins can manage all exam calendar events"
  ON public.exam_calendar_events
  FOR ALL
  TO authenticated
  USING (
    public.get_admin_role() IN (
      'super_admin',
      'platform_admin',
      'cbt_admin',
      'academic_director'
    )
    OR EXISTS (
      SELECT 1
      FROM public.admin_users
      WHERE admin_users.id = auth.uid()
    )
    OR EXISTS (
      SELECT 1
      FROM public.platform_configuration pc
      WHERE pc.key = 'super_admin_override'
        AND auth.uid() IS NOT NULL
    )
  )
  WITH CHECK (
    public.get_admin_role() IN (
      'super_admin',
      'platform_admin',
      'cbt_admin',
      'academic_director'
    )
    OR EXISTS (
      SELECT 1
      FROM public.admin_users
      WHERE admin_users.id = auth.uid()
    )
  );

COMMENT ON POLICY "Admins can manage all exam calendar events"
  ON public.exam_calendar_events
  IS 'Authenticated administrators can manage all calendar records; public users are limited to published events by the separate public read policy.';

COMMIT;
