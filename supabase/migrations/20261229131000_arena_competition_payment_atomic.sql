-- Competition Arena: atomically settle paid tournament entry payments.
-- A competition-entry payment must never flow through the subscription activation
-- fallback. This function records the verified payment and creates the participant
-- in one transaction, with capacity and duplicate-registration protection.

begin;

create or replace function public.complete_competition_entry_payment_atomic(
  p_transaction_id uuid,
  p_provider_reference text default null,
  p_paid_at timestamptz default now(),
  p_verified_amount_kobo bigint default null,
  p_currency text default 'NGN',
  p_verified_metadata jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tx public.payment_transactions%rowtype;
  v_comp public.competitions%rowtype;
  v_participant public.competition_participants%rowtype;
  v_display_name text;
  v_participant_status text;
  v_participant_count integer;
begin
  select * into v_tx
  from public.payment_transactions
  where id = p_transaction_id
  for update;

  if not found then
    raise exception 'Competition entry payment transaction not found';
  end if;

  if coalesce(v_tx.metadata->>'payment_type', '') <> 'tournament_entry_fee'
     or nullif(v_tx.metadata->>'competition_id', '') is null then
    raise exception 'Payment transaction is not a Competition Arena entry';
  end if;
  if v_tx.user_id is null then
    raise exception 'Competition entry payment has no authenticated user';
  end if;
  if v_tx.status not in ('pending', 'success') then
    raise exception 'Competition entry payment is not payable (status: %)', v_tx.status;
  end if;
  if p_verified_amount_kobo is not null
     and abs(p_verified_amount_kobo - v_tx.amount_kobo) > 10 then
    raise exception 'Verified payment amount does not match the competition entry fee';
  end if;
  if upper(coalesce(p_currency, '')) <> upper(coalesce(v_tx.currency, 'NGN')) then
    raise exception 'Verified payment currency does not match the transaction';
  end if;

  select * into v_comp
  from public.competitions
  where id = (v_tx.metadata->>'competition_id')::uuid
  for update;

  if not found then
    raise exception 'Competition linked to payment no longer exists';
  end if;
  if v_comp.access_mode <> 'paid'
     or v_comp.entry_fee_kobo <> v_tx.amount_kobo then
    raise exception 'Competition entry fee configuration no longer matches the payment';
  end if;
  if v_comp.status not in ('published', 'scheduled', 'active') then
    raise exception 'Competition is not accepting paid registrations';
  end if;
  if v_comp.registration_opens_at is not null and now() < v_comp.registration_opens_at then
    raise exception 'Competition registration has not opened';
  end if;
  if v_comp.registration_closes_at is not null and now() > v_comp.registration_closes_at then
    raise exception 'Competition registration has closed';
  end if;

  select * into v_participant
  from public.competition_participants
  where competition_id = v_comp.id and user_id = v_tx.user_id
  limit 1;

  if not found then
    select count(*) into v_participant_count
    from public.competition_participants
    where competition_id = v_comp.id and status not in ('disqualified', 'rejected');

    if v_comp.max_participants is not null and v_participant_count >= v_comp.max_participants then
      raise exception 'Competition participant capacity has been reached';
    end if;

    select display_name into v_display_name
    from public.competition_public_profiles
    where user_id = v_tx.user_id
    limit 1;

    v_display_name := coalesce(
      nullif(v_display_name, ''),
      nullif(v_tx.metadata->>'display_name', ''),
      'BrainLab Player ' || upper(substr(v_tx.user_id::text, 1, 4))
    );
    v_participant_status := case
      when v_comp.approval_mode = 'manual' then 'pending_approval'
      else 'registered'
    end;

    insert into public.competition_participants (
      competition_id, user_id, display_name, status, score, raw_score
    ) values (
      v_comp.id, v_tx.user_id, v_display_name, v_participant_status, 0, 0
    )
    returning * into v_participant;
  end if;

  update public.payment_transactions
  set status = 'success',
      paid_at = coalesce(p_paid_at, now()),
      provider_reference = coalesce(p_provider_reference, provider_reference),
      metadata = coalesce(metadata, '{}'::jsonb) || coalesce(p_verified_metadata, '{}'::jsonb) ||
        jsonb_build_object('competition_entry_processed_at', now(), 'competition_participant_id', v_participant.id),
      updated_at = now()
  where id = v_tx.id;

  select count(*) into v_participant_count
  from public.competition_participants
  where competition_id = v_comp.id and status <> 'disqualified';

  update public.competitions
  set current_participants = v_participant_count,
      updated_at = now()
  where id = v_comp.id;

  return jsonb_build_object(
    'ok', true,
    'competition_id', v_comp.id,
    'participant_id', v_participant.id,
    'participant_status', v_participant.status,
    'already_registered', v_tx.status = 'success'
  );
end;
$$;

revoke all on function public.complete_competition_entry_payment_atomic(uuid, text, timestamptz, bigint, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.complete_competition_entry_payment_atomic(uuid, text, timestamptz, bigint, text, jsonb)
  to service_role;

commit;
