-- Competition Arena: atomically create permanent-team requests and founder invitations.
-- User-row locks serialize overlapping founder invitations so concurrent requests
-- cannot create conflicting founding rosters.

begin;

create or replace function public.create_competition_team_request_atomic(
  p_requested_by uuid,
  p_proposed_name text,
  p_proposed_slug text,
  p_motto text default null,
  p_avatar_url text default null,
  p_description text default null,
  p_founder_ids uuid[] default '{}'::uuid[],
  p_recruitment_mode text default 'invitation_only'
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_request_id uuid;
  v_founder_ids uuid[];
  v_user_count integer;
begin
  v_founder_ids := array(
    select distinct founder_id
    from unnest(coalesce(p_founder_ids, '{}'::uuid[])) as founders(founder_id)
    where founder_id is not null
    order by founder_id
  );

  if p_requested_by is null then
    raise exception 'A signed-in requester is required';
  end if;
  if length(trim(coalesce(p_proposed_name, ''))) < 3 or length(trim(p_proposed_name)) > 60 then
    raise exception 'Team name must be between 3 and 60 characters';
  end if;
  if cardinality(v_founder_ids) < 2 or cardinality(v_founder_ids) > 10 then
    raise exception 'A permanent team request requires two to ten distinct founders';
  end if;
  if not (p_requested_by = any(v_founder_ids)) then
    raise exception 'The requester must be included in the founding roster';
  end if;
  if p_recruitment_mode not in ('open', 'invitation_only', 'closed') then
    raise exception 'Invalid team recruitment mode';
  end if;

  -- Lock all founder auth rows in deterministic order to serialize overlapping
  -- requests and active-team membership checks.
  perform 1 from auth.users
  where id = any(v_founder_ids)
  order by id
  for update;
  get diagnostics v_user_count = row_count;
  if v_user_count <> cardinality(v_founder_ids) then
    raise exception 'One or more proposed founding members are no longer available';
  end if;

  if exists (
    select 1 from public.competition_team_members
    where user_id = any(v_founder_ids) and is_active = true
  ) then
    raise exception 'One or more proposed founders already belong to an active team';
  end if;

  if exists (
    select 1 from public.competition_team_requests
    where requested_by = p_requested_by and status in ('pending', 'needs_changes')
  ) then
    raise exception 'You already have a team request awaiting review';
  end if;

  if exists (
    select 1
    from public.competition_team_request_members rm
    join public.competition_team_requests tr on tr.id = rm.request_id
    where rm.user_id = any(v_founder_ids)
      and rm.status in ('pending', 'accepted')
      and tr.status in ('pending', 'needs_changes')
  ) then
    raise exception 'One or more proposed founders are already committed to another pending team request';
  end if;

  -- Serialize same-name requests from different founder groups too.
  perform pg_advisory_xact_lock(hashtext(lower(trim(p_proposed_name)))::bigint);

  if exists (
    select 1 from public.competition_teams
    where lower(name) = lower(trim(p_proposed_name))
  ) or exists (
    select 1 from public.competition_team_requests
    where lower(proposed_name) = lower(trim(p_proposed_name))
      and status in ('pending', 'needs_changes', 'approved')
  ) then
    raise exception 'A team with this name already exists or is awaiting approval';
  end if;

  insert into public.competition_team_requests (
    requested_by, proposed_name, proposed_slug, motto, avatar_url, description,
    founding_member_ids, recruitment_mode, status, submitted_at
  ) values (
    p_requested_by, trim(p_proposed_name), p_proposed_slug, p_motto, p_avatar_url,
    p_description, v_founder_ids, p_recruitment_mode, 'pending', now()
  )
  returning id into v_request_id;

  insert into public.competition_team_request_members (
    request_id, user_id, status, responded_at
  )
  select
    v_request_id,
    founder_id,
    case when founder_id = p_requested_by then 'accepted' else 'pending' end,
    case when founder_id = p_requested_by then now() else null end
  from unnest(v_founder_ids) as founders(founder_id);

  return v_request_id;
end;
$$;

revoke all on function public.create_competition_team_request_atomic(uuid, text, text, text, text, text, uuid[], text)
  from public, anon, authenticated;
grant execute on function public.create_competition_team_request_atomic(uuid, text, text, text, text, text, uuid[], text)
  to service_role;

commit;
