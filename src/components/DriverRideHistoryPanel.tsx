import { useMemo, useState } from 'react';
import { History, MapPin, Package, Search, Star } from 'lucide-react';
import { t } from '../i18n';
import type { AppLang, RideRecord } from '../types';

interface DriverRideHistoryPanelProps {
  lang: AppLang;
  rides: RideRecord[];
}

type HistoryFilter = 'ALL' | 'COMPLETED' | 'CANCELLED';

export function DriverRideHistoryPanel({ lang, rides }: DriverRideHistoryPanelProps) {
  const [statusFilter, setStatusFilter] = useState<HistoryFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const summary = useMemo(() => {
    const completed = rides.filter((r) => r.status === 'COMPLETED');
    const totalEarned = completed.reduce((sum, r) => sum + r.driverPayout, 0);
    const totalTips = completed.reduce((sum, r) => sum + (r.tipAmount || 0), 0);
    const totalKm = completed.reduce((sum, r) => sum + r.distanceKm, 0);
    return {
      totalCount: rides.length,
      completedCount: completed.length,
      totalEarned,
      totalTips,
      totalKm: Math.round(totalKm * 10) / 10,
    };
  }, [rides]);

  const filteredRides = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rides.filter((r) => {
      if (statusFilter === 'COMPLETED' && r.status !== 'COMPLETED') return false;
      if (statusFilter === 'CANCELLED' && r.status !== 'CANCELLED') return false;
      if (!q) return true;
      return (
        r.id.toLowerCase().includes(q) ||
        r.riderName.toLowerCase().includes(q) ||
        r.pickup.label.toLowerCase().includes(q) ||
        r.drop.label.toLowerCase().includes(q) ||
        r.vehicleType.toLowerCase().includes(q)
      );
    });
  }, [rides, statusFilter, searchQuery]);

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">{t(lang, 'totalTripsCount')}</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {summary.totalCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">{t(lang, 'totalCaptainEarned')}</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-700">
            ₹{summary.totalEarned.toLocaleString('en-IN')}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">{t(lang, 'totalTipsEarned')}</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-600">
            ₹{summary.totalTips.toLocaleString('en-IN')}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">{t(lang, 'totalDistanceCovered')}</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#0F2A5F]">
            {summary.totalKm} km
          </p>
        </div>
      </div>

      {/* Ride History List Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h3 className="flex items-center gap-2 font-display text-base font-bold text-slate-900">
              <History className="h-4 w-4 text-[#0F2A5F]" />
              <span>{t(lang, 'captainRideHistoryTitle')}</span>
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              {t(lang, 'captainRideHistorySubtitle')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t(lang, 'searchRideHistory')}
                className="h-9 w-56 rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-3 text-xs outline-none focus:border-[#0F2A5F] focus:bg-white sm:w-64"
              />
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'ALL', label: t(lang, 'allTripsFilter') },
                  { id: 'COMPLETED', label: t(lang, 'completedTripsFilter') },
                  { id: 'CANCELLED', label: t(lang, 'cancelledTripsFilter') },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setStatusFilter(item.id)}
                  className={`min-h-[30px] rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    statusFilter === item.id
                      ? 'bg-white text-[#0F2A5F] shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-4 divide-y divide-slate-100">
          {filteredRides.map((ride) => {
            const isCompleted = ride.status === 'COMPLETED';
            const isCancelled = ride.status === 'CANCELLED';
            const statusColor = isCompleted
              ? 'text-emerald-700'
              : isCancelled
                ? 'text-red-700'
                : 'text-amber-700';

            return (
              <div
                key={ride.id}
                className="flex flex-col justify-between gap-3 py-3.5 sm:flex-row sm:items-center"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-bold text-[#0F2A5F]">{ride.id}</span>
                    <span className="text-slate-300">·</span>
                    <span className={`font-semibold ${statusColor}`}>{ride.status}</span>
                    <span className="text-slate-300">·</span>
                    <span className="inline-flex items-center gap-1 font-medium uppercase text-slate-700">
                      {ride.vehicleType === 'parcel' && <Package className="h-3.5 w-3.5 text-amber-600" />}
                      {ride.vehicleType}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="font-mono text-[11px] tabular-nums text-slate-500">
                      {new Date(ride.createdAt).toLocaleDateString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                      })}{' '}
                      {new Date(ride.createdAt).toLocaleTimeString('en-IN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>

                  <div className="flex items-start gap-2 text-xs text-slate-800">
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <p className="truncate font-medium">
                      {ride.pickup.label} <span className="text-slate-400">→</span> {ride.drop.label}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                    <span>
                      Rider: <strong className="text-slate-700">{ride.riderName}</strong>
                    </span>
                    <span className="font-mono tabular-nums">
                      {ride.distanceKm} km · {ride.durationMin} min
                    </span>
                    <span className="font-mono uppercase">{ride.paymentMethod}</span>
                    {ride.rating !== null && (
                      <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                        <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                        <span className="font-mono tabular-nums">{ride.rating}</span>
                        {ride.feedbackTag && <span className="text-slate-600">· {ride.feedbackTag}</span>}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center justify-between gap-4 border-t border-slate-100 pt-2 sm:flex-col sm:items-end sm:border-t-0 sm:pt-0">
                  <div className="text-right">
                    <p className="text-[11px] text-slate-500">{t(lang, 'captainEarnedLabel')}</p>
                    <p
                      className={`font-mono text-base font-bold tabular-nums ${
                        isCancelled ? 'text-slate-400 line-through' : 'text-emerald-700'
                      }`}
                    >
                      ₹{ride.driverPayout}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-500">
                    <span>Fare ₹{ride.fare}</span>
                    {ride.tipAmount > 0 && (
                      <span className="font-semibold text-amber-700">+₹{ride.tipAmount} Tip</span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {filteredRides.length === 0 && (
            <p className="py-6 text-center text-xs text-slate-500">
              {t(lang, 'noDriverRidesFound')}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
