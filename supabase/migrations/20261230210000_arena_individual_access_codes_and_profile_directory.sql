-- Competition Arena: participant-bound access codes and a private profile directory.
-- All account profiles remain private by default. Only authorised server routes
-- may expose the directory to Super Admins; public Arena search remains opt-in.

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

alter table public.competition_access_codes
  add column if not exists assigned_user_id uuid references auth.users(id) on delete cascade,
  add column if not exists redeemed_by_user_id uuid references auth.users(id) on delete set null,
  add column if not exists redeemed_at timestamptz;

create index if not exists competition_access_codes_assigned_user_idx
  on public.competition_access_codes (competition_id, assigned_user_id)
  where assigned_user_id is not null;

create unique index if not exists competition_access_codes_one_active_per_user
  on public.competition_access_codes (competition_id, assigned_user_id)
  where assigned_user_id is not null and is_active = true;

create or replace function public.sync_competition_public_profile_from_auth()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_display_name text;
  v_slug text;
  v_avatar_url text;
begin
  if tg_op = 'DELETE' then
    delete from public.competition_public_profiles where user_id = old.id;
    return old;
  end if;

  v_display_name := coalesce(
    nullif(trim(new.raw_user_meta_data->>'display_name'), ''),
    nullif(trim(new.raw_user_meta_data->>'full_name'), ''),
    nullif(trim(new.raw_user_meta_data->>'name'), ''),
    'BrainLab Player ' || upper(substr(new.id::text, 1, 4))
  );
  v_slug := trim(both '-' from regexp_replace(lower(v_display_name), '[^a-z0-9]+', '-', 'g'))
    || '-' || substr(new.id::text, 1, 8);
  v_avatar_url := coalesce(
    nullif(trim(new.raw_user_meta_data->>'avatar_url'), ''),
    nullif(trim(new.raw_user_meta_data->>'picture'), '')
  );

  insert into public.competition_public_profiles (
    user_id, slug, display_name, avatar_url, visibility, updated_at
  ) values (
    new.id, v_slug, v_display_name, v_avatar_url, 'private', now()
  )
  on conflict (user_id) do update
    set display_name = excluded.display_name,
        avatar_url = coalesce(excluded.avatar_url, public.competition_public_profiles.avatar_url),
        updated_at = now();

  return new;
end;
$$;

drop trigger if exists sync_competition_public_profile_from_auth on auth.users;
create trigger sync_competition_public_profile_from_auth
  after insert or update of raw_user_meta_data on auth.users
  for each row execute function public.sync_competition_public_profile_from_auth();

-- Backfill existing accounts without changing their privacy preference.
insert into public.competition_public_profiles (
  user_id, slug, display_name, avatar_url, visibility, updated_at
)
select
  u.id,
  trim(both '-' from regexp_replace(lower(coalesce(
    nullif(trim(u.raw_user_meta_data->>'display_name'), ''),
    nullif(trim(u.raw_user_meta_data->>'full_name'), ''),
    nullif(trim(u.raw_user_meta_data->>'name'), ''),
    'BrainLab Player ' || upper(substr(u.id::text, 1, 4))
  )), '[^a-z0-9]+', '-', 'g')) || '-' || substr(u.id::text, 1, 8),
  coalesce(
    nullif(trim(u.raw_user_meta_data->>'display_name'), ''),
    nullif(trim(u.raw_user_meta_data->>'full_name'), ''),
    nullif(trim(u.raw_user_meta_data->>'name'), ''),
    'BrainLab Player ' || upper(substr(u.id::text, 1, 4))
  ),
  coalesce(
    nullif(trim(u.raw_user_meta_data->>'avatar_url'), ''),
    nullif(trim(u.raw_user_meta_data->>'picture'), '')
  ),
  'private',
  now()
from auth.users u
on conflict (user_id) do nothing;

commit;
