-- Make the JAMB UTME date an editable calendar record, not an application fallback.
-- 15 March 2027 is stored as a date anchor at 00:00 Lagos time (WAT, UTC+1).
-- The admin calendar remains the authoritative source for future corrections.

BEGIN;

DO $$
DECLARE
  existing_event_id UUID;
BEGIN
  SELECT id
    INTO existing_event_id
    FROM public.exam_calendar_events
   WHERE programme = 'utme'
     AND name = '2027 JAMB UTME National Examination'
   ORDER BY priority ASC, start_time ASC
   LIMIT 1;

  IF existing_event_id IS NOT NULL THEN
    UPDATE public.exam_calendar_events
       SET start_time = '2027-03-15 00:00:00+01'::timestamptz,
           end_time = NULL,
           status = 'published',
           placement = 'both',
           updated_at = now()
     WHERE id = existing_event_id;
  ELSE
    INSERT INTO public.exam_calendar_events (
      name,
      short_name,
      programme,
      start_time,
      end_time,
      short_note,
      official_source_url,
      placement,
      priority,
      status
    ) VALUES (
      '2027 JAMB UTME National Examination',
      'JAMB UTME',
      'utme',
      '2027-03-15 00:00:00+01'::timestamptz,
      NULL,
      'JAMB UTME examination start date. Manage the schedule in the admin examination calendar.',
      'https://www.jamb.gov.ng',
      'both',
      10,
      'published'
    );
  END IF;
END $$;

COMMIT;
