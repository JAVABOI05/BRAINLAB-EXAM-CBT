-- Keep the denormalised competition participant counter aligned with the
-- atomic registration RPC. Some deployed schemas predate this column.
begin;

alter table public.competitions
  add column if not exists current_participants integer not null default 0;

update public.competitions c
set current_participants = (
  select count(*)::integer
  from public.competition_participants p
  where p.competition_id = c.id
    and p.status not in ('disqualified', 'rejected')
);

commit;
