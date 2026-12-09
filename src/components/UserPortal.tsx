import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Bike,
  Briefcase,
  CalendarClock,
  Car,
  CheckCircle2,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  Headphones,
  Home,
  LocateFixed,
  MessageSquare,
  Mic,
  Package,
  PhoneCall,
  Radio,
  Send,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Star,
  User,
  Wallet,
} from 'lucide-react';
import { ALL_INDIA_STATES, findNearestIndiaArea, INDIA_LOCATIONS } from '../data/indiaLocations';
import {
  calculateFare,
  computeHaversineKm,
  estimateDurationMin,
  KOLKATA_LANDMARKS,
} from '../data/kolkataPlaces';
import { t } from '../i18n';
import type {
  AppLang,
  ComplaintCategory,
  LatLng,
  ParcelCategory,
  PaymentMethod,
  RideRecord,
  SosAlert,
  UserPortalState,
  VehicleType,
} from '../types';
import { detectLiveLocation, reverseGeocodeCoords } from '../utils/detectCaptainArea';
import {
  loadSavedRidesFromFirestore,
  syncRideFeedbackToFirestore,
  syncSavedRidesToFirestore,
  syncUserProfileToFirestore,
} from '../utils/firestoreSync';
import { openAuthenticatedStream } from '../utils/openAuthenticatedStream';
import { useFirebase } from './FirebaseContext';
import { PlaceSearchInput } from './PlaceSearchInput';
import { YatraMap, type MapMarkerItem } from './YatraMap';

interface UserPortalProps {
  lang: AppLang;
  token: string;
  refreshTick: number;
  onSessionExpired?: () => void;
}

export function UserPortal({ lang, token, refreshTick, onSessionExpired }: UserPortalProps) {
  const { authReady, firebaseUser, signInWithGoogle } = useFirebase();
  const [cloudSyncedCount, setCloudSyncedCount] = useState<number | null>(null);
  const [state, setState] = useState<UserPortalState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedState, setSelectedState] = useState<string>('West Bengal');
  const [pickup, setPickup] = useState<LatLng>(KOLKATA_LANDMARKS[0]);
  const [drop, setDrop] = useState<LatLng>(KOLKATA_LANDMARKS[1]);
  const [routeMetrics, setRouteMetrics] = useState<{ distanceKm: number; durationMin: number } | null>(null);
  const [pinTarget, setPinTarget] = useState<'pickup' | 'drop' | null>(null);

  const [vehicleType, setVehicleType] = useState<VehicleType>('bike');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('upi');
  const [mohilaSafety, setMohilaSafety] = useState(false);
  const [isScheduled, setIsScheduled] = useState(false);
  const [scheduleDate, setScheduleDate] = useState(() => {
    const d = new Date(Date.now() + 86400000);
    return d.toISOString().slice(0, 10);
  });
  const [scheduleTime, setScheduleTime] = useState('09:30');
  const [parcelCategory, setParcelCategory] = useState<ParcelCategory>('Documents');

  const [showAlerts, setShowAlerts] = useState(false);
  const [showWalletBox, setShowWalletBox] = useState(false);
  const [topUpAmount, setTopUpAmount] = useState('200');
  const [chatText, setChatText] = useState('');
  const [ratingTarget, setRatingTarget] = useState<RideRecord | null>(null);
  const [ratingStars, setRatingStars] = useState(5);
  const [tipAmount, setTipAmount] = useState<number>(0);
  const [feedbackTag, setFeedbackTag] = useState<string>('Safe Driving');
  const [sosSending, setSosSending] = useState(false);
  const [detectingGps, setDetectingGps] = useState(false);
  const [showSosLiveMap, setShowSosLiveMap] = useState(true);
  const [gpsStatusLabel, setGpsStatusLabel] = useState<string>('Live GPS Ready');
  const [supportTab, setSupportTab] = useState<'chat' | 'complaint'>('chat');
  const [supportText, setSupportText] = useState('');
  const [sendingSupport, setSendingSupport] = useState(false);
  const [syncWhatsApp, setSyncWhatsApp] = useState(true);
  const [complaintCategory, setComplaintCategory] = useState<ComplaintCategory>('SAFETY');
  const [complaintRideId, setComplaintRideId] = useState('');
  const [complaintSubject, setComplaintSubject] = useState('');
  const [complaintDesc, setComplaintDesc] = useState('');
  const [submittingComplaint, setSubmittingComplaint] = useState(false);
  const supportSectionRef = useRef<HTMLDivElement>(null);
  const lastSosPushRef = useRef<number>(0);
  const lastKnownUserGpsRef = useRef<{ lat: number; lng: number; label: string; accuracyMeters?: number } | null>(null);
  const homeSyncedRef = useRef<boolean>(false);
  const userManuallyPickedPickupRef = useRef<boolean>(false);
  const userManuallyPickedDropRef = useRef<boolean>(false);
  const langRef = useRef<AppLang>(lang);
  langRef.current = lang;

  const lastLocationSyncAtRef = useRef<number>(0);

  const syncUserLocationToServer = useCallback(
    async (lat: number, lng: number, areaName: string) => {
      try {
        const res = await fetch('/api/user/location', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ lat, lng, areaName, lang: langRef.current }),
        });
        if (!res.ok) return;
        const updated = (await res.json()) as UserPortalState;
        lastLocationSyncAtRef.current = Date.now();
        setState(updated);
      } catch {
        // Keep client pickup updated cleanly even on transient network blip
      }
    },
    [token]
  );

  const syncStateFromCoords = useCallback((lat: number, lng: number, resolvedState?: string) => {
    const candidateState = resolvedState || findNearestIndiaArea(lat, lng).state;
    const matchedState = ALL_INDIA_STATES.find(
      (s) => s.toLowerCase() === candidateState.toLowerCase()
    );
    if (matchedState) {
      setSelectedState(matchedState);
    }
  }, []);

  const pickLocalDropNearPickup = useCallback((lat: number, lng: number, cityHint?: string, stateHint?: string) => {
    const nearbyHub = INDIA_LOCATIONS.find((loc) => {
      const dist = computeHaversineKm({ lat, lng }, loc);
      return dist >= 1.5 && dist <= 25 && (!stateHint || loc.state.toLowerCase() === stateHint.toLowerCase());
    });
    if (nearbyHub) {
      return { lat: nearbyHub.lat, lng: nearbyHub.lng, label: nearbyHub.label };
    }
    const baseName = cityHint?.trim() || findNearestIndiaArea(lat, lng).city || 'City';
    return {
      lat: lat + 0.018,
      lng: lng + 0.021,
      label: `${baseName} Central Hub`,
    };
  }, []);

  const applyResolvedPickup = useCallback(
    (loc: LatLng, resolvedCity?: string, resolvedState?: string) => {
      setPickup(loc);
      setRouteMetrics(null);
      syncStateFromCoords(loc.lat, loc.lng, resolvedState);
      setGpsStatusLabel(`Live GPS · ${loc.label}`);
      setDrop((prevDrop) => {
        const distFromNewPickup = computeHaversineKm(loc, prevDrop);
        if (!userManuallyPickedDropRef.current || distFromNewPickup > 60) {
          return pickLocalDropNearPickup(loc.lat, loc.lng, resolvedCity, resolvedState);
        }
        return prevDrop;
      });
    },
    [pickLocalDropNearPickup, syncStateFromCoords]
  );

  const fetchUserState = useCallback(async () => {
    const requestStartedAt = Date.now();
    try {
      const res = await fetch('/api/user/state', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        onSessionExpired?.();
        return;
      }
      if (!res.ok) throw new Error('Unable to load Rider dashboard.');
      const data = (await res.json()) as UserPortalState;
      setState((prev) => {
        if (prev && lastLocationSyncAtRef.current > requestStartedAt) {
          return {
            ...data,
            user: prev.user,
          };
        }
        return data;
      });
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Rider state.');
    } finally {
      setLoading(false);
    }
  }, [token, onSessionExpired]);

  useEffect(() => {
    void fetchUserState();
  }, [fetchUserState, refreshTick]);

  // Initialize pickup/drop from registered home city once when state arrives (if user hasn't already got live GPS)
  useEffect(() => {
    if (!state || homeSyncedRef.current) return;
    homeSyncedRef.current = true;
    if (state.activeRide || userManuallyPickedPickupRef.current || lastKnownUserGpsRef.current) {
      return;
    }
    if (state.user.homeLocation) {
      const home = state.user.homeLocation;
      setPickup(home);
      syncStateFromCoords(home.lat, home.lng);
      setDrop(
        state.user.officeLocation && computeHaversineKm(home, state.user.officeLocation) <= 60
          ? state.user.officeLocation
          : pickLocalDropNearPickup(home.lat, home.lng)
      );
    }
  }, [state, pickLocalDropNearPickup, syncStateFromCoords]);

  // Independent automatic live GPS / IP detection on mount (never cancelled by SSE state refreshes)
  useEffect(() => {
    let active = true;
    homeSyncedRef.current = false;
    setDetectingGps(true);
    void detectLiveLocation({ lang: langRef.current, allowIpFallback: true })
      .then((res) => {
        if (!active) return;
        if (res.ok && !userManuallyPickedPickupRef.current) {
          const liveLoc: LatLng = { lat: res.lat, lng: res.lng, label: res.areaName };
          lastKnownUserGpsRef.current = {
            lat: res.lat,
            lng: res.lng,
            label: res.areaName,
            accuracyMeters: res.accuracyMeters,
          };
          applyResolvedPickup(liveLoc, res.city, res.state);
          void syncUserLocationToServer(res.lat, res.lng, res.areaName);
        }
      })
      .finally(() => {
        if (active) setDetectingGps(false);
      });

    return () => {
      active = false;
    };
  }, [token, applyResolvedPickup, syncUserLocationToServer]);

  // Listen for real-time SOS status/location SSE delta updates via authenticated ticket
  useEffect(() => {
    const onSosDelta = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(ev.data) as { alert?: SosAlert };
        const incoming = parsed.alert;
        if (!incoming) return;
        setState((prev) => {
          if (!prev) return prev;
          if (incoming.triggeredBy !== 'user') return prev;
          const matchesUser =
            incoming.userId === prev.user.id ||
            (prev.activeSosAlert && prev.activeSosAlert.id === incoming.id);
          if (!matchesUser) return prev;
          return {
            ...prev,
            activeSosAlert: incoming.status === 'OPEN' ? incoming : null,
          };
        });
      } catch {
        // Ignore malformed event payloads
      }
    };
    return openAuthenticatedStream({
      token,
      events: { sos_location: onSosDelta },
      onUnauthorized: onSessionExpired,
    });
  }, [token, onSessionExpired]);

  const distanceKm = routeMetrics?.distanceKm ?? computeHaversineKm(pickup, drop);
  const durationMin = routeMetrics?.durationMin ?? estimateDurationMin(distanceKm, vehicleType);

  const faresSummary = useMemo(() => {
    if (!state) return null;
    return {
      bike: calculateFare('bike', distanceKm, state.fares),
      toto: calculateFare('toto', distanceKm, state.fares),
      car: calculateFare('car', distanceKm, state.fares),
      parcel: calculateFare('parcel', distanceKm, state.fares),
    };
  }, [state, distanceKm]);

  const handleUseGps = async () => {
    if (detectingGps) return;
    setError(null);
    setDetectingGps(true);
    try {
      const res = await detectLiveLocation({ lang, allowIpFallback: true });
      if (res.ok) {
        userManuallyPickedPickupRef.current = true;
        const liveLoc: LatLng = { lat: res.lat, lng: res.lng, label: res.areaName };
        lastKnownUserGpsRef.current = {
          lat: res.lat,
          lng: res.lng,
          label: res.areaName,
          accuracyMeters: res.accuracyMeters,
        };
        applyResolvedPickup(liveLoc, res.city, res.state);
        void syncUserLocationToServer(res.lat, res.lng, res.areaName);
        setNotice(`${t(lang, 'gpsDetectedNotice')}: ${res.areaName}`);
      } else {
        setError(res.reason === 'denied' ? t(lang, 'gpsDeniedNotice') : t(lang, 'gpsUnavailableNotice'));
      }
    } finally {
      setDetectingGps(false);
    }
  };

  const handleMapClick = (lat: number, lng: number) => {
    if (!pinTarget) return;
    const target = pinTarget;
    const quickLoc: LatLng = { lat, lng, label: `Map Pin (${lat.toFixed(4)}, ${lng.toFixed(4)})` };
    if (target === 'pickup') {
      userManuallyPickedPickupRef.current = true;
      setPickup(quickLoc);
      syncStateFromCoords(lat, lng);
    } else {
      userManuallyPickedDropRef.current = true;
      setDrop(quickLoc);
    }
    setPinTarget(null);
    void reverseGeocodeCoords(lat, lng, lang).then((geo) => {
      const resolvedLoc: LatLng = { lat, lng, label: geo.areaName };
      if (target === 'pickup') {
        setPickup(resolvedLoc);
        syncStateFromCoords(lat, lng, geo.state);
        void syncUserLocationToServer(lat, lng, geo.areaName);
      } else {
        setDrop(resolvedLoc);
      }
    });
  };

  const handleSavePlace = async (kind: 'home' | 'office', loc: LatLng) => {
    const res = await fetch('/api/user/saved-places', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ kind, location: loc }),
    });
    if (res.ok) {
      const data = (await res.json()) as UserPortalState;
      setState(data);
      setNotice(kind === 'home' ? 'Home location saved.' : 'Office location saved.');
    }
  };

  const handleBookRide = async () => {
    setError(null);
    const res = await fetch('/api/user/rides/book', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        vehicleType,
        pickup,
        drop,
        paymentMethod,
        mohilaSafety,
        isScheduled,
        scheduledFor: isScheduled ? `${scheduleDate} ${scheduleTime}` : null,
        parcelCategory: vehicleType === 'parcel' ? parcelCategory : null,
        distanceKm,
        durationMin,
      }),
    });
    const data = (await res.json()) as UserPortalState & { error?: string };
    if (!res.ok) {
      setError(data.error || 'Booking failed.');
      return;
    }
    setState(data);
    setNotice(
      isScheduled
        ? `Scheduled for ${scheduleDate} at ${scheduleTime}.`
        : 'Booking live! Open YATRA Captain portal to accept within 15s.'
    );
  };

  const handleAddMoney = async () => {
    const amount = Number(topUpAmount);
    const res = await fetch('/api/user/wallet/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ amount }),
    });
    const data = (await res.json()) as UserPortalState & { error?: string };
    if (!res.ok) {
      setError(data.error || 'Unable to add money.');
      return;
    }
    setState(data);
    setShowWalletBox(false);
    setNotice(`₹${amount} added to YATRA Wallet.`);
  };

  const handleSendChat = async (type: 'text' | 'voice', textValue: string) => {
    if (!state?.activeRide || !textValue.trim()) return;
    await fetch(`/api/rides/${state.activeRide.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ type, text: textValue.trim(), durationSec: type === 'voice' ? 4 : undefined }),
    });
    setChatText('');
    void fetchUserState();
  };

  const resolveLiveCoordinates = async (): Promise<{
    loc: LatLng;
    accuracyMeters?: number;
    speedKmh?: number;
    heading?: number;
  }> => {
    const fallback: LatLng = lastKnownUserGpsRef.current
      ? {
          lat: lastKnownUserGpsRef.current.lat,
          lng: lastKnownUserGpsRef.current.lng,
          label: lastKnownUserGpsRef.current.label,
        }
      : state?.activeRide?.driverCurrentPos
        ? {
            lat: state.activeRide.driverCurrentPos.lat,
            lng: state.activeRide.driverCurrentPos.lng,
            label: state.activeRide.pickup.label,
          }
        : pickup;

    const live = await detectLiveLocation({ lang, highAccuracyTimeoutMs: 2800 });
    if (live.ok) {
      const liveLoc: LatLng = { lat: live.lat, lng: live.lng, label: live.areaName };
      lastKnownUserGpsRef.current = {
        lat: live.lat,
        lng: live.lng,
        label: live.areaName,
        accuracyMeters: live.accuracyMeters,
      };
      setPickup(liveLoc);
      return {
        loc: liveLoc,
        accuracyMeters: live.accuracyMeters,
        speedKmh: live.speedKmh,
        heading: live.heading,
      };
    }

    return { loc: fallback, accuracyMeters: lastKnownUserGpsRef.current?.accuracyMeters };
  };

  const pushSosLocationUpdate = useCallback(
    async (
      alertId: string,
      coords: {
        lat: number;
        lng: number;
        locationLabel?: string;
        accuracyMeters?: number;
        speedKmh?: number;
        heading?: number;
      }
    ) => {
      try {
        const res = await fetch(`/api/sos/${alertId}/location`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify(coords),
        });
        if (!res.ok) return;
        const data = (await res.json()) as { ok?: boolean; alert?: SosAlert };
        if (data.alert) {
          setState((prev) => (prev ? { ...prev, activeSosAlert: data.alert } : prev));
          setGpsStatusLabel(`Live GPS synced at ${new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`);
        }
      } catch {
        // Keep streaming silently on transient network hiccup
      }
    },
    [token]
  );

  // Continuous real-time GPS watchPosition while SOS is active
  const activeSosId = state?.activeSosAlert?.status === 'OPEN' ? state.activeSosAlert.id : null;
  useEffect(() => {
    if (!activeSosId || typeof navigator === 'undefined' || !navigator.geolocation) {
      return;
    }

    setGpsStatusLabel('Streaming real-time GPS to Admin Console...');
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        if (now - lastSosPushRef.current < 1500) return;
        lastSosPushRef.current = now;
        const nextLat = pos.coords.latitude;
        const nextLng = pos.coords.longitude;
        void pushSosLocationUpdate(activeSosId, {
          lat: nextLat,
          lng: nextLng,
          locationLabel: `Live GPS (${nextLat.toFixed(4)}, ${nextLng.toFixed(4)})`,
          accuracyMeters: pos.coords.accuracy,
          speedKmh: typeof pos.coords.speed === 'number' && pos.coords.speed >= 0 ? pos.coords.speed * 3.6 : undefined,
          heading: typeof pos.coords.heading === 'number' && pos.coords.heading >= 0 ? pos.coords.heading : undefined,
        });
      },
      () => {
        setGpsStatusLabel('GPS watch fallback — tap map or Refresh GPS to update pin');
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [activeSosId, pushSosLocationUpdate]);

  const handleSos = async () => {
    if (sosSending) return;
    setSosSending(true);
    setError(null);
    try {
      const { loc: liveLoc, accuracyMeters, speedKmh, heading } = await resolveLiveCoordinates();
      const res = await fetch('/api/sos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          rideId: state?.activeRide?.id ?? null,
          locationLabel: liveLoc.label,
          lat: liveLoc.lat,
          lng: liveLoc.lng,
          accuracyMeters,
          speedKmh,
          heading,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        alert?: SosAlert;
        notifiedCaptainsCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || 'Failed to send SOS alert.');
        return;
      }
      if (data.alert) {
        setState((prev) => (prev ? { ...prev, activeSosAlert: data.alert } : prev));
        setShowSosLiveMap(true);
      }
      const capCount = data.notifiedCaptainsCount ?? 0;
      const policeLabel = data.alert?.nearestPoliceStation?.name
        ? ` & ${data.alert.nearestPoliceStation.name}`
        : '';
      setNotice(
        `Live SOS active (${liveLoc.lat.toFixed(4)}, ${liveLoc.lng.toFixed(4)}) — live location, name & phone shared with Admin${policeLabel} & ${capCount} nearby Captains!`
      );
    } catch {
      setError('Network error sending SOS.');
    } finally {
      setSosSending(false);
    }
  };

  const handleCopyPoliceSosPacket = async (alert: SosAlert) => {
    const station = alert.nearestPoliceStation;
    const dispatch = alert.policeDispatch;
    const summary = [
      `YATRA SOS EMERGENCY (${alert.id})`,
      `Customer Name: ${dispatch?.sharedCustomerName || alert.personName}`,
      `Customer Mobile: ${dispatch?.sharedCustomerPhone || alert.phone}`,
      `Live Location: ${alert.locationLabel}`,
      `Live GPS: https://www.google.com/maps?q=${alert.lat.toFixed(6)},${alert.lng.toFixed(6)}`,
      station ? `Nearest Police Station: ${station.name} (${station.distanceKm.toFixed(1)} km)` : '',
      station?.address ? `Station Address: ${station.address}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard.writeText(summary);
    } catch {
      // Clipboard fallback
    }
    setNotice(t(lang, 'sosPoliceCopied'));
  };

  const handleRefreshSosGps = async () => {
    if (!state?.activeSosAlert) return;
    const { loc, accuracyMeters, speedKmh, heading } = await resolveLiveCoordinates();
    lastSosPushRef.current = Date.now();
    await pushSosLocationUpdate(state.activeSosAlert.id, {
      lat: loc.lat,
      lng: loc.lng,
      locationLabel: loc.label,
      accuracyMeters,
      speedKmh,
      heading,
    });
  };

  const handleResolveOwnSos = async () => {
    if (!state?.activeSosAlert) return;
    const res = await fetch(`/api/user/sos/${state.activeSosAlert.id}/resolve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const updated = (await res.json()) as UserPortalState;
      setState(updated);
      setNotice('SOS ended — Admin Console, Police Dispatch & Captains notified that you are safe.');
    }
  };

  const handleShareLink = async (ride: RideRecord) => {
    const link = `${window.location.origin}/?track=${ride.shareToken}&ride=${ride.id}`;
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      // Clipboard fallback handled cleanly by notice
    }
    setNotice(`${t(lang, 'shareCopied')} (${ride.id})`);
  };

  const handleDownloadBill = (ride: RideRecord) => {
    const html = `<!doctype html><html><head><meta charset="utf-8"/><title>YATRA Receipt ${ride.id}</title></head><body style="font-family:system-ui,sans-serif;padding:32px;max-width:520px;margin:auto;border:1px solid #e2e8f0;border-radius:12px;">
      <h2 style="color:#0F2A5F;margin:0;">YATRA — Trip Receipt</h2>
      <p style="color:#64748b;font-size:13px;">Howrah · Kolkata · Salt Lake · 24/7 Service</p><hr/>
      <p><strong>Ride ID:</strong> ${ride.id}</p>
      <p><strong>Rider:</strong> ${ride.riderName}</p>
      <p><strong>Captain:</strong> ${ride.driverName || 'YATRA Captain'} (${ride.driverVehiclePlate || 'WB'})</p>
      <p><strong>Pickup:</strong> ${ride.pickup.label}</p>
      <p><strong>Drop:</strong> ${ride.drop.label}</p>
      <p><strong>Distance / Duration:</strong> ${ride.distanceKm} km · ${ride.durationMin} min</p>
      <p><strong>Vehicle:</strong> ${ride.vehicleType.toUpperCase()} ${ride.parcelCategory ? `(${ride.parcelCategory})` : ''}</p>
      <p><strong>Payment:</strong> ${ride.paymentMethod.toUpperCase()}</p>
      <hr/>
      <h3>Total Paid: ₹${ride.fare + ride.tipAmount} (Fare ₹${ride.fare}${ride.tipAmount ? ` + Tip ₹${ride.tipAmount}` : ''})</h3>
      <p style="font-size:12px;color:#64748b;">No Surge Guarantee Applied · Thank you for riding with YATRA.</p>
    </body></html>`;
    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `yatra-bill-${ride.id}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSubmitRating = async () => {
    if (!ratingTarget) return;
    const ratedRide = ratingTarget;
    const stars = ratingStars;
    const tag = feedbackTag;
    await fetch(`/api/user/rides/${ratedRide.id}/rate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ rating: stars, tipAmount, feedbackTag: tag }),
    });
    if (authReady && firebaseUser?.emailVerified) {
      await syncSavedRidesToFirestore([{ ...ratedRide, rating: stars, feedbackTag: tag }]).catch((err) => {
        setError(err instanceof Error ? err.message : 'Cloud sync failed.');
      });
      await syncRideFeedbackToFirestore(ratedRide.id, stars, tag || 'Rated via YATRA').catch(() => {});
    }
    setRatingTarget(null);
    setTipAmount(0);
    setFeedbackTag('Safe Driving');
    setNotice('Rating and tip recorded. Thank you!');
    void fetchUserState();
  };

  useEffect(() => {
    if (!authReady || !firebaseUser?.emailVerified || !state?.user) return;
    const recentRides = [...(state.activeRide ? [state.activeRide] : []), ...(state.history ?? [])];
    void (async () => {
      try {
        await syncUserProfileToFirestore(state.user, vehicleType);
        await syncSavedRidesToFirestore(recentRides);
        const cloudRides = await loadSavedRidesFromFirestore();
        setCloudSyncedCount(cloudRides.length);
      } catch (err) {
        console.error(err);
      }
    })();
  }, [authReady, firebaseUser, state?.user, state?.activeRide, state?.history, vehicleType]);

  const handleSendSupportMessage = async (overrideText?: string) => {
    const text = (overrideText ?? supportText).trim();
    if (!text || sendingSupport) return;
    setSendingSupport(true);
    setError(null);
    try {
      const res = await fetch('/api/user/support/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ text, syncWhatsApp }),
      });
      const data = (await res.json()) as UserPortalState & { error?: string };
      if (!res.ok) {
        setError(data.error || 'Failed to send support message.');
        return;
      }
      setState(data);
      if (!overrideText) setSupportText('');
    } finally {
      setSendingSupport(false);
    }
  };

  const handleSubmitComplaint = async () => {
    if (complaintSubject.trim().length < 3 || submittingComplaint) {
      setError('Please enter a brief complaint summary (at least 3 characters).');
      return;
    }
    setSubmittingComplaint(true);
    setError(null);
    try {
      const res = await fetch('/api/user/complaints', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          category: complaintCategory,
          rideId: complaintRideId || null,
          subject: complaintSubject.trim(),
          description: complaintDesc.trim(),
        }),
      });
      const data = (await res.json()) as UserPortalState & { error?: string };
      if (!res.ok) {
        setError(data.error || 'Failed to submit complaint.');
        return;
      }
      setState(data);
      setComplaintSubject('');
      setComplaintDesc('');
      setComplaintRideId('');
      setNotice(t(lang, 'complaintSubmittedToast'));
    } finally {
      setSubmittingComplaint(false);
    }
  };

  if (loading || !state || !faresSummary) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-10">
        <div className="h-96 animate-pulse rounded-2xl bg-slate-200" />
      </div>
    );
  }

  const activeRide = state.activeRide;
  const activeSosAlert = state.activeSosAlert?.status === 'OPEN' ? state.activeSosAlert : null;

  const mapPickup = activeRide ? activeRide.pickup : pickup;
  const mapDrop = activeRide ? activeRide.drop : drop;

  const hasLocalDriver = state.nearbyDrivers.some(
    (d) => Math.abs(d.lat - mapPickup.lat) < 0.15 && Math.abs(d.lng - mapPickup.lng) < 0.15
  );

  const captainMarkers: MapMarkerItem[] = [
    ...state.nearbyDrivers.map((d) => ({
      id: d.id,
      lat: d.lat,
      lng: d.lng,
      title: d.name,
      subtitle: `${d.vehicleType.toUpperCase()} · Available`,
      kind: (d.isMohila ? 'mohila' : 'driver') as MapMarkerItem['kind'],
      vehicleType: d.vehicleType,
    })),
    ...(hasLocalDriver
      ? []
      : [
          {
            id: 'local-cap-1',
            lat: (activeSosAlert?.lat ?? mapPickup.lat) + 0.006,
            lng: (activeSosAlert?.lng ?? mapPickup.lng) + 0.005,
            title: 'Local YATRA Bike Captain',
            subtitle: 'BIKE · 2 min away',
            kind: 'driver' as const,
            vehicleType: 'bike' as const,
          },
          {
            id: 'local-cap-2',
            lat: (activeSosAlert?.lat ?? mapPickup.lat) - 0.005,
            lng: (activeSosAlert?.lng ?? mapPickup.lng) + 0.007,
            title: 'Local Mohila Toto Captain',
            subtitle: 'TOTO · 3 min away',
            kind: 'mohila' as const,
            vehicleType: 'toto' as const,
          },
        ]),
  ];

  const sosMarkerList: MapMarkerItem[] = activeSosAlert
    ? [
        {
          id: `user-sos-${activeSosAlert.id}`,
          lat: activeSosAlert.lat,
          lng: activeSosAlert.lng,
          title: `${activeSosAlert.personName} (LIVE)`,
          subtitle: `${activeSosAlert.id} · ${activeSosAlert.locationLabel} · Streaming to Admin & Police`,
          kind: 'sos' as const,
          pulsing: true,
        },
        ...(activeSosAlert.nearestPoliceStation
          ? [
              {
                id: `user-police-${activeSosAlert.nearestPoliceStation.id}`,
                lat: activeSosAlert.nearestPoliceStation.lat,
                lng: activeSosAlert.nearestPoliceStation.lng,
                title: activeSosAlert.nearestPoliceStation.name,
                subtitle: `${activeSosAlert.nearestPoliceStation.distanceKm.toFixed(1)} km · ${activeSosAlert.nearestPoliceStation.phone} · ${activeSosAlert.nearestPoliceStation.address}`,
                kind: 'police' as const,
              },
            ]
          : []),
      ]
    : [];

  const mapMarkers: MapMarkerItem[] = [...sosMarkerList, ...captainMarkers];

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      {/* Rider Workspace Sub-Bar: Logo, Wallet, Alerts, Profile */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex items-center gap-3">
          <img
            src="/src/assets/images/yatra_app_icon_1795440863262.jpg"
            alt="YATRA"
            referrerPolicy="no-referrer"
            className="h-10 w-10 rounded-xl object-cover"
          />
          <div>
            <p className="font-display text-sm font-bold text-[#0F2A5F]">
              {t(lang, 'appTitle')} · {t(lang, 'userPortal')}
            </p>
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
              <LocateFixed className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
              <span className="max-w-[230px] truncate font-medium text-slate-700 sm:max-w-sm">
                {detectingGps ? t(lang, 'detectingGps') : pickup.label}
              </span>
              <button
                type="button"
                disabled={detectingGps}
                onClick={() => void handleUseGps()}
                className="font-semibold text-[#0F2A5F] hover:underline disabled:opacity-50"
              >
                · {detectingGps ? t(lang, 'detectingArea') : t(lang, 'autoDetectArea')}
              </button>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={sosSending}
            onClick={() => void handleSos()}
            className={`flex min-h-[40px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold text-white shadow-sm transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 ${
              activeSosAlert
                ? 'bg-red-700 ring-2 ring-red-300'
                : 'bg-red-600 hover:bg-red-700'
            }`}
          >
            <ShieldAlert className="h-4 w-4" />
            <span>
              {sosSending
                ? t(lang, 'sosSendingLabel')
                : activeSosAlert
                ? `${t(lang, 'sosButton')} · LIVE`
                : t(lang, 'sosButton')}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              supportSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }}
            className="flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#0F2A5F]/25 bg-[#0F2A5F]/5 px-3 py-1.5 text-xs font-bold text-[#0F2A5F] hover:bg-[#0F2A5F]/10 whitespace-nowrap shrink-0"
          >
            <Headphones className="h-4 w-4 text-[#0F2A5F]" />
            <span>{t(lang, 'customerSupport247Btn')}</span>
            {(state.complaints ?? []).filter((c) => c.status !== 'RESOLVED').length > 0 && (
              <span className="rounded-md bg-amber-500 px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-slate-950">
                {(state.complaints ?? []).filter((c) => c.status !== 'RESOLVED').length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowWalletBox((v) => !v)}
            className="flex min-h-[40px] items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
          >
            <Wallet className="h-4 w-4 text-[#0F2A5F]" />
            <span className="font-mono tabular-nums">₹{state.user.walletBalance}</span>
            <span className="text-amber-700">+ {t(lang, 'addMoney')}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAlerts((v) => !v)}
            className="relative flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Bell className="h-4 w-4 text-[#0F2A5F]" />
            <span>{state.broadcasts.length}</span>
          </button>

          {authReady && (
            <button
              type="button"
              onClick={() => {
                if (!firebaseUser) {
                  void signInWithGoogle()
                    .then(() => setNotice('Connected to Firebase Cloud Sync!'))
                    .catch(() => setError('Could not connect Firebase Google Sync.'));
                } else {
                  void loadSavedRidesFromFirestore()
                    .then((items) => {
                      setCloudSyncedCount(items.length);
                      setNotice(`Firebase Cloud Sync active (${items.length} trips backed up).`);
                    })
                    .catch((err) => setError(err instanceof Error ? err.message : 'Cloud read error'));
                }
              }}
              className={`flex min-h-[40px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${
                firebaseUser?.emailVerified
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Cloud className="h-4 w-4" />
              <span>
                {firebaseUser?.emailVerified
                  ? `Cloud Sync${cloudSyncedCount !== null ? ` (${cloudSyncedCount})` : ''}`
                  : 'Sync with Google'}
              </span>
            </button>
          )}

          <div className="flex min-h-[40px] items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700">
            <User className="h-4 w-4 text-slate-500" />
            <span>{state.user.name}</span>
          </div>
        </div>
      </div>

      {/* Live-Updating SOS Map Broadcast Panel */}
      {activeSosAlert && (
        <div className="mb-6 overflow-hidden rounded-2xl border-2 border-red-500 bg-red-50 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-red-200 bg-red-600 px-4 py-3 text-white">
            <div className="flex items-center gap-2.5">
              <span className="relative flex h-3 w-3">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75" />
                <span className="relative inline-flex h-3 w-3 rounded-full bg-white" />
              </span>
              <div>
                <p className="font-display text-sm font-extrabold">
                  {t(lang, 'sosLiveMapTitle')} · {activeSosAlert.id}
                </p>
                <p className="text-[11px] text-red-100">
                  {t(lang, 'sosLiveTrackingSubtitle')} ({activeSosAlert.notifiedCaptainsCount ?? 0} Captains alerted)
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleRefreshSosGps()}
                className="flex min-h-[34px] items-center gap-1.5 rounded-lg bg-white/15 px-3 text-xs font-bold text-white hover:bg-white/25 whitespace-nowrap"
              >
                <LocateFixed className="h-3.5 w-3.5" />
                <span>{t(lang, 'sosRefreshGps')}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowSosLiveMap((v) => !v)}
                className="min-h-[34px] rounded-lg bg-white/15 px-3 text-xs font-semibold text-white hover:bg-white/25 whitespace-nowrap"
              >
                {showSosLiveMap ? 'Hide SOS Map' : 'Show SOS Map'}
              </button>
              <button
                type="button"
                onClick={() => void handleResolveOwnSos()}
                className="min-h-[34px] rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700 whitespace-nowrap"
              >
                {t(lang, 'sosMarkSafe')}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 bg-red-50 px-4 py-2 text-xs text-red-900">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1 font-bold text-red-700">
                <Radio className="h-3.5 w-3.5" />
                <span>{t(lang, 'sosLiveSyncBadge')}</span>
              </span>
              <span className="font-mono font-semibold tabular-nums">
                {activeSosAlert.lat.toFixed(5)}, {activeSosAlert.lng.toFixed(5)}
              </span>
              {activeSosAlert.accuracyMeters !== undefined && (
                <span className="font-mono text-[11px] text-red-700">
                  ±{activeSosAlert.accuracyMeters}m
                </span>
              )}
              <span className="text-red-800">{gpsStatusLabel}</span>
            </div>
            <span className="text-[11px] font-medium text-red-700">
              {t(lang, 'sosPinLocationHint')}
            </span>
          </div>

          {activeSosAlert.nearestPoliceStation && (
            <div className="mx-3 mb-3 rounded-xl border border-[#0F2A5F]/25 bg-white p-3.5 text-xs text-slate-900 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-md bg-[#0F2A5F] px-2 py-0.5 text-[10px] font-bold text-amber-300">
                      <ShieldCheck className="h-3 w-3" />
                      <span>{t(lang, 'sosPoliceConnectedTitle')}</span>
                    </span>
                    <span className="rounded-md bg-emerald-100 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-800">
                      {activeSosAlert.policeDispatch?.status || 'CONNECTED'} ·{' '}
                      {activeSosAlert.policeDispatch?.pingCount ?? 1} sync
                    </span>
                  </div>
                  <p className="mt-1.5 font-display text-sm font-bold text-[#0F2A5F]">
                    {activeSosAlert.nearestPoliceStation.name}
                  </p>
                  <p className="text-[11px] text-slate-600">
                    {activeSosAlert.nearestPoliceStation.address} ·{' '}
                    <strong className="text-slate-900">
                      {activeSosAlert.nearestPoliceStation.distanceKm.toFixed(1)} km {t(lang, 'sosDistanceAway')}
                    </strong>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <a
                    href={`tel:${activeSosAlert.nearestPoliceStation.emergencyDial || '112'}`}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-red-600 px-3 text-[11px] font-bold text-white hover:bg-red-700"
                  >
                    <PhoneCall className="h-3.5 w-3.5" />
                    <span>{t(lang, 'sosCall112')}</span>
                  </a>
                  {activeSosAlert.nearestPoliceStation.phone &&
                    activeSosAlert.nearestPoliceStation.phone !== '112' && (
                      <a
                        href={`tel:${activeSosAlert.nearestPoliceStation.phone}`}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#0F2A5F] px-3 text-[11px] font-bold text-white hover:bg-[#16387A]"
                      >
                        <PhoneCall className="h-3.5 w-3.5" />
                        <span>
                          {t(lang, 'sosCallStation')} ({activeSosAlert.nearestPoliceStation.phone})
                        </span>
                      </a>
                    )}
                  {activeSosAlert.nearestPoliceStation.googleMapsUri &&
                    /^https:\/\//i.test(activeSosAlert.nearestPoliceStation.googleMapsUri) && (
                      <a
                        href={activeSosAlert.nearestPoliceStation.googleMapsUri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>Maps</span>
                      </a>
                    )}
                  <button
                    type="button"
                    onClick={() => void handleCopyPoliceSosPacket(activeSosAlert)}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#0F2A5F]/30 bg-[#0F2A5F]/5 px-2.5 text-[11px] font-bold text-[#0F2A5F] hover:bg-[#0F2A5F]/10"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    <span>{t(lang, 'sosCopyPolicePacket')}</span>
                  </button>
                </div>
              </div>

              {activeSosAlert.policeDispatch && (
                <div className="mt-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px]">
                  <p className="font-bold text-[#0F2A5F]">{t(lang, 'sosPoliceSharedFields')}</p>
                  <div className="mt-1 grid grid-cols-1 gap-1 sm:grid-cols-3">
                    <div>
                      <span className="text-slate-500">Name: </span>
                      <strong className="text-slate-900">
                        {activeSosAlert.policeDispatch.sharedCustomerName}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500">Mobile: </span>
                      <strong className="font-mono text-slate-900">
                        {activeSosAlert.policeDispatch.sharedCustomerPhone}
                      </strong>
                    </div>
                    <div className="truncate">
                      <span className="text-slate-500">Live GPS: </span>
                      <strong className="font-mono text-slate-900">
                        {activeSosAlert.policeDispatch.sharedLat.toFixed(5)},{' '}
                        {activeSosAlert.policeDispatch.sharedLng.toFixed(5)}
                      </strong>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {showSosLiveMap && (
            <div className="p-3 pt-0">
              <YatraMap
                center={{ lat: activeSosAlert.lat, lng: activeSosAlert.lng }}
                zoom={15}
                forceCenter
                trailPoints={activeSosAlert.locationHistory}
                markers={mapMarkers}
                onMapClick={(lat, lng) => {
                  lastSosPushRef.current = Date.now();
                  void pushSosLocationUpdate(activeSosAlert.id, {
                    lat,
                    lng,
                    locationLabel: `Updated SOS Pin (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
                  });
                }}
                heightClass="h-[260px] sm:h-[320px]"
              />
            </div>
          )}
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

      {/* Wallet Top-up Drawer */}
      {showWalletBox && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
          <div>
            <p className="text-sm font-bold text-slate-900">
              {t(lang, 'walletBalance')}: <span className="font-mono tabular-nums">₹{state.user.walletBalance}</span>
            </p>
            <p className="text-xs text-slate-600">Instant UPI / Card top-up with zero convenience fee</p>
          </div>
          <div className="flex items-center gap-2">
            {[100, 250, 500].map((amt) => (
              <button
                key={amt}
                type="button"
                onClick={() => setTopUpAmount(String(amt))}
                className={`min-h-[40px] rounded-lg border px-3 text-xs font-semibold tabular-nums ${
                  topUpAmount === String(amt)
                    ? 'border-[#0F2A5F] bg-[#0F2A5F] text-white'
                    : 'border-slate-300 bg-white text-slate-800'
                }`}
              >
                +₹{amt}
              </button>
            ))}
            <input
              type="number"
              value={topUpAmount}
              onChange={(e) => setTopUpAmount(e.target.value)}
              className="h-10 w-24 rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-sm"
            />
            <button
              type="button"
              onClick={() => void handleAddMoney()}
              className="h-10 rounded-lg bg-amber-500 px-4 text-xs font-bold text-slate-950 hover:bg-amber-400 whitespace-nowrap shrink-0"
            >
              {t(lang, 'addMoney')}
            </button>
          </div>
        </div>
      )}

      {/* Broadcast Bell Popover */}
      {showAlerts && (
        <div className="mb-6 rounded-xl border border-slate-200 bg-white p-4">
          <h3 className="text-xs font-bold text-slate-900">{t(lang, 'notifications')}</h3>
          <div className="mt-2 divide-y divide-slate-100">
            {state.broadcasts.map((b) => (
              <div key={b.id} className="py-2 text-xs">
                <p className="font-semibold text-[#0F2A5F]">{b.title}</p>
                <p className="mt-0.5 text-slate-600">{b.body}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main 2-Column Booking + Live Map Grid */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-5">
          {!activeRide ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-xl font-bold text-slate-900">
                  {t(lang, 'whereToGo')}
                </h2>
                <span className="text-xs font-semibold text-emerald-700">{t(lang, 'noSurge')}</span>
              </div>

              {/* All-India State & City Hub Selector */}
              <div className="mt-3 grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                    {lang === 'hi' ? 'राज्य / केंद्र शासित प्रदेश चुनें' : 'Select State / UT (All India)'}
                  </label>
                  <select
                    value={selectedState}
                    onChange={(e) => {
                      userManuallyPickedPickupRef.current = true;
                      userManuallyPickedDropRef.current = true;
                      const nextState = e.target.value;
                      setSelectedState(nextState);
                      const hubs = INDIA_LOCATIONS.filter((l) => l.state === nextState);
                      if (hubs[0]) {
                        setPickup({ lat: hubs[0].lat, lng: hubs[0].lng, label: hubs[0].label });
                        const second = hubs[1] ?? {
                          lat: hubs[0].lat + 0.018,
                          lng: hubs[0].lng + 0.021,
                          label: `${hubs[0].city} Central Hub`,
                        };
                        setDrop({ lat: second.lat, lng: second.lng, label: second.label });
                        setRouteMetrics(null);
                        void syncUserLocationToServer(hubs[0].lat, hubs[0].lng, hubs[0].label);
                      }
                    }}
                    className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 outline-none focus:border-[#0F2A5F]"
                  >
                    {ALL_INDIA_STATES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                    {lang === 'hi' ? 'शहर / प्रमुख स्थान' : 'City / Hub Quick Jump'}
                  </label>
                  <select
                    value={pickup.label}
                    onChange={(e) => {
                      const found = INDIA_LOCATIONS.find((l) => l.label === e.target.value);
                      if (found) {
                        userManuallyPickedPickupRef.current = true;
                        setPickup({ lat: found.lat, lng: found.lng, label: found.label });
                        setRouteMetrics(null);
                        void syncUserLocationToServer(found.lat, found.lng, found.label);
                      }
                    }}
                    className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 outline-none focus:border-[#0F2A5F]"
                  >
                    {!INDIA_LOCATIONS.some(
                      (loc) => loc.state === selectedState && loc.label === pickup.label
                    ) && (
                      <option value={pickup.label}>{pickup.label}</option>
                    )}
                    {INDIA_LOCATIONS.filter((l) => l.state === selectedState).map((loc) => (
                      <option key={loc.label} value={loc.label}>
                        {loc.city} — {loc.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Saved Home / Office Shortcuts */}
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    userManuallyPickedDropRef.current = true;
                    setDrop(state.user.homeLocation);
                  }}
                  className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  <Home className="h-3.5 w-3.5 text-[#0F2A5F]" />
                  <span className="max-w-[160px] truncate">
                    {state.user.homeLocation?.label
                      ? `${lang === 'hi' ? 'घर' : 'Home'} · ${state.user.homeLocation.label}`
                      : t(lang, 'savedHome')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    userManuallyPickedDropRef.current = true;
                    setDrop(state.user.officeLocation);
                  }}
                  className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  <Briefcase className="h-3.5 w-3.5 text-[#0F2A5F]" />
                  <span className="max-w-[160px] truncate">
                    {state.user.officeLocation?.label
                      ? `${lang === 'hi' ? 'ऑफिस' : 'Office'} · ${state.user.officeLocation.label}`
                      : t(lang, 'savedOffice')}
                  </span>
                </button>
              </div>

              {/* Pickup & Drop Inputs */}
              <div className="mt-4 space-y-3">
                <PlaceSearchInput
                  label={t(lang, 'pickupLabel')}
                  value={pickup}
                  onChange={(nextLoc) => {
                    userManuallyPickedPickupRef.current = true;
                    setPickup(nextLoc);
                    syncStateFromCoords(nextLoc.lat, nextLoc.lng);
                    setRouteMetrics(null);
                    void syncUserLocationToServer(nextLoc.lat, nextLoc.lng, nextLoc.label);
                  }}
                />
                <div className="flex flex-wrap gap-2 text-xs">
                  <button
                    type="button"
                    disabled={detectingGps}
                    onClick={() => void handleUseGps()}
                    className="flex items-center gap-1 font-medium text-[#0F2A5F] hover:underline disabled:opacity-50"
                  >
                    <LocateFixed className="h-3.5 w-3.5" />
                    <span>{detectingGps ? t(lang, 'detectingGps') : t(lang, 'useLiveGps')}</span>
                  </button>
                  <span className="text-slate-300">·</span>
                  <button
                    type="button"
                    onClick={() => setPinTarget(pinTarget === 'pickup' ? null : 'pickup')}
                    className={`font-medium hover:underline ${pinTarget === 'pickup' ? 'text-amber-700' : 'text-slate-600'}`}
                  >
                    {pinTarget === 'pickup' ? 'Tap on map now...' : 'Pin Pickup on Map'}
                  </button>
                </div>

                <PlaceSearchInput
                  label={t(lang, 'dropLabel')}
                  value={drop}
                  onChange={(nextLoc) => {
                    userManuallyPickedDropRef.current = true;
                    setDrop(nextLoc);
                    setRouteMetrics(null);
                  }}
                />
                <div className="flex flex-wrap gap-3 text-xs">
                  <button
                    type="button"
                    onClick={() => setPinTarget(pinTarget === 'drop' ? null : 'drop')}
                    className={`font-medium hover:underline ${pinTarget === 'drop' ? 'text-amber-700' : 'text-slate-600'}`}
                  >
                    {pinTarget === 'drop' ? 'Tap on map now...' : 'Pin Drop on Map'}
                  </button>
                  <span className="text-slate-300">·</span>
                  <button
                    type="button"
                    onClick={() => void handleSavePlace('home', drop)}
                    className="font-medium text-slate-600 hover:text-[#0F2A5F] hover:underline"
                  >
                    {t(lang, 'saveAsHome')}
                  </button>
                  <span className="text-slate-300">·</span>
                  <button
                    type="button"
                    onClick={() => void handleSavePlace('office', drop)}
                    className="font-medium text-slate-600 hover:text-[#0F2A5F] hover:underline"
                  >
                    {t(lang, 'saveAsOffice')}
                  </button>
                </div>
              </div>

              {/* Vehicle Cards with Upfront Fares */}
              <div className="mt-5 grid grid-cols-2 gap-2.5">
                {(
                  [
                    { id: 'bike', icon: Bike, label: t(lang, 'bike'), meta: `${durationMin} min` },
                    { id: 'toto', icon: Car, label: t(lang, 'toto'), meta: 'Eco E-Rickshaw' },
                    { id: 'car', icon: Car, label: t(lang, 'car'), meta: 'AC Mini / Sedan' },
                    { id: 'parcel', icon: Package, label: t(lang, 'parcel'), meta: '30 min Express' },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const price = faresSummary[item.id].fare;
                  const selected = vehicleType === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setVehicleType(item.id)}
                      className={`flex min-h-[76px] flex-col justify-between rounded-xl border p-3 text-left transition-colors ${
                        selected
                          ? 'border-[#0F2A5F] bg-[#0F2A5F]/5'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                          <Icon className="h-4 w-4 text-[#0F2A5F]" />
                          {item.label}
                        </span>
                        <span className="font-mono text-sm font-bold tabular-nums text-[#0F2A5F]">
                          ₹{price}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-500">{item.meta}</span>
                    </button>
                  );
                })}
              </div>

              {/* Parcel Category Selection */}
              {vehicleType === 'parcel' && (
                <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3.5">
                  <p className="text-xs font-semibold text-amber-950">{t(lang, 'parcelExpress')}</p>
                  <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {(['Documents', 'Tiffin', 'Medicine', 'Gift'] as ParcelCategory[]).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setParcelCategory(cat)}
                        className={`min-h-[38px] rounded-lg border px-2 text-xs font-semibold ${
                          parcelCategory === cat
                            ? 'border-[#0F2A5F] bg-[#0F2A5F] text-white'
                            : 'border-amber-300 bg-white text-slate-800'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Fare Details Summary */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-y border-slate-100 py-3 text-xs text-slate-600">
                <span className="font-medium text-slate-800">{t(lang, 'fareDetails')}</span>
                <span className="font-mono tabular-nums">
                  {distanceKm} km · {durationMin} min · {paymentMethod.toUpperCase()}
                </span>
              </div>

              {/* Mohila Safety & Schedule Toggles */}
              <div className="mt-4 space-y-3">
                <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-3 hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={mohilaSafety}
                    onChange={(e) => setMohilaSafety(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#0F2A5F]"
                  />
                  <div>
                    <p className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                      <ShieldCheck className="h-4 w-4 text-rose-600" />
                      <span>{t(lang, 'mohilaSafety')}</span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500">{t(lang, 'mohilaSafetyDesc')}</p>
                  </div>
                </label>

                <div className="rounded-xl border border-slate-200 p-3">
                  <label className="flex cursor-pointer items-center justify-between text-xs font-bold text-slate-900">
                    <span className="flex items-center gap-1.5">
                      <CalendarClock className="h-4 w-4 text-[#0F2A5F]" />
                      <span>{t(lang, 'scheduleTomorrow')}</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={isScheduled}
                      onChange={(e) => setIsScheduled(e.target.checked)}
                      className="h-4 w-4 accent-[#0F2A5F]"
                    />
                  </label>
                  {isScheduled && (
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <input
                        type="date"
                        value={scheduleDate}
                        onChange={(e) => setScheduleDate(e.target.value)}
                        className="h-10 rounded-lg border border-slate-200 px-2.5 text-xs"
                      />
                      <input
                        type="time"
                        value={scheduleTime}
                        onChange={(e) => setScheduleTime(e.target.value)}
                        className="h-10 rounded-lg border border-slate-200 px-2.5 text-xs"
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* Payment Method */}
              <div className="mt-4">
                <p className="mb-1.5 text-xs font-semibold text-slate-700">{t(lang, 'paymentMethod')}</p>
                <div className="grid grid-cols-3 gap-2">
                  {(['upi', 'cash', 'wallet'] as PaymentMethod[]).map((pm) => (
                    <button
                      key={pm}
                      type="button"
                      onClick={() => setPaymentMethod(pm)}
                      className={`min-h-[40px] rounded-lg border text-xs font-semibold ${
                        paymentMethod === pm
                          ? 'border-[#0F2A5F] bg-[#0F2A5F] text-white'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      {t(lang, pm)}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleBookRide()}
                className="mt-5 h-12 w-full rounded-xl bg-amber-500 px-4 font-display text-sm font-bold text-slate-950 transition-colors hover:bg-amber-400"
              >
                {isScheduled
                  ? t(lang, 'scheduleBook')
                  : vehicleType === 'parcel'
                  ? `${t(lang, 'bookParcel')} · ₹${faresSummary[vehicleType].fare}`
                  : `${t(lang, 'bookNow')} · ₹${faresSummary[vehicleType].fare}`}
              </button>
            </div>
          ) : (
            /* Active Live Ride View */
            <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold text-amber-700">
                    {activeRide.status === 'PENDING_DRIVER'
                      ? 'Matching Nearby Captain (15s)...'
                      : activeRide.status === 'IN_PROGRESS'
                      ? t(lang, 'rideInProgress')
                      : t(lang, 'driverTracking')}
                  </p>
                  <h2 className="mt-0.5 font-display text-lg font-bold text-slate-900">
                    {activeRide.id} · ₹{activeRide.fare} ({activeRide.paymentMethod.toUpperCase()})
                  </h2>
                </div>
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-center">
                  <p className="text-[10px] font-medium text-slate-600">{t(lang, 'startOtp')}</p>
                  <p className="font-mono text-lg font-bold tabular-nums text-[#0F2A5F]">
                    {activeRide.startOtp}
                  </p>
                </div>
              </div>

              {activeRide.driverName && (
                <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="flex items-center gap-3">
                    <img
                      src={activeRide.driverPhoto || '/src/assets/images/driver_avatar_captain_1795440863133.jpg'}
                      alt={activeRide.driverName}
                      referrerPolicy="no-referrer"
                      className="h-12 w-12 rounded-full object-cover"
                    />
                    <div>
                      <p className="text-sm font-bold text-slate-900">
                        {activeRide.driverName}{' '}
                        {activeRide.isMohilaDriver && (
                          <span className="text-xs font-semibold text-rose-600">· Mohila Captain</span>
                        )}
                      </p>
                      <p className="font-mono text-xs text-slate-600">
                        {activeRide.driverVehiclePlate} · ★ {activeRide.driverRating}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              <div className="mt-4 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleShareLink(activeRide)}
                  className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <Share2 className="h-4 w-4 text-[#0F2A5F]" />
                  <span>{t(lang, 'shareRide')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSos()}
                  className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-red-600 px-3 text-xs font-bold text-white hover:bg-red-700"
                >
                  <ShieldAlert className="h-4 w-4" />
                  <span>{t(lang, 'sosButton')}</span>
                </button>
              </div>

              {/* In-App Chat + Voice Note (No Call) */}
              <div className="mt-4 rounded-xl border border-slate-200 p-3">
                <p className="text-xs font-semibold text-slate-700">{t(lang, 'chatNoCall')}</p>
                <div className="mt-2 max-h-40 space-y-2 overflow-y-auto pr-1">
                  {activeRide.chat.map((m) => (
                    <div
                      key={m.id}
                      className={`rounded-lg px-3 py-2 text-xs ${
                        m.senderRole === 'user'
                          ? 'ml-6 bg-[#0F2A5F] text-white'
                          : 'mr-6 bg-slate-100 text-slate-800'
                      }`}
                    >
                      <span className="font-semibold">{m.senderName}: </span>
                      {m.type === 'voice' ? `🎙 Voice Note (${m.durationSec || 4}s) — "${m.text}"` : m.text}
                    </div>
                  ))}
                </div>

                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleSendChat('text', t(lang, 'quickWhere'))}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    {t(lang, 'quickWhere')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSendChat('text', t(lang, 'quickArrived'))}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    {t(lang, 'quickArrived')}
                  </button>
                </div>

                <div className="mt-2 flex gap-2">
                  <input
                    type="text"
                    value={chatText}
                    onChange={(e) => setChatText(e.target.value)}
                    placeholder="Type message..."
                    className="h-10 flex-1 rounded-lg border border-slate-200 px-3 text-xs outline-none focus:border-[#0F2A5F]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      void handleSendChat(
                        'voice',
                        lang === 'hi' ? 'मैं पिकअप पॉइंट पर इंतज़ार कर रहा हूँ' : 'Waiting near the main gate'
                      )
                    }
                    className="flex h-10 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Mic className="h-3.5 w-3.5 text-amber-600" />
                    <span>{t(lang, 'sendVoiceNote')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSendChat('text', chatText)}
                    className="flex h-10 items-center justify-center rounded-lg bg-[#0F2A5F] px-3 text-white hover:bg-[#16387A]"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {activeRide.status === 'PENDING_DRIVER' && (
                <button
                  type="button"
                  onClick={async () => {
                    await fetch(`/api/user/rides/${activeRide.id}/cancel`, {
                      method: 'POST',
                      headers: { Authorization: `Bearer ${token}` },
                    });
                    void fetchUserState();
                  }}
                  className="mt-4 h-10 w-full rounded-lg border border-red-200 text-xs font-semibold text-red-700 hover:bg-red-50"
                >
                  {t(lang, 'cancelRide')}
                </button>
              )}
            </div>
          )}

          {/* Post-Ride Rating & Tip Modal / Card */}
          {ratingTarget && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5">
              <h3 className="font-display text-sm font-bold text-slate-900">
                {t(lang, 'rateAndTip')} · {ratingTarget.id}
              </h3>
              <div className="mt-3 flex items-center gap-2">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setRatingStars(star)}
                    className={`rounded-lg p-2 ${ratingStars >= star ? 'text-amber-500' : 'text-slate-300'}`}
                  >
                    <Star className="h-5 w-5 fill-current" />
                  </button>
                ))}
              </div>
              <div className="mt-3">
                <p className="mb-1.5 text-[11px] font-semibold text-slate-600">{t(lang, 'feedbackTagPrompt')}</p>
                <div className="flex flex-wrap gap-1.5">
                  {['Safe Driving', 'On-Time Pickup', 'Polite Captain', 'Clean Vehicle', 'Route Delay'].map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setFeedbackTag(tag)}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        feedbackTag === tag
                          ? 'border-[#0F2A5F] bg-[#0F2A5F] text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              </div>
              <div className="mt-3 flex gap-2">
                {[0, 10, 20, 50].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setTipAmount(amt)}
                    className={`min-h-[38px] rounded-lg border px-3 text-xs font-semibold tabular-nums ${
                      tipAmount === amt
                        ? 'border-[#0F2A5F] bg-[#0F2A5F] text-white'
                        : 'border-slate-300 bg-white text-slate-800'
                    }`}
                  >
                    {amt === 0 ? 'No Tip' : `+₹${amt}`}
                  </button>
                ))}
              </div>
              <div className="mt-4 flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleSubmitRating()}
                  className="h-10 flex-1 rounded-lg bg-[#0F2A5F] text-xs font-bold text-white"
                >
                  {t(lang, 'submitRating')}
                </button>
                <button
                  type="button"
                  onClick={() => setRatingTarget(null)}
                  className="h-10 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold"
                >
                  Close
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Live Interactive Map */}
        <div className="space-y-4 lg:col-span-7">
          <YatraMap
            center={
              activeSosAlert
                ? { lat: activeSosAlert.lat, lng: activeSosAlert.lng }
                : { lat: mapPickup.lat, lng: mapPickup.lng }
            }
            zoom={activeSosAlert ? 15 : 12}
            forceCenter={Boolean(activeSosAlert)}
            pickup={mapPickup}
            drop={mapDrop}
            driverPos={
              activeRide?.driverCurrentPos
                ? {
                    lat: activeRide.driverCurrentPos.lat,
                    lng: activeRide.driverCurrentPos.lng,
                    label: activeRide.driverName || 'Captain',
                    isMohila: activeRide.isMohilaDriver,
                  }
                : null
            }
            trailPoints={activeSosAlert?.locationHistory}
            markers={mapMarkers}
            onMapClick={handleMapClick}
            onRouteComputed={setRouteMetrics}
          />

          {/* 12 Rides History + Book Again + Bill Download + Rate/Tip */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">
                {t(lang, 'rideHistory')}
              </h3>
              <span className="text-xs text-slate-500">
                {state.history.length} trips
              </span>
            </div>

            <div className="mt-3 divide-y divide-slate-100">
              {state.history.slice(0, 12).map((ride) => (
                <div
                  key={ride.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-slate-900">
                      {ride.pickup.label} → {ride.drop.label}
                    </p>
                    <p className="mt-0.5 text-slate-500 tabular-nums">
                      {ride.id} · {ride.vehicleType.toUpperCase()} · {ride.distanceKm} km · ₹{ride.fare} (
                      {ride.paymentMethod.toUpperCase()})
                      {ride.tipAmount > 0 ? ` + ₹${ride.tipAmount} Tip` : ''} ·{' '}
                      {ride.driverName ? `Captain ${ride.driverName} · ` : ''}
                      {new Date(ride.createdAt).toLocaleDateString()} · {ride.status}
                      {ride.parcelProofPhoto ? ` · ${ride.parcelProofPhoto}` : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {ride.status === 'COMPLETED' && (
                      <>
                        <button
                          type="button"
                          onClick={() => setRatingTarget(ride)}
                          className="flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Star className="h-3.5 w-3.5 text-amber-500" />
                          <span>{ride.rating ? `${ride.rating}★` : 'Rate'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadBill(ride)}
                          className="flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Download className="h-3.5 w-3.5 text-[#0F2A5F]" />
                          <span>{t(lang, 'downloadBill')}</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setPickup(ride.pickup);
                        setDrop(ride.drop);
                        setVehicleType(ride.vehicleType);
                        setNotice(`Route loaded from ${ride.id}. Click Book to confirm!`);
                      }}
                      className="flex min-h-[36px] items-center gap-1 rounded-lg bg-[#0F2A5F] px-3 font-semibold text-white hover:bg-[#16387A]"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{t(lang, 'bookAgain')}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 24/7 Customer Support & Complaint Center */}
          <div ref={supportSectionRef} className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Headphones className="h-4 w-4 text-[#0F2A5F]" />
                  <h3 className="font-display text-base font-bold text-slate-900">
                    {t(lang, 'customerSupportTitle')}
                  </h3>
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-800">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-600 animate-pulse" />
                    <span>{t(lang, 'supportLiveBadge')}</span>
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500">{t(lang, 'customerSupportSubtitle')}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {state.whatsappBusinessNumber && (
                  <a
                    href={`https://wa.me/${state.whatsappBusinessNumber.replace(/\D/g, '')}?text=${encodeURIComponent(
                      `Namaste YATRA 24/7 Care! Rider: ${state.user.name} (${state.user.id}). Need 24/7 support.`
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#25D366] px-3 text-xs font-bold text-slate-950 shadow-sm hover:bg-[#1fb858]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>{t(lang, 'whatsappOpenChatBtn')}</span>
                  </a>
                )}
                <div className="flex items-center gap-1.5 rounded-lg bg-slate-100 p-1 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setSupportTab('chat')}
                    className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 transition-colors ${
                      supportTab === 'chat' ? 'bg-white text-[#0F2A5F] shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    <span>{t(lang, 'supportTabLiveChat')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSupportTab('complaint')}
                    className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 transition-colors ${
                      supportTab === 'complaint' ? 'bg-white text-[#0F2A5F] shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    <AlertCircle className="h-3.5 w-3.5" />
                    <span>
                      {t(lang, 'supportTabComplaints')} ({(state.complaints ?? []).length})
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {supportTab === 'chat' ? (
              <div className="mt-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      'Fare / Billing Issue',
                      'Driver Route Help',
                      'Lost Item in Vehicle',
                      'Urgent Safety Support',
                    ].map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => setSupportText(chip)}
                        className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-900">
                    <input
                      type="checkbox"
                      checked={syncWhatsApp}
                      onChange={(e) => setSyncWhatsApp(e.target.checked)}
                      className="h-3.5 w-3.5 accent-emerald-600"
                    />
                    <span>{t(lang, 'whatsappSyncToggleLabel')}</span>
                  </label>
                </div>

                <div className="max-h-52 space-y-2 overflow-y-auto rounded-xl border border-slate-100 bg-slate-50 p-3">
                  {(state.supportChat ?? []).map((msg) => (
                    <div
                      key={msg.id}
                      className={`rounded-lg px-3 py-2 text-xs ${
                        msg.senderRole === 'user'
                          ? 'ml-8 bg-[#0F2A5F] text-white'
                          : 'mr-8 border border-slate-200 bg-white text-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px] opacity-85">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold">{msg.senderName}</span>
                          {msg.channel === 'whatsapp' && (
                            <span
                              className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                                msg.senderRole === 'user'
                                  ? 'bg-[#25D366] text-slate-950'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              WHATSAPP
                            </span>
                          )}
                        </div>
                        <span>
                          {new Date(msg.timestamp).toLocaleTimeString('en-IN', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <p className="mt-0.5">{msg.text}</p>
                    </div>
                  ))}
                </div>

                <div className="mt-3 flex gap-2">
                  <input
                    value={supportText}
                    onChange={(e) => setSupportText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleSendSupportMessage();
                    }}
                    placeholder={t(lang, 'supportPlaceholder')}
                    className="h-10 flex-1 rounded-lg border border-slate-200 px-3 text-xs"
                  />
                  <button
                    type="button"
                    disabled={sendingSupport || !supportText.trim()}
                    onClick={() => void handleSendSupportMessage()}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#0F2A5F] px-4 text-xs font-bold text-white hover:bg-[#16387A] disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>Send</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-5">
                <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-semibold text-slate-700">
                      {t(lang, 'complaintCategoryLabel')}
                    </label>
                    <select
                      value={complaintCategory}
                      onChange={(e) => setComplaintCategory(e.target.value as ComplaintCategory)}
                      className="h-10 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium"
                    >
                      <option value="SAFETY">Safety / Emergency Concern</option>
                      <option value="FARE_BILLING">Fare & Billing Issue</option>
                      <option value="DRIVER_BEHAVIOUR">Captain Behaviour / Route</option>
                      <option value="LOST_ITEM">Lost Item</option>
                      <option value="APP_PAYMENT">UPI / Wallet Payment</option>
                      <option value="OTHER">Other Issue</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block font-semibold text-slate-700">
                      {t(lang, 'complaintRideOptional')}
                    </label>
                    <select
                      value={complaintRideId}
                      onChange={(e) => setComplaintRideId(e.target.value)}
                      className="h-10 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium"
                    >
                      <option value="">General Account / No Specific Ride</option>
                      {activeRide && (
                        <option value={activeRide.id}>
                          Active: {activeRide.id} ({activeRide.pickup.label} → {activeRide.drop.label})
                        </option>
                      )}
                      {state.history.slice(0, 12).map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.id} · {r.pickup.label} → {r.drop.label} (₹{r.fare})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="mb-1 block font-semibold text-slate-700">
                      {t(lang, 'complaintSubjectLabel')}
                    </label>
                    <input
                      value={complaintSubject}
                      onChange={(e) => setComplaintSubject(e.target.value)}
                      placeholder={t(lang, 'complaintSubjectPlaceholder')}
                      className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="mb-1 block font-semibold text-slate-700">
                      {t(lang, 'complaintDescLabel')}
                    </label>
                    <textarea
                      rows={2}
                      value={complaintDesc}
                      onChange={(e) => setComplaintDesc(e.target.value)}
                      placeholder={t(lang, 'complaintDescPlaceholder')}
                      className="w-full rounded-lg border border-slate-200 bg-white p-2.5 text-xs"
                    />
                  </div>

                  <div className="sm:col-span-2 flex justify-end">
                    <button
                      type="button"
                      disabled={submittingComplaint}
                      onClick={() => void handleSubmitComplaint()}
                      className="min-h-[38px] rounded-lg bg-[#0F2A5F] px-4 text-xs font-bold text-white hover:bg-[#16387A] disabled:opacity-50"
                    >
                      {t(lang, 'submitComplaintBtn')}
                    </button>
                  </div>
                </div>

                <div>
                  <h4 className="mb-2 font-display text-xs font-bold uppercase tracking-wide text-slate-600">
                    {t(lang, 'myComplaintsTitle')} ({(state.complaints ?? []).length})
                  </h4>
                  {(state.complaints ?? []).length === 0 ? (
                    <p className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-3 text-xs text-slate-500">
                      {t(lang, 'noComplaintsYet')}
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                      {(state.complaints ?? []).map((c) => (
                        <div key={c.id} className="p-3 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-bold text-[#0F2A5F]">{c.id}</span>
                              {c.category && (
                                <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                                  {c.category.replace('_', ' ')}
                                </span>
                              )}
                              {c.rideId && (
                                <span className="font-mono text-[10px] text-slate-500">
                                  Ride {c.rideId}
                                </span>
                              )}
                            </div>
                            <span
                              className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold ${
                                c.status === 'RESOLVED'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : c.status === 'IN_REVIEW'
                                    ? 'bg-blue-100 text-blue-800'
                                    : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {c.status}
                            </span>
                          </div>
                          <p className="mt-1 font-semibold text-slate-900">{c.subject}</p>
                          {c.description && <p className="mt-0.5 text-slate-600">{c.description}</p>}
                          {c.adminReply && (
                            <div className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-950">
                              <span className="font-bold">{t(lang, 'adminReplyLabel')}: </span>
                              {c.adminReply}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
