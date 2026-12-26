-- Read the existing learning facts with the caller's RLS policies.
create function public.get_learning_report_activity_v1(
  p_timezone text,
  p_days integer default 7,
  p_day date default null,
  p_kind text default null,
  p_before_at timestamptz default null,
  p_before_kind text default null,
  p_before_id uuid default null
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_today date := (statement_timestamp() at time zone p_timezone)::date;
  v_first date := v_today - (p_days - 1);
  v_from timestamptz := v_first::timestamp at time zone p_timezone;
  v_until timestamptz := statement_timestamp();
  v_day date := case when p_day between v_first and v_today then p_day end;
  v_entries_from timestamptz;
  v_entries_until timestamptz;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'AUTHENTICATION_REQUIRED';
  end if;
  if p_days is null or p_days not in (7, 30, 180)
     or p_kind not in ('problem', 'word', 'note')
     or num_nonnulls(p_before_at, p_before_kind, p_before_id) not in (0, 3)
     or p_before_kind not in ('problem', 'word', 'note') then
    raise exception using errcode = '22023', message = 'INVALID_LEARNING_REPORT_FILTER';
  end if;

  v_entries_from := coalesce(v_day::timestamp at time zone p_timezone, v_from);
  v_entries_until := least((v_day + 1)::timestamp at time zone p_timezone, v_until);

  return (
    with events as not materialized (
      select
        review.review_occurrence_id as id,
        'problem'::text as kind,
        review.problem_id as item_id,
        case
          when review.channel_source = 'device' and review.human_rating = 'Again' then 'wrong'
          when review.channel_source = 'device' and review.human_rating = 'Hard' then 'hesitant'
          when review.channel_source = 'device' and review.human_rating = 'Good' then 'correct'
          else review.human_rating
        end as action,
        review.effective_review_at as happened_at,
        review.channel_source as source
      from public.effective_problem_review_events review
      where review.user_id = v_user_id
        and review.event_kind = 'review'
        and review.effective_review_at >= v_from and review.effective_review_at < v_until

      union all

      select
        observation.id,
        session.domain,
        observation.item_id,
        observation.action,
        observation.occurred_at,
        case when observation.device_id is not null then 'device' else 'unknown' end
      from public.study_observations observation
      join public.study_sessions session
        on session.id = observation.session_id and session.user_id = observation.user_id
      where observation.user_id = v_user_id
        and observation.occurred_at >= v_from and observation.occurred_at < v_until
        and (
          (session.domain = 'word' and observation.action in ('known', 'unknown'))
          or (session.domain = 'note' and observation.action in ('opened', 'read_completed'))
        )
    ),
    counts as (
      select
        (happened_at at time zone p_timezone)::date as day,
        count(*) as total,
        count(*) filter (where kind = 'problem') as problem_reviews,
        count(*) filter (where kind = 'word') as word_reviews,
        count(distinct item_id) filter (where kind = 'word') as words,
        count(*) filter (where kind = 'note' and action = 'opened') as note_opens,
        count(*) filter (where kind = 'note' and action = 'read_completed') as note_completions,
        count(distinct item_id) filter (where kind = 'note') as notes
      from events
      group by rollup ((happened_at at time zone p_timezone)::date)
    ),
    page as (
      select *
      from events
      where happened_at >= v_entries_from and happened_at < v_entries_until
        and (p_kind is null or kind = p_kind)
        and (p_before_at is null or (happened_at, kind, id) < (p_before_at, p_before_kind, p_before_id))
      order by happened_at desc, kind desc, id desc
      limit 31
    ),
    details as (
      select
        page.id, page.kind, page.action, page.happened_at,
        coalesce(original.channel_source, page.source) as source,
        coalesce(problem.title, entry.word, note.title) as title,
        case page.kind
          when 'problem' then problem.id
          when 'word' then entry.id
          when 'note' then note.id
        end as item_id,
        coalesce(problem.subject_id, entry.deck_id, notebook.id) as collection_id
      from page
      left join public.problem_review_events original
        on page.kind = 'problem'
        and original.user_id = v_user_id
        and original.review_occurrence_id = page.id
        and original.supersedes_event_id is null
      left join public.problems problem
        on page.kind = 'problem' and problem.id = page.item_id and problem.user_id = v_user_id
      left join public.word_entries entry
        on page.kind = 'word' and entry.id = page.item_id
      left join public.notebook_notes note
        on page.kind = 'note' and note.id = page.item_id and note.user_id = v_user_id
      left join public.notebooks notebook
        on notebook.id = note.notebook_id and notebook.user_id = v_user_id and notebook.archived_at is null
    )
    select jsonb_build_object(
      'first_day', v_first,
      'today', v_today,
      'selected_day', v_day,
      'totals', (select to_jsonb(counts) - 'day' from counts where day is null),
      'days', coalesce((
        select jsonb_agg(jsonb_build_object('day', day, 'total', total) order by day)
        from counts where day is not null
      ), '[]'::jsonb),
      'entries', coalesce((
        select jsonb_agg(to_jsonb(details) order by happened_at desc, kind desc, id desc)
        from details
      ), '[]'::jsonb)
    )
  );
end;
$$;

revoke all on function public.get_learning_report_activity_v1(
  text, integer, date, text, timestamptz, text, uuid
) from public, anon;
grant execute on function public.get_learning_report_activity_v1(
  text, integer, date, text, timestamptz, text, uuid
) to authenticated;
