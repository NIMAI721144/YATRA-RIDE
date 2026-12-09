import { useMemo, useState } from 'react';
import { BarChart3, Clock, TrendingUp } from 'lucide-react';
import { t } from '../i18n';
import type { AppLang, DriverPortalState, EarningsSeriesPoint } from '../types';

export type EarningsTimeframe = 'daily' | 'weekly' | 'monthly';

interface DriverEarningsAnalyticsPanelProps {
  lang: AppLang;
  state: DriverPortalState;
  timeframe: EarningsTimeframe;
  onTimeframeChange: (tf: EarningsTimeframe) => void;
}

export function DriverEarningsAnalyticsPanel({
  lang,
  state,
  timeframe,
  onTimeframeChange,
}: DriverEarningsAnalyticsPanelProps) {
  const { earningsAnalytics, driver } = state;

  const activeSeries: EarningsSeriesPoint[] = useMemo(() => {
    if (timeframe === 'weekly') return earningsAnalytics.weeklyTrend;
    if (timeframe === 'monthly') return earningsAnalytics.monthlyTrend;
    return earningsAnalytics.dailyTrend;
  }, [timeframe, earningsAnalytics]);

  const [selectedIdx, setSelectedIdx] = useState<number>(Math.max(0, activeSeries.length - 1));
  const safeSelectedIdx = Math.min(selectedIdx, Math.max(0, activeSeries.length - 1));
  const selectedPoint = activeSeries[safeSelectedIdx] ?? activeSeries[0];

  const [selectedHourIdx, setSelectedHourIdx] = useState<number>(() => {
    const peakIdx = earningsAnalytics.peakHours.findIndex((h) => h.isPeak);
    return peakIdx >= 0 ? peakIdx : 0;
  });
  const selectedHour = earningsAnalytics.peakHours[selectedHourIdx] ?? earningsAnalytics.peakHours[0];

  const maxIncome = useMemo(() => {
    const raw = Math.max(100, ...activeSeries.map((p) => p.income));
    const step = raw >= 10000 ? 2000 : raw >= 2000 ? 500 : 100;
    return Math.ceil(raw / step) * step;
  }, [activeSeries]);

  const periodTotal = useMemo(
    () => activeSeries.reduce((acc, p) => acc + p.income, 0),
    [activeSeries]
  );

  const periodRides = useMemo(
    () => activeSeries.reduce((acc, p) => acc + p.rides, 0),
    [activeSeries]
  );

  const maxPeakHourIncome = useMemo(
    () => Math.max(100, ...earningsAnalytics.peakHours.map((h) => h.income)),
    [earningsAnalytics.peakHours]
  );

  // SVG trend polyline points aligned to bar centers across 0..100 viewBox
  const trendPolylinePoints = useMemo(() => {
    if (activeSeries.length === 0) return '';
    return activeSeries
      .map((pt, idx) => {
        const x = ((idx + 0.5) / activeSeries.length) * 100;
        const y = 96 - Math.min(92, (pt.income / maxIncome) * 86);
        return `${x.toFixed(2)},${y.toFixed(2)}`;
      })
      .join(' ');
  }, [activeSeries, maxIncome]);

  return (
    <div className="space-y-6">
      <section
        aria-label={t(lang, 'earningsAnalytics')}
        className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6"
      >
        {/* Header & Unboxed Summary Strip */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h3 className="flex items-center gap-2 font-display text-base font-bold text-slate-900">
              <BarChart3 className="h-4 w-4 text-[#0F2A5F]" />
              <span>{t(lang, 'earningsAnalytics')}</span>
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              {t(lang, 'incomeTrendSubtitle')}
              <span className="mx-1.5" aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{driver.areaName}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-right">
            <div>
              <p className="text-[11px] font-medium text-slate-500">{t(lang, 'avgPerRide')}</p>
              <p className="font-mono text-lg font-bold tabular-nums text-[#0F2A5F]">
                ₹{earningsAnalytics.avgEarningsPerRide}
              </p>
            </div>
            <div className="h-7 w-px bg-slate-200" aria-hidden="true" />
            <div>
              <p className="text-[11px] font-medium text-slate-500">{t(lang, 'bestDay')}</p>
              <p className="font-mono text-lg font-bold tabular-nums text-emerald-700">
                {earningsAnalytics.bestDayLabel}
              </p>
            </div>
            <div className="h-7 w-px bg-slate-200" aria-hidden="true" />
            <div>
              <p className="text-[11px] font-medium text-slate-500">{t(lang, 'peakWindow')}</p>
              <p className="font-mono text-lg font-bold tabular-nums text-amber-700">
                {earningsAnalytics.bestHourSlot}
              </p>
            </div>
          </div>
        </div>

        {/* Dual Charts: Income Trends (7 cols) + Peak Performance Times (5 cols) */}
        <div className="mt-5 grid grid-cols-1 gap-8 lg:grid-cols-12">
          {/* Income Trend Column + Line Chart */}
          <div className="lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <TrendingUp className="h-4 w-4 text-emerald-600" />
                  <span>{t(lang, 'incomeTrendTitle')}</span>
                </h4>
                <p className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500">
                  Total ₹{periodTotal.toLocaleString('en-IN')} · {periodRides} rides
                </p>
              </div>

              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                {(
                  [
                    { id: 'daily', label: t(lang, 'dailyIncome') },
                    { id: 'weekly', label: t(lang, 'weeklyIncome') },
                    { id: 'monthly', label: t(lang, 'monthlyIncome') },
                  ] as Array<{ id: EarningsTimeframe; label: string }>
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onTimeframeChange(item.id);
                      setSelectedIdx(item.id === 'daily' ? 6 : 5);
                    }}
                    className={`min-h-[32px] rounded-md px-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      timeframe === item.id
                        ? 'bg-white text-[#0F2A5F] shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Legend */}
            <div className="mt-2 flex items-center gap-4 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-xs bg-[#0F2A5F]" />
                <span>Income (₹)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-xs bg-amber-500" />
                <span>Peak Period</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-3.5 bg-emerald-600" />
                <span>Trend Trajectory</span>
              </span>
            </div>

            {/* Chart Viewport */}
            <div className="mt-3">
              <div className="relative flex h-60 items-end gap-2 border-b border-slate-200 pt-6 pb-1 pl-12">
                {/* Y-axis ₹ Gridlines */}
                {[1, 0.5, 0].map((ratio) => {
                  const val = Math.round(maxIncome * ratio);
                  return (
                    <div
                      key={ratio}
                      className="pointer-events-none absolute right-0 left-0 border-t border-dashed border-slate-200/80"
                      style={{ bottom: `${ratio * 84 + 4}%` }}
                    >
                      <span className="absolute -top-2.5 left-0 font-mono text-[10px] tabular-nums text-slate-400">
                        ₹{val >= 1000 ? `${(val / 1000).toFixed(1)}k` : val}
                      </span>
                    </div>
                  );
                })}

                {/* Trend Line Overlay */}
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="pointer-events-none absolute inset-y-0 right-0 left-12 z-20 h-full w-[calc(100%-3rem)]"
                  aria-hidden="true"
                >
                  <polyline
                    fill="none"
                    stroke="#059669"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={trendPolylinePoints}
                  />
                </svg>

                {activeSeries.map((pt, idx) => {
                  const barPct = (pt.income / maxIncome) * 84;
                  const isSelected = idx === safeSelectedIdx;
                  return (
                    <button
                      key={`${timeframe}-${pt.label}`}
                      type="button"
                      onClick={() => setSelectedIdx(idx)}
                      onMouseEnter={() => setSelectedIdx(idx)}
                      aria-label={`${pt.label}: ₹${pt.income}, ${pt.rides} rides`}
                      className={`group relative z-10 flex h-full flex-1 flex-col items-center justify-end rounded-t-md px-1 transition-colors focus-visible:outline-2 focus-visible:outline-[#0F2A5F] ${
                        isSelected ? 'bg-slate-50/90' : 'hover:bg-slate-50/60'
                      }`}
                    >
                      <span className="mb-1 font-mono text-[10px] font-bold tabular-nums text-slate-700">
                        ₹{pt.income >= 1000 ? `${(pt.income / 1000).toFixed(1)}k` : pt.income}
                      </span>
                      <div
                        className={`w-full max-w-[38px] rounded-t-md transition-all duration-150 ${
                          pt.isPeak
                            ? 'bg-amber-500 group-hover:bg-amber-600'
                            : isSelected
                              ? 'bg-[#16387A]'
                              : 'bg-[#0F2A5F] group-hover:bg-[#16387A]'
                        } ${isSelected ? 'ring-2 ring-emerald-500 ring-offset-1' : ''}`}
                        style={{ height: `${Math.max(5, barPct)}%` }}
                      />
                    </button>
                  );
                })}
              </div>

              {/* X-axis Labels */}
              <div className="mt-1.5 flex gap-2 pl-12">
                {activeSeries.map((pt, idx) => (
                  <div
                    key={`${timeframe}-lbl-${pt.label}`}
                    className={`flex-1 text-center text-[11px] font-medium ${
                      idx === safeSelectedIdx ? 'font-bold text-[#0F2A5F]' : 'text-slate-500'
                    }`}
                  >
                    {pt.label}
                  </div>
                ))}
              </div>

              {/* Selected Bar Inspection Strip */}
              {selectedPoint && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs text-slate-600">
                  <span className="font-semibold text-slate-900">
                    {selectedPoint.label}
                    {selectedPoint.isPeak ? ' · Peak Performance' : ''}
                  </span>
                  <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                    <span className="font-bold text-[#0F2A5F]">
                      ₹{selectedPoint.income.toLocaleString('en-IN')}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedPoint.rides} rides</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-emerald-700">₹{selectedPoint.avgPerRide}/ride</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Peak Performance Times Horizontal Bar Chart (5 cols) */}
          <div className="border-t border-slate-100 pt-6 lg:col-span-5 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8">
            <div>
              <h4 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                <Clock className="h-4 w-4 text-amber-600" />
                <span>{t(lang, 'peakPerformanceTimes')}</span>
              </h4>
              <p className="mt-0.5 text-[11px] text-slate-500">{t(lang, 'peakTimesSubtitle')}</p>
            </div>

            <div className="mt-4 space-y-3">
              {earningsAnalytics.peakHours.map((slot, idx) => {
                const widthPct = (slot.income / maxPeakHourIncome) * 100;
                const isSelected = idx === selectedHourIdx;
                return (
                  <button
                    key={slot.slotLabel}
                    type="button"
                    onClick={() => setSelectedHourIdx(idx)}
                    onMouseEnter={() => setSelectedHourIdx(idx)}
                    className={`block w-full rounded-lg p-1.5 text-left transition-colors ${
                      isSelected ? 'bg-slate-50' : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-semibold tabular-nums text-slate-900">
                        {slot.slotLabel}
                        {slot.isPeak && (
                          <span className="ml-2 font-sans text-[11px] font-bold text-amber-700">
                            · Peak
                          </span>
                        )}
                      </span>
                      <span className="font-mono font-bold tabular-nums text-[#0F2A5F]">
                        ₹{slot.income.toLocaleString('en-IN')}
                        <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                          ({slot.rides} rides)
                        </span>
                      </span>
                    </div>
                    <div className="mt-1.5 h-3 w-full overflow-hidden rounded bg-slate-100">
                      <div
                        className={`h-full rounded transition-all duration-150 ${
                          slot.isPeak ? 'bg-amber-500' : 'bg-[#0F2A5F]'
                        }`}
                        style={{ width: `${Math.max(6, widthPct)}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>

            {selectedHour && (
              <div className="mt-3 border-t border-slate-100 pt-2.5 text-xs text-slate-600">
                <p className="font-semibold text-slate-900">
                  {selectedHour.slotLabel} · {selectedHour.demandNote}
                </p>
                <p className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500">
                  Est. ₹{Math.round(selectedHour.income / Math.max(1, selectedHour.rides))}/ride ·{' '}
                  {selectedHour.isPeak
                    ? 'High demand — stay Online for back-to-back dispatches'
                    : 'Steady demand window'}
                </p>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Period Performance Breakdown Table */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <h3 className="font-display text-sm font-bold text-slate-900">
            {timeframe === 'daily'
              ? '7-Day Income Breakdown'
              : timeframe === 'weekly'
                ? '6-Week Income Breakdown'
                : '6-Month Income Breakdown'}
          </h3>
          <span className="font-mono text-xs tabular-nums text-slate-500">
            {activeSeries.length} periods · ₹{periodTotal.toLocaleString('en-IN')} total
          </span>
        </div>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2.5 pr-4">Period</th>
                <th className="py-2.5 pr-4 text-right">Trips</th>
                <th className="py-2.5 pr-4 text-right">Avg / Trip</th>
                <th className="py-2.5 pr-4 text-right">Captain Income</th>
                <th className="py-2.5 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {activeSeries.map((row) => (
                <tr key={`row-${row.label}`} className="hover:bg-slate-50">
                  <td className="py-2.5 pr-4 font-semibold text-slate-900">{row.label}</td>
                  <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-slate-700">
                    {row.rides}
                  </td>
                  <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-slate-600">
                    ₹{row.avgPerRide}
                  </td>
                  <td className="py-2.5 pr-4 text-right font-mono font-bold tabular-nums text-[#0F2A5F]">
                    ₹{row.income.toLocaleString('en-IN')}
                  </td>
                  <td className="py-2.5 text-right font-medium text-slate-600">
                    {row.isPeak ? (
                      <span className="font-semibold text-amber-700">Peak</span>
                    ) : (
                      <span>Nominal</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
