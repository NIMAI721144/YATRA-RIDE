import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCheck,
  Copy,
  Crosshair,
  Download,
  FileCheck2,
  Headphones,
  History,
  MapPin,
  Megaphone,
  MessageSquare,
  Pencil,
  Phone,
  Radio,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Star,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  Wallet,
  X,
} from 'lucide-react';
import { t } from '../i18n';
import type {
  AdminDriverLookupResult,
  AdminNotification,
  AdminNotificationCategory,
  AdminPortalState,
  AppLang,
  DriverProfile,
  KycStatus,
  SosAlert,
  VehicleType,
} from '../types';
import { syncFareTemplateToFirestore } from '../utils/firestoreSync';
import { openAuthenticatedStream } from '../utils/openAuthenticatedStream';
import { useFirebase } from './FirebaseContext';
import { RatingsFeedbackPanel } from './RatingsFeedbackPanel';
import { YatraMap, type MapMarkerItem } from './YatraMap';

interface AdminPortalProps {
  lang: AppLang;
  token: string;
  refreshTick: number;
  onSessionExpired?: () => void;
}

type AdminTab = 'overview' | 'ratings' | 'kyc' | 'daily15' | 'drivers' | 'comms' | 'whatsapp';

export function AdminPortal({ lang, token, refreshTick, onSessionExpired }: AdminPortalProps) {
  const { authReady, firebaseUser } = useFirebase();
  const [state, setState] = useState<AdminPortalState | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<AdminTab>('overview');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [bikePerKm, setBikePerKm] = useState('12');
  const [totoPerKm, setTotoPerKm] = useState('15');
  const [carPerKm, setCarPerKm] = useState('18');
  const [parcelPerKm, setParcelPerKm] = useState('13');

  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastBody, setBroadcastBody] = useState('');
  const [broadcastTarget, setBroadcastTarget] = useState<'ALL' | 'USERS' | 'DRIVERS'>('ALL');
  const [manualDriverId, setManualDriverId] = useState('drv-04');
  const [manualMethod, setManualMethod] = useState<'CASH' | 'UPI' | 'QR' | 'ADMIN'>('CASH');
  const [manualRefNote, setManualRefNote] = useState('Received ₹15 Cash at Admin Desk');
  const [focusedSosId, setFocusedSosId] = useState<string | null>(null);
  const [vehicleSearchQuery, setVehicleSearchQuery] = useState('');
  const [driverLookup, setDriverLookup] = useState<AdminDriverLookupResult | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchAttempted, setSearchAttempted] = useState(false);
  const [tripHistoryFilter, setTripHistoryFilter] = useState<'ALL' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED'>('ALL');
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [alertFilter, setAlertFilter] = useState<'ALL' | AdminNotificationCategory>('ALL');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [liveToasts, setLiveToasts] = useState<AdminNotification[]>([]);
  const [editingKycDriver, setEditingKycDriver] = useState<DriverProfile | null>(null);
  const [editAadhaar, setEditAadhaar] = useState('');
  const [editLicence, setEditLicence] = useState('');
  const [editBankAccount, setEditBankAccount] = useState('');
  const [editUpiId, setEditUpiId] = useState('');
  const [editVehicleType, setEditVehicleType] = useState<VehicleType>('bike');
  const [editVehicleName, setEditVehicleName] = useState('');
  const [editVehiclePlate, setEditVehiclePlate] = useState('');
  const [editKycStatus, setEditKycStatus] = useState<KycStatus>('PENDING');
  const [savingKyc, setSavingKyc] = useState(false);
  const [complaintReplies, setComplaintReplies] = useState<Record<string, string>>({});
  const [selectedSupportUserId, setSelectedSupportUserId] = useState<string>('usr-kol-01');
  const [supportReplyText, setSupportReplyText] = useState('');
  const [waRoleFilter, setWaRoleFilter] = useState<'ALL' | 'user' | 'driver'>('ALL');
  const [waSearchQuery, setWaSearchQuery] = useState('');
  const [selectedWaContactKey, setSelectedWaContactKey] = useState<string>('user:usr-kol-01');
  const [waReplyText, setWaReplyText] = useState('');
  const [waBusinessNumberInput, setWaBusinessNumberInput] = useState('+91 98300 00112');
  const [waPhoneNumberIdInput, setWaPhoneNumberIdInput] = useState('');
  const [waAccessTokenInput, setWaAccessTokenInput] = useState('');
  const [waVerifyTokenInput, setWaVerifyTokenInput] = useState('');
  const [waAppSecretInput, setWaAppSecretInput] = useState('');
  const [waVerifyingConn, setWaVerifyingConn] = useState(false);
  const [waVerifyConnResult, setWaVerifyConnResult] = useState<{
    ok: boolean;
    status: string;
    message: string;
  } | null>(null);
  const [waAutoCust, setWaAutoCust] = useState(true);
  const [waAutoDrv, setWaAutoDrv] = useState(true);
  const [waAutoSos, setWaAutoSos] = useState(true);
  const [waWebhookEnabled, setWaWebhookEnabled] = useState(true);
  const [waWebhookPath, setWaWebhookPath] = useState('/api/webhooks/whatsapp');
  const [waWebhookCallbackUrl, setWaWebhookCallbackUrl] = useState('');
  const [waRequireWebhookSig, setWaRequireWebhookSig] = useState(false);
  const [waWebhookFields, setWaWebhookFields] = useState<string[]>(['messages', 'statuses']);
  const [waWebhookAutoReplyEnabled, setWaWebhookAutoReplyEnabled] = useState(true);
  const [waWebhookCustReply, setWaWebhookCustReply] = useState(
    'Namaste {name}! YATRA 24/7 Support received your WhatsApp message and our team is tracking your request.'
  );
  const [waWebhookDrvReply, setWaWebhookDrvReply] = useState(
    'Namaste Captain {name}! YATRA 24/7 Ops Desk received your WhatsApp message ({plate}) and is assisting you.'
  );
  const [waTestingWebhook, setWaTestingWebhook] = useState(false);
  const [waTestWebhookResult, setWaTestWebhookResult] = useState<{
    ok: boolean;
    status: string;
    message: string;
  } | null>(null);
  const [waSavingConfig, setWaSavingConfig] = useState(false);
  const [waSendingMsg, setWaSendingMsg] = useState(false);
  const [waRequireRegOtp, setWaRequireRegOtp] = useState(true);
  const [waAdminDemoOtpEnabled, setWaAdminDemoOtpEnabled] = useState(true);
  const [waOtpCodeLength, setWaOtpCodeLength] = useState<4 | 6>(6);
  const [waOtpExpiryMinutes, setWaOtpExpiryMinutes] = useState(5);
  const [waOtpTemplateName, setWaOtpTemplateName] = useState('');
  const [waOtpTemplateLang, setWaOtpTemplateLang] = useState<'en_US' | 'en' | 'hi'>('en_US');
  const [waOtpTemplateIncludeBtn, setWaOtpTemplateIncludeBtn] = useState(true);
  const [waAdminPhone, setWaAdminPhone] = useState('');
  const [waTestOtpPhone, setWaTestOtpPhone] = useState('+91 98301 44512');
  const [waTestingOtp, setWaTestingOtp] = useState(false);
  const [waTestOtpResult, setWaTestOtpResult] = useState<{
    ok: boolean;
    deliveryStatus: string;
    maskedTarget: string;
    previewCode?: string;
    wamid?: string;
    errorDetail?: string;
  } | null>(null);
  const waConfigInitializedRef = useRef(false);
  const soundEnabledRef = useRef(true);
  const seenToastIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  const playAlertChime = useCallback((severity: AdminNotification['severity']) => {
    if (!soundEnabledRef.current) return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const freqs = severity === 'critical' ? [880, 1174.66, 880] : [660, 880];
      freqs.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = severity === 'critical' ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.12);
        gain.gain.setValueAtTime(0.08, now + idx * 0.12);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.12 + 0.14);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.12);
        osc.stop(now + idx * 0.12 + 0.15);
      });
      setTimeout(() => {
        void ctx.close().catch(() => undefined);
      }, 650);
    } catch {
      // Ignore audio autoplay blocks
    }
  }, []);

  const fetchAdminState = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/state', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        onSessionExpired?.();
        return;
      }
      if (!res.ok) throw new Error('Admin session invalid.');
      const data = (await res.json()) as AdminPortalState;
      setState(data);
      const firstOpenSos = data.sosAlerts.find((a) => a.status === 'OPEN');
      if (firstOpenSos) {
        setFocusedSosId((prev) => {
          if (prev && data.sosAlerts.some((a) => a.id === prev && a.status === 'OPEN')) {
            return prev;
          }
          return firstOpenSos.id;
        });
      }
      setBikePerKm(String(data.fares.bikePerKm));
      setTotoPerKm(String(data.fares.totoPerKm));
      setCarPerKm(String(data.fares.carPerKm));
      setParcelPerKm(String(data.fares.parcelPerKm));
      if (data.whatsappBusiness && !waConfigInitializedRef.current) {
        waConfigInitializedRef.current = true;
        setWaBusinessNumberInput(data.whatsappBusiness.businessNumber);
        setWaPhoneNumberIdInput(data.whatsappBusiness.phoneNumberId || '');
        setWaAutoCust(data.whatsappBusiness.autoSyncCustomerSupport);
        setWaAutoDrv(data.whatsappBusiness.autoSyncDriverSupport);
        setWaAutoSos(data.whatsappBusiness.autoSyncSosAlerts);
        setWaWebhookEnabled(data.whatsappBusiness.webhookEnabled ?? true);
        setWaWebhookPath(data.whatsappBusiness.webhookPath || '/api/webhooks/whatsapp');
        const detectedOriginUrl =
          typeof window !== 'undefined' && window.location?.origin
            ? `${window.location.origin}${data.whatsappBusiness.webhookPath || '/api/webhooks/whatsapp'}`
            : '';
        setWaWebhookCallbackUrl(
          data.whatsappBusiness.webhookCallbackUrl ||
            (data.whatsappBusiness.webhookUrl && !data.whatsappBusiness.webhookUrl.includes('localhost')
              ? data.whatsappBusiness.webhookUrl
              : detectedOriginUrl)
        );
        setWaRequireWebhookSig(data.whatsappBusiness.requireWebhookSignature ?? false);
        setWaWebhookFields(data.whatsappBusiness.webhookFields || ['messages', 'statuses']);
        setWaWebhookAutoReplyEnabled(data.whatsappBusiness.webhookAutoReplyEnabled ?? true);
        if (data.whatsappBusiness.webhookCustomerAutoReplyText) {
          setWaWebhookCustReply(data.whatsappBusiness.webhookCustomerAutoReplyText);
        }
        if (data.whatsappBusiness.webhookDriverAutoReplyText) {
          setWaWebhookDrvReply(data.whatsappBusiness.webhookDriverAutoReplyText);
        }
        setWaRequireRegOtp(data.whatsappBusiness.requireRegistrationOtp ?? true);
        setWaAdminDemoOtpEnabled(data.whatsappBusiness.adminDemoOtpEnabled ?? true);
        setWaOtpCodeLength(data.whatsappBusiness.otpCodeLength);
        setWaOtpExpiryMinutes(data.whatsappBusiness.otpExpiryMinutes);
        setWaOtpTemplateName(data.whatsappBusiness.otpTemplateName || '');
        setWaOtpTemplateLang(data.whatsappBusiness.otpTemplateLanguage || 'en_US');
        setWaOtpTemplateIncludeBtn(data.whatsappBusiness.otpTemplateIncludeButton ?? true);
        setWaAdminPhone(data.whatsappBusiness.adminWhatsAppPhone || '');
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Admin Console.');
    } finally {
      setLoading(false);
    }
  }, [token, onSessionExpired]);

  const handleSearchCaptain = useCallback(
    async (queryOverride?: string, driverIdOverride?: string) => {
      const q = (queryOverride ?? vehicleSearchQuery).trim();
      if (!q && !driverIdOverride) {
        setDriverLookup(null);
        setSearchAttempted(false);
        return;
      }
      setSearchLoading(true);
      setSearchAttempted(true);
      try {
        const params = new URLSearchParams();
        if (q) params.set('q', q);
        if (driverIdOverride) params.set('driverId', driverIdOverride);
        const res = await fetch(`/api/admin/drivers/search?${params.toString()}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error('Unable to search Captain.');
        const data = (await res.json()) as AdminDriverLookupResult;
        setDriverLookup(data);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Captain search failed.');
      } finally {
        setSearchLoading(false);
      }
    },
    [token, vehicleSearchQuery]
  );

  useEffect(() => {
    void fetchAdminState();
  }, [fetchAdminState, refreshTick]);

  // Keep inspected Captain profile, live location & trip history live-synced on updates
  const selectedInspectedDriverId = driverLookup?.selectedDriver?.id ?? null;
  useEffect(() => {
    if (!selectedInspectedDriverId || refreshTick === 0) return;
    void handleSearchCaptain(vehicleSearchQuery, selectedInspectedDriverId);
  }, [refreshTick, selectedInspectedDriverId, handleSearchCaptain, vehicleSearchQuery]);

  // Real-time authenticated SSE SOS & Captain location listener for instantaneous Admin map updates
  useEffect(() => {
    const onSosDelta = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(ev.data) as { alert?: SosAlert };
        const incoming = parsed.alert;
        if (!incoming) return;
        setState((prev) => {
          if (!prev) return prev;
          const exists = prev.sosAlerts.some((a) => a.id === incoming.id);
          const nextAlerts = exists
            ? prev.sosAlerts.map((a) => (a.id === incoming.id ? incoming : a))
            : [incoming, ...prev.sosAlerts];
          return { ...prev, sosAlerts: nextAlerts };
        });
        if (incoming.status === 'OPEN') {
          setFocusedSosId((prev) => prev ?? incoming.id);
        }
      } catch {
        // Ignore malformed payloads
      }
    };
    const onDriverLocationDelta = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(ev.data) as {
          driverId?: string;
          currentPos?: { lat: number; lng: number };
          areaName?: string;
          isOnline?: boolean;
        };
        if (!parsed.driverId || !parsed.currentPos) return;
        setState((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            drivers: prev.drivers.map((d) =>
              d.id === parsed.driverId
                ? {
                    ...d,
                    currentPos: parsed.currentPos!,
                    areaName: parsed.areaName ?? d.areaName,
                    isOnline: parsed.isOnline ?? d.isOnline,
                  }
                : d
            ),
          };
        });
        setDriverLookup((prev) => {
          if (!prev?.selectedDriver || prev.selectedDriver.id !== parsed.driverId) return prev;
          return {
            ...prev,
            selectedDriver: {
              ...prev.selectedDriver,
              currentPos: parsed.currentPos!,
              areaName: parsed.areaName ?? prev.selectedDriver.areaName,
              isOnline: parsed.isOnline ?? prev.selectedDriver.isOnline,
            },
            activeRide: prev.activeRide
              ? { ...prev.activeRide, driverCurrentPos: parsed.currentPos! }
              : null,
          };
        });
      } catch {
        // Ignore malformed payloads
      }
    };
    const onAdminNotification = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(ev.data) as { notification?: AdminNotification };
        const incoming = parsed.notification;
        if (!incoming) return;
        setState((prev) => {
          if (!prev) return prev;
          const exists = prev.notifications.some((n) => n.id === incoming.id);
          const nextNotifications = exists
            ? prev.notifications.map((n) => (n.id === incoming.id ? incoming : n))
            : [incoming, ...prev.notifications].slice(0, 40);
          return {
            ...prev,
            notifications: nextNotifications,
            unreadNotificationsCount: nextNotifications.filter((n) => !n.read).length,
          };
        });
        if (!seenToastIdsRef.current.has(incoming.id)) {
          seenToastIdsRef.current.add(incoming.id);
          setLiveToasts((prev) => [incoming, ...prev.filter((tItem) => tItem.id !== incoming.id)].slice(0, 3));
          playAlertChime(incoming.severity);
          if (incoming.severity !== 'critical') {
            window.setTimeout(() => {
              setLiveToasts((prev) => prev.filter((tItem) => tItem.id !== incoming.id));
            }, 9000);
          }
        }
      } catch {
        // Ignore malformed payloads
      }
    };

    return openAuthenticatedStream({
      token,
      events: {
        sos_location: onSosDelta,
        driver_location: onDriverLocationDelta,
        admin_notification: onAdminNotification,
      },
      onUnauthorized: onSessionExpired,
    });
  }, [playAlertChime, token, onSessionExpired]);

  const handleKycDecision = async (driverId: string, decision: 'APPROVED' | 'REJECTED') => {
    const res = await fetch(`/api/admin/kyc/${driverId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ decision }),
    });
    if (res.ok) {
      const updatedAdmin = (await res.json()) as AdminPortalState;
      setState(updatedAdmin);
      if (driverLookup?.selectedDriver?.id === driverId) {
        void handleSearchCaptain(vehicleSearchQuery, driverId);
      }
      setNotice(
        decision === 'APPROVED'
          ? `Captain KYC APPROVED — Driver ID (${driverId}) is now ACTIVE!`
          : `Captain KYC REJECTED — Driver ID (${driverId}) set to INACTIVE.`
      );
    }
  };

  const handleMarkDailyInactive = async (driverId: string) => {
    const res = await fetch(`/api/admin/drivers/${driverId}/daily-inactive`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setState((await res.json()) as AdminPortalState);
      setNotice('Captain marked INACTIVE until Daily ₹15 fee is settled.');
    }
  };

  const handleCollectDaily15 = async (
    driverId: string,
    method: 'CASH' | 'UPI' | 'QR' | 'ADMIN' = 'ADMIN',
    referenceNote?: string
  ) => {
    setError(null);
    const res = await fetch(`/api/admin/drivers/${driverId}/collect-daily-15`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ method, referenceNote }),
    });
    const data = (await res.json()) as AdminPortalState & { error?: string };
    if (!res.ok) {
      setError(data.error || 'Unable to collect Daily ₹15.');
      return;
    }
    setState(data);
    setNotice(`Manual ₹15 (${method}) recorded in Admin. Captain account is now ACTIVE!`);
  };

  const handleManualRequestDecision = async (requestId: string, decision: 'APPROVED' | 'REJECTED') => {
    setError(null);
    const res = await fetch(`/api/admin/daily-15/manual-requests/${requestId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ decision }),
    });
    const data = (await res.json()) as AdminPortalState & { error?: string };
    if (!res.ok) {
      setError(data.error || 'Unable to update manual ₹15 request.');
      return;
    }
    setState(data);
    setNotice(
      decision === 'APPROVED'
        ? 'Captain manual ₹15 payment approved & account activated!'
        : 'Manual ₹15 request rejected.'
    );
  };

  const handleEnforceAutoInactiveAll = async () => {
    setError(null);
    const res = await fetch('/api/admin/daily-15/enforce-all', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setState((await res.json()) as AdminPortalState);
      setNotice('Auto-Inactive compliance verified: all unpaid Daily ₹15 Captains are INACTIVE & Offline.');
    }
  };

  const handleToggleDriverStatus = async (driverId: string, nextStatus: 'ACTIVE' | 'BLOCKED') => {
    setError(null);
    const res = await fetch(`/api/admin/drivers/${driverId}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ status: nextStatus }),
    });
    const data = (await res.json()) as AdminPortalState & { error?: string };
    if (!res.ok) {
      setError(data.error || 'Unable to update Captain status.');
      return;
    }
    setState(data);
    setNotice(`Captain account ${nextStatus}.`);
  };

  const handleSaveFares = async () => {
    const res = await fetch('/api/admin/fares', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        bikePerKm: Number(bikePerKm),
        totoPerKm: Number(totoPerKm),
        carPerKm: Number(carPerKm),
        parcelPerKm: Number(parcelPerKm),
      }),
    });
    if (res.ok) {
      const updatedState = (await res.json()) as AdminPortalState;
      setState(updatedState);
      if (authReady && firebaseUser?.emailVerified) {
        void syncFareTemplateToFirestore(updatedState.fares).catch((err) => {
          console.error('Fare template Firestore sync error:', err);
        });
      }
      setNotice('Fare rates updated across Rider and Captain apps!');
    }
  };

  const handleSendBroadcast = async () => {
    if (!broadcastTitle.trim() || !broadcastBody.trim()) return;
    const res = await fetch('/api/admin/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        title: broadcastTitle.trim(),
        body: broadcastBody.trim(),
        target: broadcastTarget,
      }),
    });
    if (res.ok) {
      setState((await res.json()) as AdminPortalState);
      setBroadcastTitle('');
      setBroadcastBody('');
      setNotice('Broadcast sent to active portals!');
    }
  };

  const handleResolveSos = async (alertId: string) => {
    const res = await fetch(`/api/admin/sos/${alertId}/resolve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setState((await res.json()) as AdminPortalState);
      setNotice('SOS Alert marked resolved.');
    }
  };

  const handleReplyComplaint = async (complaintId: string, status: 'IN_REVIEW' | 'RESOLVED') => {
    const reply = (complaintReplies[complaintId] ?? '').trim();
    if (!reply && status !== 'RESOLVED') return;
    const endpoint =
      status === 'RESOLVED'
        ? `/api/admin/complaints/${complaintId}/resolve`
        : `/api/admin/complaints/${complaintId}/reply`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ reply, status }),
    });
    if (res.ok) {
      setState((await res.json()) as AdminPortalState);
      setComplaintReplies((prev) => ({ ...prev, [complaintId]: '' }));
      setNotice(`Complaint ${complaintId} updated (${status}).`);
    }
  };

  const handleResolveComplaint = async (complaintId: string) => {
    await handleReplyComplaint(complaintId, 'RESOLVED');
  };

  const handleSendCustomerSupportReply = async (userId: string) => {
    const text = supportReplyText.trim();
    if (!text) return;
    const res = await fetch('/api/admin/support/reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ userId, text, viaWhatsApp: true }),
    });
    if (res.ok) {
      setState((await res.json()) as AdminPortalState);
      setSupportReplyText('');
      setNotice('24/7 Customer Support reply sent & synced to WhatsApp.');
    }
  };

  const handleSaveWhatsAppConfig = async (clearTarget?: 'accessToken' | 'verifyToken' | 'appSecret') => {
    setWaSavingConfig(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        businessNumber: waBusinessNumberInput.trim(),
        phoneNumberId: waPhoneNumberIdInput.trim(),
        autoSyncCustomerSupport: waAutoCust,
        autoSyncDriverSupport: waAutoDrv,
        autoSyncSosAlerts: waAutoSos,
        webhookEnabled: waWebhookEnabled,
        webhookPath: waWebhookPath.trim(),
        webhookCallbackUrl: waWebhookCallbackUrl.trim(),
        requireWebhookSignature: waRequireWebhookSig,
        webhookFields: waWebhookFields,
        webhookAutoReplyEnabled: waWebhookAutoReplyEnabled,
        webhookCustomerAutoReplyText: waWebhookCustReply.trim(),
        webhookDriverAutoReplyText: waWebhookDrvReply.trim(),
        otpEnabled: true,
        requireRegistrationOtp: waRequireRegOtp,
        adminDemoOtpEnabled: waAdminDemoOtpEnabled,
        otpCodeLength: waOtpCodeLength,
        otpExpiryMinutes: waOtpExpiryMinutes,
        otpTemplateName: waOtpTemplateName.trim(),
        otpTemplateLanguage: waOtpTemplateLang,
        otpTemplateIncludeButton: waOtpTemplateIncludeBtn,
        adminWhatsAppPhone: waAdminPhone.trim(),
      };
      if (clearTarget === 'accessToken') {
        payload.clearAccessToken = true;
      } else if (waAccessTokenInput.trim()) {
        payload.accessToken = waAccessTokenInput.trim();
      }
      if (clearTarget === 'verifyToken') {
        payload.clearVerifyToken = true;
      } else if (waVerifyTokenInput.trim()) {
        payload.verifyToken = waVerifyTokenInput.trim();
      }
      if (clearTarget === 'appSecret') {
        payload.clearAppSecret = true;
      } else if (waAppSecretInput.trim()) {
        payload.appSecret = waAppSecretInput.trim();
      }

      const res = await fetch('/api/admin/whatsapp/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as AdminPortalState & { error?: string };
      if (!res.ok) {
        setError(data.error || 'Failed to update WhatsApp Business configuration.');
        return;
      }
      setState(data);
      // Clear write-only secret inputs from browser memory right after server accepts them
      setWaAccessTokenInput('');
      setWaVerifyTokenInput('');
      setWaAppSecretInput('');
      setNotice(
        clearTarget
          ? 'WhatsApp credential cleared from server configuration.'
          : 'WhatsApp Business API, Number, ID & OTP configuration saved on server.'
      );
    } finally {
      setWaSavingConfig(false);
    }
  };

  const handleVerifyWhatsAppConnection = async () => {
    if (waVerifyingConn) return;
    setWaVerifyingConn(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/whatsapp/verify-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as {
        ok?: boolean;
        status?: string;
        message?: string;
        displayPhoneNumber?: string;
      };
      setWaVerifyConnResult({
        ok: Boolean(data.ok),
        status: data.status || 'ERROR',
        message: data.message || 'Unable to verify Meta Cloud API connection.',
      });
      if (data.displayPhoneNumber) {
        setWaBusinessNumberInput(data.displayPhoneNumber);
      }
      if (data.ok) {
        setNotice(data.message || 'Meta WhatsApp Cloud API connected!');
      }
    } finally {
      setWaVerifyingConn(false);
    }
  };

  const handleTestWhatsAppWebhook = async () => {
    if (waTestingWebhook) return;
    setWaTestingWebhook(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/whatsapp/test-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as {
        ok?: boolean;
        status?: string;
        message?: string;
        state?: AdminPortalState;
      };
      setWaTestWebhookResult({
        ok: Boolean(data.ok),
        status: data.status || 'ERROR',
        message: data.message || 'Unable to verify webhook readiness.',
      });
      if (data.state) {
        setState(data.state);
      }
      if (data.ok) {
        setNotice(data.message || 'WhatsApp Webhook ready!');
      }
    } finally {
      setWaTestingWebhook(false);
    }
  };

  const handleAutoDetectWhatsAppSetup = () => {
    const wb = state?.whatsappBusiness;
    const activePath = waWebhookPath.trim() || wb?.webhookPath || '/api/webhooks/whatsapp';
    const origin =
      typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
    const detectedCallback =
      wb?.webhookCallbackUrl?.trim() ||
      (wb?.webhookUrl && !wb.webhookUrl.includes('localhost')
        ? wb.webhookUrl
        : origin
          ? `${origin}${activePath}`
          : wb?.webhookUrl || '');

    if (!waBusinessNumberInput.trim() && wb?.businessNumber) {
      setWaBusinessNumberInput(wb.businessNumber);
    }
    if (!waPhoneNumberIdInput.trim() && wb?.phoneNumberId) {
      setWaPhoneNumberIdInput(wb.phoneNumberId);
    }
    setWaWebhookPath(activePath);
    if (detectedCallback) {
      setWaWebhookCallbackUrl(detectedCallback);
    }
    if (!wb?.verifyTokenConfigured && !waVerifyTokenInput.trim()) {
      const randBytes = new Uint8Array(6);
      crypto.getRandomValues(randBytes);
      const randHex = Array.from(randBytes, (b) => b.toString(16).padStart(2, '0')).join('');
      setWaVerifyTokenInput(`yatra_wh_${randHex}`);
    }
    if (!waAdminPhone.trim()) {
      setWaAdminPhone(wb?.adminWhatsAppPhone || waBusinessNumberInput.trim() || wb?.businessNumber || '+91 98300 00112');
    }
    setWaWebhookEnabled(true);
    setWaWebhookFields((prev) => (prev.length > 0 ? prev : ['messages', 'statuses']));
    setWaWebhookAutoReplyEnabled(true);
    setWaAutoCust(true);
    setWaAutoDrv(true);
    setWaAutoSos(true);
    setWaRequireRegOtp(true);
    setWaAdminDemoOtpEnabled(true);
    setNotice(
      wb?.accessTokenConfigured
        ? 'Detected all server WhatsApp 24/7 details and filled live Callback URL & settings. Click Save to apply any edits.'
        : 'Filled all auto-detected WhatsApp 24/7 & Webhook defaults. Paste your Meta Access Token & Phone Number ID, then click Save.'
    );
  };

  const handleSendTestWhatsAppOtp = async () => {
    const phone = waTestOtpPhone.trim();
    if (!phone || waTestingOtp) return;
    setWaTestingOtp(true);
    setError(null);
    setWaTestOtpResult(null);
    try {
      const res = await fetch('/api/admin/whatsapp/test-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ phone }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        deliveryStatus?: string;
        maskedTarget?: string;
        previewCode?: string;
        wamid?: string;
        errorDetail?: string;
        state?: AdminPortalState;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || 'Failed to dispatch test WhatsApp OTP.');
        return;
      }
      if (data.state) setState(data.state);
      setWaTestOtpResult({
        ok: Boolean(data.ok),
        deliveryStatus: data.deliveryStatus || 'QUEUED_LOCAL_RELAY',
        maskedTarget: data.maskedTarget || phone,
        previewCode: data.previewCode,
        wamid: data.wamid,
        errorDetail: data.errorDetail,
      });
      if (data.deliveryStatus === 'SENT_CLOUD_API') {
        setNotice(`Test WhatsApp OTP delivered to ${data.maskedTarget}!`);
      } else if (data.deliveryStatus === 'FAILED') {
        setError(data.errorDetail || 'Meta WhatsApp Cloud API failed to deliver the test OTP.');
      } else {
        setNotice(`Test WhatsApp OTP queued in relay for ${data.maskedTarget}.`);
      }
    } finally {
      setWaTestingOtp(false);
    }
  };

  const handleSendWhatsAppMessage = async (
    partyRole: 'user' | 'driver',
    partyId: string,
    overrideText?: string
  ) => {
    const text = (overrideText ?? waReplyText).trim();
    if (!text || waSendingMsg) return;
    setWaSendingMsg(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ partyRole, partyId, text, category: 'SUPPORT_247' }),
      });
      const data = (await res.json()) as AdminPortalState & { error?: string };
      if (!res.ok) {
        setError(data.error || 'Failed to dispatch WhatsApp message.');
        return;
      }
      setState(data);
      if (!overrideText) setWaReplyText('');
      setNotice('WhatsApp Business 24/7 message dispatched.');
    } finally {
      setWaSendingMsg(false);
    }
  };

  const handleDownloadCsv = async () => {
    const res = await fetch('/api/admin/report.csv', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;
    const csv = await res.text();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'yatra-operations-report.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleMarkNotificationRead = async (notificationId: string) => {
    const res = await fetch(`/api/admin/notifications/${notificationId}/read`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setState((await res.json()) as AdminPortalState);
    }
    setLiveToasts((prev) => prev.filter((item) => item.id !== notificationId));
  };

  const handleMarkAllNotificationsRead = async () => {
    const res = await fetch('/api/admin/notifications/read-all', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setState((await res.json()) as AdminPortalState);
    }
    setLiveToasts([]);
  };

  const handleClearResolvedNotifications = async () => {
    const res = await fetch('/api/admin/notifications/clear-resolved', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setState((await res.json()) as AdminPortalState);
    }
  };

  const handleInspectNotification = (notif: AdminNotification) => {
    if (!notif.read) {
      void handleMarkNotificationRead(notif.id);
    } else {
      setLiveToasts((prev) => prev.filter((item) => item.id !== notif.id));
    }
    if (notif.sosId) {
      setTab('overview');
      setFocusedSosId(notif.sosId);
    } else if (notif.category === 'KYC_PENDING') {
      setTab('kyc');
      if (notif.driverId) {
        void handleSearchCaptain('', notif.driverId);
      }
    } else if (notif.targetTab) {
      setTab(notif.targetTab);
    }
    setAlertsOpen(false);
  };

  const openAdminKycEditor = (drv: DriverProfile) => {
    setEditingKycDriver(drv);
    setEditAadhaar(drv.kycDocs.aadhaar);
    setEditLicence(drv.kycDocs.licence);
    setEditBankAccount(drv.kycDocs.bankAccount);
    setEditUpiId(drv.kycDocs.upiId);
    setEditVehicleType(drv.vehicleType);
    setEditVehicleName(drv.kycDocs.vehicleName ?? '');
    setEditVehiclePlate(drv.vehiclePlate);
    setEditKycStatus(drv.kycStatus);
    setError(null);
  };

  const handleSaveAdminKyc = async () => {
    if (!editingKycDriver) return;
    if (!editAadhaar.trim() || !editLicence.trim() || !editBankAccount.trim() || !editUpiId.trim()) {
      setError('Aadhaar, Driving Licence, Bank Account, and UPI ID are required.');
      return;
    }
    setSavingKyc(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/drivers/${editingKycDriver.id}/kyc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          aadhaar: editAadhaar.trim(),
          licence: editLicence.trim(),
          bankAccount: editBankAccount.trim(),
          upiId: editUpiId.trim(),
          vehicleType: editVehicleType,
          vehicleName: editVehicleName.trim(),
          vehiclePlate: editVehiclePlate.trim(),
          kycStatus: editKycStatus,
        }),
      });
      const data = (await res.json()) as AdminPortalState & { error?: string };
      if (!res.ok) {
        setError(data.error || 'Failed to update Captain KYC.');
        return;
      }
      setState(data);
      if (driverLookup?.selectedDriver?.id === editingKycDriver.id) {
        void handleSearchCaptain(editVehiclePlate.trim() || vehicleSearchQuery, editingKycDriver.id);
      }
      setNotice(`${t(lang, 'kycUpdatedToast')} (${editingKycDriver.name} · ${editingKycDriver.id})`);
      setEditingKycDriver(null);
    } finally {
      setSavingKyc(false);
    }
  };

  if (loading || !state) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-10">
        <div className="h-96 animate-pulse rounded-2xl bg-slate-200" />
      </div>
    );
  }

  const { metrics } = state;

  const openSosAlerts = state.sosAlerts.filter((a) => a.status === 'OPEN');
  const focusedSos = openSosAlerts.find((a) => a.id === focusedSosId) ?? null;
  const unreadCount = state.unreadNotificationsCount ?? state.notifications.filter((n) => !n.read).length;
  const hasUnreadCritical = state.notifications.some((n) => !n.read && n.severity === 'critical');
  const filteredNotifications = state.notifications.filter((n) =>
    alertFilter === 'ALL' ? true : n.category === alertFilter
  );
  const cancelledRidesRecent = state.recentRides.filter((r) => r.status === 'CANCELLED').slice(0, 3);

  const fleetMarkers: MapMarkerItem[] = [
    ...openSosAlerts.map((a) => ({
      id: `admin-sos-${a.id}`,
      lat: a.lat,
      lng: a.lng,
      title: `${a.personName} (${a.phone})`,
      subtitle: `SOS ${a.id} · ${a.locationLabel} · Updated ${new Date(a.lastUpdatedAt || a.createdAt).toLocaleTimeString('en-IN')}`,
      kind: 'sos' as const,
      pulsing: true,
    })),
    ...openSosAlerts
      .filter((a) => Boolean(a.nearestPoliceStation))
      .map((a) => ({
        id: `admin-police-${a.id}-${a.nearestPoliceStation!.id}`,
        lat: a.nearestPoliceStation!.lat,
        lng: a.nearestPoliceStation!.lng,
        title: a.nearestPoliceStation!.name,
        subtitle: `Police Connected for ${a.id} (${a.personName} · ${a.phone}) · ${a.nearestPoliceStation!.distanceKm.toFixed(1)} km`,
        kind: 'police' as const,
      })),
    ...state.drivers
      .filter((d) => d.accountStatus === 'ACTIVE')
      .map((d) => ({
        id: d.id,
        lat: d.currentPos.lat,
        lng: d.currentPos.lng,
        title: `${d.name} (${d.vehiclePlate})`,
        subtitle: `${d.areaName} · ${d.isOnline ? 'ONLINE' : 'OFFLINE'} · ₹${d.earningsToday} today`,
        kind: (d.gender === 'F' ? 'mohila' : 'driver') as MapMarkerItem['kind'],
        vehicleType: d.vehicleType,
      })),
  ];

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      {/* Header & Real-Time Operations Alert Controls */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900">{t(lang, 'adminOverview')}</h2>
          <p className="text-xs text-slate-500">admin@yatra · {t(lang, 'serviceArea')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSoundEnabled((prev) => !prev)}
            title={soundEnabled ? t(lang, 'soundOn') : t(lang, 'soundMuted')}
            className={`flex min-h-[42px] items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              soundEnabled
                ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                : 'border-slate-200 bg-slate-100 text-slate-500 hover:bg-slate-200'
            }`}
          >
            {soundEnabled ? (
              <Volume2 className="h-4 w-4 text-emerald-600" />
            ) : (
              <VolumeX className="h-4 w-4 text-slate-400" />
            )}
            <span className="hidden sm:inline">{soundEnabled ? t(lang, 'soundOn') : t(lang, 'soundMuted')}</span>
          </button>

          <button
            type="button"
            onClick={() => setAlertsOpen((prev) => !prev)}
            className={`relative flex min-h-[42px] items-center gap-2 rounded-lg border px-3.5 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
              hasUnreadCritical
                ? 'border-red-400 bg-red-50 text-red-900 hover:bg-red-100'
                : unreadCount > 0
                  ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
            }`}
          >
            <Bell className={`h-4 w-4 ${hasUnreadCritical ? 'text-red-600' : unreadCount > 0 ? 'text-amber-600' : 'text-slate-600'}`} />
            <span>{t(lang, 'adminAlertsCenter')}</span>
            {unreadCount > 0 && (
              <span
                className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 font-mono text-[11px] font-extrabold text-white ${
                  hasUnreadCritical ? 'bg-red-600' : 'bg-amber-600'
                }`}
              >
                {unreadCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => void handleDownloadCsv()}
            className="flex min-h-[42px] items-center gap-2 rounded-lg bg-[#0F2A5F] px-4 text-xs font-bold text-white hover:bg-[#16387A] whitespace-nowrap shrink-0"
          >
            <Download className="h-4 w-4 text-amber-400" />
            <span>{t(lang, 'downloadReport')}</span>
          </button>
        </div>
      </div>

      {/* Interactive Real-Time Notification Center Panel */}
      {alertsOpen && (
        <div className="mb-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-lg sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-[#0F2A5F]" />
              <h3 className="font-display text-sm font-bold text-slate-900">
                {t(lang, 'adminAlertsCenter')} ({unreadCount} unread)
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => void handleMarkAllNotificationsRead()}
                disabled={unreadCount === 0}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 px-2.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <CheckCheck className="h-3.5 w-3.5 text-emerald-600" />
                <span>{t(lang, 'markAllRead')}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleClearResolvedNotifications()}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 px-2.5 font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Trash2 className="h-3.5 w-3.5 text-slate-500" />
                <span>{t(lang, 'clearReadAlerts')}</span>
              </button>
              <button
                type="button"
                onClick={() => setAlertsOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
            {(
              [
                { id: 'ALL', label: t(lang, 'alertFilterAll') },
                { id: 'SOS', label: t(lang, 'alertFilterSos') },
                { id: 'KYC_PENDING', label: t(lang, 'alertFilterKyc') },
                { id: 'HIGH_CANCELLATION', label: t(lang, 'alertFilterCancellations') },
              ] as Array<{ id: 'ALL' | AdminNotificationCategory; label: string }>
            ).map((chip) => {
              const count =
                chip.id === 'ALL'
                  ? state.notifications.length
                  : state.notifications.filter((n) => n.category === chip.id).length;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setAlertFilter(chip.id)}
                  className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                    alertFilter === chip.id
                      ? 'bg-[#0F2A5F] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {chip.label} ({count})
                </button>
              );
            })}
          </div>

          <div className="mt-3 max-h-[340px] divide-y divide-slate-100 overflow-y-auto pr-1">
            {filteredNotifications.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">{t(lang, 'adminAlertsEmpty')}</p>
            ) : (
              filteredNotifications.map((notif) => (
                <div
                  key={notif.id}
                  className={`flex flex-wrap items-start justify-between gap-3 py-3 text-xs ${
                    notif.read ? 'opacity-75' : ''
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                    <span
                      className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                        notif.severity === 'critical'
                          ? 'bg-red-100 text-red-700'
                          : notif.severity === 'warning'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {notif.category === 'SOS' ? (
                        <ShieldAlert className="h-4 w-4" />
                      ) : notif.category === 'KYC_PENDING' ? (
                        <FileCheck2 className="h-4 w-4" />
                      ) : (
                        <AlertTriangle className="h-4 w-4" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                            notif.severity === 'critical'
                              ? 'bg-red-600 text-white'
                              : notif.severity === 'warning'
                                ? 'bg-amber-500 text-slate-950'
                                : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {notif.category.replace('_', ' ')}
                        </span>
                        {!notif.read && (
                          <span className="inline-block h-2 w-2 rounded-full bg-red-600" title="Unread" />
                        )}
                        <p className="font-bold text-slate-900">{notif.title}</p>
                      </div>
                      <p className="mt-0.5 text-slate-600">{notif.message}</p>
                      <p className="mt-1 font-mono text-[10px] text-slate-400">
                        {new Date(notif.createdAt).toLocaleTimeString('en-IN', {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                        {notif.resolved ? ' · RESOLVED' : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleInspectNotification(notif)}
                      className="h-8 rounded-md bg-[#0F2A5F] px-2.5 font-bold text-white hover:bg-[#16387A]"
                    >
                      {t(lang, 'openAlertAction')}
                    </button>
                    {!notif.read && (
                      <button
                        type="button"
                        onClick={() => void handleMarkNotificationRead(notif.id)}
                        className="h-8 rounded-md border border-slate-200 px-2.5 font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        {t(lang, 'acknowledgeAlert')}
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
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

      {openSosAlerts.length > 0 && (
        <div className="mb-6 rounded-2xl border-2 border-red-500 bg-red-50 p-4 text-xs text-red-950">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 font-display text-sm font-extrabold text-red-700">
              <ShieldAlert className="h-4 w-4 text-red-600" />
              <span>Active SOS Broadcasts ({openSosAlerts.length})</span>
            </p>
            <button
              type="button"
              onClick={() => setTab('comms')}
              className="font-semibold text-red-800 underline"
            >
              Open SOS Panel
            </button>
          </div>
          <div className="mt-2 divide-y divide-red-200">
            {openSosAlerts.slice(0, 3).map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <div>
                  <p className="font-bold text-red-900">
                    {a.id} · {a.personName} ({a.phone}) · {a.triggeredBy.toUpperCase()}
                  </p>
                  <p className="text-red-800">
                    {a.locationLabel} ·{' '}
                    <span className="font-mono">
                      ({a.lat.toFixed(5)}, {a.lng.toFixed(5)})
                    </span>
                    {a.notifiedCaptainsCount ? ` · ${a.notifiedCaptainsCount} nearby Captains alerted` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTab('overview');
                      setFocusedSosId(a.id);
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-md bg-red-600 px-3 font-bold text-white hover:bg-red-700"
                  >
                    <Crosshair className="h-3.5 w-3.5" />
                    <span>{t(lang, 'sosFocusMap')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleResolveSos(a.id)}
                    className="h-8 rounded-md bg-emerald-600 px-3 font-bold text-white hover:bg-emerald-700"
                  >
                    {t(lang, 'resolve')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {state.cancellationStats?.spikeActive && (
        <div className="mb-6 rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 text-xs text-amber-950">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 font-display text-sm font-extrabold text-amber-900">
              <AlertTriangle className="h-4 w-4 text-amber-700" />
              <span>
                {t(lang, 'highCancellationBanner')} · {state.cancellationStats.cancelledLast15m} in 15m (
                {state.cancellationStats.cancellationRatePct}% fleet rate)
              </span>
            </p>
            <button
              type="button"
              onClick={() => {
                setAlertFilter('HIGH_CANCELLATION');
                setAlertsOpen(true);
              }}
              className="font-semibold text-amber-900 underline"
            >
              Inspect Cancellation Alerts
            </button>
          </div>
          {cancelledRidesRecent.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {cancelledRidesRecent.map((ride) => (
                <span
                  key={ride.id}
                  className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 font-mono text-[11px] font-semibold text-amber-900"
                >
                  {ride.id} · {ride.riderName} · {ride.pickup.label}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 4-Column KPI Strip */}
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">{t(lang, 'totalDrivers')}</p>
          <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-slate-900">
            {metrics.totalDrivers}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">{t(lang, 'onlineNow')}</p>
          <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-emerald-700">
            {metrics.onlineDrivers}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">{t(lang, 'totalRides')}</p>
          <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-[#0F2A5F]">
            {metrics.totalRides}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">{t(lang, 'totalIncome')}</p>
          <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-slate-900">
            ₹{(metrics.totalIncome / 1000).toFixed(1)}k
          </p>
        </div>
      </div>

      {/* Captain Vehicle Number Search & 360° Live Inspector */}
      <div className="mb-6 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSearchCaptain();
          }}
          className="flex flex-wrap items-center gap-2.5"
        >
          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={vehicleSearchQuery}
              onChange={(e) => setVehicleSearchQuery(e.target.value)}
              placeholder={t(lang, 'searchVehiclePlaceholder')}
              className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs font-medium text-slate-900 outline-none transition-colors focus:border-[#0F2A5F] focus:bg-white"
            />
          </div>
          <button
            type="submit"
            disabled={searchLoading}
            className="h-11 rounded-xl bg-[#0F2A5F] px-5 text-xs font-bold text-white hover:bg-[#16387A] disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            {searchLoading ? 'Searching...' : t(lang, 'searchCaptainBtn')}
          </button>
          {(driverLookup || searchAttempted) && (
            <button
              type="button"
              onClick={() => {
                setVehicleSearchQuery('');
                setDriverLookup(null);
                setSearchAttempted(false);
              }}
              className="h-11 rounded-xl border border-slate-200 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Clear
            </button>
          )}
        </form>

        {/* Quick Plate Shortcuts for Fast Admin Lookup */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="font-semibold text-slate-500">Quick plates:</span>
          {state.drivers.slice(0, 5).map((drv) => (
            <button
              key={drv.id}
              type="button"
              onClick={() => {
                setVehicleSearchQuery(drv.vehiclePlate);
                void handleSearchCaptain(drv.vehiclePlate, drv.id);
              }}
              className={`rounded-md border px-2 py-0.5 font-mono font-semibold transition-colors ${
                driverLookup?.selectedDriver?.id === drv.id
                  ? 'border-[#0F2A5F] bg-[#0F2A5F] text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {drv.vehiclePlate} · {drv.name.split(' ')[0]}
            </button>
          ))}
        </div>

        {/* Search Results / Captain 360° Live Details, Location & Trip History */}
        {driverLookup && !driverLookup.selectedDriver && searchAttempted && (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900">
            {t(lang, 'noCaptainMatched')}
          </div>
        )}

        {driverLookup?.selectedDriver && (() => {
          const drv = driverLookup.selectedDriver;
          const livePos = driverLookup.activeRide?.driverCurrentPos ?? drv.currentPos;
          const filteredTrips = driverLookup.tripHistory.filter((ride) => {
            if (tripHistoryFilter === 'COMPLETED') return ride.status === 'COMPLETED';
            if (tripHistoryFilter === 'CANCELLED') return ride.status === 'CANCELLED';
            if (tripHistoryFilter === 'ACTIVE') {
              return ['PENDING_DRIVER', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS'].includes(ride.status);
            }
            return true;
          });

          return (
            <div className="mt-4 space-y-4 border-t border-slate-100 pt-4">
              {/* Multiple Match Switcher */}
              {driverLookup.matches.length > 1 && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-slate-600">
                    {driverLookup.matches.length} matches:
                  </span>
                  {driverLookup.matches.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => void handleSearchCaptain(vehicleSearchQuery, m.id)}
                      className={`rounded-lg border px-2.5 py-1 font-semibold ${
                        m.id === drv.id
                          ? 'border-[#0F2A5F] bg-[#0F2A5F] text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {m.vehiclePlate} · {m.name}
                    </button>
                  ))}
                </div>
              )}

              {/* Captain Summary Header */}
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-center gap-3.5">
                  <img
                    src={drv.photo}
                    alt={drv.name}
                    referrerPolicy="no-referrer"
                    className="h-14 w-14 rounded-full border border-slate-200 object-cover"
                  />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-base font-bold text-slate-900">{drv.name}</h3>
                      <span className="rounded-md bg-[#0F2A5F] px-2 py-0.5 font-mono text-xs font-bold text-amber-300">
                        {drv.vehiclePlate}
                      </span>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                          drv.isOnline ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {drv.isOnline ? 'ONLINE' : 'OFFLINE'}
                      </span>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                          drv.accountStatus === 'ACTIVE'
                            ? 'bg-emerald-600 text-white'
                            : 'bg-red-600 text-white'
                        }`}
                      >
                        {drv.accountStatus}
                      </span>
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Phone className="h-3.5 w-3.5 text-slate-500" />
                        {drv.phone}
                      </span>
                      <span>·</span>
                      <span className="font-semibold text-slate-800">
                        {drv.vehicleType === 'car' ? 'CAB' : drv.vehicleType.toUpperCase()}
                        {drv.kycDocs.vehicleName ? ` (${drv.kycDocs.vehicleName})` : ''}
                      </span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-0.5 font-mono font-bold text-amber-700">
                        <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" />
                        {drv.rating.toFixed(2)}
                      </span>
                      <span>·</span>
                      <span>{drv.gender === 'F' ? 'Mohila Captain' : 'Male Captain'}</span>
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {drv.kycStatus !== 'APPROVED' && (
                    <button
                      type="button"
                      onClick={() => void handleKycDecision(drv.id, 'APPROVED')}
                      className="h-9 rounded-lg bg-emerald-600 px-3 font-bold text-white hover:bg-emerald-700"
                    >
                      {t(lang, 'approveAndActivateId')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      void handleToggleDriverStatus(
                        drv.id,
                        drv.accountStatus === 'BLOCKED' ? 'ACTIVE' : 'BLOCKED'
                      )
                    }
                    className={`h-9 rounded-lg px-3 font-bold ${
                      drv.accountStatus === 'BLOCKED'
                        ? 'bg-emerald-600 text-white'
                        : 'border border-red-200 bg-white text-red-700 hover:bg-red-50'
                    }`}
                  >
                    {drv.accountStatus === 'BLOCKED' ? t(lang, 'activate') : t(lang, 'block')}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                {/* Left Column: All Captain Details + Live Location Map */}
                <div className="space-y-4 lg:col-span-5">
                  {/* Captain Details & KYC Metadata */}
                  <div className="rounded-xl border border-slate-200 p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-display text-sm font-bold text-slate-900">
                        {t(lang, 'captainAllDetails')}
                      </h4>
                      <button
                        type="button"
                        onClick={() => openAdminKycEditor(drv)}
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-[#0F2A5F] bg-white px-2.5 text-[11px] font-bold text-[#0F2A5F] hover:bg-[#0F2A5F]/5"
                      >
                        <Pencil className="h-3 w-3" />
                        <span>{t(lang, 'editKycAdmin')}</span>
                      </button>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                      <div className="rounded-lg bg-slate-50 p-2.5">
                        <p className="text-[11px] text-slate-500">Wallet</p>
                        <p className="font-mono text-sm font-bold text-[#0F2A5F]">₹{drv.walletBalance}</p>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2.5">
                        <p className="text-[11px] text-slate-500">Today</p>
                        <p className="font-mono text-sm font-bold text-emerald-700">₹{drv.earningsToday}</p>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2.5">
                        <p className="text-[11px] text-slate-500">This Month</p>
                        <p className="font-mono text-sm font-bold text-slate-900">₹{drv.earningsMonth}</p>
                      </div>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-slate-100 pt-3">
                      <div>
                        <dt className="text-[11px] text-slate-500">KYC Status</dt>
                        <dd className="font-mono font-bold text-slate-900">{drv.kycStatus}</dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-slate-500">Daily ₹15 Pass</dt>
                        <dd className={`font-bold ${drv.dailyFeePaid ? 'text-emerald-700' : 'text-red-700'}`}>
                          {drv.dailyFeePaid ? 'PAID (Active)' : 'UNPAID'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-slate-500">Aadhaar</dt>
                        <dd className="font-mono text-slate-800">{drv.kycDocs.aadhaar || 'Not Submitted'}</dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-slate-500">Driving Licence</dt>
                        <dd className="font-mono text-slate-800">{drv.kycDocs.licence || 'Not Submitted'}</dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-slate-500">Bank Account</dt>
                        <dd className="font-mono text-slate-800">{drv.kycDocs.bankAccount || 'Not Submitted'}</dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-slate-500">UPI ID</dt>
                        <dd className="font-mono text-slate-800">{drv.kycDocs.upiId || 'Not Submitted'}</dd>
                      </div>
                      <div className="col-span-2">
                        <dt className="text-[11px] text-slate-500">Operating Area</dt>
                        <dd className="font-semibold text-slate-900">{drv.areaName}</dd>
                      </div>
                    </dl>
                  </div>

                  {/* Live Captain Location Map */}
                  <div className="rounded-xl border border-slate-200 p-4">
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <h4 className="flex items-center gap-1.5 font-display text-sm font-bold text-slate-900">
                        <MapPin className="h-4 w-4 text-red-600" />
                        <span>{t(lang, 'captainLiveLocation')}</span>
                      </h4>
                      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-800">
                        <Radio className="h-3 w-3" />
                        <span>{livePos.lat.toFixed(5)}, {livePos.lng.toFixed(5)}</span>
                      </span>
                    </div>
                    <YatraMap
                      center={{ lat: livePos.lat, lng: livePos.lng }}
                      zoom={15}
                      forceCenter
                      pickup={driverLookup.activeRide?.pickup ?? null}
                      drop={driverLookup.activeRide?.drop ?? null}
                      driverPos={{
                        lat: livePos.lat,
                        lng: livePos.lng,
                        label: `${drv.name} (${drv.vehiclePlate})`,
                        isMohila: drv.gender === 'F',
                      }}
                      heightClass="h-[260px]"
                    />
                  </div>
                </div>

                {/* Right Column: Captain Trip History */}
                <div className="rounded-xl border border-slate-200 p-4 lg:col-span-7">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <h4 className="flex items-center gap-1.5 font-display text-sm font-bold text-slate-900">
                        <History className="h-4 w-4 text-[#0F2A5F]" />
                        <span>
                          {t(lang, 'captainTripHistory')} ({filteredTrips.length})
                        </span>
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        {drv.ridesCompletedToday} rides today · ₹{drv.earningsWeek} this week
                      </p>
                    </div>
                    <div className="flex gap-1 text-[11px]">
                      {(['ALL', 'ACTIVE', 'COMPLETED', 'CANCELLED'] as const).map((statusKey) => (
                        <button
                          key={statusKey}
                          type="button"
                          onClick={() => setTripHistoryFilter(statusKey)}
                          className={`rounded-md px-2.5 py-1 font-semibold ${
                            tripHistoryFilter === statusKey
                              ? 'bg-[#0F2A5F] text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          {statusKey}
                        </button>
                      ))}
                    </div>
                  </div>

                  {driverLookup.activeRide && (
                    <div className="mt-3 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs">
                      <p className="font-bold text-emerald-900">
                        Active Trip: {driverLookup.activeRide.id} · {driverLookup.activeRide.status} · Rider: {driverLookup.activeRide.riderName} ({driverLookup.activeRide.riderPhone})
                      </p>
                      <p className="mt-0.5 text-emerald-800">
                        {driverLookup.activeRide.pickup.label} → {driverLookup.activeRide.drop.label} (₹{driverLookup.activeRide.fare})
                      </p>
                    </div>
                  )}

                  <div className="mt-3 max-h-[420px] divide-y divide-slate-100 overflow-y-auto pr-1">
                    {filteredTrips.length === 0 ? (
                      <p className="py-8 text-center text-xs text-slate-500">
                        No trips recorded for this filter.
                      </p>
                    ) : (
                      filteredTrips.map((ride) => (
                        <div key={ride.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-bold text-[#0F2A5F]">{ride.id}</span>
                              <span
                                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                  ride.status === 'COMPLETED'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : ride.status === 'CANCELLED'
                                    ? 'bg-red-100 text-red-700'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {ride.status}
                              </span>
                              <span className="font-semibold text-slate-900">
                                {ride.riderName} ({ride.riderPhone})
                              </span>
                            </div>
                            <p className="mt-1 truncate text-slate-600">
                              {ride.pickup.label} → {ride.drop.label}
                            </p>
                            <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                              {ride.vehicleType.toUpperCase()} · {ride.distanceKm} km · {ride.durationMin} min · {ride.paymentMethod.toUpperCase()} ·{' '}
                              {new Date(ride.createdAt).toLocaleString('en-IN', {
                                day: '2-digit',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                              {ride.parcelProofPhoto ? ` · ${ride.parcelProofPhoto}` : ''}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="font-mono font-bold tabular-nums text-slate-900">
                              Fare ₹{ride.fare}
                            </p>
                            <p className="font-mono text-[11px] font-semibold text-emerald-700">
                              Payout ₹{ride.driverPayout}
                              {ride.tipAmount > 0 ? ` + ₹${ride.tipAmount} Tip` : ''}
                            </p>
                            {ride.rating !== null && (
                              <p className="font-mono text-[11px] font-bold text-amber-600">
                                {ride.rating}★ {ride.feedbackTag ? `· ${ride.feedbackTag}` : ''}
                              </p>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })()}
      </div>

      {/* Admin Sub-Navigation Tabs */}
      <div className="mb-6 flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-slate-100 p-1">
        {(
          [
            { id: 'overview', label: t(lang, 'liveFleetMap') },
            { id: 'ratings', label: `${t(lang, 'ratingsAndFeedback')} (${state.performanceAnalytics.overallAvgRating.toFixed(1)}★)` },
            { id: 'kyc', label: `${t(lang, 'kycApprovals')} (${metrics.pendingKycCount})` },
            { id: 'daily15', label: `${t(lang, 'dailyCollection')} (${metrics.dailyPaidCount} / ${metrics.dailyUnpaidCount})` },
            { id: 'drivers', label: `${t(lang, 'driverRoster')} & ${t(lang, 'fareSettings')}` },
            {
              id: 'comms',
              label: `${t(lang, 'broadcastTitle')}, 24/7 Support & SOS (${state.complaints.filter((c) => c.status !== 'RESOLVED').length})`,
            },
            {
              id: 'whatsapp',
              label: `${t(lang, 'whatsappTabTitle')} (${(state.whatsappMessages ?? []).length})`,
            },
          ] as Array<{ id: AdminTab; label: string }>
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`min-h-[40px] rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              tab === item.id
                ? 'bg-white text-[#0F2A5F] shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Tab 1: Live Fleet Map + Active Rides + Ratings & Feedback Bar Charts */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-8">
              {focusedSos && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-950">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-2 py-0.5 font-bold text-white">
                      <Radio className="h-3 w-3" />
                      <span>{t(lang, 'sosLiveSyncBadge')}</span>
                    </span>
                    <span className="font-bold">
                      {focusedSos.personName} ({focusedSos.id})
                    </span>
                    <span className="font-mono font-semibold tabular-nums text-red-800">
                      {focusedSos.lat.toFixed(5)}, {focusedSos.lng.toFixed(5)}
                    </span>
                    <span className="text-red-700">
                      Updated {new Date(focusedSos.lastUpdatedAt || focusedSos.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                      {focusedSos.accuracyMeters !== undefined ? ` · ±${focusedSos.accuracyMeters}m` : ''}
                      {focusedSos.locationHistory && focusedSos.locationHistory.length > 1
                        ? ` · ${focusedSos.locationHistory.length} GPS pings`
                        : ''}
                    </span>
                    {focusedSos.nearestPoliceStation && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#0F2A5F] px-2 py-0.5 text-[10px] font-bold text-amber-300">
                        {focusedSos.nearestPoliceStation.name} ({focusedSos.nearestPoliceStation.distanceKm.toFixed(1)} km) · {focusedSos.policeDispatch?.status || 'CONNECTED'}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setFocusedSosId(null)}
                      className="h-7 rounded-md border border-red-300 bg-white px-2.5 font-semibold text-red-800 hover:bg-red-100"
                    >
                      {t(lang, 'sosResetFleetView')}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleResolveSos(focusedSos.id)}
                      className="h-7 rounded-md bg-emerald-600 px-2.5 font-bold text-white hover:bg-emerald-700"
                    >
                      {t(lang, 'resolve')}
                    </button>
                  </div>
                </div>
              )}

              <YatraMap
                center={
                  focusedSos
                    ? { lat: focusedSos.lat, lng: focusedSos.lng }
                    : { lat: 22.5, lng: 79.0 }
                }
                zoom={focusedSos ? 15 : 5}
                forceCenter={Boolean(focusedSos)}
                trailPoints={focusedSos?.locationHistory}
                markers={fleetMarkers}
                pickup={focusedSos ? null : state.activeRides[0]?.pickup}
                drop={focusedSos ? null : state.activeRides[0]?.drop}
                heightClass="h-[440px] lg:h-[540px]"
              />
            </div>
          <div className="space-y-4 lg:col-span-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <h3 className="font-display text-sm font-bold text-slate-900">
                Active Rides ({state.activeRides.length})
              </h3>
              {state.activeRides.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500">
                  No active ride right now. Book a ride from the Rider App tab to track it live here.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-slate-100">
                  {state.activeRides.map((r) => (
                    <div key={r.id} className="py-2.5 text-xs">
                      <p className="font-bold text-[#0F2A5F]">
                        {r.id} · {r.status} · ₹{r.fare}
                      </p>
                      <p className="mt-0.5 text-slate-600">
                        {r.pickup.label} → {r.drop.label}
                      </p>
                      <p className="mt-0.5 text-slate-500">
                        Captain: {r.driverName || 'Searching...'}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <h3 className="font-display text-sm font-bold text-slate-900">
                Open SOS Alerts ({openSosAlerts.length})
              </h3>
              <div className="mt-2 divide-y divide-slate-100">
                {state.sosAlerts.slice(0, 4).map((a) => (
                  <div key={a.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                    <div className="min-w-0">
                      <p className="font-bold text-red-700">
                        {a.id} · {a.personName} ({a.triggeredBy}) · <span className="font-mono">{a.phone}</span>
                      </p>
                      <p className="truncate text-slate-600">{a.locationLabel}</p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {a.lat.toFixed(5)}, {a.lng.toFixed(5)}
                      </p>
                      {a.nearestPoliceStation && (
                        <p className="mt-0.5 text-[11px] font-semibold text-[#0F2A5F]">
                          Police: {a.nearestPoliceStation.name} ({a.nearestPoliceStation.distanceKm.toFixed(1)} km) ·{' '}
                          <span className="font-mono text-emerald-700">
                            {a.policeDispatch?.status || 'CONNECTED'}
                          </span>
                        </p>
                      )}
                    </div>
                    {a.status === 'OPEN' ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setFocusedSosId(a.id)}
                          className="rounded-md bg-red-600 px-2 py-1 font-semibold text-white hover:bg-red-700"
                        >
                          Track
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleResolveSos(a.id)}
                          className="rounded-md bg-emerald-600 px-2.5 py-1 font-semibold text-white"
                        >
                          {t(lang, 'resolve')}
                        </button>
                      </div>
                    ) : (
                      <span className="font-mono text-[11px] text-slate-400">RESOLVED</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
          </div>

          <RatingsFeedbackPanel lang={lang} state={state} />
        </div>
      )}

      {/* Dedicated Tab: Ratings & User Feedback Evaluation */}
      {tab === 'ratings' && (
        <div className="space-y-6">
          <RatingsFeedbackPanel lang={lang} state={state} expanded />

          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <h3 className="font-display text-base font-bold text-slate-900">
                Recent Rated Trips & Rider Feedback
              </h3>
              <span className="font-mono text-xs tabular-nums text-slate-500">
                {state.recentRides.filter((r) => r.rating !== null).length} recent rated trips
              </span>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2.5 pr-4">Ride ID</th>
                    <th className="py-2.5 pr-4">Captain</th>
                    <th className="py-2.5 pr-4">Vehicle</th>
                    <th className="py-2.5 pr-4">Feedback Topic</th>
                    <th className="py-2.5 pr-4 text-right">Rating</th>
                    <th className="py-2.5 text-right">Tip</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {state.recentRides
                    .filter((r) => r.rating !== null)
                    .map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="py-3 pr-4 font-mono font-semibold text-[#0F2A5F]">{r.id}</td>
                        <td className="py-3 pr-4 font-medium text-slate-900">
                          {r.driverName || 'Captain'}
                        </td>
                        <td className="py-3 pr-4 font-mono text-slate-600">
                          {r.vehicleType.toUpperCase()}
                        </td>
                        <td className="py-3 pr-4 text-slate-700">
                          {r.feedbackTag || 'Safe Driving'}
                        </td>
                        <td className="py-3 pr-4 text-right font-mono font-bold tabular-nums text-slate-900">
                          {(r.rating ?? 5).toFixed(1)}★
                        </td>
                        <td className="py-3 text-right font-mono tabular-nums text-emerald-700">
                          {r.tipAmount > 0 ? `+₹${r.tipAmount}` : '—'}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: KYC Queue (12 Pending) */}
      {tab === 'kyc' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h3 className="font-display text-base font-bold text-slate-900">
              {t(lang, 'kycApprovals')} ({state.pendingKycDrivers.length})
            </h3>
            <span className="text-xs font-medium text-emerald-700">{t(lang, 'rcNotRequired')}</span>
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 pr-4">Captain</th>
                  <th className="py-2.5 pr-4">Vehicle</th>
                  <th className="py-2.5 pr-4">Aadhaar</th>
                  <th className="py-2.5 pr-4">Licence</th>
                  <th className="py-2.5 pr-4">Bank / UPI</th>
                  <th className="py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {state.pendingKycDrivers.map((drv) => (
                  <tr key={drv.id} className="hover:bg-slate-50">
                    <td className="py-3 pr-4 font-semibold text-slate-900">
                      {drv.name}
                      <span className="block font-mono text-[11px] font-normal text-slate-500">
                        {t(lang, 'driverIdLabel')}: {drv.id} · {drv.phone}
                      </span>
                      <span className="inline-block mt-0.5 rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-900">
                        ID: {drv.accountStatus}
                      </span>
                    </td>
                    <td className="py-3 pr-4">
                      <span className="font-mono font-semibold text-slate-900">
                        {drv.vehicleType === 'car' ? 'CAB' : drv.vehicleType.toUpperCase()} · {drv.vehiclePlate}
                      </span>
                      {drv.kycDocs.vehicleName && (
                        <span className="block text-[11px] text-slate-600">{drv.kycDocs.vehicleName}</span>
                      )}
                    </td>
                    <td className="py-3 pr-4 font-mono">{drv.kycDocs.aadhaar}</td>
                    <td className="py-3 pr-4 font-mono">{drv.kycDocs.licence}</td>
                    <td className="py-3 pr-4 font-mono">
                      {drv.kycDocs.bankAccount} · {drv.kycDocs.upiId}
                    </td>
                    <td className="py-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openAdminKycEditor(drv)}
                          className="inline-flex h-8 items-center gap-1 rounded-md border border-[#0F2A5F] bg-white px-2.5 font-semibold text-[#0F2A5F] hover:bg-[#0F2A5F]/5 whitespace-nowrap"
                        >
                          <Pencil className="h-3 w-3" />
                          <span>{t(lang, 'editKycAdmin')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleKycDecision(drv.id, 'APPROVED')}
                          className="inline-flex h-8 items-center gap-1 rounded-md bg-emerald-600 px-2.5 font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>{t(lang, 'approveAndActivateId')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleKycDecision(drv.id, 'REJECTED')}
                          className="inline-flex h-8 items-center gap-1 rounded-md border border-red-200 px-2.5 font-semibold text-red-700 hover:bg-red-50"
                        >
                          <X className="h-3.5 w-3.5" />
                          <span>{t(lang, 'reject')}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {state.pendingKycDrivers.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500">
                      All KYC applications reviewed.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: Daily ₹15 Collection */}
      {tab === 'daily15' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5">
              <p className="text-xs font-semibold text-emerald-800">Paid Today (₹15 · 1x/Day)</p>
              <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-emerald-950">
                {metrics.dailyPaidCount} Captains
              </p>
            </div>
            <div className="rounded-xl border border-red-200 bg-red-50 p-5">
              <p className="text-xs font-semibold text-red-800">Unpaid Today (₹15)</p>
              <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-red-950">
                {metrics.dailyUnpaidCount} Captains
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-xs font-semibold text-slate-600">{t(lang, 'daily15CollectedToday')}</p>
              <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-[#0F2A5F]">
                ₹{metrics.dailyFeeRevenueToday.toLocaleString('en-IN')}
              </p>
            </div>
          </div>

          {/* Captain Manual ₹15 Requests + Direct Admin Recording */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="rounded-2xl border border-emerald-200 bg-white p-5 lg:col-span-6">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="font-display text-base font-bold text-slate-900">
                  {t(lang, 'manualDailyRequestsTitle')}
                </h3>
                <span className="font-mono text-xs font-bold tabular-nums text-emerald-700">
                  {state.manualDailyRequests.filter((r) => r.status === 'APPROVED').length} Approved
                </span>
              </div>
              <div className="mt-3 divide-y divide-slate-100">
                {state.manualDailyRequests.length === 0 ? (
                  <p className="py-4 text-xs text-slate-500">No manual ₹15 submissions from Captains yet.</p>
                ) : (
                  state.manualDailyRequests.map((reqItem) => (
                    <div key={reqItem.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                      <div>
                        <p className="font-bold text-slate-900">
                          {reqItem.driverName} · <span className="font-mono">{reqItem.vehiclePlate}</span>
                        </p>
                        <p className="text-slate-600">
                          ₹{reqItem.amount} via <strong>{reqItem.paymentMode}</strong> · {reqItem.referenceNote}
                        </p>
                      </div>
                      {reqItem.status === 'PENDING' ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleManualRequestDecision(reqItem.id, 'APPROVED')}
                            className="inline-flex h-8 items-center gap-1 rounded-md bg-emerald-600 px-3 font-bold text-white hover:bg-emerald-700"
                          >
                            <Check className="h-3.5 w-3.5" />
                            <span>Approve ₹15</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleManualRequestDecision(reqItem.id, 'REJECTED')}
                            className="inline-flex h-8 items-center gap-1 rounded-md border border-red-200 px-2.5 font-semibold text-red-700 hover:bg-red-50"
                          >
                            <X className="h-3.5 w-3.5" />
                            <span>{t(lang, 'reject')}</span>
                          </button>
                        </div>
                      ) : (
                        <span
                          className={`font-mono text-[11px] font-bold ${
                            reqItem.status === 'APPROVED' ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {reqItem.status}
                        </span>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-6">
              <h3 className="font-display text-base font-bold text-slate-900">
                {t(lang, 'recordManualDaily15Title')}
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Select any Captain paying ₹15 Cash or Manual UPI/QR directly at Admin Desk to activate immediately.
              </p>
              <div className="mt-3 space-y-3 text-xs">
                <select
                  value={manualDriverId}
                  onChange={(e) => setManualDriverId(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-200 px-3 font-medium"
                >
                  {state.drivers.map((drv) => (
                    <option key={drv.id} value={drv.id}>
                      {drv.name} ({drv.vehiclePlate}) — {drv.dailyFeePaid ? 'Paid' : 'UNPAID'} · {drv.accountStatus}
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <select
                    value={manualMethod}
                    onChange={(e) => setManualMethod(e.target.value as 'CASH' | 'UPI' | 'QR' | 'ADMIN')}
                    className="h-10 rounded-lg border border-slate-200 px-3 font-semibold"
                  >
                    <option value="CASH">Cash Received (₹15)</option>
                    <option value="UPI">Manual UPI / UTR (₹15)</option>
                    <option value="QR">QR Code Scan (₹15)</option>
                    <option value="ADMIN">Admin Adjustment (₹15)</option>
                  </select>
                  <input
                    type="text"
                    value={manualRefNote}
                    onChange={(e) => setManualRefNote(e.target.value)}
                    placeholder="Receipt / UTR Note"
                    className="h-10 rounded-lg border border-slate-200 px-3"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleCollectDaily15(manualDriverId, manualMethod, manualRefNote)}
                  className="h-10 w-full rounded-lg bg-[#0F2A5F] font-bold text-white hover:bg-[#16387A]"
                >
                  Record ₹15 Manual Payment &amp; Activate Captain
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  Unpaid Daily ₹15 Captains ({state.unpaidDailyDrivers.length} listed · {metrics.dailyUnpaidCount} fleet total)
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  One-Time Daily ₹15 Policy: Drivers pay ₹15 once per day to Admin to stay ACTIVE; unpaid drivers stay INACTIVE and Offline.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleEnforceAutoInactiveAll()}
                className="h-9 rounded-lg bg-[#0F2A5F] px-3.5 text-xs font-bold text-white hover:bg-[#16387A] whitespace-nowrap shrink-0"
              >
                Verify Auto-Inactive
              </button>
            </div>
            <div className="mt-3 divide-y divide-slate-100">
              {state.unpaidDailyDrivers.map((drv) => (
                <div key={drv.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                  <div>
                    <p className="font-bold text-slate-900">
                      {drv.name} · <span className="font-mono">{drv.vehiclePlate}</span>
                    </p>
                    <p className="text-slate-500">
                      {drv.areaName} · Daily ₹15: <strong className="text-red-700">UNPAID</strong> · Status:{' '}
                      <strong className="text-red-700">
                        {drv.accountStatus === 'INACTIVE' ? 'INACTIVE (Auto-Enforced)' : drv.accountStatus}
                      </strong>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {drv.accountStatus === 'INACTIVE' ? (
                      <span className="font-mono text-xs font-bold text-red-700">
                        AUTO-INACTIVE
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleMarkDailyInactive(drv.id)}
                        className="h-9 rounded-lg bg-red-600 px-3.5 font-bold text-white hover:bg-red-700 whitespace-nowrap shrink-0"
                      >
                        {t(lang, 'markInactive')}
                      </button>
                    )}
                    {drv.accountStatus !== 'BLOCKED' && (
                      <button
                        type="button"
                        onClick={() => void handleCollectDaily15(drv.id)}
                        className="h-9 rounded-lg bg-emerald-600 px-3.5 font-bold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
                      >
                        {t(lang, 'markDaily15Paid')}
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {state.unpaidDailyDrivers.length === 0 && (
                <p className="py-4 text-xs text-emerald-700">
                  All active fleet Captains have settled today&apos;s one-time Daily ₹15 pass.
                </p>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  {t(lang, 'daily15PaymentsLog')}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Each Captain pays ₹15 once per day to Admin; account becomes ACTIVE immediately upon settlement.
                </p>
              </div>
              <span className="font-mono text-xs font-bold tabular-nums text-emerald-700">
                {state.dailyFeePayments.length} Recent
              </span>
            </div>
            <div className="mt-3 divide-y divide-slate-100">
              {state.dailyFeePayments.map((pay) => (
                <div key={pay.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs">
                  <div>
                    <p className="font-bold text-slate-900">
                      {pay.driverName} · <span className="font-mono text-slate-600">{pay.vehiclePlate}</span>
                    </p>
                    <p className="text-slate-500">
                      {pay.paidDate} · {new Date(pay.paidAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} · Method:{' '}
                      <span className="font-mono font-semibold uppercase text-[#0F2A5F]">{pay.method}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono font-bold tabular-nums text-emerald-700">+₹{pay.amount}</span>
                    <span className="font-mono text-[11px] font-bold text-emerald-700">
                      {pay.driverStatus}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Tab 4: Driver Roster + Fare Settings */}
      {tab === 'drivers' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-7">
            <h3 className="flex items-center gap-1.5 font-display text-base font-bold text-slate-900">
              <Users className="h-4 w-4 text-[#0F2A5F]" />
              <span>{t(lang, 'driverRoster')}</span>
            </h3>
            <div className="mt-3 divide-y divide-slate-100">
              {state.drivers.map((drv) => (
                <div key={drv.id} className="flex items-center justify-between gap-3 py-3 text-xs">
                  <div>
                    <p className="font-bold text-slate-900">
                      {drv.name} ·{' '}
                      <span className="font-mono">{drv.vehiclePlate}</span>
                      {drv.kycDocs.vehicleName ? (
                        <span className="ml-1.5 font-normal text-slate-600">
                          ({drv.vehicleType === 'car' ? 'Cab' : drv.vehicleType === 'toto' ? 'Toto' : 'Bike'} · {drv.kycDocs.vehicleName})
                        </span>
                      ) : null}
                    </p>
                    <p className="text-slate-500">
                      <span className="font-mono">{drv.id}</span> · {drv.areaName} · KYC: {drv.kycStatus} · Daily ₹15:{' '}
                      {drv.dailyFeePaid ? 'Paid' : 'Unpaid'} · Driver ID:{' '}
                      <strong className={drv.accountStatus === 'ACTIVE' ? 'text-emerald-700' : 'text-red-700'}>
                        {drv.accountStatus}
                      </strong>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openAdminKycEditor(drv)}
                      className="inline-flex h-8 items-center gap-1 rounded-md border border-[#0F2A5F] bg-white px-2.5 font-semibold text-[#0F2A5F] hover:bg-[#0F2A5F]/5"
                    >
                      <Pencil className="h-3 w-3" />
                      <span>{t(lang, 'editKycAdmin')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setVehicleSearchQuery(drv.vehiclePlate);
                        void handleSearchCaptain(drv.vehiclePlate, drv.id);
                      }}
                      className="h-8 rounded-md bg-[#0F2A5F] px-2.5 font-semibold text-white hover:bg-[#16387A]"
                    >
                      {t(lang, 'inspectCaptain')}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleToggleDriverStatus(
                          drv.id,
                          drv.accountStatus === 'BLOCKED' ? 'ACTIVE' : 'BLOCKED'
                        )
                      }
                      className={`h-8 rounded-md px-3 font-semibold ${
                        drv.accountStatus === 'BLOCKED'
                          ? 'bg-emerald-600 text-white'
                          : 'border border-red-200 text-red-700 hover:bg-red-50'
                      }`}
                    >
                      {drv.accountStatus === 'BLOCKED' ? t(lang, 'activate') : t(lang, 'block')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-5">
            <h3 className="flex items-center gap-1.5 font-display text-base font-bold text-slate-900">
              <Sliders className="h-4 w-4 text-[#0F2A5F]" />
              <span>{t(lang, 'fareSettings')}</span>
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Updates Rider booking estimates & Captain payouts immediately.
            </p>
            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-semibold text-slate-700">Bike (₹/km)</label>
                <input
                  type="number"
                  value={bikePerKm}
                  onChange={(e) => setBikePerKm(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700">Toto (₹/km)</label>
                <input
                  type="number"
                  value={totoPerKm}
                  onChange={(e) => setTotoPerKm(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700">Car (₹/km)</label>
                <input
                  type="number"
                  value={carPerKm}
                  onChange={(e) => setCarPerKm(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700">Parcel (₹/km)</label>
                <input
                  type="number"
                  value={parcelPerKm}
                  onChange={(e) => setParcelPerKm(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleSaveFares()}
                className="h-11 w-full rounded-xl bg-[#0F2A5F] text-xs font-bold text-white hover:bg-[#16387A]"
              >
                {t(lang, 'saveFares')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tab 5: Broadcast, SOS & Complaints */}
      {tab === 'comms' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-5">
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <h3 className="flex items-center gap-1.5 font-display text-base font-bold text-slate-900">
                <Megaphone className="h-4 w-4 text-amber-600" />
                <span>{t(lang, 'broadcastTitle')}</span>
              </h3>
              <div className="mt-4 space-y-3 text-xs">
                <select
                  value={broadcastTarget}
                  onChange={(e) => setBroadcastTarget(e.target.value as 'ALL' | 'USERS' | 'DRIVERS')}
                  className="h-10 w-full rounded-lg border border-slate-200 px-3"
                >
                  <option value="ALL">All Riders & Captains</option>
                  <option value="USERS">Riders Only</option>
                  <option value="DRIVERS">Captains Only</option>
                </select>
                <input
                  value={broadcastTitle}
                  onChange={(e) => setBroadcastTitle(e.target.value)}
                  placeholder="Announcement headline"
                  className="h-10 w-full rounded-lg border border-slate-200 px-3"
                />
                <textarea
                  rows={3}
                  value={broadcastBody}
                  onChange={(e) => setBroadcastBody(e.target.value)}
                  placeholder="Message to All-India YATRA fleet..."
                  className="w-full rounded-lg border border-slate-200 p-3"
                />
                <button
                  type="button"
                  onClick={() => void handleSendBroadcast()}
                  className="h-11 w-full rounded-xl bg-amber-500 font-bold text-slate-950 hover:bg-amber-400"
                >
                  {t(lang, 'sendBroadcast')}
                </button>
              </div>
            </div>

            {/* 24/7 Customer Support Live Chats Inbox */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <h3 className="flex items-center gap-1.5 font-display text-base font-bold text-slate-900">
                  <Headphones className="h-4 w-4 text-[#0F2A5F]" />
                  <span>{t(lang, 'customerSupportInboxTitle')}</span>
                </h3>
                <span className="rounded-md bg-emerald-100 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-800">
                  24/7 LIVE
                </span>
              </div>

              {(() => {
                const threads = state.userSupportThreads ?? [];
                const activeThread =
                  threads.find((th) => th.userId === selectedSupportUserId) ?? threads[0] ?? null;
                if (!activeThread) {
                  return (
                    <p className="mt-3 text-xs text-slate-500">
                      No active 24/7 customer support threads yet.
                    </p>
                  );
                }
                return (
                  <div className="mt-3 space-y-3">
                    {threads.length > 1 && (
                      <div className="flex flex-wrap gap-1.5">
                        {threads.map((th) => (
                          <button
                            key={th.userId}
                            type="button"
                            onClick={() => setSelectedSupportUserId(th.userId)}
                            className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                              activeThread.userId === th.userId
                                ? 'border-[#0F2A5F] bg-[#0F2A5F] text-white'
                                : 'border-slate-200 bg-slate-50 text-slate-700'
                            }`}
                          >
                            {th.userName} ({th.messages.filter((m) => m.senderRole === 'user').length})
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="rounded-lg bg-slate-50 px-3 py-1.5 text-[11px] text-slate-700">
                      <strong>{activeThread.userName}</strong> ·{' '}
                      <span className="font-mono">{activeThread.userPhone}</span>
                    </div>

                    <div className="max-h-52 space-y-2 overflow-y-auto rounded-xl border border-slate-100 bg-slate-50 p-3">
                      {activeThread.messages.map((m) => (
                        <div
                          key={m.id}
                          className={`rounded-lg px-3 py-2 text-xs ${
                            m.senderRole === 'support'
                              ? 'ml-6 bg-[#0F2A5F] text-white'
                              : 'mr-6 border border-slate-200 bg-white text-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[10px] opacity-80">
                            <span className="font-bold">{m.senderName}</span>
                            <span>
                              {new Date(m.timestamp).toLocaleTimeString('en-IN', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                          <p className="mt-0.5">{m.text}</p>
                        </div>
                      ))}
                    </div>

                    <div className="flex gap-2">
                      <input
                        value={supportReplyText}
                        onChange={(e) => setSupportReplyText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleSendCustomerSupportReply(activeThread.userId);
                        }}
                        placeholder={`Reply to ${activeThread.userName}...`}
                        className="h-10 flex-1 rounded-lg border border-slate-200 px-3 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSendCustomerSupportReply(activeThread.userId)}
                        className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#0F2A5F] px-3.5 text-xs font-bold text-white hover:bg-[#16387A]"
                      >
                        <Send className="h-3.5 w-3.5" />
                        <span>{t(lang, 'sendSupportReplyBtn')}</span>
                      </button>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>

          <div className="space-y-6 lg:col-span-7">
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <h3 className="flex items-center gap-1.5 font-display text-base font-bold text-slate-900">
                <ShieldAlert className="h-4 w-4 text-red-600" />
                <span>{t(lang, 'sosAndComplaints')}</span>
              </h3>
              <div className="mt-3 divide-y divide-slate-100">
                {state.sosAlerts.map((a) => (
                  <div key={a.id} className="flex items-center justify-between gap-2 py-3 text-xs">
                    <div>
                      <p className="font-bold text-red-700">
                        SOS {a.id} · {a.personName} ({a.phone})
                      </p>
                      <p className="text-slate-600">
                        {a.locationLabel} ·{' '}
                        <span className="font-mono">
                          ({a.lat.toFixed(5)}, {a.lng.toFixed(5)})
                        </span>
                      </p>
                      {a.nearestPoliceStation && (
                        <p className="mt-0.5 font-semibold text-[#0F2A5F]">
                          Police Dispatch: {a.nearestPoliceStation.name} ({a.nearestPoliceStation.distanceKm.toFixed(1)} km) · Shared Name, Phone & Live GPS ({a.policeDispatch?.status || 'CONNECTED'})
                        </p>
                      )}
                    </div>
                    {a.status === 'OPEN' ? (
                      <button
                        type="button"
                        onClick={() => void handleResolveSos(a.id)}
                        className="h-8 rounded-md bg-emerald-600 px-3 font-bold text-white"
                      >
                        {t(lang, 'resolve')}
                      </button>
                    ) : (
                      <span className="font-mono text-slate-400">RESOLVED</span>
                    )}
                  </div>
                ))}
                {state.complaints.map((c) => (
                  <div key={c.id} className="space-y-2 py-3.5 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900">
                            {c.id} · {c.fromName} ({c.role})
                          </span>
                          {c.phone && <span className="font-mono text-[11px] text-slate-500">{c.phone}</span>}
                          {c.category && (
                            <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                              {c.category.replace('_', ' ')}
                            </span>
                          )}
                          {c.rideId && (
                            <span className="font-mono text-[10px] text-[#0F2A5F]">Ride {c.rideId}</span>
                          )}
                        </div>
                        <p className="mt-0.5 font-semibold text-slate-800">{c.subject}</p>
                        {c.description && <p className="mt-0.5 text-slate-600">{c.description}</p>}
                        {c.adminReply && (
                          <p className="mt-1 rounded bg-emerald-50 px-2 py-1 text-[11px] text-emerald-900">
                            <strong>Admin Reply:</strong> {c.adminReply}
                          </p>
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

                    {c.status !== 'RESOLVED' && (
                      <div className="flex flex-wrap gap-2">
                        <input
                          value={complaintReplies[c.id] ?? ''}
                          onChange={(e) =>
                            setComplaintReplies((prev) => ({ ...prev, [c.id]: e.target.value }))
                          }
                          placeholder="Write reply to customer..."
                          className="h-8 flex-1 min-w-[180px] rounded-md border border-slate-200 px-2.5 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => void handleReplyComplaint(c.id, 'IN_REVIEW')}
                          className="h-8 rounded-md border border-[#0F2A5F] bg-white px-2.5 font-bold text-[#0F2A5F] hover:bg-[#0F2A5F]/5"
                        >
                          {t(lang, 'sendSupportReplyBtn')}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleResolveComplaint(c.id)}
                          className="h-8 rounded-md bg-emerald-600 px-3 font-bold text-white hover:bg-emerald-700"
                        >
                          {t(lang, 'resolve')}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 7: WhatsApp Business 24/7 Connection & Unified Driver/Customer Tracker */}
      {tab === 'whatsapp' && (
        <div className="space-y-6">
          {/* Connection Status & Configuration Banner */}
          <div className="rounded-2xl border border-emerald-200 bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <MessageSquare className="h-5 w-5 text-[#1fb858]" />
                  <h3 className="font-display text-base font-bold text-slate-900">
                    {t(lang, 'whatsappConnectTitle')}
                  </h3>
                  <span
                    className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold ${
                      state.whatsappBusiness?.mode === 'CLOUD_API_CONNECTED'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {state.whatsappBusiness?.mode === 'CLOUD_API_CONNECTED'
                      ? 'META CLOUD API CONNECTED'
                      : '24/7 RELAY ACTIVE (WEBHOOK READY)'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500">{t(lang, 'whatsappConnectSubtitle')}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span
                  className={`rounded-md px-2 py-1 font-mono font-semibold ${
                    state.whatsappBusiness?.verifyTokenConfigured
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  Verify Token: {state.whatsappBusiness?.verifyTokenConfigured ? 'SET' : 'ENV NEEDED'}
                </span>
                <span
                  className={`rounded-md px-2 py-1 font-mono font-semibold ${
                    state.whatsappBusiness?.appSecretConfigured
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  HMAC Signature: {state.whatsappBusiness?.appSecretConfigured ? 'VERIFIED' : 'OPTIONAL'}
                </span>
                <span className="rounded-md bg-slate-100 px-2 py-1 font-mono font-semibold text-slate-700">
                  In: {state.whatsappBusiness?.totalInboundMessages ?? 0} · Out:{' '}
                  {state.whatsappBusiness?.totalOutboundMessages ?? 0}
                </span>
              </div>
            </div>

            <div className="mt-4 space-y-4">
              {/* Editable Meta WhatsApp Cloud API Credentials: Business Number, Phone Number ID, Access Token, Verify Token, App Secret */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    WhatsApp Business Helpline Number
                  </label>
                  <input
                    value={waBusinessNumberInput}
                    onChange={(e) => setWaBusinessNumberInput(e.target.value)}
                    placeholder="+91 98300 00112"
                    className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-xs"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    {t(lang, 'waPhoneNumberIdLabel')}
                  </label>
                  <input
                    value={waPhoneNumberIdInput}
                    onChange={(e) => setWaPhoneNumberIdInput(e.target.value)}
                    placeholder="e.g. 492817364510923"
                    className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-xs"
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-700">
                      {t(lang, 'waAccessTokenLabel')}
                    </label>
                    {state.whatsappBusiness?.accessTokenConfigured && (
                      <button
                        type="button"
                        disabled={waSavingConfig}
                        onClick={() => void handleSaveWhatsAppConfig('accessToken')}
                        className="text-[10px] font-bold text-red-600 hover:underline"
                      >
                        Clear ({state.whatsappBusiness.maskedAccessToken})
                      </button>
                    )}
                  </div>
                  <input
                    type="password"
                    autoComplete="off"
                    value={waAccessTokenInput}
                    onChange={(e) => setWaAccessTokenInput(e.target.value)}
                    placeholder={
                      state.whatsappBusiness?.accessTokenConfigured
                        ? `Configured (${state.whatsappBusiness.maskedAccessToken}) — enter to replace`
                        : 'Paste Meta Cloud API Bearer Token (EAA...)'
                    }
                    className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-medium text-slate-800">
                  <input
                    type="checkbox"
                    checked={waAutoCust}
                    onChange={(e) => setWaAutoCust(e.target.checked)}
                    className="h-4 w-4 accent-emerald-600"
                  />
                  <span>Auto-sync Customer 24/7 & Complaints</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-medium text-slate-800">
                  <input
                    type="checkbox"
                    checked={waAutoDrv}
                    onChange={(e) => setWaAutoDrv(e.target.checked)}
                    className="h-4 w-4 accent-emerald-600"
                  />
                  <span>Auto-sync Captain KYC & Support</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-medium text-slate-800">
                  <input
                    type="checkbox"
                    checked={waAutoSos}
                    onChange={(e) => setWaAutoSos(e.target.checked)}
                    className="h-4 w-4 accent-emerald-600"
                  />
                  <span>Auto-sync Customer SOS Alerts</span>
                </label>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold text-slate-900">{t(lang, 'waChecklistTitle')}</p>
                  <button
                    type="button"
                    onClick={handleAutoDetectWhatsAppSetup}
                    className="rounded-md border border-[#0F2A5F]/25 bg-white px-2.5 py-1 text-[11px] font-bold text-[#0F2A5F] hover:bg-slate-100"
                  >
                    {t(lang, 'waDetectFillBtn')}
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-2 text-[11px] sm:grid-cols-2 lg:grid-cols-4">
                  {[
                    {
                      label: 'Access Token',
                      envKey: 'WHATSAPP_BUSINESS_TOKEN',
                      ok: Boolean(state.whatsappBusiness?.accessTokenConfigured),
                      val: state.whatsappBusiness?.accessTokenConfigured
                        ? state.whatsappBusiness.maskedAccessToken || 'SET'
                        : 'Paste EAA... token',
                    },
                    {
                      label: 'Phone Number ID',
                      envKey: 'WHATSAPP_PHONE_NUMBER_ID',
                      ok: Boolean(state.whatsappBusiness?.phoneNumberId),
                      val: state.whatsappBusiness?.phoneNumberId || 'Required from Meta',
                    },
                    {
                      label: 'Business Number',
                      envKey: 'WHATSAPP_BUSINESS_NUMBER',
                      ok: Boolean(state.whatsappBusiness?.businessNumber),
                      val: state.whatsappBusiness?.businessNumber || 'Required',
                    },
                    {
                      label: 'Callback URL',
                      envKey: 'APP_URL + webhookPath',
                      ok: Boolean(waWebhookCallbackUrl || state.whatsappBusiness?.webhookUrl),
                      val:
                        waWebhookCallbackUrl ||
                        state.whatsappBusiness?.webhookUrl ||
                        '/api/webhooks/whatsapp',
                    },
                    {
                      label: 'Verify Token',
                      envKey: 'WHATSAPP_VERIFY_TOKEN',
                      ok: Boolean(state.whatsappBusiness?.verifyTokenConfigured),
                      val: state.whatsappBusiness?.verifyTokenConfigured
                        ? state.whatsappBusiness.maskedVerifyToken || 'SET'
                        : 'Set for webhook GET',
                    },
                    {
                      label: 'App Secret (HMAC)',
                      envKey: 'WHATSAPP_APP_SECRET',
                      ok: Boolean(state.whatsappBusiness?.appSecretConfigured),
                      val: state.whatsappBusiness?.appSecretConfigured ? 'VERIFIED (SET)' : 'Optional / Recommended',
                    },
                    {
                      label: 'Admin OTP Phone',
                      envKey: 'WHATSAPP_ADMIN_PHONE',
                      ok: Boolean(state.whatsappBusiness?.adminWhatsAppPhone),
                      val: state.whatsappBusiness?.adminWhatsAppPhone || 'Not locked yet',
                    },
                    {
                      label: 'OTP Auth Template',
                      envKey: 'WHATSAPP_OTP_TEMPLATE_NAME',
                      ok: Boolean(state.whatsappBusiness?.otpTemplateName),
                      val: state.whatsappBusiness?.otpTemplateName
                        ? `${state.whatsappBusiness.otpTemplateName} (${state.whatsappBusiness.otpTemplateLanguage || 'en_US'})`
                        : 'Text OTP fallback',
                    },
                  ].map((item) => (
                    <div
                      key={item.envKey}
                      className={`rounded-lg border px-2.5 py-2 ${
                        item.ok
                          ? 'border-emerald-200 bg-white text-slate-900'
                          : 'border-amber-200 bg-amber-50/70 text-amber-950'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold">{item.label}</span>
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                            item.ok ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-200/80 text-amber-950'
                          }`}
                        >
                          {item.ok ? 'READY' : 'NEEDED'}
                        </span>
                      </div>
                      <p className="mt-1 truncate font-mono text-[10px] text-slate-600" title={item.val}>
                        {item.val}
                      </p>
                      <p className="mt-0.5 truncate font-mono text-[9px] text-slate-400">{item.envKey}</p>
                    </div>
                  ))}
                </div>
              </div>

              {waVerifyConnResult && (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs ${
                    waVerifyConnResult.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : waVerifyConnResult.status === 'LOCAL_RELAY'
                        ? 'border-amber-200 bg-amber-50 text-amber-900'
                        : 'border-red-200 bg-red-50 text-red-800'
                  }`}
                >
                  <strong>{waVerifyConnResult.status}:</strong> {waVerifyConnResult.message}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                <p className="text-[11px] text-slate-500">
                  Credentials are saved server-side only (masked after save) or via server Secrets.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleAutoDetectWhatsAppSetup}
                    className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    {t(lang, 'waDetectFillBtn')}
                  </button>
                  <button
                    type="button"
                    disabled={waVerifyingConn}
                    onClick={() => void handleVerifyWhatsAppConnection()}
                    className="h-9 rounded-lg border border-emerald-600 bg-white px-3.5 text-xs font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                  >
                    {waVerifyingConn ? 'Checking...' : t(lang, 'waVerifyConnBtn')}
                  </button>
                  <button
                    type="button"
                    disabled={waSavingConfig}
                    onClick={() => void handleSaveWhatsAppConfig()}
                    className="h-9 rounded-lg bg-[#0F2A5F] px-4 text-xs font-bold text-white hover:bg-[#16387A] disabled:opacity-50"
                  >
                    {t(lang, 'whatsappConfigSaveBtn')}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Editable WhatsApp Webhook All Details Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <MessageSquare className="h-5 w-5 text-[#0F2A5F]" />
                  <h3 className="font-display text-base font-bold text-slate-900">
                    {t(lang, 'webhookCardTitle')}
                  </h3>
                  <span
                    className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold ${
                      state.whatsappBusiness?.webhookEnabled ?? true
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-red-100 text-red-700'
                    }`}
                  >
                    {(state.whatsappBusiness?.webhookEnabled ?? true) ? 'WEBHOOK LIVE' : 'WEBHOOK PAUSED'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500">{t(lang, 'webhookCardSubtitle')}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-600">
                <span className="rounded-md bg-slate-100 px-2.5 py-1 font-semibold">
                  Route: {state.whatsappBusiness?.webhookPath || '/api/webhooks/whatsapp'}
                </span>
                {state.whatsappBusiness?.lastWebhookEventAt && (
                  <span className="rounded-md bg-emerald-50 border border-emerald-200 px-2.5 py-1 font-semibold text-emerald-800">
                    Last Event: {new Date(state.whatsappBusiness.lastWebhookEventAt).toLocaleTimeString()}
                  </span>
                )}
              </div>
            </div>

            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    {t(lang, 'webhookPathLabel')}
                  </label>
                  <input
                    value={waWebhookPath}
                    onChange={(e) => setWaWebhookPath(e.target.value)}
                    placeholder="/api/webhooks/whatsapp"
                    className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-xs"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    {t(lang, 'webhookCallbackUrlLabel')}
                  </label>
                  <div className="flex gap-2">
                    <input
                      value={waWebhookCallbackUrl}
                      onChange={(e) => setWaWebhookCallbackUrl(e.target.value)}
                      placeholder={state.whatsappBusiness?.webhookUrl || 'Auto-detected server webhook URL (leave blank for default)'}
                      className="h-10 flex-1 rounded-lg border border-slate-200 px-3 font-mono text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const url =
                          waWebhookCallbackUrl.trim() ||
                          state.whatsappBusiness?.webhookUrl ||
                          `${window.location.origin}${waWebhookPath}`;
                        void navigator.clipboard?.writeText(url);
                        setNotice('Webhook Callback URL copied!');
                      }}
                      className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-[#0F2A5F] hover:bg-slate-100"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-700">
                      {t(lang, 'waVerifyTokenLabel')} (hub.verify_token)
                    </label>
                    {state.whatsappBusiness?.verifyTokenConfigured && (
                      <button
                        type="button"
                        disabled={waSavingConfig}
                        onClick={() => void handleSaveWhatsAppConfig('verifyToken')}
                        className="text-[10px] font-bold text-red-600 hover:underline"
                      >
                        Clear ({state.whatsappBusiness.maskedVerifyToken})
                      </button>
                    )}
                  </div>
                  <input
                    type="password"
                    autoComplete="off"
                    value={waVerifyTokenInput}
                    onChange={(e) => setWaVerifyTokenInput(e.target.value)}
                    placeholder={
                      state.whatsappBusiness?.verifyTokenConfigured
                        ? `Configured (${state.whatsappBusiness.maskedVerifyToken}) — enter to update`
                        : 'Set hub.verify_token secret'
                    }
                    className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-xs"
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-700">
                      {t(lang, 'waAppSecretLabel')} (X-Hub-Signature-256)
                    </label>
                    {state.whatsappBusiness?.appSecretConfigured && (
                      <button
                        type="button"
                        disabled={waSavingConfig}
                        onClick={() => void handleSaveWhatsAppConfig('appSecret')}
                        className="text-[10px] font-bold text-red-600 hover:underline"
                      >
                        Clear (SET)
                      </button>
                    )}
                  </div>
                  <input
                    type="password"
                    autoComplete="off"
                    value={waAppSecretInput}
                    onChange={(e) => setWaAppSecretInput(e.target.value)}
                    placeholder={
                      state.whatsappBusiness?.appSecretConfigured
                        ? 'Configured (HMAC active) — enter to replace'
                        : 'Meta App Secret for HMAC-SHA256 verification'
                    }
                    className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={waWebhookEnabled}
                    onChange={(e) => setWaWebhookEnabled(e.target.checked)}
                    className="h-4 w-4 accent-emerald-600"
                  />
                  <span>{t(lang, 'webhookEnabledLabel')}</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={waRequireWebhookSig}
                    onChange={(e) => setWaRequireWebhookSig(e.target.checked)}
                    className="h-4 w-4 accent-[#0F2A5F]"
                  />
                  <span>{t(lang, 'webhookStrictSigLabel')}</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={waWebhookAutoReplyEnabled}
                    onChange={(e) => setWaWebhookAutoReplyEnabled(e.target.checked)}
                    className="h-4 w-4 accent-emerald-600"
                  />
                  <span>{t(lang, 'webhookAutoReplyLabel')}</span>
                </label>
              </div>

              <div>
                <p className="mb-1.5 text-xs font-semibold text-slate-700">{t(lang, 'webhookFieldsLabel')}</p>
                <div className="flex flex-wrap gap-2">
                  {(['messages', 'statuses', 'message_template_status_update'] as const).map((field) => {
                    const active = waWebhookFields.includes(field);
                    return (
                      <label
                        key={field}
                        className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold ${
                          active
                            ? 'border-[#0F2A5F] bg-[#0F2A5F]/5 text-[#0F2A5F]'
                            : 'border-slate-200 bg-white text-slate-600'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={active}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setWaWebhookFields((prev) => Array.from(new Set([...prev, field])));
                            } else {
                              setWaWebhookFields((prev) => {
                                const next = prev.filter((f) => f !== field);
                                return next.length > 0 ? next : ['messages'];
                              });
                            }
                          }}
                          className="h-3.5 w-3.5 accent-[#0F2A5F]"
                        />
                        <span>{field}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    {t(lang, 'webhookCustomerReplyLabel')}
                  </label>
                  <textarea
                    rows={2}
                    value={waWebhookCustReply}
                    onChange={(e) => setWaWebhookCustReply(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 p-2.5 text-xs text-slate-800 outline-none focus:border-[#0F2A5F]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    {t(lang, 'webhookDriverReplyLabel')}
                  </label>
                  <textarea
                    rows={2}
                    value={waWebhookDrvReply}
                    onChange={(e) => setWaWebhookDrvReply(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 p-2.5 text-xs text-slate-800 outline-none focus:border-[#0F2A5F]"
                  />
                </div>
              </div>

              {waTestWebhookResult && (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs ${
                    waTestWebhookResult.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                  }`}
                >
                  <strong>{waTestWebhookResult.status}:</strong> {waTestWebhookResult.message}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                <p className="text-[11px] text-slate-500">
                  Changes to route path, verify token, HMAC policy &amp; auto-replies apply immediately on the server.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={waTestingWebhook}
                    onClick={() => void handleTestWhatsAppWebhook()}
                    className="h-9 rounded-lg border border-[#0F2A5F] bg-white px-3.5 text-xs font-bold text-[#0F2A5F] hover:bg-slate-50 disabled:opacity-50"
                  >
                    {waTestingWebhook ? 'Testing...' : t(lang, 'webhookTestBtn')}
                  </button>
                  <button
                    type="button"
                    disabled={waSavingConfig}
                    onClick={() => void handleSaveWhatsAppConfig()}
                    className="h-9 rounded-lg bg-[#0F2A5F] px-4 text-xs font-bold text-white hover:bg-[#16387A] disabled:opacity-50"
                  >
                    {t(lang, 'webhookSaveBtn')}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* WhatsApp Login OTP Setup & Delivery Test */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-[#0F2A5F]" />
                  <h3 className="font-display text-base font-bold text-slate-900">
                    {t(lang, 'whatsappOtpSetupTitle')}
                  </h3>
                  <span className="rounded-md bg-emerald-100 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-800">
                    WHATSAPP OTP ACTIVE
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500">{t(lang, 'whatsappOtpSetupSubtitle')}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="rounded-md bg-slate-100 px-2.5 py-1 font-mono font-semibold text-slate-700">
                  Total OTPs Dispatched: {state.whatsappBusiness?.totalOtpSent ?? 0}
                </span>
                <span className="rounded-md bg-emerald-50 border border-emerald-200 px-2.5 py-1 font-mono font-semibold text-emerald-800">
                  Active Code: {state.whatsappBusiness?.otpCodeLength ?? waOtpCodeLength}-digit ·{' '}
                  {state.whatsappBusiness?.otpExpiryMinutes ?? waOtpExpiryMinutes}m expiry
                </span>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="space-y-3 lg:col-span-7">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                      OTP Code Length
                    </label>
                    <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs font-bold">
                      {([4, 6] as const).map((len) => (
                        <button
                          key={len}
                          type="button"
                          onClick={() => setWaOtpCodeLength(len)}
                          className={`rounded-md py-1.5 transition-colors ${
                            waOtpCodeLength === len
                              ? 'bg-[#0F2A5F] text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {len} Digits
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                      OTP Expiry Window
                    </label>
                    <select
                      value={waOtpExpiryMinutes}
                      onChange={(e) => setWaOtpExpiryMinutes(Number(e.target.value))}
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800"
                    >
                      <option value={2}>2 minutes</option>
                      <option value={5}>5 minutes</option>
                      <option value={10}>10 minutes</option>
                      <option value={15}>15 minutes</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs font-semibold text-slate-800">
                    <input
                      type="checkbox"
                      checked={waRequireRegOtp}
                      onChange={(e) => setWaRequireRegOtp(e.target.checked)}
                      className="h-4 w-4 accent-emerald-600"
                    />
                    <span>{t(lang, 'regOtpToggleLabel')} (Rider & Captain)</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800">
                    <input
                      type="checkbox"
                      checked={waAdminDemoOtpEnabled}
                      onChange={(e) => setWaAdminDemoOtpEnabled(e.target.checked)}
                      className="h-4 w-4 accent-[#0F2A5F]"
                    />
                    <span>{t(lang, 'adminDemoOtpToggle')}</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                      Meta Auth Template Name (Optional)
                    </label>
                    <input
                      value={waOtpTemplateName}
                      onChange={(e) => setWaOtpTemplateName(e.target.value)}
                      placeholder="e.g. yatra_login_otp"
                      className="h-9 w-full rounded-lg border border-slate-200 px-3 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                      {t(lang, 'otpTemplateLangLabel')}
                    </label>
                    <select
                      value={waOtpTemplateLang}
                      onChange={(e) => setWaOtpTemplateLang(e.target.value as 'en_US' | 'en' | 'hi')}
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800"
                    >
                      <option value="en_US">English (US) · en_US</option>
                      <option value="en">English · en</option>
                      <option value="hi">Hindi · hi</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                      Admin WhatsApp Phone (for Admin Login OTP)
                    </label>
                    <input
                      value={waAdminPhone}
                      onChange={(e) => setWaAdminPhone(e.target.value)}
                      placeholder="+91 98300 00112"
                      className="h-9 w-full rounded-lg border border-slate-200 px-3 font-mono text-xs"
                    />
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={waOtpTemplateIncludeBtn}
                    onChange={(e) => setWaOtpTemplateIncludeBtn(e.target.checked)}
                    className="h-4 w-4 accent-[#0F2A5F]"
                  />
                  <span>{t(lang, 'otpTemplateBtnToggle')}</span>
                </label>

                <div className="rounded-xl border border-slate-200 bg-slate-50/90 p-3 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-900">{t(lang, 'otpTemplateGuideTitle')}</span>
                    <button
                      type="button"
                      onClick={() => {
                        const sampleText =
                          waOtpTemplateLang === 'hi'
                            ? `*{{1}}* YATRA के लिए आपका सत्यापन कोड है। अपनी सुरक्षा के लिए इसे किसी के साथ साझा न करें। यह कोड ${waOtpExpiryMinutes} मिनट में समाप्त हो जाएगा।`
                            : `*{{1}}* is your verification code for YATRA. For your security, do not share this code. This code expires in ${waOtpExpiryMinutes} minutes.`;
                        if (typeof navigator !== 'undefined' && navigator.clipboard) {
                          void navigator.clipboard.writeText(sampleText).then(() => {
                            setNotice('WhatsApp Authentication Template text copied for Meta Business Manager!');
                          });
                        }
                      }}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 text-[11px] font-bold text-[#0F2A5F] hover:bg-slate-100"
                    >
                      <span>{t(lang, 'otpTemplateCopyBtn')}</span>
                    </button>
                  </div>
                  <p className="mt-1 font-mono text-[10px] text-slate-600">
                    Category: Authentication · Name: {waOtpTemplateName.trim() || 'yatra_login_otp'} · Lang:{' '}
                    {waOtpTemplateLang} · Button: {waOtpTemplateIncludeBtn ? 'Copy code ({{1}})' : 'None (Body only)'}
                  </p>
                  <p className="mt-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 font-mono text-[11px] text-slate-800">
                    {waOtpTemplateLang === 'hi'
                      ? `*{{1}}* YATRA के लिए आपका सत्यापन कोड है। अपनी सुरक्षा के लिए इसे किसी के साथ साझा न करें। यह कोड ${waOtpExpiryMinutes} मिनट में समाप्त हो जाएगा।`
                      : `*{{1}}* is your verification code for YATRA. For your security, do not share this code. This code expires in ${waOtpExpiryMinutes} minutes.`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <p className="text-[11px] text-slate-500">
                    OTP codes are automatically masked in WhatsApp logs and rate-limited (5 verify attempts).
                  </p>
                  <button
                    type="button"
                    disabled={waSavingConfig}
                    onClick={() => void handleSaveWhatsAppConfig()}
                    className="h-9 rounded-lg bg-[#0F2A5F] px-4 text-xs font-bold text-white hover:bg-[#16387A] disabled:opacity-50"
                  >
                    {t(lang, 'whatsappConfigSaveBtn')}
                  </button>
                </div>
              </div>

              <div className="flex flex-col justify-between rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 lg:col-span-5">
                <div>
                  <p className="text-xs font-bold text-slate-900">Send Test WhatsApp OTP</p>
                  <p className="mt-0.5 text-[11px] text-slate-600">
                    Verify Meta Cloud API template/text delivery or local 24/7 relay preview before login.
                  </p>
                  <div className="mt-3 flex gap-2">
                    <input
                      value={waTestOtpPhone}
                      onChange={(e) => setWaTestOtpPhone(e.target.value)}
                      placeholder="+91 98301 44512"
                      className="h-9 flex-1 rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs"
                    />
                    <button
                      type="button"
                      disabled={waTestingOtp || !waTestOtpPhone.trim()}
                      onClick={() => void handleSendTestWhatsAppOtp()}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#1fb858] px-3 text-xs font-bold text-white hover:bg-[#199e4b] disabled:opacity-50 shrink-0"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>Test OTP</span>
                    </button>
                  </div>
                </div>

                {waTestOtpResult && (
                  <div
                    className={`mt-3 rounded-lg border px-3 py-2 text-[11px] ${
                      waTestOtpResult.ok
                        ? 'border-emerald-300 bg-white text-emerald-900'
                        : 'border-red-300 bg-red-50 text-red-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 font-bold">
                      <span>{waTestOtpResult.deliveryStatus}</span>
                      <span className="font-mono">{waTestOtpResult.maskedTarget}</span>
                    </div>
                    {waTestOtpResult.wamid && (
                      <p className="mt-0.5 truncate font-mono text-[10px] text-slate-500">
                        WAMID: {waTestOtpResult.wamid}
                      </p>
                    )}
                    {waTestOtpResult.previewCode && (
                      <p className="mt-0.5 font-mono font-semibold text-[#0F2A5F]">
                        Relay Preview Code: {waTestOtpResult.previewCode}
                      </p>
                    )}
                    {waTestOtpResult.errorDetail && (
                      <p className="mt-1 rounded border border-red-200 bg-white/90 px-2 py-1 font-mono text-[10px] text-red-700">
                        Meta Error: {waTestOtpResult.errorDetail}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Unified Driver & Customer 24/7 Tracking Workspace */}
          {(() => {
            const allContacts = state.whatsappTrackedContacts ?? [];
            const q = waSearchQuery.trim().toLowerCase();
            const filteredContacts = allContacts.filter((c) => {
              if (waRoleFilter !== 'ALL' && c.role !== waRoleFilter) return false;
              if (!q) return true;
              return (
                c.name.toLowerCase().includes(q) ||
                c.phone.toLowerCase().includes(q) ||
                c.id.toLowerCase().includes(q) ||
                c.locationLabel.toLowerCase().includes(q) ||
                (c.vehiclePlate ?? '').toLowerCase().includes(q)
              );
            });
            const selectedContact =
              filteredContacts.find((c) => c.key === selectedWaContactKey) ??
              allContacts.find((c) => c.key === selectedWaContactKey) ??
              filteredContacts[0] ??
              null;

            return (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                {/* Left Directory: All Drivers & Customers */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4 lg:col-span-5">
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: 'ALL', label: `${t(lang, 'whatsappAllContacts')} (${allContacts.length})` },
                        {
                          id: 'user',
                          label: `${t(lang, 'whatsappOnlyCustomers')} (${allContacts.filter((c) => c.role === 'user').length})`,
                        },
                        {
                          id: 'driver',
                          label: `${t(lang, 'whatsappOnlyDrivers')} (${allContacts.filter((c) => c.role === 'driver').length})`,
                        },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setWaRoleFilter(f.id)}
                        className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                          waRoleFilter === f.id
                            ? 'bg-[#0F2A5F] text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <div className="relative mt-3">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                    <input
                      value={waSearchQuery}
                      onChange={(e) => setWaSearchQuery(e.target.value)}
                      placeholder={t(lang, 'whatsappSearchPlaceholder')}
                      className="h-9 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-xs"
                    />
                  </div>

                  <div className="mt-3 max-h-[540px] space-y-2 overflow-y-auto pr-1">
                    {filteredContacts.map((c) => {
                      const isSelected = selectedContact?.key === c.key;
                      return (
                        <button
                          key={c.key}
                          type="button"
                          onClick={() => setSelectedWaContactKey(c.key)}
                          className={`w-full rounded-xl border p-3 text-left transition-colors ${
                            isSelected
                              ? 'border-[#0F2A5F] bg-[#0F2A5F]/5'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-extrabold uppercase ${
                                    c.role === 'driver'
                                      ? 'bg-amber-100 text-amber-900'
                                      : 'bg-blue-100 text-blue-900'
                                  }`}
                                >
                                  {c.role === 'driver' ? 'DRIVER' : 'CUSTOMER'}
                                </span>
                                <span className="text-xs font-bold text-slate-900">{c.name}</span>
                              </div>
                              <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                                {c.phone} {c.vehiclePlate ? `· ${c.vehiclePlate}` : ''}
                              </p>
                            </div>
                            <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-800">
                              WA ({c.whatsappMessages.length})
                            </span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px]">
                            <span className="truncate text-slate-600">{c.locationLabel}</span>
                            <span
                              className={`rounded px-1.5 py-0.5 font-mono font-bold ${
                                c.activeSosId
                                  ? 'bg-red-100 text-red-700'
                                  : c.isOnline
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {c.statusLabel}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Right Panel: Full 360° Tracked Details + Live WhatsApp Business Thread */}
                <div className="space-y-4 lg:col-span-7">
                  {selectedContact ? (
                    <>
                      {/* Complete Tracked Details Dossier */}
                      <div className="rounded-2xl border border-slate-200 bg-white p-5">
                        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`rounded px-2 py-0.5 font-mono text-[10px] font-extrabold uppercase ${
                                  selectedContact.role === 'driver'
                                    ? 'bg-amber-100 text-amber-900'
                                    : 'bg-blue-100 text-blue-900'
                                }`}
                              >
                                {selectedContact.role === 'driver' ? 'DRIVER DOSSIER' : 'CUSTOMER DOSSIER'}
                              </span>
                              <h4 className="font-display text-base font-bold text-slate-900">
                                {selectedContact.name}
                              </h4>
                              <span className="font-mono text-xs text-slate-500">
                                ({selectedContact.id})
                              </span>
                            </div>
                            <p className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-600">
                              <span className="inline-flex items-center gap-1 font-mono">
                                <Phone className="h-3.5 w-3.5 text-[#0F2A5F]" />
                                {selectedContact.phone}
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="h-3.5 w-3.5 text-[#0F2A5F]" />
                                {selectedContact.locationLabel} ({selectedContact.lat.toFixed(4)},{' '}
                                {selectedContact.lng.toFixed(4)})
                              </span>
                            </p>
                          </div>

                          {selectedContact.role === 'driver' && (
                            <button
                              type="button"
                              onClick={() => {
                                setTab('drivers');
                                void handleSearchCaptain(selectedContact.vehiclePlate || selectedContact.name, selectedContact.id);
                              }}
                              className="rounded-lg border border-[#0F2A5F] px-3 py-1.5 text-[11px] font-bold text-[#0F2A5F] hover:bg-[#0F2A5F]/5"
                            >
                              Inspect Driver Full Profile
                            </button>
                          )}
                        </div>

                        {selectedContact.role === 'driver' ? (
                          <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                            <div className="rounded-xl border border-slate-100 bg-slate-50 p-2.5">
                              <p className="text-[10px] font-semibold text-slate-500">Vehicle & Plate</p>
                              <p className="mt-0.5 font-bold uppercase text-slate-900">
                                {selectedContact.vehicleType} · {selectedContact.vehiclePlate}
                              </p>
                            </div>
                            <div className="rounded-xl border border-slate-100 bg-slate-50 p-2.5">
                              <p className="text-[10px] font-semibold text-slate-500">KYC & Account</p>
                              <p className="mt-0.5 font-bold text-slate-900">
                                {selectedContact.kycStatus} · {selectedContact.accountStatus}
                              </p>
                            </div>
                            <div className="rounded-xl border border-slate-100 bg-slate-50 p-2.5">
                              <p className="text-[10px] font-semibold text-slate-500">Daily ₹15 Pass</p>
                              <p
                                className={`mt-0.5 font-bold ${
                                  selectedContact.dailyFeePaid ? 'text-emerald-700' : 'text-red-700'
                                }`}
                              >
                                {selectedContact.dailyFeePaid ? 'PAID (ACTIVE)' : 'UNPAID'}
                              </p>
                            </div>
                            <div className="rounded-xl border border-slate-100 bg-slate-50 p-2.5">
                              <p className="text-[10px] font-semibold text-slate-500">Today & Wallet</p>
                              <p className="mt-0.5 font-mono font-bold text-slate-900">
                                ₹{selectedContact.earningsToday ?? 0} · {selectedContact.ridesCompletedToday ?? 0} trips
                              </p>
                            </div>
                          </div>
                        ) : (
                          <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                            <div className="rounded-xl border border-slate-100 bg-slate-50 p-2.5">
                              <p className="text-[10px] font-semibold text-slate-500">Home & Work</p>
                              <p className="mt-0.5 truncate font-semibold text-slate-900">
                                {selectedContact.homeLabel}
                              </p>
                            </div>
                            <div className="rounded-xl border border-slate-100 bg-slate-50 p-2.5">
                              <p className="text-[10px] font-semibold text-slate-500">Wallet Balance</p>
                              <p className="mt-0.5 flex items-center gap-1 font-mono font-bold text-slate-900">
                                <Wallet className="h-3.5 w-3.5 text-[#0F2A5F]" />
                                ₹{selectedContact.walletBalance ?? 0}
                              </p>
                            </div>
                            <div className="rounded-xl border border-slate-100 bg-slate-50 p-2.5">
                              <p className="text-[10px] font-semibold text-slate-500">Total Rides</p>
                              <p className="mt-0.5 font-mono font-bold text-slate-900">
                                {selectedContact.totalRidesCount ?? 0} trips
                              </p>
                            </div>
                            <div className="rounded-xl border border-slate-100 bg-slate-50 p-2.5">
                              <p className="text-[10px] font-semibold text-slate-500">Open Complaints / SOS</p>
                              <p
                                className={`mt-0.5 font-bold ${
                                  selectedContact.activeSosId || (selectedContact.openComplaintsCount ?? 0) > 0
                                    ? 'text-red-700'
                                    : 'text-emerald-700'
                                }`}
                              >
                                {selectedContact.activeSosId
                                  ? `SOS ${selectedContact.activeSosId}`
                                  : `${selectedContact.openComplaintsCount ?? 0} open`}
                              </p>
                            </div>
                          </div>
                        )}

                        {selectedContact.activeRideSummary && (
                          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-950">
                            <span className="font-semibold">
                              Active Ride {selectedContact.activeRideId}: {selectedContact.activeRideSummary}
                            </span>
                            <ShieldCheck className="h-4 w-4 shrink-0 text-blue-700" />
                          </div>
                        )}
                      </div>

                      {/* WhatsApp Business 24/7 Message Stream & Direct Reply */}
                      <div className="rounded-2xl border border-slate-200 bg-white p-5">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                          <h4 className="flex items-center gap-1.5 font-display text-sm font-bold text-slate-900">
                            <MessageSquare className="h-4 w-4 text-[#1fb858]" />
                            <span>WhatsApp Business 24/7 Log · {selectedContact.name}</span>
                          </h4>
                          <span className="rounded bg-emerald-100 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-800">
                            24/7 SUPPORT SYNCED
                          </span>
                        </div>

                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {(selectedContact.role === 'driver'
                            ? [
                                `Namaste Captain ${selectedContact.name}, your KYC & ${selectedContact.vehiclePlate} status is verified on YATRA 24/7.`,
                                `Reminder: Renew Daily ₹15 pass to stay ACTIVE for instant ride dispatch.`,
                                `24/7 Ops Desk checking in — let us know if you need route or payout help.`,
                              ]
                            : [
                                `Namaste ${selectedContact.name}, YATRA 24/7 Care is tracking your support request now.`,
                                `Your ride & billing check is complete. Reply here on WhatsApp anytime 24/7.`,
                                `Safety Team Update: Your live GPS & trip protection is active.`,
                              ]
                          ).map((tpl) => (
                            <button
                              key={tpl}
                              type="button"
                              onClick={() => setWaReplyText(tpl)}
                              className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                            >
                              {tpl.slice(0, 48)}...
                            </button>
                          ))}
                        </div>

                        <div className="mt-3 max-h-60 space-y-2 overflow-y-auto rounded-xl border border-slate-100 bg-slate-50 p-3">
                          {selectedContact.whatsappMessages.length === 0 ? (
                            <p className="py-6 text-center text-xs text-slate-500">
                              No WhatsApp messages logged for {selectedContact.name} yet. Send a message below to initiate 24/7 WhatsApp support.
                            </p>
                          ) : (
                            selectedContact.whatsappMessages
                              .slice()
                              .reverse()
                              .map((m) => (
                                <div
                                  key={m.id}
                                  className={`rounded-lg px-3 py-2 text-xs ${
                                    m.direction === 'OUTBOUND'
                                      ? 'ml-8 bg-[#0F2A5F] text-white'
                                      : 'mr-8 border border-emerald-200 bg-white text-slate-900'
                                  }`}
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] opacity-85">
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-bold">
                                        {m.direction === 'OUTBOUND' ? 'YATRA WhatsApp 24/7' : m.partyName}
                                      </span>
                                      <span className="rounded bg-black/15 px-1.5 py-0.5 font-mono text-[9px]">
                                        {m.category}
                                      </span>
                                      <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[9px]">
                                        {m.deliveryStatus}
                                      </span>
                                    </div>
                                    <span>
                                      {new Date(m.timestamp).toLocaleTimeString('en-IN', {
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      })}
                                    </span>
                                  </div>
                                  <p className="mt-1">{m.text}</p>
                                </div>
                              ))
                          )}
                        </div>

                        <div className="mt-3 flex gap-2">
                          <input
                            value={waReplyText}
                            onChange={(e) => setWaReplyText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                void handleSendWhatsAppMessage(selectedContact.role, selectedContact.id);
                              }
                            }}
                            placeholder={`Message ${selectedContact.name} on WhatsApp (${selectedContact.phone})...`}
                            className="h-10 flex-1 rounded-lg border border-slate-200 px-3 text-xs"
                          />
                          <button
                            type="button"
                            disabled={waSendingMsg || !waReplyText.trim()}
                            onClick={() =>
                              void handleSendWhatsAppMessage(selectedContact.role, selectedContact.id)
                            }
                            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#25D366] px-4 text-xs font-bold text-slate-950 hover:bg-[#1fb858] disabled:opacity-50"
                          >
                            <Send className="h-3.5 w-3.5" />
                            <span>{t(lang, 'whatsappSendBtn')}</span>
                          </button>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                      No matching Drivers or Customers found.
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Floating Real-Time Critical Event Toast Stack */}
      {liveToasts.length > 0 && (
        <div className="fixed bottom-5 right-5 z-50 flex w-full max-w-sm flex-col gap-2.5 px-4 sm:px-0">
          {liveToasts.map((toast) => (
            <div
              key={toast.id}
              className={`rounded-xl border-2 p-3.5 shadow-xl backdrop-blur-md ${
                toast.severity === 'critical'
                  ? 'border-red-500 bg-red-50/95 text-red-950'
                  : 'border-amber-400 bg-amber-50/95 text-amber-950'
              }`}
            >
              <div className="flex items-start justify-between gap-2.5 text-xs">
                <div className="flex items-start gap-2">
                  {toast.category === 'SOS' ? (
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  ) : toast.category === 'KYC_PENDING' ? (
                    <FileCheck2 className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  )}
                  <div>
                    <p className="font-mono text-[10px] font-extrabold uppercase tracking-wide opacity-80">
                      {toast.category.replace('_', ' ')} · LIVE ALERT
                    </p>
                    <p className="mt-0.5 font-bold">{toast.title}</p>
                    <p className="mt-0.5 text-[11px] opacity-90">{toast.message}</p>
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleInspectNotification(toast)}
                        className="rounded-md bg-[#0F2A5F] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#16387A]"
                      >
                        {t(lang, 'openAlertAction')}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleMarkNotificationRead(toast.id)}
                        className="rounded-md border border-current/25 bg-white/70 px-2.5 py-1 text-[11px] font-semibold"
                      >
                        {t(lang, 'acknowledgeAlert')}
                      </button>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setLiveToasts((prev) => prev.filter((item) => item.id !== toast.id))}
                  className="rounded p-0.5 opacity-70 hover:opacity-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Admin Captain KYC Update Modal */}
      {editingKycDriver && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  {t(lang, 'editKycAdmin')} · {editingKycDriver.name}
                </h3>
                <p className="font-mono text-[11px] text-slate-500">
                  {t(lang, 'driverIdLabel')}: {editingKycDriver.id} · {editingKycDriver.phone}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingKycDriver(null)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">KYC Status</label>
                  <select
                    value={editKycStatus}
                    onChange={(e) => setEditKycStatus(e.target.value as KycStatus)}
                    className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 font-semibold"
                  >
                    <option value="PENDING">PENDING</option>
                    <option value="APPROVED">APPROVED (Activate ID)</option>
                    <option value="REJECTED">REJECTED (Inactive)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">
                    {t(lang, 'kycVehicleType')}
                  </label>
                  <select
                    value={editVehicleType}
                    onChange={(e) => setEditVehicleType(e.target.value as VehicleType)}
                    className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 font-semibold"
                  >
                    <option value="bike">{t(lang, 'bike')}</option>
                    <option value="toto">{t(lang, 'toto')}</option>
                    <option value="car">{t(lang, 'cab')}</option>
                    <option value="parcel">{t(lang, 'parcel')}</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">
                    {t(lang, 'vehicleModelName')}
                  </label>
                  <input
                    value={editVehicleName}
                    onChange={(e) => setEditVehicleName(e.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-200 px-3"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">
                    {t(lang, 'vehiclePlateLabel')}
                  </label>
                  <input
                    value={editVehiclePlate}
                    onChange={(e) => setEditVehiclePlate(e.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono uppercase"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Aadhaar Number</label>
                  <input
                    value={editAadhaar}
                    onChange={(e) => setEditAadhaar(e.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Driving Licence</label>
                  <input
                    value={editLicence}
                    onChange={(e) => setEditLicence(e.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Bank Account</label>
                  <input
                    value={editBankAccount}
                    onChange={(e) => setEditBankAccount(e.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">UPI ID</label>
                  <input
                    value={editUpiId}
                    onChange={(e) => setEditUpiId(e.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => setEditingKycDriver(null)}
                  className="h-10 rounded-lg border border-slate-200 px-4 font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {t(lang, 'cancelEdit')}
                </button>
                <button
                  type="button"
                  disabled={savingKyc}
                  onClick={() => void handleSaveAdminKyc()}
                  className="h-10 rounded-lg bg-[#0F2A5F] px-5 font-bold text-white hover:bg-[#16387A] disabled:opacity-60"
                >
                  {savingKyc ? 'Saving...' : t(lang, 'saveKycAdmin')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
