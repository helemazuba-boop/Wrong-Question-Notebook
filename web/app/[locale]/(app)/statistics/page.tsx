import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import StatisticsPageClient from './statistics-page-client';
import { LearningContent } from '@/components/statistics/learning-content';
import {
  loadLearningReportActivity,
  readLearningReportFilters,
  type LearningReportActivity,
} from '@/lib/learning-report-activity';
import { createClient } from '@/lib/supabase/server';
import { getAuthenticatedPrincipal } from '@/lib/supabase/auth-principal';
import { unstable_cache } from 'next/cache';
import {
  CACHE_DURATIONS,
  CACHE_TAGS,
  createUserCacheTag,
} from '@/lib/cache-config';
import { getUserTimezone } from '@/lib/timezone-utils';
import { loadInsightReportData } from '@/lib/insights';
import type {
  InsightDigest,
  StatisticsData,
  StatisticsOverview,
  StudyStreaks,
  SessionStatistics,
  SubjectBreakdownRow,
  WeeklyProgressPoint,
  ActivityDay,
  RecentStudyActivity,
} from '@/lib/types';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Metadata');
  return {
    title: t('statisticsMetaTitle'),
    description: t('statisticsMetaDescription'),
  };
}

interface StatisticsPagePayload {
  statistics: StatisticsData;
  learningContent?: LearningReportActivity | null;
  insights: {
    digest: InsightDigest | null;
    isGenerating: boolean;
    subjects: Array<{ id: string; name: string; color: string | null }>;
  };
}

const emptyData: StatisticsData = {
  overview: {
    total_problems: 0,
    mastered_count: 0,
    needs_review_count: 0,
    wrong_count: 0,
    mastery_rate: 0,
  },
  streaks: { current_streak: 0, longest_streak: 0 },
  sessionStats: {
    total_sessions: 0,
    avg_duration_ms: 0,
    avg_problems_per_session: 0,
    total_review_time_ms: 0,
  },
  subjectBreakdown: [],
  weeklyProgress: [],
  activityHeatmap: [],
  recentActivity: [],
  timezone: 'UTC',
};

async function loadStatistics(
  filters: ReturnType<typeof readLearningReportFilters>
): Promise<StatisticsPagePayload> {
  const supabase = await createClient();
  const { user } = await getAuthenticatedPrincipal(supabase);
  const userId = user?.id;

  if (!userId) {
    return {
      statistics: emptyData,
      insights: { digest: null, isGenerating: false, subjects: [] },
    };
  }

  const userTz = await getUserTimezone(userId);

  // Client captured by closure, NOT passed as an argument: unstable_cache
  // JSON.stringify-s its arguments for the cache key and newer supabase-js
  // auth clients are circular (mfa.webauthn.client).
  const client = supabase;
  const cachedLoad = unstable_cache(
    async (uid: string, tz: string): Promise<StatisticsData> => {
      const [
        overviewRes,
        streaksRes,
        sessionRes,
        subjectRes,
        weeklyRes,
        heatmapRes,
        recentRes,
      ] = await Promise.all([
        client.rpc('get_user_statistics', { p_user_id: uid }),
        client.rpc('get_study_streaks', { p_user_id: uid, p_user_tz: tz }),
        client.rpc('get_session_statistics', { p_user_id: uid }),
        client.rpc('get_subject_breakdown', { p_user_id: uid }),
        client.rpc('get_weekly_progress', { p_user_id: uid, p_user_tz: tz }),
        client.rpc('get_activity_heatmap', { p_user_id: uid, p_user_tz: tz }),
        client.rpc('get_recent_study_activity', { p_user_id: uid }),
      ]);

      // Log individual RPC errors but fall back gracefully
      const rpcResults = [
        { name: 'get_user_statistics', res: overviewRes },
        { name: 'get_study_streaks', res: streaksRes },
        { name: 'get_session_statistics', res: sessionRes },
        { name: 'get_subject_breakdown', res: subjectRes },
        { name: 'get_weekly_progress', res: weeklyRes },
        { name: 'get_activity_heatmap', res: heatmapRes },
        { name: 'get_recent_study_activity', res: recentRes },
      ];
      for (const { name, res } of rpcResults) {
        if (res.error) {
          console.error(`Statistics RPC ${name} failed:`, res.error.message);
        }
      }

      return {
        overview: overviewRes.error
          ? emptyData.overview
          : ((overviewRes.data as unknown as StatisticsOverview) ??
            emptyData.overview),
        streaks: streaksRes.error
          ? emptyData.streaks
          : ((streaksRes.data as unknown as StudyStreaks) ?? emptyData.streaks),
        sessionStats: sessionRes.error
          ? emptyData.sessionStats
          : ((sessionRes.data as unknown as SessionStatistics) ??
            emptyData.sessionStats),
        subjectBreakdown: subjectRes.error
          ? []
          : ((subjectRes.data as unknown as SubjectBreakdownRow[]) ?? []),
        weeklyProgress: weeklyRes.error
          ? []
          : ((weeklyRes.data as unknown as WeeklyProgressPoint[]) ?? []),
        activityHeatmap: heatmapRes.error
          ? []
          : ((heatmapRes.data as unknown as ActivityDay[]) ?? []),
        recentActivity: recentRes.error
          ? []
          : ((recentRes.data as unknown as RecentStudyActivity[]) ?? []),
        timezone: tz,
      };
    },
    [`statistics-${userId}-${userTz}`],
    {
      tags: [
        CACHE_TAGS.STATISTICS,
        createUserCacheTag(CACHE_TAGS.USER_STATISTICS, userId),
      ],
      revalidate: CACHE_DURATIONS.STATISTICS,
    }
  );

  const [statistics, insights, learningContent] = await Promise.all([
    cachedLoad(userId, userTz),
    loadInsightReportData(supabase, userId),
    loadLearningReportActivity(supabase, userTz, filters),
  ]);

  return { statistics, insights, learningContent };
}

export default async function StatisticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const filters = readLearningReportFilters(await searchParams);
  const data = await loadStatistics(filters);
  return (
    <StatisticsPageClient
      data={data.statistics}
      insightDigest={data.insights.digest}
      insightIsGenerating={data.insights.isGenerating}
      insightSubjects={data.insights.subjects}
    >
      {data.learningContent !== undefined && (
        <LearningContent
          data={data.learningContent}
          days={filters.days}
          kind={filters.kind}
          timezone={data.statistics.timezone}
          paged={filters.cursor !== undefined}
        />
      )}
    </StatisticsPageClient>
  );
}
