/**
 * Review session utilities for smart filtering and session management
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { readAllQueryPages } from './query-pagination';
import {
  Problem,
  FilterConfig,
  SessionConfig,
  ReviewSessionState,
  ReviewSessionSummary,
} from './types';

type FilteredProblemRow = Database['public']['Tables']['problems']['Row'] & {
  problem_tag?: { tags: { id: string; name: string } | null }[];
  matching_tags?: unknown;
};

function problemPartTypeFilter(types: FilterConfig['problem_types']): string {
  return types
    .map(type => `parts.cs.${JSON.stringify(JSON.stringify([{ type }]))}`)
    .join(',');
}

/**
 * Query problems matching filter criteria for a smart problem set.
 * Follows the same query pattern as /api/problems GET endpoint.
 *
 * @param ownerUserId - When viewing a shared problem set, pass the owner's ID
 *   to fetch problems belonging to the owner. Defaults to userId.
 */
export async function getFilteredProblems(
  supabase: SupabaseClient<Database>,
  userId: string,
  subjectId: string,
  filterConfig: FilterConfig,
  ownerUserId?: string,
  page?: { offset: number; limit: number },
  source?: { columns?: string; now?: Date }
): Promise<Problem[]> {
  const effectiveUserId = ownerUserId ?? userId;

  // Filter the parent query through the relation so the API row limit cannot
  // truncate tag membership before the requested problem page is selected.
  const hasTagFilter = filterConfig.tag_ids.length > 0;
  const selected = source?.columns ?? '*,problem_tag(tags:tag_id(id,name))';
  const columns = hasTagFilter
    ? selected + ',matching_tags:problem_tag!inner(problem_id)'
    : selected;

  let query = supabase
    .from('problems')
    .select(columns)
    .eq('user_id', effectiveUserId)
    .eq('subject_id', subjectId);

  // Filter by tag-matched problem IDs
  if (hasTagFilter) {
    query = query
      .in('matching_tags.tag_id', filterConfig.tag_ids)
      .eq('matching_tags.user_id', effectiveUserId);
  }

  // Filter by status
  if (filterConfig.statuses.length > 0) {
    query = query.in('status', filterConfig.statuses);
  }

  // Filter by problem type
  if (filterConfig.problem_types.length > 0) {
    query = query.or(problemPartTypeFilter(filterConfig.problem_types));
  }

  // Filter by last reviewed date
  if (filterConfig.days_since_review != null) {
    const cutoffDate = new Date(source?.now ?? Date.now());
    cutoffDate.setDate(cutoffDate.getDate() - filterConfig.days_since_review);
    const cutoffIso = cutoffDate.toISOString();

    if (filterConfig.include_never_reviewed) {
      query = query.or(
        `last_reviewed_date.lt.${cutoffIso},last_reviewed_date.is.null`
      );
    } else {
      query = query.lt('last_reviewed_date', cutoffIso);
    }
  } else if (filterConfig.include_never_reviewed) {
    // No days filter but include_never_reviewed = true is the default (no additional filter)
  }

  query = query
    .order('created_at', {
      ascending: false,
    })
    .order('id', { ascending: false });
  const { data, error } = page
    ? await query.range(page.offset, page.offset + page.limit - 1)
    : await readAllQueryPages((offset, limit) =>
        query.range(offset, offset + limit - 1)
      );

  if (error) {
    throw new Error(`Failed to query problems: ${error.message}`);
  }

  // Transform tags like /api/problems does
  return ((data || []) as unknown as FilteredProblemRow[]).map(row => {
    const tags = row.problem_tag?.map(link => link.tags).filter(Boolean) || [];
    const problem = { ...row, tags };
    delete problem.matching_tags;
    return problem;
  }) as unknown as Problem[];
}

/**
 * Count problems matching filter criteria without fetching full rows.
 * More efficient than getFilteredProblems when only a count is needed.
 *
 * @param ownerUserId - When viewing a shared problem set, pass the owner's ID
 *   to count problems belonging to the owner. Defaults to userId.
 */
export async function getFilteredProblemsCount(
  supabase: SupabaseClient<Database>,
  userId: string,
  subjectId: string,
  filterConfig: FilterConfig,
  ownerUserId?: string
): Promise<number> {
  const effectiveUserId = ownerUserId ?? userId;

  const hasTagFilter = filterConfig.tag_ids.length > 0;

  let query = supabase
    .from('problems')
    .select(
      hasTagFilter ? 'id,matching_tags:problem_tag!inner(problem_id)' : 'id',
      {
        count: 'exact',
        head: true,
      }
    )
    .eq('user_id', effectiveUserId)
    .eq('subject_id', subjectId);

  if (hasTagFilter) {
    query = query
      .in('matching_tags.tag_id', filterConfig.tag_ids)
      .eq('matching_tags.user_id', effectiveUserId);
  }

  if (filterConfig.statuses.length > 0) {
    query = query.in('status', filterConfig.statuses);
  }

  if (filterConfig.problem_types.length > 0) {
    query = query.or(problemPartTypeFilter(filterConfig.problem_types));
  }

  if (filterConfig.days_since_review != null) {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - filterConfig.days_since_review);
    const cutoffIso = cutoffDate.toISOString();

    if (filterConfig.include_never_reviewed) {
      query = query.or(
        `last_reviewed_date.lt.${cutoffIso},last_reviewed_date.is.null`
      );
    } else {
      query = query.lt('last_reviewed_date', cutoffIso);
    }
  }

  const { count, error } = await query;

  if (error) {
    throw new Error(`Failed to count problems: ${error.message}`);
  }

  return count ?? 0;
}

/**
 * Check whether a specific problem matches a smart set's filter criteria.
 * Much cheaper than getFilteredProblems — issues a HEAD count query
 * restricted to a single problem ID instead of fetching all rows.
 */
export async function isFilteredProblemMember(
  supabase: SupabaseClient<Database>,
  problemId: string,
  subjectId: string,
  filterConfig: FilterConfig,
  ownerUserId: string
): Promise<boolean> {
  // If tag filters are set, check the problem has at least one matching tag
  if (filterConfig.tag_ids.length > 0) {
    const { data: tagLinks, error: tagError } = await supabase
      .from('problem_tag')
      .select('problem_id')
      .in('tag_id', filterConfig.tag_ids)
      .eq('problem_id', problemId)
      .eq('user_id', ownerUserId)
      .limit(1);

    if (tagError) {
      throw new Error(
        `Failed to check problem tag membership: ${tagError.message}`
      );
    }

    if (!tagLinks || tagLinks.length === 0) return false;
  }

  let query = supabase
    .from('problems')
    .select('id', { count: 'exact', head: true })
    .eq('id', problemId)
    .eq('user_id', ownerUserId)
    .eq('subject_id', subjectId);

  if (filterConfig.statuses.length > 0) {
    query = query.in('status', filterConfig.statuses);
  }

  if (filterConfig.problem_types.length > 0) {
    query = query.or(problemPartTypeFilter(filterConfig.problem_types));
  }

  if (filterConfig.days_since_review != null) {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - filterConfig.days_since_review);
    const cutoffIso = cutoffDate.toISOString();

    if (filterConfig.include_never_reviewed) {
      query = query.or(
        `last_reviewed_date.lt.${cutoffIso},last_reviewed_date.is.null`
      );
    } else {
      query = query.lt('last_reviewed_date', cutoffIso);
    }
  }

  const { count, error } = await query;

  if (error) {
    throw new Error(`Failed to check problem membership: ${error.message}`);
  }

  return (count ?? 0) > 0;
}

/**
 * Apply session configuration to a problem list (randomize, limit).
 */
export function applySessionConfig(
  problems: Problem[],
  sessionConfig: SessionConfig
): Problem[] {
  let result = [...problems];

  if (sessionConfig.randomize) {
    result = shuffleArray(result);
  }

  if (
    sessionConfig.session_size &&
    result.length > sessionConfig.session_size
  ) {
    result = result.slice(0, sessionConfig.session_size);
  }

  return result;
}

/**
 * Fisher-Yates shuffle
 */
function shuffleArray<T>(array: T[]): T[] {
  const result = [...array];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * Calculate session statistics from session state and current problem statuses.
 * Uses session_state arrays (completed_problem_ids, skipped_problem_ids) for
 * accurate counts instead of result rows which may contain duplicates.
 */
export function calculateSessionStats(
  sessionState: ReviewSessionState,
  currentStatuses: Record<string, string>
): ReviewSessionSummary {
  const {
    initial_statuses,
    problem_ids,
    elapsed_ms,
    completed_problem_ids,
    skipped_problem_ids,
  } = sessionState.session_state;

  // Count current statuses for session problems only
  const status_counts = { mastered: 0, needs_review: 0, wrong: 0 };
  for (const pid of problem_ids) {
    const status = currentStatuses[pid];
    if (status && status in status_counts) {
      status_counts[status as keyof typeof status_counts]++;
    }
  }

  // Compute deltas by comparing with initial statuses
  const status_deltas = { mastered: 0, needs_review: 0, wrong: 0 };
  if (initial_statuses) {
    const initial_counts = { mastered: 0, needs_review: 0, wrong: 0 };
    for (const pid of problem_ids) {
      const status = initial_statuses[pid];
      if (status && status in initial_counts) {
        initial_counts[status as keyof typeof initial_counts]++;
      }
    }
    status_deltas.mastered = status_counts.mastered - initial_counts.mastered;
    status_deltas.needs_review =
      status_counts.needs_review - initial_counts.needs_review;
    status_deltas.wrong = status_counts.wrong - initial_counts.wrong;
  }

  return {
    total_problems: problem_ids.length,
    completed_count: completed_problem_ids.length,
    skipped_count: skipped_problem_ids.length,
    status_counts,
    status_deltas,
    elapsed_ms: elapsed_ms || 0,
    started_at: sessionState.started_at,
    completed_at: sessionState.is_active ? null : sessionState.last_activity_at,
  };
}
