import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database } from './database.types';

export const learningReportRanges = [7, 30, 180] as const;
export const learningReportKinds = ['problem', 'word', 'note'] as const;

const kind = z.enum(learningReportKinds);
const instant = z.iso.datetime({ offset: true });
const day = z.iso.date();
const cursorSchema = z.tuple([instant, kind, z.guid()]);
const count = z.number().int().nonnegative();
const entry = z.object({
  id: z.guid(),
  happened_at: instant,
  source: z.enum(['device', 'web', 'mcp', 'migration', 'unknown']),
  title: z.string().nullable(),
  item_id: z.guid().nullable(),
  collection_id: z.guid().nullable(),
});
const activitySchema = z.object({
  first_day: day,
  today: day,
  selected_day: day.nullable(),
  totals: z.object({
    total: count,
    problem_reviews: count,
    word_reviews: count,
    words: count,
    note_opens: count,
    note_completions: count,
    notes: count,
  }),
  days: z.array(z.object({ day, total: count })),
  entries: z.array(
    z.discriminatedUnion('kind', [
      entry.extend({
        kind: z.literal('problem'),
        action: z.enum([
          'Again',
          'Hard',
          'Good',
          'Easy',
          'wrong',
          'hesitant',
          'correct',
        ]),
      }),
      entry.extend({
        kind: z.literal('word'),
        action: z.enum(['known', 'unknown']),
      }),
      entry.extend({
        kind: z.literal('note'),
        action: z.enum(['opened', 'read_completed']),
      }),
    ])
  ),
});

type SearchParams = Record<string, string | string[] | undefined>;
export type LearningReportKind = z.infer<typeof kind>;
export type LearningReportActivity = z.infer<typeof activitySchema>;

export function readLearningReportFilters(params: SearchParams) {
  return {
    days:
      learningReportRanges.find(range => String(range) === params.days) ?? 7,
    day: day.safeParse(params.day).data,
    kind: kind.safeParse(params.kind).data,
    cursor: cursorSchema.safeParse(
      typeof params.before === 'string' ? params.before.split('~') : undefined
    ).data,
  };
}

export async function loadLearningReportActivity(
  supabase: SupabaseClient<Database>,
  timezone: string,
  filters: ReturnType<typeof readLearningReportFilters>
): Promise<LearningReportActivity | null> {
  const { data, error } = await supabase.rpc(
    'get_learning_report_activity_v1',
    {
      p_timezone: timezone,
      p_days: filters.days,
      p_day: filters.day,
      p_kind: filters.kind,
      p_before_at: filters.cursor?.[0],
      p_before_kind: filters.cursor?.[1],
      p_before_id: filters.cursor?.[2],
    }
  );
  if (error) {
    console.error('Learning report activity query failed', error.code);
    return null;
  }
  const result = activitySchema.safeParse(data);
  if (!result.success) {
    console.error('Learning report activity response has an invalid shape');
    return null;
  }
  return result.data;
}
