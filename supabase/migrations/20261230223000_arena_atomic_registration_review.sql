-- Atomic approval/rejection for manual Competition Arena registrations.
begin;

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
as $$
declare
  v_participant public.competition_participants%rowtype;
begin
  if p_reviewer_id is null then
    raise exception 'An authenticated reviewer is required';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Registration decision must be approved or rejected';
  end if;
  if p_decision = 'rejected' and nullif(trim(coalesce(p_reason, '')), '') is null then
    raise exception 'A reason is required when rejecting a registration';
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

  if p_decision = 'rejected' then
    update public.competitions
    set current_participants = greatest(0, coalesce(current_participants, 0) - 1)
    where id = v_participant.competition_id;
  end if;

  return to_jsonb(v_participant);
end;
$$;

revoke all on function public.review_competition_participant_atomic(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.review_competition_participant_atomic(uuid, uuid, text, text)
  to service_role;

commit;
