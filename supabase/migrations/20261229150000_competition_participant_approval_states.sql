-- Competition participant approval lifecycle.
-- Pending requests and rejected requests are explicit states; approval transitions to registered.
-- Existing participant rows and statuses are preserved.
begin;

alter table public.competition_participants
  drop constraint if exists competition_participants_status_check;

alter table public.competition_participants
  add constraint competition_participants_status_check
  check (status in ('registered', 'pending_approval', 'rejected', 'active', 'submitted', 'disqualified'));

create index if not exists idx_comp_participants_pending_approval
  on public.competition_participants (competition_id, joined_at)
  where status = 'pending_approval';

commit;
