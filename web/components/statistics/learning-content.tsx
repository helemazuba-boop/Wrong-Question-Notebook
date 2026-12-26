import { getFormatter, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import {
  learningReportKinds,
  learningReportRanges,
  type LearningReportActivity,
  type LearningReportKind,
} from '@/lib/learning-report-activity';
import { ActivityHeatmap } from './activity-heatmap';

type ActivityEntry = LearningReportActivity['entries'][number];

function getContentHref(entry: ActivityEntry) {
  if (!entry.item_id || !entry.collection_id) return null;
  switch (entry.kind) {
    case 'problem':
      return `/subjects/${entry.collection_id}/problems/${entry.item_id}/review`;
    case 'word':
      return `/words/decks/${entry.collection_id}`;
    case 'note':
      return `/notebooks/${entry.collection_id}`;
  }
}

export async function LearningContent({
  data,
  days,
  kind,
  timezone,
  paged,
}: {
  data: LearningReportActivity | null;
  days: number;
  kind?: LearningReportKind;
  timezone: string;
  paged: boolean;
}) {
  const [t, format] = await Promise.all([
    getTranslations('Statistics.learning'),
    getFormatter(),
  ]);

  if (!data) {
    return (
      <p
        className="stats-bento-card text-sm text-muted-foreground"
        role="status"
      >
        {t('unavailable')}
      </p>
    );
  }

  const day = data.selected_day ?? undefined;
  const activityHref = (
    query: Record<string, string | number | undefined>
  ) => ({
    pathname: '/statistics',
    query,
    hash: 'learning-content',
  });
  const entries = data.entries.slice(0, 30);
  const lastEntry = entries.at(-1);
  const next = data.entries.length > entries.length && lastEntry;
  const periodControls =
    'rounded-md px-3 py-1.5 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-[current=true]:bg-muted aria-[current=true]:font-semibold';

  return (
    <section
      className="space-y-4 scroll-mt-4"
      id="learning-content"
      aria-labelledby="learning-content-title"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="learning-content-title" className="text-base font-semibold">
          {t('title')}
        </h3>
        <nav className="flex flex-wrap gap-1" aria-label={t('range')}>
          {learningReportRanges.map(range => (
            <Link
              key={range}
              className={periodControls}
              href={activityHref({ days: range, kind })}
              aria-current={days === range ? true : undefined}
              prefetch={false}
            >
              {t('lastDays', { count: range })}
            </Link>
          ))}
        </nav>
      </div>

      <dl className="stats-bento-card grid grid-cols-3 gap-3 sm:gap-5">
        <div>
          <dt className="text-sm text-muted-foreground">
            {t('problemReviews')}
          </dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">
            {format.number(data.totals.problem_reviews)}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">{t('wordReviews')}</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">
            {format.number(data.totals.word_reviews)}
          </dd>
          <dd className="text-xs text-muted-foreground">
            {t('wordCount', { count: data.totals.words })}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">{t('notesTouched')}</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">
            {format.number(data.totals.notes)}
          </dd>
          <dd className="text-xs text-muted-foreground">
            {t('noteOpenCount', { count: data.totals.note_opens })}
          </dd>
          {data.totals.note_completions > 0 && (
            <dd className="text-xs text-muted-foreground">
              {t('noteCompletionCount', {
                count: data.totals.note_completions,
              })}
            </dd>
          )}
        </div>
      </dl>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <ActivityHeatmap
          data={data.days.map(value => ({
            activity_date: value.day,
            activity_count: value.total,
          }))}
          timezone={timezone}
          navigation={{
            days,
            first: data.first_day,
            today: data.today,
            selected: data.selected_day,
            kind,
          }}
        />

        <div className="stats-bento-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-semibold">
              {day
                ? t('recordsForDate', {
                    date: format.dateTime(new Date(day + 'T12:00:00Z'), {
                      dateStyle: 'medium',
                      timeZone: 'UTC',
                    }),
                  })
                : t('recent')}
            </h4>
            {day && (
              <Link
                className="text-sm text-muted-foreground underline"
                href={activityHref({ days, kind })}
              >
                {t('clearDay')}
              </Link>
            )}
          </div>
          <nav className="mt-2 flex flex-wrap gap-1" aria-label={t('category')}>
            {[undefined, ...learningReportKinds].map(category => (
              <Link
                key={category ?? 'all'}
                className={periodControls}
                href={activityHref({ days, day, kind: category })}
                aria-current={kind === category ? true : undefined}
                prefetch={false}
              >
                {t(`kinds.${category ?? 'all'}`)}
              </Link>
            ))}
          </nav>

          {entries.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">{t('empty')}</p>
          ) : (
            <ul className="mt-3 divide-y divide-border">
              {entries.map(entry => {
                const href = getContentHref(entry);
                const title = entry.title ?? t('unavailableItem');
                return (
                  <li
                    key={`${entry.kind}:${entry.id}`}
                    className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="text-xs text-muted-foreground">
                          {t(`kinds.${entry.kind}`)}
                        </span>
                        {href ? (
                          <Link
                            href={href}
                            className="break-words text-sm font-medium hover:underline"
                            prefetch={false}
                          >
                            {title}
                          </Link>
                        ) : (
                          <span className="break-words text-sm font-medium">
                            {title}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {t(`actions.${entry.action}`)}
                        {entry.source !== 'unknown' && (
                          <>
                            {' '}
                            <span aria-hidden="true">·</span>{' '}
                            {t(`sources.${entry.source}`)}
                          </>
                        )}
                      </div>
                    </div>
                    <time
                      className="text-xs tabular-nums text-muted-foreground"
                      dateTime={entry.happened_at}
                    >
                      {format.dateTime(new Date(entry.happened_at), {
                        ...(day ? {} : { month: 'short', day: 'numeric' }),
                        hour: 'numeric',
                        minute: '2-digit',
                        timeZone: timezone,
                      })}
                    </time>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="flex flex-wrap gap-4 text-sm">
            {paged && (
              <Link
                className="font-medium underline"
                href={activityHref({ days, day, kind })}
              >
                {t('newest')}
              </Link>
            )}
            {next && (
              <Link
                className="font-medium underline"
                href={activityHref({
                  days,
                  day,
                  kind,
                  before: [next.happened_at, next.kind, next.id].join('~'),
                })}
                prefetch={false}
              >
                {t('older')}
              </Link>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
