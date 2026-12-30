-- Atomic free/request/code registration, capacity enforcement and one-person code redemption.
-- Paid entry is intentionally not changed by this migration.

begin;

alter table public.competition_participants
  add column if not exists registration_reviewed_by uuid,
  add column if not exists registration_reviewed_at timestamptz,
  add column if not exists registration_review_reason text;

alter table public.competition_participants
  drop constraint if exists competition_participants_status_check;

alter table public.competition_participants
  add constraint competition_participants_status_check
  check (status in (
    'registered', 'pending_approval', 'approved', 'rejected',
    'active', 'submitted', 'disqualified'
  ));

create or replace function public.register_competition_participant_atomic(
  p_competition_id uuid,
  p_user_id uuid,
  p_display_name text,
  p_access_code_id uuid default null,
  p_is_admin boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_comp public.competitions%rowtype;
  v_participant public.competition_participants%rowtype;
  v_code public.competition_access_codes%rowtype;
  v_count integer;
  v_requires_approval boolean;
  v_status text;
begin
  if p_user_id is null then
    raise exception 'Sign in before registering for a competition';
  end if;

  select * into v_comp
  from public.competitions
  where id = p_competition_id
  for update;
  if not found then
    raise exception 'Competition not found';
  end if;

  if v_comp.status not in ('published', 'scheduled', 'active') then
    raise exception 'Competition is not accepting registrations';
  end if;
  if v_comp.registration_opens_at is not null and now() < v_comp.registration_opens_at then
    raise exception 'Registration has not opened yet';
  end if;
  if v_comp.registration_closes_at is not null and now() > v_comp.registration_closes_at then
    raise exception 'Registration is closed';
  end if;

  if exists (
    select 1 from public.competition_emergency_controls
    where (
      (scope = 'global' and target_id = 'all')
      or (scope = 'registration' and target_id in ('all', p_competition_id::text))
    ) and (is_paused = true or maintenance_mode = true)
  ) then
    raise exception 'Competition registration is temporarily paused by Arena administration';
  end if;

  if v_comp.access_mode = 'paid' then
    raise exception 'Paid competitions must use their separate verified payment flow';
  end if;
  if coalesce(v_comp.access_mode, 'free') not in ('free', 'code', 'request') then
    raise exception 'Unsupported competition access mode';
  end if;

  if v_comp.access_mode = 'code' and not p_is_admin and p_access_code_id is null then
    raise exception 'A valid competition access code is required';
  end if;

  if p_access_code_id is not null then
    select * into v_code
    from public.competition_access_codes
    where id = p_access_code_id
      and competition_id = p_competition_id
      and round_id is null
    for update;

    if not found
      or v_code.is_active is not true
      or (v_code.expires_at is not null and v_code.expires_at <= now())
      or (v_code.max_uses is not null and v_code.used_count >= v_code.max_uses)
      or (v_code.assigned_user_id is not null and v_code.assigned_user_id <> p_user_id) then
      raise exception 'The access code is invalid, expired, exhausted or assigned to another participant';
    end if;
  end if;

  if exists (
    select 1 from public.competition_participants
    where competition_id = p_competition_id and user_id = p_user_id
  ) then
    raise exception 'You are already registered for this competition';
  end if;

  select count(*) into v_count
  from public.competition_participants
  where competition_id = p_competition_id
    and status not in ('disqualified', 'rejected');
  if v_comp.max_participants is not null and v_comp.max_participants > 0
    and v_count >= v_comp.max_participants then
    raise exception 'This competition has reached its participant limit';
  end if;

  v_requires_approval := not p_is_admin and (
    v_comp.access_mode = 'request' or v_comp.approval_mode = 'manual'
  );
  v_status := case when v_requires_approval then 'pending_approval' else 'registered' end;

  if p_access_code_id is not null then
    update public.competition_access_codes
    set used_count = used_count + 1,
        redeemed_by_user_id = p_user_id,
        redeemed_at = now()
    where id = p_access_code_id;
  end if;

  insert into public.competition_participants (
    competition_id, user_id, display_name, status, score, raw_score
  ) values (
    p_competition_id,
    p_user_id,
    coalesce(nullif(trim(p_display_name), ''), 'BrainLab Player ' || upper(substr(p_user_id::text, 1, 4))),
    v_status,
    0,
    0
  )
  returning * into v_participant;

  update public.competitions
  set current_participants = coalesce(current_participants, 0) + 1
  where id = p_competition_id;

  return jsonb_build_object(
    'participant', to_jsonb(v_participant),
    'requires_approval', v_requires_approval
  );
end;
$$;

revoke all on function public.register_competition_participant_atomic(uuid, uuid, text, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.register_competition_participant_atomic(uuid, uuid, text, uuid, boolean)
  to service_role;

commit;
