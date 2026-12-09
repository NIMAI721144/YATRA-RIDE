import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Camera,
  CheckCircle2,
  Download,
  ExternalLink,
  History,
  LocateFixed,
  Lock,
  MapPin,
  Mic,
  Navigation,
  QrCode,
  Radio,
  Receipt,
  Send,
  ShieldAlert,
  Star,
  TrendingUp,
  User,
  Wallet,
} from 'lucide-react';
import { INDIA_LOCATIONS } from '../data/indiaLocations';
import { computeHaversineKm } from '../data/kolkataPlaces';
import { t } from '../i18n';
import type { AppLang, DriverPortalState, SosAlert } from '../types';
import { detectLiveLocation, reverseGeocodeCoords } from '../utils/detectCaptainArea';
import { openAuthenticatedStream } from '../utils/openAuthenticatedStream';
import { YatraMap, type MapMarkerItem } from './YatraMap';

interface DriverPortalProps {
  lang: AppLang;
  token: string;
  refreshTick: number;
  onSessionExpired?: () => void;
}

export function DriverPortal({ lang, token, refreshTick, onSessionExpired }: DriverPortalProps) {
  const [state, setState] = useState<DriverPortalState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [countdown, setCountdown] = useState<number>(15);
  const [otpInput, setOtpInput] = useState('');
  const [parcelProof, setParcelProof] = useState('Parcel Handed Over · Gate Photo Verified');
  const [chatText, setChatText] = useState('');
  const [supportText, setSupportText] = useState('');
  const [syncWhatsApp, setSyncWhatsApp] = useState(true);
  const [withdrawAmount, setWithdrawAmount] = useState('500');
  const [withdrawMethod, setWithdrawMethod] = useState<'UPI' | 'BANK'>('UPI');
  const [withdrawDestination, setWithdrawDestination] = useState('rohandas@okaxis');
  const [showQrModal, setShowQrModal] = useState(false);
  const [showManualAdminPay, setShowManualAdminPay] = useState(false);
  const [manualMode, setManualMode] = useState<'CASH' | 'UPI' | 'QR'>('CASH');
  const [manualNote, setManualNote] = useState('Paid ₹15 Cash to Admin Desk');
  const [showKycForm, setShowKycForm] = useState(false);
  const [paymentFilter, setPaymentFilter] = useState<'ALL' | 'CREDITS' | 'DEBITS'>('ALL');

  const [aadhaar, setAadhaar] = useState('XXXX-XXXX-4912');
  const [licence, setLicence] = useState('WB12-2019004821');
  const [bankAccount, setBankAccount] = useState('SBI •••• 6104');
  const [upiId, setUpiId] = useState('rohandas@okaxis');
  const [kycVehicleType, setKycVehicleType] = useState<'bike' | 'toto' | 'car'>('bike');
  const [vehicleName, setVehicleName] = useState('Hero Splendor+');
  const [vehiclePlate, setVehiclePlate] = useState('WB-12-Y-4821');
  const [detectingArea, setDetectingArea] = useState(false);
  const [showAreaPicker, setShowAreaPicker] = useState(false);
  const [manualAreaInput, setManualAreaInput] = useState('');
  const [focusedSosId, setFocusedSosId] = useState<string | null>(null);
  const kycSectionRef = useRef<HTMLDivElement>(null);
  const mapSectionRef = useRef<HTMLDivElement>(null);
  const lastDetectedTokenRef = useRef<string | null>(null);
  const detectingAreaRef = useRef(false);
  const lastDriverLocationSyncRef = useRef<{ lat: number; lng: number; at: number } | null>(null);
  const lastLocationCommitAtRef = useRef<number>(0);
  const driverPosRef = useRef<{ lat: number; lng: number } | null>(null);
  const driverIdRef = useRef<string | null>(null);
  const focusedSosIdRef = useRef<string | null>(null);

  useEffect(() => {
    driverPosRef.current = state?.driver.currentPos ?? null;
    driverIdRef.current = state?.driver.id ?? null;
  }, [state?.driver.currentPos, state?.driver.id]);

  useEffect(() => {
    focusedSosIdRef.current = focusedSosId;
  }, [focusedSosId]);

  const fetchDriverState = useCallback(async () => {
    const requestStartedAt = Date.now();
    try {
      const res = await fetch('/api/driver/state', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        onSessionExpired?.();
        return;
      }
      if (!res.ok) throw new Error('Unable to load Captain dashboard.');
      const data = (await res.json()) as DriverPortalState;
      setState((prev) => {
        if (prev && lastLocationCommitAtRef.current > requestStartedAt) {
          return {
            ...data,
            driver: prev.driver,
            demandZones: prev.demandZones,
          };
        }
        return data;
      });
      setAadhaar(data.driver.kycDocs.aadhaar);
      setLicence(data.driver.kycDocs.licence);
      setBankAccount(data.driver.kycDocs.bankAccount);
      setUpiId(data.driver.kycDocs.upiId);
      setKycVehicleType(
        data.driver.vehicleType === 'toto' || data.driver.vehicleType === 'car'
          ? data.driver.vehicleType
          : 'bike'
      );
      setVehicleName(data.driver.kycDocs.vehicleName ?? '');
      setVehiclePlate(data.driver.vehiclePlate);
      setWithdrawDestination((prev) => prev.trim() || data.driver.kycDocs.upiId);
      if (!data.driver.kycDocs.aadhaar.trim() || !data.driver.kycDocs.licence.trim()) {
        setShowKycForm(true);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Captain state.');
    } finally {
      setLoading(false);
    }
  }, [token, onSessionExpired]);

  useEffect(() => {
    void fetchDriverState();
  }, [fetchDriverState, refreshTick]);

  // Real-time authenticated SSE subscription for live customer SOS location tracking (phone redacted server-side)
  useEffect(() => {
    const onSosDelta = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(ev.data) as { alert?: SosAlert };
        const incoming = parsed.alert;
        if (!incoming || incoming.triggeredBy !== 'user') return;

        const sanitized: SosAlert = { ...incoming, phone: '' };

        if (sanitized.status === 'RESOLVED') {
          setState((prev) => {
            if (!prev) return prev;
            const prevAlerts = prev.nearbySosAlerts ?? [];
            if (!prevAlerts.some((a) => a.id === sanitized.id)) return prev;
            return {
              ...prev,
              nearbySosAlerts: prevAlerts.filter((a) => a.id !== sanitized.id),
            };
          });
          if (focusedSosIdRef.current === sanitized.id) {
            setFocusedSosId(null);
            setNotice(t(lang, 'sosResolvedNotice'));
          }
          return;
        }

        const capPos = driverPosRef.current;
        const capId = driverIdRef.current;
        const distKm = capPos
          ? Math.max(0.1, Math.round(computeHaversineKm(capPos, { lat: sanitized.lat, lng: sanitized.lng }) * 10) / 10)
          : (sanitized.distanceKm ?? 1.2);
        const isNotified = Boolean(capId && sanitized.notifiedCaptainIds?.includes(capId));
        const withinRange = distKm <= 25;

        setState((prev) => {
          if (!prev) return prev;
          const currentAlerts = prev.nearbySosAlerts ?? [];
          const alreadyTracked = currentAlerts.some((a) => a.id === sanitized.id);
          if (!isNotified && !withinRange && !alreadyTracked) {
            return prev;
          }
          const updatedAlert: SosAlert = { ...sanitized, distanceKm: distKm };
          const nextAlerts = alreadyTracked
            ? currentAlerts.map((a) => (a.id === updatedAlert.id ? updatedAlert : a))
            : [updatedAlert, ...currentAlerts];
          nextAlerts.sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));
          return {
            ...prev,
            nearbySosAlerts: nextAlerts,
          };
        });
      } catch {
        // Ignore malformed SSE payloads
      }
    };

    return openAuthenticatedStream({
      token,
      events: { sos_location: onSosDelta },
      onUnauthorized: onSessionExpired,
    });
  }, [lang, token, onSessionExpired]);

  const pushDriverLocationToServer = useCallback(
    async (lat: number, lng: number, areaName: string) => {
      const res = await fetch('/api/driver/location', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ lat, lng, areaName }),
      });
      if (!res.ok) return null;
      const updated = (await res.json()) as DriverPortalState;
      lastLocationCommitAtRef.current = Date.now();
      setState(updated);
      lastDriverLocationSyncRef.current = { lat, lng, at: Date.now() };
      return updated;
    },
    [token]
  );

  const handleAutoDetectCaptainArea = useCallback(
    async (explicitTap: boolean) => {
      if (detectingAreaRef.current) return;
      detectingAreaRef.current = true;
      setDetectingArea(true);
      if (explicitTap) {
        setError(null);
      }
      try {
        const res = await detectLiveLocation({ lang, allowIpFallback: true });
        if (!res.ok) {
          if (explicitTap) {
            setError(res.reason === 'denied' ? t(lang, 'gpsDeniedNotice') : t(lang, 'gpsUnavailableNotice'));
            setShowAreaPicker(true);
          }
          return;
        }

        const updated = await pushDriverLocationToServer(res.lat, res.lng, res.areaName);
        if (updated) {
          setShowAreaPicker(false);
          setNotice(`${t(lang, 'areaAutoDetectedToast')}: ${updated.driver.areaName}`);
        }
      } finally {
        detectingAreaRef.current = false;
        setDetectingArea(false);
      }
    },
    [lang, pushDriverLocationToServer]
  );

  useEffect(() => {
    if (lastDetectedTokenRef.current === token) return;
    lastDetectedTokenRef.current = token;
    void handleAutoDetectCaptainArea(false);
  }, [token, handleAutoDetectCaptainArea]);

  // Continuous background area + GPS sync whenever Captain is ONLINE
  const isDriverOnline = Boolean(state?.driver.isOnline);
  useEffect(() => {
    if (!isDriverOnline || typeof navigator === 'undefined' || !navigator.geolocation) {
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const nextLat = pos.coords.latitude;
        const nextLng = pos.coords.longitude;
        const prevSync = lastDriverLocationSyncRef.current;
        const now = Date.now();
        if (prevSync) {
          const movedKm = computeHaversineKm(
            { lat: prevSync.lat, lng: prevSync.lng },
            { lat: nextLat, lng: nextLng }
          );
          if (movedKm < 0.15 && now - prevSync.at < 15000) {
            return;
          }
        }
        lastDriverLocationSyncRef.current = { lat: nextLat, lng: nextLng, at: now };
        void reverseGeocodeCoords(nextLat, nextLng, lang).then((geo) => {
          void pushDriverLocationToServer(nextLat, nextLng, geo.areaName);
        });
      },
      () => {
        // Silent watch fallback; manual Auto-Detect or Update Area remains available
      },
      { enableHighAccuracy: false, maximumAge: 20000, timeout: 10000 }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [isDriverOnline, lang, pushDriverLocationToServer]);

  // 15-second incoming request countdown timer
  useEffect(() => {
    if (!state?.incomingRide) return;
    const updateRemaining = () => {
      const exp = state.incomingRide?.expiresAt ?? Date.now() + 15000;
      const secs = Math.max(0, Math.ceil((exp - Date.now()) / 1000));
      setCountdown(secs);
    };
    updateRemaining();
    const timer = setInterval(updateRemaining, 500);
    return () => clearInterval(timer);
  }, [state?.incomingRide?.id, state?.incomingRide?.expiresAt]);

  const handleToggleOnline = async () => {
    if (!state) return;
    setError(null);
    const res = await fetch('/api/driver/toggle-online', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ isOnline: !state.driver.isOnline }),
    });
    const data = (await res.json()) as DriverPortalState & { error?: string };
    if (!res.ok) {
      setError(data.error || 'Cannot toggle duty status.');
      return;
    }
    setState(data);
  };

  const handlePayDailyFee = async (method: 'upi' | 'wallet' | 'qr') => {
    setError(null);
    const res = await fetch('/api/driver/daily-fee', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ method }),
    });
    const data = (await res.json()) as DriverPortalState & { error?: string };
    if (!res.ok) {
      setError(data.error || 'Payment failed.');
      return;
    }
    setState(data);
    setShowQrModal(false);
    setNotice('Daily ₹15 pass paid! Account ACTIVE.');
  };

  const handleSubmitManualDaily15 = async () => {
    setError(null);
    const res = await fetch('/api/driver/daily-fee/manual-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ paymentMode: manualMode, referenceNote: manualNote.trim() }),
    });
    const data = (await res.json()) as DriverPortalState & { error?: string };
    if (!res.ok) {
      setError(data.error || 'Unable to submit manual ₹15 request.');
      return;
    }
    setState(data);
    setShowManualAdminPay(false);
    setNotice(t(lang, 'manualDaily15Pending'));
  };

  const handleRespondRide = async (action: 'accept' | 'reject') => {
    if (!state?.incomingRide) return;
    const res = await fetch(`/api/driver/rides/${state.incomingRide.id}/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action }),
    });
    const data = (await res.json()) as DriverPortalState & { error?: string };
    if (!res.ok) {
      setError(data.error || 'Failed to respond.');
      return;
    }
    setState(data);
  };

  const handleStartTrip = async () => {
    if (!state?.activeRide) return;
    setError(null);
    const res = await fetch(`/api/driver/rides/${state.activeRide.id}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ otp: otpInput.trim() }),
    });
    const data = (await res.json()) as DriverPortalState & { error?: string };
    if (!res.ok) {
      setError(data.error || 'Invalid OTP.');
      return;
    }
    setOtpInput('');
    setState(data);
  };

  const handleMoveGps = async () => {
    if (!state?.activeRide) return;
    const res = await fetch(`/api/driver/rides/${state.activeRide.id}/move`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setState((await res.json()) as DriverPortalState);
    }
  };

  const handleCompleteTrip = async () => {
    if (!state?.activeRide) return;
    const res = await fetch(`/api/driver/rides/${state.activeRide.id}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ proofLabel: parcelProof }),
    });
    const data = (await res.json()) as DriverPortalState & { error?: string };
    if (!res.ok) {
      setError(data.error || 'Failed to complete trip.');
      return;
    }
    setState(data);
    setNotice('Trip completed and earnings credited to Captain Wallet!');
  };

  const handleSubmitKyc = async () => {
    if (
      state?.driver.kycDocs.locked ||
      state?.driver.kycStatus === 'APPROVED' ||
      (state?.driver.kycDocs.selfieUploaded &&
        state.driver.kycDocs.aadhaar.trim() &&
        state.driver.kycDocs.licence.trim() &&
        state.driver.kycDocs.bankAccount.trim() &&
        state.driver.kycDocs.upiId.trim())
    ) {
      setError(t(lang, 'kycLockedNotice'));
      return;
    }
    if (!vehicleName.trim()) {
      setError('Please enter your Car / Bike / Toto vehicle name.');
      return;
    }
    if (!aadhaar.trim() || !licence.trim() || !bankAccount.trim() || !upiId.trim()) {
      setError('Please fill Aadhaar, Driving Licence, Bank Account, and UPI ID.');
      return;
    }
    setError(null);
    const res = await fetch('/api/driver/kyc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        aadhaar: aadhaar.trim(),
        licence: licence.trim(),
        bankAccount: bankAccount.trim(),
        upiId: upiId.trim(),
        vehicleType: kycVehicleType,
        vehicleName: vehicleName.trim(),
        vehiclePlate: vehiclePlate.trim(),
      }),
    });
    const data = (await res.json()) as DriverPortalState & { error?: string };
    if (!res.ok) {
      setError(data.error || 'KYC submission failed.');
      return;
    }
    setState(data);
    setShowKycForm(false);
    setNotice('KYC submitted! Once Admin approves KYC, your Driver ID will become ACTIVE.');
  };

  const handleSelectWithdrawMethod = (nextMethod: 'UPI' | 'BANK') => {
    setWithdrawMethod(nextMethod);
    if (!state) return;
    setWithdrawDestination(
      nextMethod === 'BANK' ? state.driver.kycDocs.bankAccount : state.driver.kycDocs.upiId
    );
  };

  const handleWithdraw = async () => {
    setError(null);
    const fallbackTarget =
      withdrawMethod === 'BANK' ? state?.driver.kycDocs.bankAccount : state?.driver.kycDocs.upiId;
    const target = withdrawDestination.trim() || fallbackTarget || '';
    const res = await fetch('/api/driver/wallet/withdraw', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        amount: Number(withdrawAmount),
        method: withdrawMethod,
        destination: target,
      }),
    });
    const data = (await res.json()) as DriverPortalState & { error?: string };
    if (!res.ok) {
      setError(data.error || 'Withdrawal failed.');
      return;
    }
    setState(data);
    setNotice(`₹${withdrawAmount} transferred via ${withdrawMethod} to ${target}`);
  };

  const handleSendRideChat = async (type: 'text' | 'voice', textVal: string) => {
    if (!state?.activeRide || !textVal.trim()) return;
    await fetch(`/api/rides/${state.activeRide.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ type, text: textVal.trim(), durationSec: type === 'voice' ? 4 : undefined }),
    });
    setChatText('');
    void fetchDriverState();
  };

  const handleSupportSubmit = async () => {
    if (!supportText.trim()) return;
    const res = await fetch('/api/driver/support', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ text: supportText.trim(), syncWhatsApp }),
    });
    if (res.ok) {
      setState((await res.json()) as DriverPortalState);
      setSupportText('');
    }
  };

  const handleSos = async () => {
    if (!state) return;
    await fetch('/api/sos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        rideId: state.activeRide?.id ?? null,
        locationLabel: state.driver.areaName,
        lat: state.driver.currentPos.lat,
        lng: state.driver.currentPos.lng,
      }),
    });
    setNotice('Captain SOS dispatched to Admin Operations Center!');
  };

  if (loading || !state) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-10">
        <div className="h-96 animate-pulse rounded-2xl bg-slate-200" />
      </div>
    );
  }

  const { driver, incomingRide, activeRide, riderHistory, paymentHistory, demandZones } = state;
  const isKycLocked = Boolean(
    driver.kycDocs.locked ||
      driver.kycStatus === 'APPROVED' ||
      (driver.kycDocs.selfieUploaded &&
        driver.kycDocs.aadhaar.trim() &&
        driver.kycDocs.licence.trim() &&
        driver.kycDocs.bankAccount.trim() &&
        driver.kycDocs.upiId.trim())
  );

  const filteredPayments = paymentHistory.filter((p) => {
    if (paymentFilter === 'CREDITS') return p.amount > 0;
    if (paymentFilter === 'DEBITS') return p.amount < 0;
    return true;
  });

  const totalCredits = paymentHistory
    .filter((p) => p.amount > 0)
    .reduce((sum, p) => sum + p.amount, 0);
  const totalDebits = paymentHistory
    .filter((p) => p.amount < 0)
    .reduce((sum, p) => sum + Math.abs(p.amount), 0);

  const handleExportPaymentCsv = () => {
    const header = 'ID,Type,Description,Reference,Method,Status,Amount,Date\n';
    const rows = paymentHistory
      .map((p) =>
        [
          p.id,
          p.type,
          `"${p.description.replace(/"/g, '""')}"`,
          p.reference,
          p.method,
          p.status,
          p.amount,
          p.createdAt,
        ].join(',')
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `YATRA-Captain-Payments-${driver.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const nearbySosAlerts = state.nearbySosAlerts ?? [];
  const focusedSos = nearbySosAlerts.find((a) => a.id === focusedSosId) ?? null;

  const mapMarkers: MapMarkerItem[] = [
    ...nearbySosAlerts.map((a) => ({
      id: `sos-${a.id}`,
      lat: a.lat,
      lng: a.lng,
      title: a.personName,
      subtitle: `${a.locationLabel} · ${a.distanceKm !== undefined ? `${a.distanceKm.toFixed(1)} km ${t(lang, 'sosDistanceAway')}` : 'Nearby'} · Updated ${new Date(a.lastUpdatedAt || a.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`,
      kind: 'sos' as const,
      pulsing: true,
    })),
    ...nearbySosAlerts
      .filter((a) => Boolean(a.nearestPoliceStation))
      .map((a) => ({
        id: `drv-police-${a.id}-${a.nearestPoliceStation!.id}`,
        lat: a.nearestPoliceStation!.lat,
        lng: a.nearestPoliceStation!.lng,
        title: a.nearestPoliceStation!.name,
        subtitle: `Police Station · ${a.nearestPoliceStation!.distanceKm.toFixed(1)} km from SOS`,
        kind: 'police' as const,
      })),
    ...demandZones.map((dz) => ({
      id: dz.id,
      lat: dz.lat,
      lng: dz.lng,
      title: dz.name,
      subtitle: `${dz.demandLevel} · ${dz.activeRequests} active requests`,
      kind: 'demand' as const,
    })),
  ];

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      {/* Captain Duty Header */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex items-center gap-3.5">
          <img
            src={driver.photo}
            alt={driver.name}
            referrerPolicy="no-referrer"
            className="h-14 w-14 rounded-full border border-slate-200 object-cover"
          />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg font-bold text-slate-900">
                {driver.name} ·{' '}
                <span className="font-mono text-sm text-[#0F2A5F]">{driver.vehiclePlate}</span>
              </h2>
              <span
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] font-bold ${
                  driver.accountStatus === 'ACTIVE'
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-red-100 text-red-800'
                }`}
              >
                {t(lang, 'driverIdLabel')}: {driver.id} · {driver.accountStatus}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Vehicle:{' '}
              <strong className="text-slate-800">
                {driver.vehicleType === 'car'
                  ? t(lang, 'cab')
                  : driver.vehicleType === 'toto'
                    ? t(lang, 'toto')
                    : t(lang, 'bike')}
                {driver.kycDocs.vehicleName ? ` (${driver.kycDocs.vehicleName})` : ''}
              </strong>{' '}
              · KYC:{' '}
              <strong className={driver.kycStatus === 'APPROVED' ? 'text-emerald-700' : 'text-amber-700'}>
                {driver.kycStatus}
              </strong>{' '}
              · Driver ID:{' '}
              <strong className={driver.accountStatus === 'ACTIVE' ? 'text-emerald-700' : 'text-red-700'}>
                {driver.accountStatus}
              </strong>
            </p>
            <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-[#0F2A5F]">
              <LocateFixed className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
              <span>
                {detectingArea ? t(lang, 'detectingArea') : `${t(lang, 'captainAreaLabel')}: ${driver.areaName}`}
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={detectingArea}
            onClick={() => void handleAutoDetectCaptainArea(true)}
            className="flex min-h-[42px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3.5 text-xs font-semibold text-[#0F2A5F] hover:bg-slate-100 disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <LocateFixed className="h-4 w-4" />
            <span>{detectingArea ? t(lang, 'detectingArea') : t(lang, 'autoDetectArea')}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAreaPicker((v) => !v)}
            className="flex min-h-[42px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <MapPin className="h-4 w-4 text-[#0F2A5F]" />
            <span>{t(lang, 'changeOperatingArea')}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleSos()}
            className="flex min-h-[42px] items-center gap-1.5 rounded-lg bg-red-600 px-3.5 text-xs font-bold text-white hover:bg-red-700 whitespace-nowrap shrink-0"
          >
            <ShieldAlert className="h-4 w-4" />
            <span>{t(lang, 'sosButton')}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleToggleOnline()}
            className={`min-h-[42px] rounded-lg px-5 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
              driver.isOnline
                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                : 'bg-[#0F2A5F] text-white hover:bg-[#16387A]'
            }`}
          >
            {driver.isOnline ? 'ONLINE · Tap to Go Offline' : t(lang, 'goOnline')}
          </button>
        </div>
      </div>

      {showAreaPicker && (
        <div className="mb-4 rounded-xl border border-slate-200 bg-white p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-display text-sm font-bold text-slate-900">
              {t(lang, 'captainAreaLabel')} · <span className="text-[#0F2A5F]">{driver.areaName}</span>
            </p>
            <button
              type="button"
              onClick={() => setShowAreaPicker(false)}
              className="text-xs font-semibold text-slate-500 underline"
            >
              Close
            </button>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-12">
            <select
              value=""
              onChange={(e) => {
                const hub = INDIA_LOCATIONS.find((l) => l.label === e.target.value);
                if (hub) {
                  void pushDriverLocationToServer(hub.lat, hub.lng, `${hub.city}, ${hub.state}`).then((updated) => {
                    if (updated) {
                      setShowAreaPicker(false);
                      setError(null);
                      setNotice(`${t(lang, 'liveAreaSynced')}: ${updated.driver.areaName}`);
                    }
                  });
                }
              }}
              className="h-10 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-800 sm:col-span-6"
            >
              <option value="">{t(lang, 'pickIndiaHubQuick')}</option>
              {INDIA_LOCATIONS.map((loc) => (
                <option key={`cap-hub-${loc.label}`} value={loc.label}>
                  {loc.city}, {loc.state} — {loc.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={manualAreaInput}
              onChange={(e) => setManualAreaInput(e.target.value)}
              placeholder="Or type exact area (e.g. Salt Lake Sec V, Kolkata)"
              className="h-10 rounded-lg border border-slate-200 px-3 text-xs sm:col-span-4"
            />
            <button
              type="button"
              onClick={() => {
                const trimmed = manualAreaInput.trim();
                if (!trimmed) return;
                const tok = trimmed.split(',')[0].trim().toLowerCase();
                const hub = INDIA_LOCATIONS.find(
                  (l) => l.city.toLowerCase().includes(tok) || l.label.toLowerCase().includes(tok)
                );
                const nextLat = hub ? hub.lat : driver.currentPos.lat;
                const nextLng = hub ? hub.lng : driver.currentPos.lng;
                void pushDriverLocationToServer(nextLat, nextLng, trimmed).then((updated) => {
                  if (updated) {
                    setShowAreaPicker(false);
                    setManualAreaInput('');
                    setError(null);
                    setNotice(`${t(lang, 'liveAreaSynced')}: ${updated.driver.areaName}`);
                  }
                });
              }}
              className="h-10 rounded-lg bg-[#0F2A5F] px-3 font-bold text-white hover:bg-[#16387A] sm:col-span-2"
            >
              Save Area
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div className="mb-4 flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="font-bold underline">
            OK
          </button>
        </div>
      )}

      {error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-800">
          {error}
        </div>
      )}

      {nearbySosAlerts.length > 0 && (
        <div className="mb-6 rounded-2xl border-2 border-red-500 bg-red-50 p-4 text-xs text-red-950 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-display text-sm font-extrabold text-red-700">
              <ShieldAlert className="h-4 w-4 text-red-600" />
              <span>
                {t(lang, 'nearbyRiderSosTitle')} ({nearbySosAlerts.length})
              </span>
            </div>
            <span className="inline-flex items-center gap-1 rounded-md bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white">
              <Radio className="h-3 w-3 animate-pulse" />
              <span>{t(lang, 'sosLiveSyncBadge')}</span>
            </span>
          </div>
          <div className="mt-2.5 divide-y divide-red-200">
            {nearbySosAlerts.map((a) => {
              const isTracking = focusedSos?.id === a.id;
              return (
                <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="font-bold text-red-900">
                      {a.id} · {a.personName} · <span className="text-[11px] font-semibold">Safety SOS</span>
                    </p>
                    <p className="text-red-800">
                      {a.locationLabel} ·{' '}
                      <span className="font-mono font-semibold">
                        ({a.lat.toFixed(5)}, {a.lng.toFixed(5)})
                      </span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-red-700">
                      Updated{' '}
                      {new Date(a.lastUpdatedAt || a.createdAt).toLocaleTimeString('en-IN', {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                      {a.speedKmh !== undefined ? ` · ${a.speedKmh} km/h` : ''}
                      {a.accuracyMeters !== undefined ? ` · ±${a.accuracyMeters}m` : ''}
                      {a.locationHistory && a.locationHistory.length > 1
                        ? ` · ${a.locationHistory.length} ${t(lang, 'sosGpsPings')}`
                        : ''}
                    </p>
                    {a.nearestPoliceStation && (
                      <p className="mt-0.5 text-[11px] font-semibold text-[#0F2A5F]">
                        Police Connected: {a.nearestPoliceStation.name} ({a.nearestPoliceStation.distanceKm.toFixed(1)} km)
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <span className="rounded-md bg-red-100 border border-red-300 px-2.5 py-1 font-mono text-[11px] font-bold tabular-nums text-red-900">
                      {a.distanceKm !== undefined ? `${a.distanceKm.toFixed(1)} km` : 'NEARBY'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setFocusedSosId(isTracking ? null : a.id);
                        if (!isTracking) {
                          mapSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        }
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-bold transition-colors ${
                        isTracking
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'bg-red-600 text-white hover:bg-red-700'
                      }`}
                    >
                      <LocateFixed className="h-3.5 w-3.5" />
                      <span>{isTracking ? t(lang, 'sosTrackingCustomerNow') : t(lang, 'sosTrackCustomerLive')}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Daily ₹15 Platform Pass & KYC Gates */}
      {(!driver.dailyFeePaid || driver.accountStatus !== 'ACTIVE' || driver.kycStatus !== 'APPROVED') && (
        <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-2">
          {driver.kycStatus !== 'APPROVED' && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
              <p className="flex items-center gap-1.5 font-bold">
                <AlertTriangle className="h-4 w-4 text-amber-700" />
                <span>
                  {!driver.kycDocs.aadhaar.trim() ? t(lang, 'completeKycStepNotice') : t(lang, 'kycBlockedNotice')}
                </span>
              </p>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-amber-900">
                  {t(lang, 'driverIdLabel')}: <strong className="font-mono">{driver.id}</strong> ({driver.accountStatus}) ·{' '}
                  {t(lang, 'rcNotRequired')}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setShowKycForm(true);
                    kycSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }}
                  className="rounded-lg bg-[#0F2A5F] px-3 py-1.5 font-bold text-white hover:bg-[#16387A]"
                >
                  {isKycLocked ? t(lang, 'viewSubmittedKyc') : t(lang, 'openKycFormNow')}
                </button>
              </div>
            </div>
          )}

          {(!driver.dailyFeePaid || driver.accountStatus === 'INACTIVE') && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900">
              <p className="font-bold">{t(lang, 'dailyFeeUnpaid')}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handlePayDailyFee('upi')}
                  className="min-h-[38px] rounded-lg bg-[#0F2A5F] px-3 font-semibold text-white"
                >
                  {t(lang, 'payDaily15Upi')}
                </button>
                <button
                  type="button"
                  onClick={() => void handlePayDailyFee('wallet')}
                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 font-semibold text-slate-900"
                >
                  {t(lang, 'payDaily15Wallet')}
                </button>
                <button
                  type="button"
                  onClick={() => setShowQrModal((v) => !v)}
                  className="flex min-h-[38px] items-center gap-1 rounded-lg bg-amber-500 px-3 font-bold text-slate-950"
                >
                  <QrCode className="h-3.5 w-3.5" />
                  <span>{t(lang, 'payDaily15Qr')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowManualAdminPay((v) => !v)}
                  className="min-h-[38px] rounded-lg border border-[#0F2A5F] bg-white px-3 font-bold text-[#0F2A5F] hover:bg-[#0F2A5F]/5"
                >
                  {t(lang, 'payDaily15Manual')}
                </button>
              </div>
              {state.pendingManualDailyRequest && (
                <p className="mt-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-950">
                  {t(lang, 'manualDaily15Pending')} ({state.pendingManualDailyRequest.paymentMode} ·{' '}
                  {state.pendingManualDailyRequest.referenceNote})
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {showManualAdminPay && (
        <div className="mb-6 rounded-xl border border-[#0F2A5F]/30 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-display text-sm font-bold text-slate-900">{t(lang, 'payDaily15Manual')}</p>
              <p className="mt-0.5 text-xs text-slate-500">
                Pay ₹15 directly via Cash or Manual UPI/QR to Admin — automatically approved and activates your pass instantly.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowManualAdminPay(false)}
              className="text-xs font-semibold text-slate-500 underline"
            >
              Close
            </button>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-12">
            <select
              value={manualMode}
              onChange={(e) => setManualMode(e.target.value as 'CASH' | 'UPI' | 'QR')}
              className="h-10 rounded-lg border border-slate-200 px-3 text-xs font-semibold sm:col-span-3"
            >
              <option value="CASH">Cash to Admin</option>
              <option value="UPI">Manual UPI / UTR</option>
              <option value="QR">QR Transfer</option>
            </select>
            <input
              type="text"
              value={manualNote}
              onChange={(e) => setManualNote(e.target.value)}
              placeholder="Receipt / UTR / Desk Note (e.g. Paid ₹15 Cash)"
              className="h-10 rounded-lg border border-slate-200 px-3 text-xs sm:col-span-5"
            />
            <button
              type="button"
              onClick={() => void handleSubmitManualDaily15()}
              className="h-10 rounded-lg bg-[#0F2A5F] px-4 text-xs font-bold text-white hover:bg-[#16387A] sm:col-span-4"
            >
              {t(lang, 'submitManualDaily15')}
            </button>
          </div>
        </div>
      )}

      {showQrModal && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5">
          <div>
            <p className="font-display text-sm font-bold text-slate-900">YATRA Daily ₹15 UPI QR</p>
            <p className="mt-1 text-xs text-slate-600">Scan with GPay / PhonePe / Paytm to unlock 24h Captain duty.</p>
          </div>
          <div className="flex items-center gap-4">
            <div className="flex h-24 w-24 items-center justify-center rounded-xl border-2 border-[#0F2A5F] bg-slate-50 font-mono text-xs font-bold text-[#0F2A5F]">
              QR ₹15
            </div>
            <button
              type="button"
              onClick={() => void handlePayDailyFee('qr')}
              className="h-10 rounded-lg bg-emerald-600 px-4 text-xs font-bold text-white"
            >
              Confirm ₹15 Paid
            </button>
          </div>
        </div>
      )}

      {/* Earnings Strip */}
      <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">{t(lang, 'today')}</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
            ₹{driver.earningsToday}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">{t(lang, 'thisWeek')}</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
            ₹{driver.earningsWeek}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">{t(lang, 'thisMonth')}</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
            ₹{driver.earningsMonth}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">{t(lang, 'wallet')}</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#0F2A5F]">
            ₹{driver.walletBalance}
          </p>
        </div>
      </div>

      {/* Main 2-Column Captain Operations Grid */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-5">
          {/* Incoming 15-Second Ride Request */}
          {incomingRide && (
            <div className="rounded-2xl border-2 border-amber-500 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-amber-700">{t(lang, 'incomingRequest')}</span>
                <span className="rounded-md bg-[#0F2A5F] px-2.5 py-1 font-mono text-xs font-bold tabular-nums text-amber-300">
                  {countdown}s
                </span>
              </div>

              <div className="mt-3">
                <p className="font-display text-2xl font-bold tabular-nums text-[#0F2A5F]">
                  {t(lang, 'youEarn')} ₹{incomingRide.driverPayout}
                </p>
                <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                  {incomingRide.vehicleType.toUpperCase()} · {incomingRide.distanceKm} km · {incomingRide.durationMin} min ·{' '}
                  {incomingRide.paymentMethod.toUpperCase()}
                </p>
              </div>

              <div className="mt-3 space-y-1.5 rounded-xl bg-slate-50 p-3 text-xs">
                <p><strong>Pickup:</strong> {incomingRide.pickup.label}</p>
                <p><strong>Drop:</strong> {incomingRide.drop.label}</p>
                {incomingRide.parcelCategory && (
                  <p className="font-semibold text-amber-800">Parcel: {incomingRide.parcelCategory}</p>
                )}
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleRespondRide('reject')}
                  className="h-11 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  {t(lang, 'rejectRide')}
                </button>
                <button
                  type="button"
                  onClick={() => void handleRespondRide('accept')}
                  className="h-11 rounded-xl bg-emerald-600 text-xs font-bold text-white hover:bg-emerald-700"
                >
                  {t(lang, 'acceptRide')}
                </button>
              </div>
            </div>
          )}

          {/* Active Ride Navigation & OTP Start */}
          {activeRide ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold text-emerald-700">
                    {activeRide.status === 'IN_PROGRESS' ? 'Trip In Progress — Navigate to Drop' : 'Navigate to Pickup'}
                  </p>
                  <h3 className="font-display text-base font-bold text-slate-900">
                    {activeRide.id} · {activeRide.riderName}
                  </h3>
                </div>
                <span className="font-mono text-base font-bold tabular-nums text-[#0F2A5F]">
                  ₹{activeRide.driverPayout}
                </span>
              </div>

              <div className="mt-3 space-y-1.5 rounded-xl bg-slate-50 p-3 text-xs">
                <p><strong>Pickup:</strong> {activeRide.pickup.label}</p>
                <p><strong>Drop:</strong> {activeRide.drop.label}</p>
              </div>

              <button
                type="button"
                onClick={() => void handleMoveGps()}
                className="mt-3 flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-[#0F2A5F] text-xs font-semibold text-[#0F2A5F] hover:bg-[#0F2A5F]/5"
              >
                <Navigation className="h-4 w-4" />
                <span>Advance Live GPS Along Route</span>
              </button>

              {activeRide.status === 'ACCEPTED' ? (
                <div className="mt-4 space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    {t(lang, 'enterStartOtp')}
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      maxLength={4}
                      value={otpInput}
                      onChange={(e) => setOtpInput(e.target.value)}
                      placeholder="4-digit OTP"
                      className="h-11 flex-1 rounded-lg border border-slate-200 px-3 font-mono text-base tracking-widest outline-none focus:border-[#0F2A5F]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleStartTrip()}
                      className="h-11 rounded-lg bg-[#0F2A5F] px-4 text-xs font-bold text-white hover:bg-[#16387A]"
                    >
                      {t(lang, 'startTrip')}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {activeRide.vehicleType === 'parcel' && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
                      <label className="mb-1 flex items-center gap-1.5 text-xs font-bold text-amber-950">
                        <Camera className="h-3.5 w-3.5" />
                        <span>{t(lang, 'uploadParcelProof')}</span>
                      </label>
                      <input
                        type="text"
                        value={parcelProof}
                        onChange={(e) => setParcelProof(e.target.value)}
                        className="h-9 w-full rounded-md border border-amber-300 bg-white px-2.5 text-xs"
                      />
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCompleteTrip()}
                    className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 text-xs font-bold text-white hover:bg-emerald-700"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>{t(lang, 'completeTrip')}</span>
                  </button>
                </div>
              )}

              {/* Captain <-> Rider Chat + Voice Note */}
              <div className="mt-4 border-t border-slate-100 pt-3">
                <p className="text-xs font-semibold text-slate-700">{t(lang, 'chatNoCall')}</p>
                <div className="mt-2 max-h-32 space-y-1.5 overflow-y-auto">
                  {activeRide.chat.map((m) => (
                    <div
                      key={m.id}
                      className={`rounded-lg px-3 py-1.5 text-xs ${
                        m.senderRole === 'driver' ? 'ml-6 bg-[#0F2A5F] text-white' : 'mr-6 bg-slate-100 text-slate-800'
                      }`}
                    >
                      <span className="font-semibold">{m.senderName}: </span>
                      {m.type === 'voice' ? `🎙 Voice (${m.durationSec || 4}s) — "${m.text}"` : m.text}
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex gap-2">
                  <input
                    type="text"
                    value={chatText}
                    onChange={(e) => setChatText(e.target.value)}
                    placeholder="Message rider..."
                    className="h-9 flex-1 rounded-lg border border-slate-200 px-3 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSendRideChat('voice', 'Arriving in 2 minutes')}
                    className="flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold"
                  >
                    <Mic className="h-3.5 w-3.5 text-amber-600" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSendRideChat('text', chatText)}
                    className="flex h-9 items-center rounded-lg bg-[#0F2A5F] px-3 text-white"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            !incomingRide && (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 text-xs text-slate-600">
                <p className="font-display text-sm font-bold text-slate-900">
                  {driver.isOnline ? 'Waiting for Nearby Rides...' : 'You are currently Offline'}
                </p>
                <p className="mt-1">
                  {driver.isOnline
                    ? 'Book a ride in the Rider App tab to receive an instant 15-second ride alert here.'
                    : 'Ensure KYC is Approved & Daily ₹15 is paid, then tap Go Online.'}
                </p>
              </div>
            )
          )}

          {/* Wallet Withdraw + Daily ₹15 Status */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 font-display text-sm font-bold text-slate-900">
                <Wallet className="h-4 w-4 text-[#0F2A5F]" />
                <span>{t(lang, 'withdraw')}</span>
              </h3>
              <span className="text-xs font-semibold text-emerald-700">
                {driver.dailyFeePaid ? t(lang, 'dailyFeePaid') : t(lang, 'dailyFeeUnpaid')}
              </span>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
              <button
                type="button"
                onClick={() => handleSelectWithdrawMethod('UPI')}
                className={`h-9 rounded-lg border font-bold transition-colors ${
                  withdrawMethod === 'UPI'
                    ? 'border-[#0F2A5F] bg-[#0F2A5F] text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {t(lang, 'withdrawViaUpi')}
              </button>
              <button
                type="button"
                onClick={() => handleSelectWithdrawMethod('BANK')}
                className={`h-9 rounded-lg border font-bold transition-colors ${
                  withdrawMethod === 'BANK'
                    ? 'border-[#0F2A5F] bg-[#0F2A5F] text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {t(lang, 'withdrawViaBank')}
              </button>
            </div>

            <div className="mt-2.5 space-y-2">
              <input
                type="text"
                value={withdrawDestination}
                onChange={(e) => setWithdrawDestination(e.target.value)}
                placeholder={
                  withdrawMethod === 'BANK'
                    ? `${t(lang, 'withdrawTargetBank')} (e.g. SBI •••• 6104 / SBIN0001234)`
                    : `${t(lang, 'withdrawTargetUpi')} (e.g. rohandas@okaxis)`
                }
                className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-xs"
              />
              <div className="flex gap-2">
                <input
                  type="number"
                  min={100}
                  max={driver.walletBalance}
                  value={withdrawAmount}
                  onChange={(e) => setWithdrawAmount(e.target.value)}
                  className="h-10 flex-1 rounded-lg border border-slate-200 px-3 font-mono text-sm tabular-nums"
                />
                <button
                  type="button"
                  onClick={() => void handleWithdraw()}
                  className="h-10 rounded-lg bg-amber-500 px-4 text-xs font-bold text-slate-950 hover:bg-amber-400 whitespace-nowrap shrink-0"
                >
                  {withdrawMethod === 'BANK' ? t(lang, 'withdrawViaBank') : t(lang, 'withdrawViaUpi')}
                </button>
              </div>
              <p className="text-[11px] text-slate-500 tabular-nums">
                Available Wallet: <strong className="font-mono text-slate-800">₹{driver.walletBalance}</strong> · Min ₹100
              </p>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs">
              <span className="text-slate-500">
                {state.pendingManualDailyRequest
                  ? `${t(lang, 'manualDaily15Pending')} (${state.pendingManualDailyRequest.id})`
                  : 'Need manual ₹15 pass settlement via Admin?'}
              </span>
              <button
                type="button"
                onClick={() => setShowManualAdminPay((v) => !v)}
                className="font-semibold text-[#0F2A5F] hover:underline"
              >
                {t(lang, 'payDaily15Manual')}
              </button>
            </div>
          </div>

          {/* Captain KYC Panel (RC Not Required · Locked Once Submitted) */}
          <div ref={kycSectionRef} className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display text-sm font-bold text-slate-900">{t(lang, 'kycSection')}</h3>
                  {isKycLocked && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                      <Lock className="h-3 w-3 text-emerald-700" />
                      <span>{t(lang, 'kycLockedBadge')}</span>
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] font-medium text-emerald-700">{t(lang, 'rcNotRequired')}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowKycForm((v) => !v)}
                className="text-xs font-semibold text-[#0F2A5F] underline"
              >
                {showKycForm ? 'Hide' : isKycLocked ? t(lang, 'viewSubmittedKyc') : t(lang, 'fillKycLabel')}
              </button>
            </div>

            <div className="mt-3 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-700">
              <span className="font-semibold text-slate-900">
                {driver.vehicleType === 'car'
                  ? t(lang, 'cab')
                  : driver.vehicleType === 'toto'
                    ? t(lang, 'toto')
                    : t(lang, 'bike')}
              </span>
              {driver.kycDocs.vehicleName && (
                <span>
                  {' '}
                  · <strong>{driver.kycDocs.vehicleName}</strong>
                </span>
              )}{' '}
              · <span className="font-mono">{driver.vehiclePlate}</span>
            </div>

            {showKycForm && (
              <div className="mt-3 space-y-2.5 text-xs">
                {isKycLocked && (
                  <div className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] font-medium text-slate-700">
                    <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                    <div>
                      <p className="font-semibold text-slate-900">{t(lang, 'kycLockedNotice')}</p>
                      {driver.kycDocs.submittedAt && (
                        <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                          Submitted: {new Date(driver.kycDocs.submittedAt).toLocaleString('en-IN')}
                        </p>
                      )}
                    </div>
                  </div>
                )}
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">
                    {t(lang, 'kycVehicleType')}
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'bike', label: t(lang, 'bike') },
                        { id: 'toto', label: t(lang, 'toto') },
                        { id: 'car', label: t(lang, 'cab') },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={isKycLocked}
                        onClick={() => !isKycLocked && setKycVehicleType(opt.id)}
                        className={`h-9 rounded-lg border font-bold transition-colors ${
                          kycVehicleType === opt.id
                            ? isKycLocked
                              ? 'border-slate-400 bg-slate-700 text-white'
                              : 'border-[#0F2A5F] bg-[#0F2A5F] text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        } ${isKycLocked ? 'cursor-not-allowed opacity-80' : ''}`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">
                    {t(lang, 'vehicleModelName')}
                  </label>
                  <input
                    value={vehicleName}
                    onChange={(e) => setVehicleName(e.target.value)}
                    disabled={isKycLocked}
                    readOnly={isKycLocked}
                    placeholder={
                      kycVehicleType === 'car'
                        ? 'e.g. Maruti Suzuki Swift Dzire / WagonR'
                        : kycVehicleType === 'toto'
                          ? 'e.g. Bajaj Maxima E-Toto / Mahindra Treo'
                          : 'e.g. Hero Splendor+ / Honda Activa'
                    }
                    className={`h-10 w-full rounded-lg border border-slate-200 px-3 ${
                      isKycLocked ? 'cursor-not-allowed bg-slate-100 text-slate-600' : ''
                    }`}
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">
                    {t(lang, 'vehiclePlateLabel')}
                  </label>
                  <input
                    value={vehiclePlate}
                    onChange={(e) => setVehiclePlate(e.target.value)}
                    disabled={isKycLocked}
                    readOnly={isKycLocked}
                    placeholder="e.g. WB-12-Y-4821"
                    className={`h-10 w-full rounded-lg border border-slate-200 px-3 font-mono uppercase ${
                      isKycLocked ? 'cursor-not-allowed bg-slate-100 text-slate-600' : ''
                    }`}
                  />
                </div>
                <input
                  value={aadhaar}
                  onChange={(e) => setAadhaar(e.target.value)}
                  disabled={isKycLocked}
                  readOnly={isKycLocked}
                  placeholder="Aadhaar Number"
                  className={`h-10 w-full rounded-lg border border-slate-200 px-3 ${
                    isKycLocked ? 'cursor-not-allowed bg-slate-100 text-slate-600' : ''
                  }`}
                />
                <input
                  value={licence}
                  onChange={(e) => setLicence(e.target.value)}
                  disabled={isKycLocked}
                  readOnly={isKycLocked}
                  placeholder="Driving Licence"
                  className={`h-10 w-full rounded-lg border border-slate-200 px-3 ${
                    isKycLocked ? 'cursor-not-allowed bg-slate-100 text-slate-600' : ''
                  }`}
                />
                <input
                  value={bankAccount}
                  onChange={(e) => setBankAccount(e.target.value)}
                  disabled={isKycLocked}
                  readOnly={isKycLocked}
                  placeholder="Bank Account"
                  className={`h-10 w-full rounded-lg border border-slate-200 px-3 ${
                    isKycLocked ? 'cursor-not-allowed bg-slate-100 text-slate-600' : ''
                  }`}
                />
                <input
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  disabled={isKycLocked}
                  readOnly={isKycLocked}
                  placeholder="UPI ID"
                  className={`h-10 w-full rounded-lg border border-slate-200 px-3 ${
                    isKycLocked ? 'cursor-not-allowed bg-slate-100 text-slate-600' : ''
                  }`}
                />
                {!isKycLocked ? (
                  <button
                    type="button"
                    onClick={() => void handleSubmitKyc()}
                    className="h-10 w-full rounded-lg bg-[#0F2A5F] font-bold text-white hover:bg-[#16387A]"
                  >
                    Submit KYC (Selfie Verified · RC Not Needed)
                  </button>
                ) : (
                  <div className="flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 font-semibold text-emerald-800">
                    <Lock className="h-3.5 w-3.5" />
                    <span>{t(lang, 'kycLockedBadge')}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Live Navigation Map + Demand Areas + Support */}
        <div ref={mapSectionRef} className="space-y-4 lg:col-span-7">
          {focusedSos && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-950">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-2 py-0.5 font-bold text-white">
                  <Radio className="h-3 w-3 animate-pulse" />
                  <span>{t(lang, 'sosLiveSyncBadge')}</span>
                </span>
                <span className="font-bold">
                  {focusedSos.personName} ({focusedSos.id})
                </span>
                <span className="font-mono font-semibold tabular-nums text-red-800">
                  {focusedSos.lat.toFixed(5)}, {focusedSos.lng.toFixed(5)}
                </span>
                <span className="text-red-700">
                  {focusedSos.distanceKm !== undefined ? `${focusedSos.distanceKm.toFixed(1)} km ${t(lang, 'sosDistanceAway')} · ` : ''}
                  Updated{' '}
                  {new Date(focusedSos.lastUpdatedAt || focusedSos.createdAt).toLocaleTimeString('en-IN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                  {focusedSos.speedKmh !== undefined ? ` · ${focusedSos.speedKmh} km/h` : ''}
                  {focusedSos.accuracyMeters !== undefined ? ` · ±${focusedSos.accuracyMeters}m` : ''}
                  {focusedSos.locationHistory && focusedSos.locationHistory.length > 1
                    ? ` · ${focusedSos.locationHistory.length} ${t(lang, 'sosGpsPings')}`
                    : ''}
                </span>
                {focusedSos.nearestPoliceStation && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-[#0F2A5F] px-2 py-0.5 text-[10px] font-bold text-amber-300">
                    Police: {focusedSos.nearestPoliceStation.name}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setFocusedSosId(null)}
                className="h-7 rounded-md border border-red-300 bg-white px-2.5 font-semibold text-red-800 hover:bg-red-100"
              >
                {t(lang, 'sosExitTracking')}
              </button>
            </div>
          )}

          <YatraMap
            center={
              focusedSos
                ? { lat: focusedSos.lat, lng: focusedSos.lng }
                : driver.currentPos
            }
            zoom={focusedSos ? 15 : 12}
            forceCenter={Boolean(focusedSos)}
            trailPoints={focusedSos?.locationHistory ?? nearbySosAlerts[0]?.locationHistory}
            pickup={focusedSos ? null : activeRide?.pickup}
            drop={focusedSos ? null : activeRide?.drop}
            driverPos={{
              lat: driver.currentPos.lat,
              lng: driver.currentPos.lng,
              label: driver.name,
              isMohila: driver.gender === 'F',
            }}
            markers={mapMarkers}
          />

          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            {/* Demand Areas */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <h3 className="flex items-center gap-1.5 font-display text-sm font-bold text-slate-900">
                <TrendingUp className="h-4 w-4 text-amber-600" />
                <span>{t(lang, 'demandAreas')}</span>
              </h3>
              <div className="mt-3 divide-y divide-slate-100">
                {demandZones.map((dz) => (
                  <div key={dz.id} className="flex items-center justify-between py-2.5 text-xs">
                    <div>
                      <p className="flex items-center gap-1 font-semibold text-slate-900">
                        <MapPin className="h-3.5 w-3.5 text-[#0F2A5F]" />
                        <span>{dz.name}</span>
                      </p>
                      <p className="text-[11px] text-slate-500">{dz.multiplierNote}</p>
                    </div>
                    <span className="font-mono font-bold tabular-nums text-amber-700">
                      {dz.demandLevel} · {dz.activeRequests}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Captain Support Chat + WhatsApp 24/7 */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-bold text-slate-900">{t(lang, 'supportChat')}</h3>
                {state.whatsappBusinessNumber && (
                  <a
                    href={`https://wa.me/${state.whatsappBusinessNumber.replace(/\D/g, '')}?text=${encodeURIComponent(
                      `Namaste YATRA 24/7 Captain Desk! Captain: ${state.driver.name} (${state.driver.id}, Vehicle ${state.driver.vehiclePlate}).`
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-7 items-center gap-1 rounded-md bg-[#25D366] px-2.5 text-[11px] font-bold text-slate-950 hover:bg-[#1fb858]"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>{t(lang, 'whatsappOpenChatBtn')}</span>
                  </a>
                )}
              </div>
              <label className="mt-2 inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-900">
                <input
                  type="checkbox"
                  checked={syncWhatsApp}
                  onChange={(e) => setSyncWhatsApp(e.target.checked)}
                  className="h-3.5 w-3.5 accent-emerald-600"
                />
                <span>{t(lang, 'whatsappSyncToggleLabel')}</span>
              </label>
              <div className="mt-3 max-h-36 space-y-2 overflow-y-auto">
                {state.supportChat.map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-lg px-3 py-2 text-xs ${
                      m.senderRole === 'driver' ? 'ml-4 bg-[#0F2A5F] text-white' : 'mr-4 bg-slate-100 text-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{m.senderName}</span>
                      {m.channel === 'whatsapp' && (
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                            m.senderRole === 'driver'
                              ? 'bg-[#25D366] text-slate-950'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          WHATSAPP
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5">{m.text}</p>
                  </div>
                ))}
              </div>
              <div className="mt-3 flex gap-2">
                <input
                  value={supportText}
                  onChange={(e) => setSupportText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSupportSubmit();
                  }}
                  placeholder="Ask Operations Desk..."
                  className="h-10 flex-1 rounded-lg border border-slate-200 px-3 text-xs"
                />
                <button
                  type="button"
                  onClick={() => void handleSupportSubmit()}
                  className="h-10 rounded-lg bg-[#0F2A5F] px-3 text-xs font-bold text-white"
                >
                  Send
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Captain Rider History & Payment History */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Captain Rider History */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-6">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h3 className="flex items-center gap-2 font-display text-base font-bold text-slate-900">
              <History className="h-4 w-4 text-[#0F2A5F]" />
              <span>{t(lang, 'captainRiderHistory')}</span>
            </h3>
            <span className="font-mono text-xs font-semibold tabular-nums text-slate-500">
              {riderHistory.length} trips
            </span>
          </div>

          <div className="mt-3 max-h-[420px] divide-y divide-slate-100 overflow-y-auto pr-1">
            {riderHistory.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">{t(lang, 'noRiderHistory')}</p>
            ) : (
              riderHistory.map((ride) => (
                <div key={ride.id} className="flex items-start justify-between gap-3 py-3 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="flex items-center gap-1 font-bold text-slate-900">
                        <User className="h-3.5 w-3.5 text-[#0F2A5F]" />
                        {ride.riderName}
                      </span>
                      {ride.rating && (
                        <span className="flex items-center gap-0.5 font-mono text-[11px] font-semibold text-amber-600">
                          <Star className="h-3 w-3 fill-current" />
                          {ride.rating}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 truncate font-medium text-slate-800">
                      {ride.pickup.label} → {ride.drop.label}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                      {ride.id} · {ride.vehicleType.toUpperCase()} · {ride.distanceKm} km · {ride.durationMin} min ·{' '}
                      {ride.paymentMethod.toUpperCase()} · {new Date(ride.createdAt).toLocaleDateString()}
                    </p>
                  </div>

                  <div className="shrink-0 text-right tabular-nums">
                    <p className="font-mono text-sm font-bold text-emerald-700">
                      +₹{ride.driverPayout}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500">
                      Fare ₹{ride.fare}
                      {ride.tipAmount > 0 ? ` · +₹${ride.tipAmount} Tip` : ''}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Captain Payment History */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h3 className="flex items-center gap-2 font-display text-base font-bold text-slate-900">
              <Receipt className="h-4 w-4 text-[#0F2A5F]" />
              <span>{t(lang, 'captainPaymentHistory')}</span>
            </h3>
            <button
              type="button"
              onClick={handleExportPaymentCsv}
              className="flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5 text-[#0F2A5F]" />
              <span>{t(lang, 'downloadStatement')}</span>
            </button>
          </div>

          {/* Summary & Filter Controls */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1.5">
              {(
                [
                  { id: 'ALL', label: t(lang, 'allTransactions') },
                  { id: 'CREDITS', label: t(lang, 'creditsOnly') },
                  { id: 'DEBITS', label: t(lang, 'debitsOnly') },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPaymentFilter(tab.id)}
                  className={`min-h-[32px] rounded-lg border px-2.5 text-[11px] font-semibold transition-colors ${
                    paymentFilter === tab.id
                      ? 'border-[#0F2A5F] bg-[#0F2A5F] text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
              <span className="font-semibold text-emerald-700">In +₹{totalCredits}</span>
              <span className="font-semibold text-slate-600">Out -₹{totalDebits}</span>
            </div>
          </div>

          <div className="mt-3 max-h-[372px] divide-y divide-slate-100 overflow-y-auto pr-1">
            {filteredPayments.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">{t(lang, 'noPaymentHistory')}</p>
            ) : (
              filteredPayments.map((pay) => {
                const isCredit = pay.amount > 0;
                return (
                  <div key={pay.id} className="flex items-center justify-between gap-3 py-3 text-xs">
                    <div className="flex min-w-0 flex-1 items-start gap-2.5">
                      <div
                        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                          isCredit ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        {isCredit ? (
                          <ArrowDownLeft className="h-4 w-4" />
                        ) : (
                          <ArrowUpRight className="h-4 w-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900">{pay.description}</p>
                        <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                          {pay.reference} · {pay.method} · {pay.status} ·{' '}
                          {new Date(pay.createdAt).toLocaleString([], {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`shrink-0 font-mono text-sm font-bold tabular-nums ${
                        isCredit ? 'text-emerald-700' : 'text-slate-900'
                      }`}
                    >
                      {isCredit ? `+₹${pay.amount}` : `-₹${Math.abs(pay.amount)}`}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
