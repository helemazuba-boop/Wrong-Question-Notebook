-- One account studies both editions. Verify late and replayed answers in an
-- isolated rollback-only transaction after the Japanese vocabulary migration.
begin;

do $$
declare
  learner uuid := gen_random_uuid();
  en_deck uuid := gen_random_uuid();
  ja_deck uuid := gen_random_uuid();
  en_word uuid := gen_random_uuid();
  ja_word uuid := gen_random_uuid();
  en_session uuid := gen_random_uuid();
  ja_session uuid := gen_random_uuid();
  observed_at timestamptz := now();
  accepted jsonb;
  replayed jsonb;
  classified text[];
begin
  insert into auth.users (id, aud, role, email, encrypted_password, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data)
  values (learner, 'authenticated', 'authenticated', 'note4-ja-test@example.invalid', '',
    now(), now(), '{}'::jsonb, '{}'::jsonb);

  insert into public.word_decks (id, user_id, title, source, language, lexicon_type)
  values (en_deck, learner, 'English test', 'user', 'en', 'english_word'),
         (ja_deck, learner, '日本語テスト', 'user', 'ja', 'japanese_word');
  insert into public.word_entries (id, deck_id, word, normalized_word, phonetic, meaning)
  values (en_word, en_deck, 'map', 'map', null, '地图'),
         (ja_word, ja_deck, '紅葉', '紅葉', 'こうよう・もみじ', '红叶');

  insert into public.study_sessions (
    id, user_id, domain, mode, purpose, ordering, scope, seed, snapshot,
    candidate_items, candidate_count, optional_count, status, create_request_id, create_fingerprint
  )
  select f.session_id, learner, 'word', 'random', 'study', 'guided_random_v1',
    jsonb_build_object('deck_ids', jsonb_build_array(f.deck_id), 'include_mastered', false),
    'note4_ja_test',
    jsonb_build_array(jsonb_build_object('deck_id', f.deck_id, 'content_revision', 1,
      'pack_revision', 1, 'sha256', repeat('a', 64))),
    jsonb_build_array(jsonb_build_object('item_id', f.word_id, 'deck_id', f.deck_id, 'ordinal', 0)),
    1, 1, f.status, f.request_id, repeat('a', 64)
  from (values
    (en_session, en_deck, en_word, 'abandoned', 'edition_en_session_0001'),
    (ja_session, ja_deck, ja_word, 'active', 'edition_ja_session_0001')
  ) as f(session_id, deck_id, word_id, status, request_id);

  accepted := public.record_study_observation_v1(learner, null, 'edition_ja_answer_00001',
    ja_session, 0, ja_word, 'unknown', 'random', observed_at);
  replayed := public.record_study_observation_v1(learner, null, 'edition_ja_answer_00001',
    ja_session, 0, ja_word, 'unknown', 'random', observed_at);
  if accepted->>'projection_applied' is distinct from 'true'
    or replayed->>'replayed' is distinct from 'true'
    or accepted->>'observation_id' is distinct from replayed->>'observation_id' then
    raise exception 'Japanese observation was not accepted and replayed consistently';
  end if;

  accepted := public.record_study_observation_v1(learner, null, 'edition_en_answer_00001',
    en_session, 0, en_word, 'unknown', 'random', observed_at - interval '1 minute');
  if accepted->>'projection_applied' is distinct from 'true' then
    raise exception 'Late English observation lost its projection';
  end if;

  select array_agg(set.word_language || ':' || subject.name order by set.word_language)
    into classified
  from public.word_mistake_links link
  join public.problem_sets set on set.id = link.problem_set_id
  join public.subjects subject on subject.id = set.subject_id
  where link.user_id = learner;
  if classified is distinct from array['en:英语', 'ja:日语'] then
    raise exception 'Wrong edition projection: %', classified;
  end if;
  if (select count(*) from public.study_observations where user_id = learner) <> 2 then
    raise exception 'Replay duplicated an observation';
  end if;

  delete from public.word_decks where id = ja_deck;
  if not exists (
    select 1 from public.word_change_log where deck_id = ja_deck and entity_kind = 'deck'
      and operation = 'delete' and payload->>'lexicon_type' = 'japanese_word'
  ) then
    raise exception 'Japanese deck deletion lost its feed scope';
  end if;
end;
$$;

rollback;
