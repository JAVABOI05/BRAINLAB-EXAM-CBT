begin;

-- A participant may answer each immutable match question only once. The
-- unique index is the final concurrency guard (not merely an application check).
create unique index if not exists competition_match_answers_once_per_question
  on public.competition_match_answers (match_id, user_id, question_id);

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
  v_match public.competition_matches%rowtype;
  v_participant public.competition_match_participants%rowtype;
  v_expected_answer text;
  v_question_marks numeric;
  v_is_correct boolean;
  v_points numeric;
  v_time numeric := greatest(coalesce(p_time_taken_seconds, 0), 0);
begin
  -- Serialize all answer writes for a match, then lock the participant row.
  select * into v_match
  from public.competition_matches
  where id = p_match_id
  for update;

  if not found then raise exception 'Match not found'; end if;
  if v_match.status <> 'in_progress' then
    raise exception 'Match is not accepting answers';
  end if;
  if p_user_id is null or p_user_id not in (v_match.participant_a_id, v_match.participant_b_id) then
    raise exception 'User is not a seated participant in this match';
  end if;
  if nullif(trim(p_question_id), '') is null then
    raise exception 'Question ID is required';
  end if;
  if upper(trim(coalesce(p_selected_option, ''))) not in ('A','B','C','D','E') then
    raise exception 'A valid answer option is required';
  end if;

  select
    upper(trim(v_match.answer_keys_snapshot ->> p_question_id)),
    coalesce(nullif(q.item ->> 'marks', '')::numeric, 1)
  into v_expected_answer, v_question_marks
  from (
    select item
    from jsonb_array_elements(
      case when jsonb_typeof(v_match.questions_snapshot) = 'array'
        then v_match.questions_snapshot else '[]'::jsonb end
    ) item
    where coalesce(item ->> 'id', item ->> 'question_id') = p_question_id
    limit 1
  ) q;

  if not found or v_expected_answer is null then
    raise exception 'Question or its answer key does not belong to this match';
  end if;

  v_is_correct := upper(trim(p_selected_option)) = v_expected_answer;
  v_points := case when v_is_correct then greatest(coalesce(v_question_marks, 1), 0) else 0 end;

  -- Reject inconsistent client/API grading payloads. The immutable server
  -- snapshot above is the only source of truth for correctness and marks.
  if coalesce(p_is_correct, false) <> v_is_correct
     or coalesce(p_points_awarded, 0) <> v_points then
    raise exception 'Submitted grading does not match the authoritative answer key';
  end if;

  select * into v_participant
  from public.competition_match_participants
  where id = p_participant_id
    and match_id = p_match_id
    and user_id = p_user_id
  for update;
  if not found then
    raise exception 'Participant does not belong to the authenticated user and match';
  end if;

  insert into public.competition_match_answers (
    match_id, participant_id, user_id, question_id, selected_option,
    is_correct, points_awarded, time_taken_seconds
  ) values (
    p_match_id, p_participant_id, p_user_id, p_question_id,
    upper(trim(p_selected_option)), v_is_correct, v_points, v_time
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
  else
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
