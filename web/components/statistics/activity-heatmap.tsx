'use client';

import { useRef, useEffect, useState } from 'react';
import { ActivityDay } from '@/lib/types';
import type { LearningReportKind } from '@/lib/learning-report-activity';
import { Link } from '@/i18n/navigation';
import {
  buildHeatmapGrid,
  getHeatmapMonthLabels,
} from '@/lib/statistics-utils';
import { useTranslations, useFormatter } from 'next-intl';

interface ActivityHeatmapProps {
  data: ActivityDay[];
  timezone?: string;
  navigation?: {
    days: number;
    first: string;
    today: string;
    selected: string | null;
    kind?: LearningReportKind;
  };
}

const CELL_SIZE = 12;
const CELL_GAP = 3;

const INTENSITY_COLORS_LIGHT = [
  'rgba(245, 158, 11, 0.06)', // 0 — empty
  'rgba(245, 158, 11, 0.35)', // 1 — light
  'rgba(245, 158, 11, 0.55)', // 2 — medium
  'rgba(245, 158, 11, 0.75)', // 3 — high
  'rgba(217, 119, 6, 0.9)', // 4 — intense
];

const INTENSITY_COLORS_DARK = [
  'rgba(120, 113, 108, 0.25)', // 0 — empty
  'rgba(180, 83, 9, 0.45)', // 1 — light
  'rgba(217, 119, 6, 0.6)', // 2 — medium
  'rgba(245, 158, 11, 0.75)', // 3 — high
  'rgba(251, 191, 36, 0.9)', // 4 — intense
];

export function ActivityHeatmap({
  data,
  timezone,
  navigation,
}: ActivityHeatmapProps) {
  const t = useTranslations('Statistics');
  const format = useFormatter();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [isDark, setIsDark] = useState(false);
  const weeks = navigation
    ? Math.ceil(
        (navigation.days +
          6 -
          new Date(navigation.today + 'T12:00:00Z').getUTCDay()) /
          7
      )
    : 26;
  const grid = buildHeatmapGrid(data, weeks, timezone, navigation?.today);
  const cellSize = navigation ? 24 : CELL_SIZE;
  const monthLabelsData = getHeatmapMonthLabels(grid);

  // Reconstruct month labels using locale-aware formatter
  const monthLabels = monthLabelsData.map(m => {
    const d = new Date(2024, m.monthIndex, 1);
    return {
      label: format.dateTime(d, { month: 'short' }),
      colStart: m.colStart,
    };
  });

  const DAY_LABELS = ['', t('dayMon'), '', t('dayWed'), '', t('dayFri'), ''];

  useEffect(() => {
    const checkDarkMode = () => {
      setIsDark(document.documentElement.classList.contains('dark'));
    };
    checkDarkMode();
    const observer = new MutationObserver(checkDarkMode);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => observer.disconnect();
  }, []);

  // Auto-scroll to the right (present) on mount
  useEffect(() => {
    if (scrollRef.current) {
      const selected = scrollRef.current.querySelector<HTMLElement>(
        '[aria-current="date"]'
      );
      scrollRef.current.scrollLeft = selected
        ? selected.offsetLeft - scrollRef.current.offsetLeft
        : scrollRef.current.scrollWidth;
    }
  }, [navigation?.first, navigation?.selected]);

  const totalActivity = data.reduce((sum, d) => sum + d.activity_count, 0);
  const colors = isDark ? INTENSITY_COLORS_DARK : INTENSITY_COLORS_LIGHT;

  if (totalActivity === 0 && !navigation) {
    return (
      <div className="stats-bento-card">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-medium text-gray-600 dark:text-gray-400">
            {t(navigation ? 'learning.calendar' : 'activity')}
          </h3>
        </div>
        <div className="flex flex-col items-center justify-center py-6 gap-3">
          <div className="w-12 h-12 rounded-xl bg-emerald-500/10 dark:bg-emerald-500/20 flex items-center justify-center">
            <svg
              className="w-6 h-6 text-emerald-600 dark:text-emerald-400"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={1.5}
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5"
              />
            </svg>
          </div>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {t('noActivityYet')}
          </p>
          <p className="text-xs text-gray-400 dark:text-gray-500">
            {t('startTracking')}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="stats-bento-card">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-medium text-gray-600 dark:text-gray-400">
          {t(navigation ? 'learning.calendar' : 'activity')}
        </h3>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {t(navigation ? 'learning.recordsInPeriod' : 'actionsInPeriod', {
            count: totalActivity,
          })}
        </p>
      </div>

      <div ref={scrollRef} className="overflow-x-auto pb-2">
        <div style={{ display: 'inline-flex' }}>
          {/* Day labels column */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: CELL_GAP,
              marginRight: 8,
              paddingTop: 20,
            }}
          >
            {DAY_LABELS.map((label, i) => (
              <div
                key={i}
                style={{
                  height: cellSize,
                  display: 'flex',
                  alignItems: 'center',
                  fontSize: 10,
                  lineHeight: 1,
                }}
                className="text-gray-400 dark:text-gray-500"
              >
                {label}
              </div>
            ))}
          </div>

          {/* Grid area */}
          <div>
            {/* Month labels row */}
            <div
              style={{
                display: 'flex',
                gap: CELL_GAP,
                marginBottom: 4,
                height: 16,
              }}
            >
              {grid.map((_, weekIdx) => {
                const monthLabel = monthLabels.find(
                  m => m.colStart === weekIdx
                );
                return (
                  <div
                    key={weekIdx}
                    style={{
                      width: cellSize,
                      flexShrink: 0,
                      fontSize: 10,
                      lineHeight: 1,
                      overflow: 'visible',
                      whiteSpace: 'nowrap',
                    }}
                    className="text-gray-400 dark:text-gray-500"
                  >
                    {monthLabel?.label || ''}
                  </div>
                );
              })}
            </div>

            {/* Cell grid: columns = weeks, rows = days */}
            <div style={{ display: 'flex', gap: CELL_GAP }}>
              {grid.map((week, weekIdx) => (
                <div
                  key={weekIdx}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: CELL_GAP,
                  }}
                >
                  {week.cells.map(cell => {
                    const visible =
                      cell.intensity >= 0 &&
                      (!navigation || cell.date >= navigation.first);
                    const style = {
                      width: cellSize,
                      height: cellSize,
                      borderRadius: 2,
                      flexShrink: 0,
                      backgroundColor: visible
                        ? colors[cell.intensity]
                        : 'transparent',
                    };
                    const title = visible
                      ? t('cellTooltip', { date: cell.date, count: cell.count })
                      : undefined;
                    if (navigation && visible) {
                      return (
                        <Link
                          key={cell.date}
                          className="focus-visible:outline-2 focus-visible:outline-ring aria-[current=date]:ring-2 aria-[current=date]:ring-foreground"
                          href={{
                            pathname: '/statistics',
                            query: {
                              days: navigation.days,
                              day: cell.date,
                              kind: navigation.kind,
                            },
                            hash: 'learning-content',
                          }}
                          prefetch={false}
                          aria-label={title}
                          aria-current={
                            navigation.selected === cell.date
                              ? 'date'
                              : undefined
                          }
                          title={title}
                          style={style}
                        />
                      );
                    }
                    return <div key={cell.date} style={style} title={title} />;
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Legend */}
      <div className="flex items-center gap-1.5 mt-3 justify-end">
        <span className="text-[10px] text-gray-400 dark:text-gray-500">
          {t('lessActivity')}
        </span>
        {[0, 1, 2, 3, 4].map(level => (
          <div
            key={level}
            style={{
              width: CELL_SIZE,
              height: CELL_SIZE,
              borderRadius: 2,
              backgroundColor: colors[level],
            }}
          />
        ))}
        <span className="text-[10px] text-gray-400 dark:text-gray-500">
          {t('moreActivity')}
        </span>
      </div>
    </div>
  );
}
