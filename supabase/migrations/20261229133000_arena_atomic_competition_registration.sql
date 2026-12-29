-- Competition Arena: atomic free/code/request registration and capacity accounting.
-- Locks the competition and (when applicable) access-code row so concurrent
-- registrations cannot exceed capacity or redeem the same code more than once.

begin;

alter table public.competition_participants
  add column if not exists registration_reviewed_by uuid,
  add column if not exists registration_reviewed_at timestamptz,
  add column if not exists registration_review_reason text;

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
  v_status text;
  v_requires_approval boolean;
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
      )
      and (is_paused = true or maintenance_mode = true)
  ) then
    raise exception 'Competition registration is temporarily paused by Arena administration';
  end if;

  if v_comp.access_mode = 'paid' then
    raise exception 'Paid competitions must be registered through verified payment';
  end if;
  if v_comp.access_mode not in ('free', 'code', 'request') then
    raise exception 'Unsupported competition access mode';
  end if;

  if v_comp.access_mode = 'code' and not p_is_admin and p_access_code_id is null then
    raise exception 'A valid competition access code is required';
  end if;
  if p_access_code_id is not null then
    if v_comp.access_mode <> 'code' and not p_is_admin then
      raise exception 'This competition does not accept access codes';
    end if;
    select * into v_code
    from public.competition_access_codes
    where id = p_access_code_id
      and competition_id = p_competition_id
      and round_id is null
    for update;
    if not found or v_code.is_active is not true
       or (v_code.expires_at is not null and v_code.expires_at <= now())
       or (v_code.max_uses is not null and v_code.used_count >= v_code.max_uses) then
      raise exception 'The access code is invalid, expired or exhausted';
    end if;
  end if;

  select * into v_participant
  from public.competition_participants
  where competition_id = p_competition_id and user_id = p_user_id
  limit 1;
  if found then
    raise exception 'You are already registered for this competition';
  end if;

  select count(*) into v_count
  from public.competition_participants
  where competition_id = p_competition_id and status not in ('disqualified', 'rejected');
  if v_comp.max_participants is not null and v_count >= v_comp.max_participants then
    raise exception 'This competition has reached its participant limit';
  end if;

  v_requires_approval := not p_is_admin and (
    v_comp.access_mode = 'request' or v_comp.approval_mode = 'manual'
  );
  v_status := case when v_requires_approval then 'pending_approval' else 'registered' end;

  if p_access_code_id is not null then
    update public.competition_access_codes
    set used_count = used_count + 1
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
  set current_participants = v_count + 1,
      updated_at = now()
  where id = p_competition_id;

  return jsonb_build_object(
    'participant', to_jsonb(v_participant),
    'requires_approval', v_requires_approval
  );
end;
$$;

create or replace function public.review_competition_participant_atomic(
  p_participant_id uuid,
  p_reviewer_id uuid,
  p_decision text,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $
declare
  v_participant public.competition_participants%rowtype;
  v_count integer;
begin
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Registration decision must be approved or rejected';
  end if;

  select * into v_participant
  from public.competition_participants
  where id = p_participant_id
  for update;
  if not found then
    raise exception 'Competition participant not found';
  end if;
  if v_participant.status <> 'pending_approval' then
    raise exception 'This registration has already been reviewed';
  end if;

  -- Serialise the capacity counter with registration and payment settlement.
  perform 1 from public.competitions
  where id = v_participant.competition_id
  for update;

  update public.competition_participants
  set status = p_decision,
      registration_reviewed_by = p_reviewer_id,
      registration_reviewed_at = now(),
      registration_review_reason = nullif(trim(coalesce(p_reason, '')), '')
  where id = p_participant_id
    and status = 'pending_approval'
  returning * into v_participant;
  if not found then
    raise exception 'This registration was reviewed by another administrator';
  end if;

  select count(*) into v_count
  from public.competition_participants
  where competition_id = v_participant.competition_id
    and status not in ('disqualified', 'rejected');

  update public.competitions
  set current_participants = v_count,
      updated_at = now()
  where id = v_participant.competition_id;

  return to_jsonb(v_participant);
end;
$;

revoke all on function public.register_competition_participant_atomic(uuid, uuid, text, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.register_competition_participant_atomic(uuid, uuid, text, uuid, boolean)
  to service_role;

revoke all on function public.review_competition_participant_atomic(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.review_competition_participant_atomic(uuid, text, text)
  to service_role;

commit;
