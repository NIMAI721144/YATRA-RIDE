import { useMemo, useState } from 'react';
import { BarChart3, Star } from 'lucide-react';
import { t } from '../i18n';
import type { AdminPortalState, AppLang, VehicleType } from '../types';

interface RatingsFeedbackPanelProps {
  lang: AppLang;
  state: AdminPortalState;
  expanded?: boolean;
}

type FeedbackChartView = 'daily' | 'stars' | 'topics';
type DriverChartView = 'vehicle' | 'captains';
type CaptainSortMode = 'top' | 'attention';

const VEHICLE_LABELS: Record<VehicleType, { en: string; hi: string }> = {
  bike: { en: 'Bike', hi: 'बाइक' },
  toto: { en: 'Toto', hi: 'टोटो' },
  car: { en: 'Car', hi: 'कार' },
  parcel: { en: 'Parcel', hi: 'पार्सल' },
};

export function RatingsFeedbackPanel({ lang, state, expanded = false }: RatingsFeedbackPanelProps) {
  const { performanceAnalytics, drivers } = state;
  const [feedbackView, setFeedbackView] = useState<FeedbackChartView>('daily');
  const [driverView, setDriverView] = useState<DriverChartView>('vehicle');
  const [captainSort, setCaptainSort] = useState<CaptainSortMode>('top');
  const [selectedDayIdx, setSelectedDayIdx] = useState<number>(
    Math.max(0, performanceAnalytics.dailyFeedbackTrends.length - 1)
  );
  const [selectedVehicle, setSelectedVehicle] = useState<VehicleType | null>(null);

  const maxDailyCount = useMemo(() => {
    const maxVal = Math.max(
      1,
      ...performanceAnalytics.dailyFeedbackTrends.map((d) => d.totalCount)
    );
    return Math.ceil(maxVal / 20) * 20;
  }, [performanceAnalytics.dailyFeedbackTrends]);

  const maxStarCount = useMemo(
    () => Math.max(1, ...performanceAnalytics.ratingDistribution.map((r) => r.count)),
    [performanceAnalytics.ratingDistribution]
  );

  const maxTopicCount = useMemo(
    () => Math.max(1, ...performanceAnalytics.feedbackTopics.map((tp) => tp.count)),
    [performanceAnalytics.feedbackTopics]
  );

  const topVehicle = useMemo(() => {
    const sorted = [...performanceAnalytics.averageRatingByVehicle].sort(
      (a, b) => b.avgRating - a.avgRating
    );
    return sorted[0] ?? null;
  }, [performanceAnalytics.averageRatingByVehicle]);

  const sortedCaptains = useMemo(() => {
    const activeDrivers = drivers.filter((d) => d.kycStatus === 'APPROVED');
    const pool = activeDrivers.length > 0 ? activeDrivers : drivers;
    const copy = [...pool].sort((a, b) =>
      captainSort === 'top' ? b.rating - a.rating : a.rating - b.rating
    );
    return copy.slice(0, expanded ? 12 : 7);
  }, [drivers, captainSort, expanded]);

  const activeDay =
    performanceAnalytics.dailyFeedbackTrends[selectedDayIdx] ??
    performanceAnalytics.dailyFeedbackTrends[performanceAnalytics.dailyFeedbackTrends.length - 1];

  const activeVehicleMetric = selectedVehicle
    ? performanceAnalytics.averageRatingByVehicle.find((v) => v.vehicleType === selectedVehicle) ?? null
    : null;

  return (
    <section
      aria-label={t(lang, 'ratingsPanelTitle')}
      className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6"
    >
      {/* Header & Summary Strip */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
        <div>
          <h3 className="flex items-center gap-2 font-display text-base font-bold text-slate-900">
            <BarChart3 className="h-4 w-4 text-[#0F2A5F]" />
            <span>{t(lang, 'ratingsPanelTitle')}</span>
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            {t(lang, 'ratingsPanelSubtitle')}
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {performanceAnalytics.totalRatedRides} {t(lang, 'ratedTrips')}
            </span>
          </p>
        </div>

        {/* Clean Unboxed KPI Summary Metrics */}
        <div className="flex flex-wrap items-center gap-6 text-right">
          <div>
            <p className="text-[11px] font-medium text-slate-500">{t(lang, 'fleetAvgRating')}</p>
            <p className="font-mono text-lg font-bold tabular-nums text-[#0F2A5F]">
              {performanceAnalytics.overallAvgRating.toFixed(2)}★
            </p>
          </div>
          <div className="h-7 w-px bg-slate-200" aria-hidden="true" />
          <div>
            <p className="text-[11px] font-medium text-slate-500">{t(lang, 'positiveRate')}</p>
            <p className="font-mono text-lg font-bold tabular-nums text-emerald-700">
              {performanceAnalytics.positiveFeedbackRate}%
            </p>
          </div>
          {topVehicle && (
            <>
              <div className="hidden h-7 w-px bg-slate-200 sm:block" aria-hidden="true" />
              <div className="hidden sm:block">
                <p className="text-[11px] font-medium text-slate-500">Top Category</p>
                <p className="font-mono text-lg font-bold tabular-nums text-amber-700">
                  {VEHICLE_LABELS[topVehicle.vehicleType][lang]} · {topVehicle.avgRating.toFixed(2)}★
                </p>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Dual Bar Charts Grid */}
      <div className="mt-5 grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Chart 1: User Feedback Trends (7 cols) */}
        <div className="lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-slate-900">{t(lang, 'feedbackTrends')}</h4>
              {feedbackView === 'daily' && (
                <div className="mt-0.5 flex items-center gap-3 text-[11px] text-slate-500">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2.5 w-2.5 rounded-xs bg-emerald-600" />
                    <span>{t(lang, 'positiveLabel')}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2.5 w-2.5 rounded-xs bg-amber-500" />
                    <span>{t(lang, 'needsReviewLabel')}</span>
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'daily', label: t(lang, 'dailyTrend') },
                  { id: 'stars', label: t(lang, 'starDistribution') },
                  { id: 'topics', label: t(lang, 'feedbackTopics') },
                ] as Array<{ id: FeedbackChartView; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFeedbackView(opt.id)}
                  className={`min-h-[32px] rounded-md px-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    feedbackView === opt.id
                      ? 'bg-white text-[#0F2A5F] shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {performanceAnalytics.totalRatedRides === 0 ? (
            <div className="mt-4 flex h-56 items-center justify-center border-t border-slate-100 text-xs text-slate-500">
              No user ratings recorded yet. Completed trip ratings appear here automatically.
            </div>
          ) : feedbackView === 'daily' ? (
            <div className="mt-4">
              {/* Vertical Stacked Bar Chart with Y-axis Gridlines */}
              <div className="relative flex h-56 items-end gap-2 border-b border-slate-200 pt-6 pb-1 pl-8">
                {/* Y-axis horizontal reference lines */}
                {[1, 0.5, 0].map((ratio) => {
                  const val = Math.round(maxDailyCount * ratio);
                  return (
                    <div
                      key={ratio}
                      className="pointer-events-none absolute right-0 left-0 border-t border-dashed border-slate-200/80"
                      style={{ bottom: `${ratio * 82 + 4}%` }}
                    >
                      <span className="absolute -top-2.5 left-0 font-mono text-[10px] tabular-nums text-slate-400">
                        {val}
                      </span>
                    </div>
                  );
                })}

                {performanceAnalytics.dailyFeedbackTrends.map((day, idx) => {
                  const posPct = (day.positiveCount / maxDailyCount) * 100;
                  const lowPct = (day.needsReviewCount / maxDailyCount) * 100;
                  const isSelected = idx === selectedDayIdx;

                  return (
                    <button
                      key={day.dateIso}
                      type="button"
                      onClick={() => setSelectedDayIdx(idx)}
                      onMouseEnter={() => setSelectedDayIdx(idx)}
                      aria-label={`${day.dayLabel}: ${day.avgRating.toFixed(2)} stars, ${day.positiveCount} positive, ${day.needsReviewCount} needs review`}
                      className={`group relative z-10 flex h-full flex-1 flex-col items-center justify-end rounded-t-md px-1 pt-2 transition-colors focus-visible:outline-2 focus-visible:outline-[#0F2A5F] ${
                        isSelected ? 'bg-slate-50/90' : 'hover:bg-slate-50/60'
                      }`}
                    >
                      <span className="mb-1 font-mono text-[11px] font-bold tabular-nums text-slate-700">
                        {day.avgRating.toFixed(1)}★
                      </span>
                      <div className="flex h-[82%] w-full max-w-[36px] flex-col justify-end gap-0.5">
                        {day.needsReviewCount > 0 && (
                          <div
                            className="w-full rounded-t-sm bg-amber-500 transition-all duration-150"
                            style={{ height: `${Math.max(3, lowPct)}%` }}
                          />
                        )}
                        <div
                          className={`w-full transition-all duration-150 ${
                            day.needsReviewCount === 0 ? 'rounded-t-sm' : ''
                          } ${isSelected ? 'bg-emerald-700' : 'bg-emerald-600 group-hover:bg-emerald-700'}`}
                          style={{ height: `${Math.max(4, posPct)}%` }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* X-axis Labels */}
              <div className="mt-1.5 flex gap-2 pl-8">
                {performanceAnalytics.dailyFeedbackTrends.map((day, idx) => (
                  <div
                    key={day.dateIso}
                    className={`flex-1 text-center text-[11px] font-medium ${
                      idx === selectedDayIdx ? 'font-bold text-[#0F2A5F]' : 'text-slate-500'
                    }`}
                  >
                    {day.dayLabel}
                  </div>
                ))}
              </div>

              {/* Selected Day Inspection Line */}
              {activeDay && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs text-slate-600">
                  <span className="font-semibold text-slate-900">
                    {activeDay.dayLabel} ({activeDay.dateIso})
                  </span>
                  <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                    <span className="text-[#0F2A5F] font-bold">{activeDay.avgRating.toFixed(2)}★ avg</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-emerald-700">{activeDay.positiveCount} positive</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-700">{activeDay.needsReviewCount} review</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeDay.totalCount} total</span>
                  </div>
                </div>
              )}
            </div>
          ) : feedbackView === 'stars' ? (
            /* Star Distribution Horizontal Bar Chart */
            <div className="mt-4 space-y-3 pt-1">
              {performanceAnalytics.ratingDistribution.map((row) => {
                const pctOfTotal =
                  performanceAnalytics.totalRatedRides > 0
                    ? Math.round((row.count / performanceAnalytics.totalRatedRides) * 100)
                    : 0;
                const barWidth = (row.count / maxStarCount) * 100;
                const barColor =
                  row.stars >= 4
                    ? 'bg-emerald-600'
                    : row.stars === 3
                      ? 'bg-amber-500'
                      : 'bg-red-600';

                return (
                  <div key={row.stars} className="grid grid-cols-12 items-center gap-3 text-xs">
                    <div className="col-span-2 flex items-center gap-1 font-mono font-bold tabular-nums text-slate-800">
                      <span>{row.stars}</span>
                      <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />
                    </div>
                    <div className="col-span-7 h-5 overflow-hidden rounded bg-slate-100">
                      <div
                        className={`h-full rounded transition-all duration-150 ${barColor}`}
                        style={{ width: `${Math.max(2, barWidth)}%` }}
                      />
                    </div>
                    <div className="col-span-3 text-right font-mono tabular-nums text-slate-600">
                      <span className="font-bold text-slate-900">{row.count}</span>
                      <span className="ml-1 text-[11px] text-slate-400">({pctOfTotal}%)</span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* Feedback Topics Horizontal Bar Chart */
            <div className="mt-4 space-y-3 pt-1">
              {performanceAnalytics.feedbackTopics.map((item) => {
                const barWidth = (item.count / maxTopicCount) * 100;
                const isAttention = item.sentiment === 'attention';
                return (
                  <div key={item.topic} className="grid grid-cols-12 items-center gap-3 text-xs">
                    <div className="col-span-4 truncate font-medium text-slate-800" title={item.topic}>
                      {item.topic}
                    </div>
                    <div className="col-span-6 h-5 overflow-hidden rounded bg-slate-100">
                      <div
                        className={`h-full rounded transition-all duration-150 ${
                          isAttention ? 'bg-amber-500' : 'bg-[#0F2A5F]'
                        }`}
                        style={{ width: `${Math.max(4, barWidth)}%` }}
                      />
                    </div>
                    <div className="col-span-2 text-right font-mono font-bold tabular-nums text-slate-900">
                      {item.count}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Chart 2: Average Driver Ratings (5 cols) */}
        <div className="border-t border-slate-100 pt-6 lg:col-span-5 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-slate-900">{t(lang, 'avgDriverRatings')}</h4>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Scale 0.0–5.0★ · Benchmark 4.50★
              </p>
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setDriverView('vehicle')}
                className={`min-h-[32px] rounded-md px-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  driverView === 'vehicle'
                    ? 'bg-white text-[#0F2A5F] shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t(lang, 'byVehicle')}
              </button>
              <button
                type="button"
                onClick={() => setDriverView('captains')}
                className={`min-h-[32px] rounded-md px-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  driverView === 'captains'
                    ? 'bg-white text-[#0F2A5F] shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t(lang, 'byCaptain')}
              </button>
            </div>
          </div>

          {driverView === 'vehicle' ? (
            <div className="mt-4">
              {/* Vertical Bar Chart by Vehicle Category (0-5 scale, zoomed 3.0-5.0 visual clarity or 0-5 full scale) */}
              <div className="relative flex h-56 items-end gap-4 border-b border-slate-200 pt-6 pb-1 pl-8">
                {/* 4.5★ Benchmark Line & Axis Ticks */}
                {[5, 4.5, 4, 3].map((tick) => {
                  const pct = ((tick - 2.5) / 2.5) * 82 + 4;
                  const isBenchmark = tick === 4.5;
                  return (
                    <div
                      key={tick}
                      className={`pointer-events-none absolute right-0 left-0 border-t ${
                        isBenchmark ? 'border-amber-400/90 border-dashed' : 'border-dashed border-slate-200/80'
                      }`}
                      style={{ bottom: `${pct}%` }}
                    >
                      <span
                        className={`absolute -top-2.5 left-0 font-mono text-[10px] tabular-nums ${
                          isBenchmark ? 'font-bold text-amber-700' : 'text-slate-400'
                        }`}
                      >
                        {tick.toFixed(1)}
                      </span>
                    </div>
                  );
                })}

                {performanceAnalytics.averageRatingByVehicle.map((item) => {
                  const clamped = Math.max(2.5, Math.min(5, item.avgRating));
                  const barPct = ((clamped - 2.5) / 2.5) * 82;
                  const isFocused = selectedVehicle === item.vehicleType;
                  const barColor =
                    item.avgRating >= 4.85
                      ? 'bg-[#0F2A5F]'
                      : item.avgRating >= 4.7
                        ? 'bg-emerald-600'
                        : 'bg-amber-500';

                  return (
                    <button
                      key={item.vehicleType}
                      type="button"
                      onClick={() =>
                        setSelectedVehicle((prev) =>
                          prev === item.vehicleType ? null : item.vehicleType
                        )
                      }
                      aria-label={`${VEHICLE_LABELS[item.vehicleType][lang]} average rating ${item.avgRating.toFixed(2)} stars`}
                      className={`group relative z-10 flex h-full flex-1 flex-col items-center justify-end rounded-t-md px-1 transition-colors ${
                        isFocused ? 'bg-slate-50' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <span className="mb-1 font-mono text-[11px] font-bold tabular-nums text-slate-900">
                        {item.avgRating.toFixed(2)}★
                      </span>
                      <div
                        className={`w-full max-w-[44px] rounded-t-md transition-all duration-150 ${barColor} ${
                          isFocused ? 'ring-2 ring-amber-400 ring-offset-1' : ''
                        }`}
                        style={{ height: `${Math.max(8, barPct)}%` }}
                      />
                    </button>
                  );
                })}
              </div>

              <div className="mt-1.5 flex gap-4 pl-8">
                {performanceAnalytics.averageRatingByVehicle.map((item) => (
                  <div key={item.vehicleType} className="flex-1 text-center">
                    <p className="text-xs font-semibold text-slate-800">
                      {VEHICLE_LABELS[item.vehicleType][lang]}
                    </p>
                    <p className="font-mono text-[10px] tabular-nums text-slate-500">
                      {item.driverCount} drv
                    </p>
                  </div>
                ))}
              </div>

              <div className="mt-3 border-t border-slate-100 pt-2.5 text-xs text-slate-600">
                {activeVehicleMetric ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
                    <span className="font-sans font-semibold text-slate-900">
                      {VEHICLE_LABELS[activeVehicleMetric.vehicleType][lang]} Fleet
                    </span>
                    <span>
                      {activeVehicleMetric.avgRating.toFixed(2)}★ avg · {activeVehicleMetric.driverCount} captains · {activeVehicleMetric.ratedRides} rated rides
                    </span>
                  </div>
                ) : (
                  <span>
                    Click any vehicle bar to inspect captain count & recent rated rides.
                  </span>
                )}
              </div>
            </div>
          ) : (
            /* Horizontal Bar Chart by Individual Captain */
            <div className="mt-3">
              <div className="mb-3 flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-500">
                  {captainSort === 'top' ? 'Top Rated Captains' : 'Lowest Rated First (Coach)'}
                </span>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => setCaptainSort('top')}
                    className={`rounded px-2 py-1 text-[11px] font-semibold ${
                      captainSort === 'top'
                        ? 'bg-[#0F2A5F] text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    Highest
                  </button>
                  <button
                    type="button"
                    onClick={() => setCaptainSort('attention')}
                    className={`rounded px-2 py-1 text-[11px] font-semibold ${
                      captainSort === 'attention'
                        ? 'bg-amber-600 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    Watchlist
                  </button>
                </div>
              </div>

              <div className="space-y-2.5">
                {sortedCaptains.map((drv) => {
                  const pct = Math.max(10, Math.min(100, (drv.rating / 5) * 100));
                  const needsCoach = drv.rating < 4.65;
                  return (
                    <div key={drv.id} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-semibold text-slate-900">
                          {drv.name}
                          <span className="ml-1.5 font-normal text-slate-500">
                            · {VEHICLE_LABELS[drv.vehicleType][lang]} · {drv.areaName.split(',')[0]}
                          </span>
                        </span>
                        <span
                          className={`font-mono font-bold tabular-nums shrink-0 ${
                            needsCoach ? 'text-amber-700' : 'text-[#0F2A5F]'
                          }`}
                        >
                          {drv.rating.toFixed(2)}★{needsCoach ? ' (Review)' : ''}
                        </span>
                      </div>
                      <div className="h-2.5 w-full overflow-hidden rounded bg-slate-100">
                        <div
                          className={`h-full rounded transition-all duration-150 ${
                            needsCoach ? 'bg-amber-500' : 'bg-[#0F2A5F]'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
