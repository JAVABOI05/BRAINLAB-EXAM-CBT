-- Serialize per-answer score writes at the match row and bind score slots
-- to the authenticated participant identity. This prevents concurrent A/B
-- submissions from racing while the match score columns are updated.
begin;

create or replace function public.record_competition_match_answer(
  p_match_id uuid,
  p_participant_id uuid,
  p_user_id uuid,
  p_question_id text,
  p_selected_option text,
  p_is_correct boolean,
  p_points_awarded numeric,
  p_time_taken_seconds numeric
)
returns table(score numeric, current_question_index integer, total_time_spent_seconds numeric)
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_participant public.competition_match_participants%rowtype;
  v_match public.competition_matches%rowtype;
  v_points numeric := coalesce(p_points_awarded, 0);
  v_time numeric := greatest(coalesce(p_time_taken_seconds, 0), 0);
begin
  -- A single deterministic lock order (match, then participant) serializes
  -- both players' score updates and avoids concurrent lock-upgrade races.
  select m.* into v_match
  from public.competition_matches m
  where m.id = p_match_id
  for update;

  if not found or v_match.status not in ('live', 'in_progress') then
    raise exception 'Match is not accepting answers';
  end if;

  select p.* into v_participant
  from public.competition_match_participants p
  where p.id = p_participant_id and p.match_id = p_match_id
  for update;

  if not found or v_participant.user_id <> p_user_id then
    raise exception 'Participant does not belong to the authenticated user and match';
  end if;

  if p_user_id <> v_match.participant_a_id
     and p_user_id <> v_match.participant_b_id then
    raise exception 'Participant is not assigned to either match score seat';
  end if;

  insert into public.competition_match_answers (
    match_id, participant_id, user_id, question_id, selected_option,
    is_correct, points_awarded, time_taken_seconds
  ) values (
    p_match_id, p_participant_id, p_user_id, p_question_id, p_selected_option,
    p_is_correct, v_points, v_time
  );

  update public.competition_match_participants as participant
  set score = participant.score + v_points,
      current_question_index = participant.current_question_index + 1,
      total_time_spent_seconds = participant.total_time_spent_seconds + v_time,
      current_question_started_at = now()
  where participant.id = p_participant_id
  returning participant.score, participant.current_question_index,
            participant.total_time_spent_seconds
  into score, current_question_index, total_time_spent_seconds;

  if p_user_id = v_match.participant_a_id then
    update public.competition_matches
    set score_a = score_a + v_points
    where id = p_match_id;
  elsif p_user_id = v_match.participant_b_id then
    update public.competition_matches
    set score_b = score_b + v_points
    where id = p_match_id;
  end if;

  return next;
end;
$function$;

revoke all on function public.record_competition_match_answer(uuid, uuid, uuid, text, text, boolean, numeric, numeric)
  from public, anon, authenticated;
grant execute on function public.record_competition_match_answer(uuid, uuid, uuid, text, text, boolean, numeric, numeric)
  to service_role;

commit;
