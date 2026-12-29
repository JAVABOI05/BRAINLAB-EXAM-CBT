-- Competition Arena: align participant lifecycle constraint with registration API.
-- The registration route supports manual approval and the capacity query also
-- recognises approved participants. The original CHECK constraint rejected
-- both values, making those registration paths fail at insert/update time.
-- Existing rows are preserved; no participant data is rewritten.

begin;

alter table public.competition_participants
  drop constraint if exists competition_participants_status_check;

alter table public.competition_participants
  add constraint competition_participants_status_check
  check (status in (
    'registered',
    'pending_approval',
    'approved',
    'rejected',
    'active',
    'submitted',
    'disqualified'
  ));

commit;
