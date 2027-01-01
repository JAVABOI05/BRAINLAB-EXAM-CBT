begin;

create table if not exists public.competition_attempt_security_events (
  id uuid primary key default gen_random_uuid(),
  competition_id uuid not null references public.competitions(id) on delete cascade,
  session_id uuid not null,
  user_id uuid,
  guest_session_id text,
  event_type text not null check (event_type in ('tab_hidden', 'focus_lost')),
  created_at timestamptz not null default now()
);

create index if not exists competition_attempt_security_events_session_idx
  on public.competition_attempt_security_events (session_id, created_at);

alter table public.competition_attempt_security_events enable row level security;
revoke all on public.competition_attempt_security_events from public, anon, authenticated;
grant all on public.competition_attempt_security_events to service_role;

commit;
