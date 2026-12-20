begin;
select plan(15);

insert into auth.users (id, email) values
  ('a1200000-0000-4000-8000-000000000001', 'study-report-owner@example.invalid'),
  ('a1200000-0000-4000-8000-000000000002', 'study-report-other@example.invalid');

do $$
declare
  owner_id constant uuid := 'a1200000-0000-4000-8000-000000000001';
  other_id constant uuid := 'a1200000-0000-4000-8000-000000000002';
  device constant uuid := 'a1200000-0000-4000-8000-000000000003';
  subject constant uuid := 'a1200000-0000-4000-8000-000000000004';
  problem constant uuid := 'a1200000-0000-4000-8000-000000000005';
  deck constant uuid := 'a1200000-0000-4000-8000-000000000006';
  word constant uuid := 'a1200000-0000-4000-8000-000000000007';
  notebook constant uuid := 'a1200000-0000-4000-8000-000000000008';
  note constant uuid := 'a1200000-0000-4000-8000-000000000009';
  word_session constant uuid := 'a1200000-0000-4000-8000-000000000010';
  note_session constant uuid := 'a1200000-0000-4000-8000-000000000011';
  other_session constant uuid := 'a1200000-0000-4000-8000-000000000012';
  midnight constant timestamptz := ((now() at time zone 'Asia/Shanghai')::date - 2)::timestamp
    at time zone 'Asia/Shanghai';
  first_review jsonb;
  occurrence uuid;
begin
  insert into public.esp32_devices (
    id, user_id, mac_address, hardware_id, access_token_hash
  ) values (device, owner_id, 'AA:20:26:12:02:01', 'AA:20:26:12:02:01', repeat('b', 64));

  insert into public.subjects (id, user_id, name)
  values (subject, owner_id, 'Algebra');
  insert into public.problems (id, user_id, subject_id, title, status, parts)
  values (problem, owner_id, subject, 'Factor a quadratic', 'wrong', '[{"index":1,"type":"short_answer"}]'::jsonb);
  insert into public.word_decks (id, user_id, title, source, is_system)
  values (deck, owner_id, 'Daily vocabulary', 'user', false);
  insert into public.word_entries (id, deck_id, word, normalized_word, meaning)
  values (word, deck, 'illustrate', 'illustrate', 'to explain by example');
  insert into public.notebooks (id, user_id, subject_id, title)
  values (notebook, owner_id, subject, 'Notes');
  insert into public.notebook_notes (id, user_id, notebook_id, title, content)
  values (note, owner_id, notebook, 'Completing the square', 'A study note.');

  insert into public.study_sessions (
    id, user_id, device_id, domain, mode, purpose, ordering, scope, seed,
    snapshot, candidate_items, candidate_count, create_request_id, create_fingerprint
  ) values
    (word_session, owner_id, device, 'word', 'sequential', 'study', 'sequential',
     jsonb_build_object('deck_ids', jsonb_build_array(deck), 'include_mastered', true),
     'word', '[]', jsonb_build_array(jsonb_build_object('item_id', word, 'deck_id', deck, 'ordinal', 0)),
     1, 'activity_word_session_01', repeat('a', 64)),
    (other_session, other_id, null, 'word', 'sequential', 'study', 'sequential',
     '{"deck_ids":[],"include_mastered":true}', 'other', '[]', '[]', 0,
     'activity_other_session_01', repeat('b', 64)),
    (note_session, owner_id, device, 'note', 'sequential', 'browse', 'sequential_note_v1',
     jsonb_build_object('notebook_ids', jsonb_build_array(notebook), 'include_archived', false), 'note', '[]',
     jsonb_build_array(jsonb_build_object('item_id', note, 'ordinal', 0)), 1,
     'activity_note_session_01', repeat('c', 64));

  -- Old occurrences and a second upload of one request use the real write path.
  first_review := public.record_problem_review_v1(
    owner_id, device, 'activity_problem_first_01', problem, 'hesitant', midnight + interval '1 minute'
  );
  perform public.record_problem_review_v1(
    owner_id, device, 'activity_problem_first_01', problem, 'hesitant', midnight + interval '1 minute'
  );
  occurrence := (first_review->>'observation_id')::uuid;
  perform public.record_problem_review_fact(
    gen_random_uuid(), occurrence, owner_id, problem, null, 'review', 'Good',
    null, 'web', null, 'activity_problem_corrected', now(), null, occurrence
  );

  -- More than one page, with identical timestamps spanning the page break.
  insert into public.study_observations (
    user_id, device_id, request_id, session_id, sequence, item_id,
    action, mode, occurred_at, result
  )
  select owner_id, device, 'activity_word_request_' || i, word_session, i, word,
    case i when 0 then 'revealed' when 1 then 'skipped' when 2 then 'unknown' else 'known' end,
    'sequential', case when i = 2 then midnight - interval '1 second' else midnight end, '{}'
  from generate_series(0, 34) i;

  insert into public.study_observations (
    user_id, device_id, request_id, session_id, sequence, item_id,
    action, mode, occurred_at, result
  ) values
    (owner_id, device, 'activity_note_open_01', note_session, 0, note,
     'opened', 'sequential', midnight, '{}'),
    (owner_id, device, 'activity_note_completed_01', note_session, 1, note,
     'read_completed', 'sequential', midnight + interval '2 minutes', '{}'),
    (other_id, null, 'activity_other_word_01', other_session, 0, word,
     'known', 'sequential', midnight, '{}');
end;
$$;

select ok(not has_function_privilege(
  'anon', 'public.get_learning_report_activity_v1(text,integer,date,text,timestamptz,text,uuid)', 'execute'
), 'anonymous callers cannot read the report');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1200000-0000-4000-8000-000000000001', true);

create temporary table report_fixture as
select public.get_learning_report_activity_v1('Asia/Shanghai') as report;
select is((report #>> '{totals,total}')::integer, 36, 'each canonical fact is counted once') from report_fixture;
select is((report #>> '{totals,problem_reviews}')::integer, 1, 'replay and correction leave one review') from report_fixture;
select is((report #>> '{totals,word_reviews}')::integer, 33, 'word reveals and skip tombstones do not count') from report_fixture;
select is((report #>> '{totals,words}')::integer, 1, 'the same word in many reviews counts once as a distinct word') from report_fixture;
select is((report #>> '{totals,notes}')::integer, 1, 'opening and finishing the same note count as one distinct note') from report_fixture;
select is((report #>> '{totals,note_opens}')::integer, 1, 'the note completion does not increment opens') from report_fixture;
select is((report #>> '{days,0,total}')::integer, 1, 'the word just before local midnight belongs to the prior day') from report_fixture;
select is((report #>> '{days,1,total}')::integer, 35, 'late uploads belong to the original local date') from report_fixture;
select is(report #>> '{entries,1,action}', 'Good', 'the effective rating appears in the timeline') from report_fixture;
select is(report #>> '{entries,1,source}', 'device', 'a Web correction preserves the original review source') from report_fixture;

select is(
  jsonb_array_length(public.get_learning_report_activity_v1(
    'Asia/Shanghai',
    p_day => (now() at time zone 'Asia/Shanghai')::date - 2,
    p_kind => 'word'
  )->'entries'),
  31,
  'day and domain filters limit the detail list and keep an extra row for the next page'
);

select is(
  jsonb_array_length(public.get_learning_report_activity_v1(
    'Asia/Shanghai',
    p_before_at => (report #>> '{entries,29,happened_at}')::timestamptz,
    p_before_kind => report #>> '{entries,29,kind}',
    p_before_id => (report #>> '{entries,29,id}')::uuid
  )->'entries'),
  6,
  'the composite cursor keeps the remainder when timestamps match'
) from report_fixture;

select is(
  (public.get_learning_report_activity_v1('Asia/Shanghai', p_kind => 'note') #>> '{totals,total}')::integer,
  36,
  'the detail filter does not change range-wide totals'
);

select set_config('request.jwt.claim.sub', 'a1200000-0000-4000-8000-000000000002', true);
select is(
  (public.get_learning_report_activity_v1('Asia/Shanghai') #>> '{totals,total}')::integer,
  1,
  'a different caller sees only their own learning event'
);

select * from finish();
rollback;
