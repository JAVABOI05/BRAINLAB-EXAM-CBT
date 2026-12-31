begin;

alter table public.competition_matches
  add column if not exists archived_at timestamptz;

create index if not exists competition_matches_completed_retention_idx
  on public.competition_matches (ended_at)
  where status = 'completed' and archived_at is null;

create table if not exists public.competition_arena_retention_settings (
  singleton boolean primary key default true check (singleton),
  completed_match_retention_days integer not null default 30
    check (completed_match_retention_days between 7 and 365),
  updated_at timestamptz not null default now()
);

insert into public.competition_arena_retention_settings (singleton, completed_match_retention_days)
values (true, 30)
on conflict (singleton) do nothing;

alter table public.competition_arena_retention_settings enable row level security;
revoke all on public.competition_arena_retention_settings from public, anon, authenticated;
grant all on public.competition_arena_retention_settings to service_role;

create or replace function public.archive_completed_competition_matches()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_retention_days integer;
  v_archived_count integer;
begin
  select completed_match_retention_days
    into v_retention_days
  from public.competition_arena_retention_settings
  where singleton = true;

  v_retention_days := greatest(7, least(coalesce(v_retention_days, 30), 365));

  update public.competition_matches
  set archived_at = now()
  where status = 'completed'
    and archived_at is null
    and ended_at is not null
    and ended_at < now() - make_interval(days => v_retention_days);

  get diagnostics v_archived_count = row_count;
  return v_archived_count;
end;
$function$;

revoke all on function public.archive_completed_competition_matches() from public, anon, authenticated;
grant execute on function public.archive_completed_competition_matches() to service_role;

commit;
