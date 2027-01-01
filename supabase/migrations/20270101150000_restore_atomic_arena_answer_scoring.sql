begin;

-- A participant may answer each immutable match question only once. The
-- unique index is the final concurrency guard, including concurrent retries.
create unique index if not exists competition_match_answers_once_per_question
  on public.competition_match_answers (match_id, user_id, question_id);

drop function if exists public.record_competition_match_answer(uuid, uuid, uuid, text, text, boolean, numeric, numeric);

create function public.record_competition_match_answer(
  p_match_id uuid,
  p_participant_id uuid,
  p_user_id uuid,
  p_question_id text,
  p_selected_option text,
  p_is_correct boolean,
  p_points_awarded numeric,
  p_time_taken_seconds numeric
)
returns table(score numeric, current_question_index integer, total_time_spent_seconds numeric, points_awarded numeric)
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
  v_time numeric;
  v_base_points numeric;
  v_negative_penalty numeric := 0;
  v_speed_bonus numeric := 0;
  v_speed_window numeric := 30;
  v_speed_bonus_max numeric := 0;
  v_scoring_config jsonb := '{}'::jsonb;
begin
  -- The API calls this with the user's authenticated Supabase client.
  -- Service-role calls are also permitted for trusted server workflows.
  if auth.uid() is distinct from p_user_id
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Authenticated user does not match the submitting participant';
  end if;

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
    coalesce(nullif(q.item ->> 'marks', '')::numeric, 0)
  into v_expected_answer, v_question_marks
  from (
    select questions.item
    from jsonb_array_elements(
      case when jsonb_typeof(v_match.questions_snapshot) = 'array'
        then v_match.questions_snapshot else '[]'::jsonb end
    ) as questions(item)
    where coalesce(questions.item ->> 'id', questions.item ->> 'question_id') = p_question_id
    limit 1
  ) q;

  if not found or v_expected_answer is null then
    raise exception 'Question or its answer key does not belong to this match';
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

  -- Never trust browser-supplied points or elapsed time. Recompute both from
  -- the frozen answer key, match rules and server-side question clock.
  v_is_correct := upper(trim(p_selected_option)) = v_expected_answer;
  v_base_points := case when v_question_marks > 0 then v_question_marks else 10 end;
  v_time := greatest(0, least(
    coalesce(v_match.duration_seconds, 0)::numeric,
    floor(extract(epoch from (now() - coalesce(v_participant.current_question_started_at, v_match.started_at))))
  ));

  if jsonb_typeof(v_match.metadata -> 'scoring_config') = 'object'
     and v_match.metadata -> 'scoring_config' <> '{}'::jsonb then
    v_scoring_config := v_match.metadata -> 'scoring_config';
  elsif v_match.competition_id is not null then
    select coalesce(c.scoring_config, '{}'::jsonb)
    into v_scoring_config
    from public.competitions c where c.id = v_match.competition_id;
  end if;

  if coalesce((v_scoring_config ->> 'negative_marking_enabled')::boolean, false) then
    v_negative_penalty := least(
      v_base_points,
      greatest(coalesce(nullif(v_scoring_config ->> 'negative_marking_value', '')::numeric, 0), 0)
    );
  end if;

  if v_is_correct
     and coalesce((v_scoring_config ->> 'speed_bonus_enabled')::boolean, false) then
    v_speed_bonus_max := greatest(coalesce(nullif(v_scoring_config ->> 'speed_bonus_max_points', '')::numeric, 0), 0);
    v_speed_window := greatest(coalesce(nullif(v_scoring_config ->> 'speed_bonus_window_seconds', '')::numeric, 30), 0.001);
    v_speed_bonus := case when v_speed_bonus_max > 0
      then greatest(0, v_speed_bonus_max * (1 - least(v_time, v_speed_window) / v_speed_window))
      else 0 end;
  end if;

  v_points := case
    when v_is_correct then v_base_points + v_speed_bonus
    when v_negative_penalty > 0 then -v_negative_penalty
    else 0
  end;

  if coalesce(p_is_correct, false) <> v_is_correct then
    raise exception 'Submitted correctness does not match the authoritative answer key';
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

  points_awarded := v_points;
  return next;
end;
$function$;

revoke all on function public.record_competition_match_answer(uuid, uuid, uuid, text, text, boolean, numeric, numeric)
  from public, anon, authenticated;
grant execute on function public.record_competition_match_answer(uuid, uuid, uuid, text, text, boolean, numeric, numeric)
  to authenticated, service_role;

commit;
