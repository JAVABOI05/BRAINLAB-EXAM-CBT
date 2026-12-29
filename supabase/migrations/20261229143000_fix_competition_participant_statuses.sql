-- Align participant lifecycle states with the registration API.
-- Registration requests persist pending_approval and approval workflows may
-- transition records to approved before an attempt is started.
begin;

alter table public.competition_participants
  drop constraint if exists competition_participants_status_check;

alter table public.competition_participants
  add constraint competition_participants_status_check
  check (status in (
    'registered',
    'pending_approval',
    'approved',
    'active',
    'submitted',
    'disqualified'
  ));

commit;
