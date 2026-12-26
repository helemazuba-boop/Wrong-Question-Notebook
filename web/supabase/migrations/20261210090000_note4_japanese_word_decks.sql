-- Japanese vocabulary uses the same entries, sessions and observation
-- receipts. Edition selects content. A late observation keeps its entry's deck.
alter table public.word_decks drop constraint if exists word_decks_lexicon_type_check;
alter table public.word_decks
  add constraint word_decks_lexicon_type_check
  check (
    lexicon_type in ('english_word', 'classical_chinese_term', 'japanese_word')
    and (lexicon_type <> 'japanese_word' or language = 'ja')
  );

-- Retain the existing English mistakes set and its existing entry links.
alter table public.problem_sets
  add column word_language text not null default 'en'
  check (word_language in ('en', 'ja'));

drop index public.idx_problem_sets_user_word_mistakes;
create unique index idx_problem_sets_user_word_mistakes_language
  on public.problem_sets(user_id, word_language) where type = 'word_mistakes';

create index word_change_log_lexicon_sequence_idx
  on public.word_change_log ((payload->>'lexicon_type'), sequence);

-- Record the type on tombstones too so a device sees only its edition's feed.
create or replace function public.log_word_change_v1()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deck_id uuid;
  v_entity_id uuid;
  v_user_id uuid;
  v_title text;
  v_lexicon_type text;
  v_revision bigint;
  v_operation text := case when tg_op = 'DELETE' then 'delete' else 'upsert' end;
begin
  if tg_table_name = 'word_decks' then
    v_deck_id := coalesce(new.id, old.id);
    v_entity_id := v_deck_id;
    v_user_id := coalesce(new.user_id, old.user_id);
    v_title := coalesce(new.title, old.title);
    v_lexicon_type := coalesce(new.lexicon_type, old.lexicon_type);
    v_revision := coalesce(new.revision, old.revision, 1);
    if tg_op <> 'DELETE' and (new.is_active = false or new.archived_at is not null) then
      v_operation := 'delete';
    end if;
  elsif tg_table_name = 'word_entries' then
    v_deck_id := coalesce(new.deck_id, old.deck_id);
    v_entity_id := coalesce(new.id, old.id);
    select d.user_id, d.title, d.revision, d.lexicon_type
      into v_user_id, v_title, v_revision, v_lexicon_type
      from public.word_decks d
      where d.id = v_deck_id;
  elsif tg_table_name = 'word_progress' then
    v_entity_id := coalesce(new.id, old.id);
    v_user_id := coalesce(new.user_id, old.user_id);
    select e.deck_id, d.title, d.revision
      into v_deck_id, v_title, v_revision
      from public.word_entries e
      join public.word_decks d on d.id = e.deck_id
      where e.id = coalesce(new.word_entry_id, old.word_entry_id);
  elsif tg_table_name = 'word_packs' then
    v_deck_id := coalesce(new.deck_id, old.deck_id);
    v_entity_id := coalesce(new.id, old.id);
    select d.user_id, d.title, d.revision, d.lexicon_type
      into v_user_id, v_title, v_revision, v_lexicon_type
      from public.word_decks d
      where d.id = v_deck_id;
  end if;

  if v_deck_id is null or v_entity_id is null or v_lexicon_type is null then
    return coalesce(new, old);
  end if;

  -- auth.users is deleted before cascading public rows. Do not let a
  -- best-effort tombstone block account deletion on its user_id foreign key.
  if v_user_id is not null and not exists (
    select 1 from auth.users u where u.id = v_user_id
  ) then
    v_user_id := null;
  end if;

  insert into public.word_change_log (
    user_id,
    deck_id,
    entity_kind,
    entity_id,
    operation,
    payload
  ) values (
    v_user_id,
    v_deck_id,
    case tg_table_name
      when 'word_decks' then 'deck'
      when 'word_entries' then 'entry'
      when 'word_progress' then 'progress'
      else 'pack'
    end,
    v_entity_id,
    v_operation,
    jsonb_build_object(
      'title', coalesce(v_title, ''),
      'lexicon_type', v_lexicon_type,
      'content_revision', coalesce(v_revision, 1),
      'deleted', v_operation = 'delete'
    )
  );

  return coalesce(new, old);
end;
$$;

create or replace function public.record_study_observation_v1(
  p_user_id uuid,
  p_device_id uuid,
  p_request_id text,
  p_session_id uuid,
  p_sequence bigint,
  p_item_id uuid,
  p_action text,
  p_mode text,
  p_occurred_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '2s'
as $$
declare
  v_session public.study_sessions%rowtype;
  v_entry public.word_entries%rowtype;
  v_progress public.word_progress%rowtype;
  v_existing public.study_observations%rowtype;
  v_observation_id uuid := gen_random_uuid();
  v_progress_json jsonb := 'null'::jsonb;
  v_result jsonb;
  v_effective_at timestamptz;
  v_correct_streak integer;
  v_interval_days integer;
  v_next_status text;
  v_due_at timestamptz;
  v_subject_id uuid;
  v_word_language text := 'en';
  v_problem_set_id uuid;
  v_problem_id uuid;
  v_wrong_problem_id uuid;
  v_legacy_outcome text;
  v_projection_applied boolean := false;
  v_authority_mode text;
begin
  if p_user_id is null or p_request_id !~ '^[A-Za-z0-9_-]{16,64}$'
     or p_session_id is null or p_item_id is null
     or p_sequence < 0 or p_sequence > 9007199254740991
     or p_action not in ('shown', 'revealed', 'known', 'unknown', 'skipped', 'looked_up')
     or p_mode not in ('sequential', 'random', 'dictionary', 'review', 'intake', 'shuffle', 'mistakes')
     or p_occurred_at is null then
    raise exception using errcode = '22023', message = 'INVALID_STUDY_OBSERVATION';
  end if;

  -- Serialize identical request IDs before touching session or progress state.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      p_user_id::text || ':' || coalesce(p_device_id::text, 'web') || ':' || p_request_id,
      0::bigint
    )
  );

  select * into v_existing
  from public.study_observations o
  where o.user_id = p_user_id
    and o.device_id is not distinct from p_device_id
    and o.request_id = p_request_id;

  if found then
    if v_existing.session_id <> p_session_id
       or v_existing.device_id is distinct from p_device_id
       or v_existing.sequence <> p_sequence
       or v_existing.item_id <> p_item_id
       or v_existing.action <> p_action
       or v_existing.mode <> p_mode
       or v_existing.occurred_at <> p_occurred_at then
      raise exception using errcode = '23505', message = 'STUDY_REQUEST_ID_REUSED';
    end if;
    return v_existing.result || jsonb_build_object('replayed', true);
  end if;

  select * into v_session
  from public.study_sessions s
  where s.id = p_session_id and s.user_id = p_user_id
    and s.expires_at > now()
  for update;

  -- A newly created session retires the previous one as `abandoned`, but
  -- already-durable offline observations from that session must still drain.
  -- Candidate snapshots are retained for this reconciliation window.
  if not found or v_session.domain <> 'word' or v_session.status not in ('active', 'paused', 'abandoned') then
    raise exception using errcode = '22023', message = 'STUDY_SESSION_NOT_ACTIVE';
  end if;
  if v_session.device_id is distinct from p_device_id or v_session.mode <> p_mode then
    raise exception using errcode = '22023', message = 'STUDY_SESSION_ACTOR_MISMATCH';
  end if;
  if p_sequence > v_session.next_sequence then
    -- A retired session can never receive the missing lower sequence: the
    -- replacement session already owns the device, and the outbox is FIFO, so
    -- nothing earlier is still in flight. Answering STUDY_SEQUENCE_GAP here
    -- would make the device retry this record forever and wedge the whole
    -- queue; closing the session lets it quarantine and drain instead.
    if v_session.status = 'abandoned' then
      raise exception using errcode = '22023', message = 'STUDY_SESSION_NOT_ACTIVE';
    end if;
    -- A missing earlier observation is recoverable: the device must keep this
    -- head pending until the lower sequence arrives.
    raise exception using errcode = 'P0001', message = 'STUDY_SEQUENCE_GAP';
  elsif p_sequence < v_session.next_sequence then
    -- A request with an already-consumed sequence and a new request_id cannot
    -- be made idempotent safely; the device quarantines only this observation.
    raise exception using errcode = '22023', message = 'STUDY_SEQUENCE_ALREADY_APPLIED';
  end if;

  select e.* into v_entry
  from public.word_entries e
  join public.word_decks d on d.id = e.deck_id
  where e.id = p_item_id
    and d.is_active = true
    and d.archived_at is null
    and (d.is_system = true or d.user_id = p_user_id)
    and (
      jsonb_array_length(v_session.scope -> 'deck_ids') = 0
      or exists (
        select 1
        from jsonb_array_elements_text(v_session.scope -> 'deck_ids') scoped(deck_id)
        where scoped.deck_id::uuid = e.deck_id
      )
    );

  if not found then
    raise exception using errcode = '22023', message = 'STUDY_ITEM_NOT_VISIBLE';
  end if;
  if not exists (
    select 1
    from jsonb_array_elements(v_session.candidate_items) item
    where (item ->> 'item_id')::uuid = p_item_id
  ) then
    raise exception using errcode = '22023', message = 'STUDY_ITEM_NOT_IN_SESSION';
  end if;

  v_effective_at := least(
    now(),
    greatest(p_occurred_at, timestamptz '2000-01-01 00:00:00+00')
  );

  select settings.authority_mode into v_authority_mode
  from public.user_word_scheduler_settings settings
  where settings.user_id = p_user_id;
  v_authority_mode := coalesce(v_authority_mode, 'sm2');

  -- A batch takes all item gates before touching any progress/projection
  -- rows. Singles take the same one gate after their session row, preserving
  -- request -> session -> item -> progress/projection lock order.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'word-study-item:' || p_user_id::text || ':' || p_item_id::text,
      0::bigint
    )
  );

  if p_action in ('known', 'unknown') then
    insert into public.word_progress (user_id, word_entry_id)
    values (p_user_id, p_item_id)
    on conflict (user_id, word_entry_id) do nothing;

    select * into v_progress
    from public.word_progress p
    where p.user_id = p_user_id and p.word_entry_id = p_item_id
    for update;

    if v_progress.last_reviewed_at is null
       or v_effective_at > v_progress.last_reviewed_at then
      v_projection_applied := true;
    end if;

    if v_projection_applied and p_action = 'unknown' and v_authority_mode = 'sm2' then
      update public.word_progress
      set status = 'learning',
          due_at = v_effective_at,
          last_reviewed_at = v_effective_at,
          interval_days = 0,
          correct_streak = 0,
          lapses = v_progress.lapses + 1,
          reviewed_count = v_progress.reviewed_count + 1,
          unknown_count = v_progress.unknown_count + 1,
          updated_at = now()
      where id = v_progress.id
      returning * into v_progress;
    elsif v_projection_applied and p_action = 'known' and v_authority_mode = 'sm2' then
      v_correct_streak := v_progress.correct_streak + 1;
      v_interval_days := v_progress.interval_days;
      v_next_status := v_progress.status;

      if v_progress.status = 'new' then
        v_next_status := 'learning';
        v_interval_days := 1;
      elsif v_progress.status = 'learning' then
        if v_correct_streak >= 2 then
          v_next_status := 'review';
          v_interval_days := 3;
        else
          v_interval_days := 1;
        end if;
      else
        v_next_status := case when v_progress.status = 'mastered' then 'mastered' else 'review' end;
        v_interval_days := least(greatest(v_progress.interval_days * 2, 3), 180);
      end if;

      if v_correct_streak >= 5 and v_interval_days >= 30 then
        v_next_status := 'mastered';
      end if;
      v_due_at := v_effective_at + make_interval(days => v_interval_days);

      update public.word_progress
      set status = v_next_status,
          due_at = v_due_at,
          last_reviewed_at = v_effective_at,
          interval_days = v_interval_days,
          correct_streak = v_correct_streak,
          reviewed_count = v_progress.reviewed_count + 1,
          known_count = v_progress.known_count + 1,
          updated_at = now()
      where id = v_progress.id
      returning * into v_progress;
    elsif v_projection_applied then
      -- FSRS authority: the counters stay synchronous so the word lists keep
      -- showing live numbers, while status/due_at/interval_days/lapses are
      -- written by the projector from the FSRS card.
      update public.word_progress
      set last_reviewed_at = v_effective_at,
          reviewed_count = v_progress.reviewed_count + 1,
          known_count = v_progress.known_count
            + case when p_action = 'known' then 1 else 0 end,
          unknown_count = v_progress.unknown_count
            + case when p_action = 'unknown' then 1 else 0 end,
          updated_at = now()
      where id = v_progress.id
      returning * into v_progress;
    end if;

    -- The shadow tracks every fact in both modes: it has to be current before
    -- a cutover can promote it, and a stale event still changes the timeline
    -- fingerprint the projector validates against.
    perform private.mark_word_progress_timeline_dirty(
      p_user_id,
      p_item_id,
      v_effective_at
    );
  else
    select * into v_progress
    from public.word_progress p
    where p.user_id = p_user_id and p.word_entry_id = p_item_id;
  end if;

  if v_progress.id is not null then
    v_progress_json := jsonb_build_object(
      'status', v_progress.status,
      'due_at', v_progress.due_at,
      'reviewed_count', v_progress.reviewed_count,
      'known_count', v_progress.known_count,
      'unknown_count', v_progress.unknown_count
    );
  end if;

  -- Wrong-word rows are a projection of canonical observations. Unknown
  -- creates/reopens the projection; mastery archives it without deleting
  -- history or the link.
  if v_projection_applied and p_action = 'unknown' then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'word-mistakes:' || p_user_id::text || ':' || p_item_id::text,
        0::bigint
      )
    );

    select l.problem_set_id, l.problem_id
      into v_problem_set_id, v_problem_id
      from public.word_mistake_links l
      where l.user_id = p_user_id and l.word_entry_id = p_item_id;

    if v_problem_id is not null then
      update public.problems
      set status = 'wrong',
          last_reviewed_date = v_effective_at,
          updated_at = now()
      where id = v_problem_id and user_id = p_user_id;
    else
      select case when d.lexicon_type = 'japanese_word' then 'ja' else 'en' end
        into v_word_language
        from public.word_decks d where d.id = v_entry.deck_id;

      -- A shared Japanese mistakes set is created once across concurrent devices.
      if v_word_language = 'ja' then
        perform pg_catalog.pg_advisory_xact_lock(
          pg_catalog.hashtextextended('word-mistakes-ja:' || p_user_id::text, 0::bigint)
        );
      end if;

      select ps.id, case when v_word_language = 'ja' then ps.subject_id end
        into v_problem_set_id, v_subject_id
      from public.problem_sets ps
      where ps.user_id = p_user_id and ps.type = 'word_mistakes'
        and ps.word_language = v_word_language
      limit 1;

      if v_subject_id is null then
        select s.id into v_subject_id
        from public.subjects s
        where s.user_id = p_user_id
          and (
            (v_word_language = 'ja' and s.name in ('日语', '日本語', 'Japanese'))
            or (v_word_language = 'en' and s.name in ('英语', 'English', 'English Vocabulary'))
          )
        order by case s.name when '日语' then 0 when '英语' then 0 when 'English' then 1 else 2 end
        limit 1;
      end if;

      if v_subject_id is null then
        insert into public.subjects (user_id, name, color, icon)
        values (p_user_id, case when v_word_language = 'ja' then '日语' else '英语' end,
          'blue', 'BookOpen')
        returning id into v_subject_id;
      end if;

      if v_problem_set_id is null then
        insert into public.problem_sets (
          user_id, subject_id, name, description, sharing_level,
          is_smart, allow_copying, is_listed, type, word_language
        ) values (
          p_user_id, v_subject_id,
          case when v_word_language = 'ja' then '遗忘的日语单词' else '遗忘的单词' end,
          '由单词学习记录自动维护。', 'private', false, false, false,
          'word_mistakes', v_word_language
        ) returning id into v_problem_set_id;
      end if;

      insert into public.problems (
        user_id, subject_id, title, content, assets,
        solution_text, solution_assets, parts, status,
        last_reviewed_date
      ) values (
        p_user_id,
        v_subject_id,
        v_entry.word,
        concat_ws(E'\n',
          (case when v_word_language = 'ja' then '词形：' else 'Word: ' end) || v_entry.word,
          case when v_entry.phonetic is not null then (case when v_word_language = 'ja' then '读音：' else 'Phonetic: ' end) || v_entry.phonetic end,
          (case when v_word_language = 'ja' then '释义：' else 'Meaning: ' end) || v_entry.meaning,
          case when v_entry.example is not null then 'Example: ' || v_entry.example end,
          case when v_entry.example_translation is not null then 'Example translation: ' || v_entry.example_translation end
        ),
        '[]'::jsonb,
        v_entry.meaning,
        '[]'::jsonb,
        jsonb_build_array(
          jsonb_build_object(
            'index', 1,
            'type', 'short_answer',
            'correct_answer', v_entry.word,
            'answer_config', jsonb_build_object(
              'type', 'word_mistake',
              'word_entry_id', p_item_id,
              'normalized_word', v_entry.normalized_word
            )
          )
        ),
        'wrong',
        v_effective_at
      ) returning id into v_problem_id;

      insert into public.problem_set_problems (
        user_id, problem_set_id, problem_id
      ) values (p_user_id, v_problem_set_id, v_problem_id)
      on conflict (problem_set_id, problem_id) do nothing;

      insert into public.word_mistake_links (
        user_id, word_entry_id, problem_set_id, problem_id
      ) values (p_user_id, p_item_id, v_problem_set_id, v_problem_id);
    end if;
    v_wrong_problem_id := v_problem_id;
  elsif v_projection_applied and p_action = 'known'
        and v_progress.status = 'mastered' then
    update public.problems p
    set status = 'mastered',
        last_reviewed_date = v_effective_at,
        updated_at = now()
    from public.word_mistake_links l
    where l.user_id = p_user_id
      and l.word_entry_id = p_item_id
      and p.id = l.problem_id
      and p.user_id = p_user_id;
  end if;

  v_result := jsonb_build_object(
    'observation_id', v_observation_id,
    'session_id', p_session_id,
    'sequence', p_sequence,
    'item_id', p_item_id,
    'action', p_action,
    -- Optional on purpose: an idempotent replay returns the result JSON that
    -- was persisted when the observation first landed, which predates this
    -- field. Callers must treat a missing value as 'sm2'.
    'authority_mode', v_authority_mode,
    'progress', v_progress_json,
    'projection_applied', v_projection_applied,
    'replayed', false
  );

  insert into public.study_observations (
    id, user_id, device_id, request_id, session_id, sequence,
    item_id, action, mode, occurred_at, result
  ) values (
    v_observation_id, p_user_id, p_device_id, p_request_id, p_session_id,
    p_sequence, p_item_id, p_action, p_mode, p_occurred_at, v_result
  );

  -- Insert the canonical observation before its legacy projection because the
  -- latter has an immediate foreign key to study_observations.
  if p_action in ('known', 'unknown', 'skipped') then
    v_legacy_outcome := case when p_action = 'skipped' then 'skip' else p_action end;
    insert into public.word_review_events (
      user_id,
      word_entry_id,
      outcome,
      mode,
      source,
      device_id,
      wrong_problem_id,
      metadata,
      created_at,
      study_observation_id,
      request_id,
      session_id,
      sequence
    ) values (
      p_user_id,
      p_item_id,
      v_legacy_outcome,
      p_mode,
      case when p_device_id is null then 'web' else 'device' end,
      p_device_id,
      v_wrong_problem_id,
      '{}'::jsonb,
      v_effective_at,
      v_observation_id,
      p_request_id,
      p_session_id,
      p_sequence
    );
  end if;

  update public.study_sessions
  set next_sequence = next_sequence + 1,
      status = case when status = 'paused' then 'active' else status end,
      last_activity_at = now(),
      updated_at = now()
  where id = p_session_id;

  return v_result;
end;
$$;
