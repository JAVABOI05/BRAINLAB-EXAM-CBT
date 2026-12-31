begin;

create table if not exists public.competition_match_security_events (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.competition_matches(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (event_type in ('tab_hidden','focus_lost')),
  occurred_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists competition_match_security_events_match_user_time_idx
  on public.competition_match_security_events (match_id, user_id, occurred_at desc);

alter table public.competition_match_security_events enable row level security;
revoke all on public.competition_match_security_events from public, anon, authenticated;
grant all on public.competition_match_security_events to service_role;

commit;
