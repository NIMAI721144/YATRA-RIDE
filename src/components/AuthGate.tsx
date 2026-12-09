import { useCallback, useEffect, useState } from 'react';
import { LocateFixed, Mail, MessageSquare, ShieldCheck, Smartphone, UserCheck } from 'lucide-react';
import { INDIA_LOCATIONS } from '../data/indiaLocations';
import { t } from '../i18n';
import type { AppLang, PortalRole } from '../types';
import { detectLiveLocation } from '../utils/detectCaptainArea';
import { useFirebase } from './FirebaseContext';

interface WhatsAppOtpPublicStatus {
  otpEnabled: boolean;
  requireRegistrationOtp: boolean;
  adminDemoOtpEnabled?: boolean;
  otpCodeLength: 4 | 6;
  otpExpiryMinutes: number;
  cloudApiConnected: boolean;
  emailOtpEnabled?: boolean;
  emailDeliveryConfigured?: boolean;
  googleSignInEnabled?: boolean;
  businessNumber: string;
  adminPhoneConfigured: boolean;
  adminEmailConfigured?: boolean;
  templateConfigured: boolean;
}

interface AuthGateProps {
  lang: AppLang;
  selectedRole: PortalRole;
  onSelectRole: (role: PortalRole) => void;
  onAuthenticated: (role: PortalRole, token: string, name: string) => void;
}

export function AuthGate({
  lang,
  selectedRole,
  onSelectRole,
  onAuthenticated,
}: AuthGateProps) {
  const { signInWithGoogle } = useFirebase();
  const [loginChannel, setLoginChannel] = useState<'whatsapp' | 'email'>('whatsapp');
  const [adminLoginChannel, setAdminLoginChannel] = useState<'whatsapp' | 'email'>('whatsapp');
  const [phone, setPhone] = useState(
    selectedRole === 'driver' ? '+91 98312 77801' : '+91 98301 44512'
  );
  const [emailInput, setEmailInput] = useState(
    selectedRole === 'driver' ? 'rohan.das@yatra.in' : 'ananya.sen@example.com'
  );
  const [adminEmail, setAdminEmail] = useState('admin@yatra');
  const [adminWhatsappPhone, setAdminWhatsappPhone] = useState('+91 98300 00112');
  const [adminOtpEmail, setAdminOtpEmail] = useState('admin@yatra.in');
  const [adminPasscode, setAdminPasscode] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [demoOtp, setDemoOtp] = useState<string | null>(null);
  const [otpSent, setOtpSent] = useState(false);
  const [otpLength, setOtpLength] = useState<4 | 6>(6);
  const [whatsappOtpStatus, setWhatsappOtpStatus] = useState<WhatsAppOtpPublicStatus | null>(null);
  const [otpDeliveryInfo, setOtpDeliveryInfo] = useState<{
    channel?: 'whatsapp' | 'email';
    maskedTarget?: string;
    relayPreview?: boolean;
    businessNumber?: string;
    cloudFallbackNotice?: string;
    demoOtpFallback?: boolean;
    expiryMinutes: number;
  } | null>(null);
  const [resendCooldownSec, setResendCooldownSec] = useState(0);
  const [adminMode, setAdminMode] = useState<'env' | 'claimed' | 'first-run-claim'>('first-run-claim');
  const [driverAuthMode, setDriverAuthMode] = useState<'login' | 'register'>('login');
  const [drvRegChannel, setDrvRegChannel] = useState<'whatsapp' | 'email'>('whatsapp');
  const [regName, setRegName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [drvRegEmail, setDrvRegEmail] = useState('');
  const [regArea, setRegArea] = useState('Kolkata, West Bengal');
  const [regGender, setRegGender] = useState<'M' | 'F'>('M');
  const [regVehicleType, setRegVehicleType] = useState<'bike' | 'toto' | 'car'>('bike');
  const [regVehicleName, setRegVehicleName] = useState('');
  const [regVehiclePlate, setRegVehiclePlate] = useState('');
  const [regCoords, setRegCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [detectingArea, setDetectingArea] = useState(false);
  const [areaNotice, setAreaNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);
  const [detectedLiveArea, setDetectedLiveArea] = useState<{
    lat: number;
    lng: number;
    areaName: string;
  } | null>(null);
  const [userAuthMode, setUserAuthMode] = useState<'login' | 'register'>('login');
  const [userRegChannel, setUserRegChannel] = useState<'whatsapp' | 'email'>('whatsapp');
  const [userRegName, setUserRegName] = useState('');
  const [userRegPhone, setUserRegPhone] = useState('');
  const [userRegEmail, setUserRegEmail] = useState('');
  const [userRegArea, setUserRegArea] = useState('Kolkata, West Bengal');
  const [userRegCoords, setUserRegCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [userRegOtp, setUserRegOtp] = useState('');
  const [userRegOtpSent, setUserRegOtpSent] = useState(false);
  const [userRegDemoOtp, setUserRegDemoOtp] = useState<string | null>(null);
  const [userRegOtpInfo, setUserRegOtpInfo] = useState<{
    channel?: 'whatsapp' | 'email';
    maskedTarget?: string;
    relayPreview?: boolean;
    expiryMinutes: number;
  } | null>(null);
  const [drvRegOtp, setDrvRegOtp] = useState('');
  const [drvRegOtpSent, setDrvRegOtpSent] = useState(false);
  const [drvRegDemoOtp, setDrvRegDemoOtp] = useState<string | null>(null);
  const [drvRegOtpInfo, setDrvRegOtpInfo] = useState<{
    channel?: 'whatsapp' | 'email';
    maskedTarget?: string;
    relayPreview?: boolean;
    expiryMinutes: number;
  } | null>(null);
  const [regResendCooldownSec, setRegResendCooldownSec] = useState(0);
  const [userEditedRegArea, setUserEditedRegArea] = useState(false);
  const [driverEditedRegArea, setDriverEditedRegArea] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleDetectRegistrationArea = useCallback(
    async (target: 'user' | 'driver' | 'both', explicitTap: boolean) => {
      setDetectingArea(true);
      if (explicitTap) {
        setAreaNotice(null);
      }
      try {
        const res = await detectLiveLocation({ lang, allowIpFallback: true });
        if (res.ok) {
          setDetectedLiveArea({ lat: res.lat, lng: res.lng, areaName: res.areaName });
          if (target === 'driver' || (target === 'both' && !driverEditedRegArea)) {
            setRegArea(res.areaName);
            setRegCoords({ lat: res.lat, lng: res.lng });
          }
          if (target === 'user' || (target === 'both' && !userEditedRegArea)) {
            setUserRegArea(res.areaName);
            setUserRegCoords({ lat: res.lat, lng: res.lng });
          }
          setAreaNotice({
            tone: 'ok',
            text: `${t(lang, 'gpsDetectedNotice')}: ${res.areaName}`,
          });
        } else if (explicitTap) {
          setAreaNotice({
            tone: 'warn',
            text: res.reason === 'denied' ? t(lang, 'gpsDeniedNotice') : t(lang, 'gpsUnavailableNotice'),
          });
        }
      } finally {
        setDetectingArea(false);
      }
    },
    [lang, driverEditedRegArea, userEditedRegArea]
  );

  // Auto-detect User and Captain area immediately on portal entry screen
  useEffect(() => {
    void handleDetectRegistrationArea('both', false);
    // Run automatically on mount & language switch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang]);

  useEffect(() => {
    if (selectedRole === 'driver' && driverAuthMode === 'register' && !driverEditedRegArea && !detectedLiveArea) {
      void handleDetectRegistrationArea('driver', false);
    } else if (selectedRole === 'user' && userAuthMode === 'register' && !userEditedRegArea && !detectedLiveArea) {
      void handleDetectRegistrationArea('user', false);
    }
  }, [
    selectedRole,
    driverAuthMode,
    userAuthMode,
    driverEditedRegArea,
    userEditedRegArea,
    detectedLiveArea,
    handleDetectRegistrationArea,
  ]);

  useEffect(() => {
    setError(null);
    setOtpSent(false);
    setDemoOtp(null);
    setOtpInput('');
    setOtpDeliveryInfo(null);
    setResendCooldownSec(0);
    if (selectedRole === 'driver') {
      setPhone('+91 98312 77801');
      setEmailInput('rohan.das@yatra.in');
    }
    if (selectedRole === 'user') {
      setPhone('+91 98301 44512');
      setEmailInput('ananya.sen@example.com');
    }
    if (selectedRole === 'admin') {
      setLoginChannel('whatsapp');
    }
  }, [selectedRole]);

  useEffect(() => {
    if (resendCooldownSec <= 0) return;
    const timer = window.setTimeout(() => {
      setResendCooldownSec((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldownSec]);

  useEffect(() => {
    if (regResendCooldownSec <= 0) return;
    const timer = window.setTimeout(() => {
      setRegResendCooldownSec((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [regResendCooldownSec]);

  useEffect(() => {
    fetch('/api/auth/admin/status')
      .then((r) => r.json())
      .then((data: { mode?: 'env' | 'claimed' | 'first-run-claim' }) => {
        if (data.mode) setAdminMode(data.mode);
      })
      .catch(() => {});
  }, [selectedRole]);

  useEffect(() => {
    fetch('/api/auth/whatsapp-otp/status')
      .then((r) => r.json())
      .then((data: WhatsAppOtpPublicStatus) => {
        setWhatsappOtpStatus(data);
        if (data.otpCodeLength === 4 || data.otpCodeLength === 6) {
          setOtpLength(data.otpCodeLength);
        }
      })
      .catch(() => {});
  }, [selectedRole]);

  const handleRequestOtp = async (useDemoOtp = false) => {
    setError(null);
    setBusy(true);
    try {
      const isDemoAdminReq = selectedRole === 'admin' && useDemoOtp;
      const activeChannel = isDemoAdminReq
        ? 'whatsapp'
        : selectedRole === 'admin'
          ? adminLoginChannel
          : loginChannel;
      const identifier =
        selectedRole === 'admin'
          ? adminEmail.trim()
          : activeChannel === 'email'
            ? emailInput.trim()
            : phone.trim();
      const res = await fetch('/api/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier,
          role: selectedRole,
          channel: activeChannel,
          ...(isDemoAdminReq ? { useDemoOtp: true } : {}),
          ...(selectedRole === 'admin' && activeChannel === 'whatsapp' && !whatsappOtpStatus?.adminPhoneConfigured
            ? { whatsappPhone: adminWhatsappPhone.trim() }
            : {}),
          ...(selectedRole === 'admin' && activeChannel === 'email' && !whatsappOtpStatus?.adminEmailConfigured
            ? { otpEmail: adminOtpEmail.trim() }
            : {}),
        }),
      });
      const data = (await res.json()) as {
        sent?: boolean;
        channel?: 'whatsapp' | 'email';
        deliveryStatus?: string;
        otpLength?: 4 | 6;
        expiryMinutes?: number;
        maskedTarget?: string;
        businessNumber?: string;
        relayPreview?: boolean;
        demoOtpFallback?: boolean;
        cloudFallbackNotice?: string;
        demoOtp?: string;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || `Failed to send ${activeChannel === 'email' ? 'email verification code' : 'WhatsApp OTP'}.`);
        return;
      }
      setOtpSent(true);
      setOtpInput(isDemoAdminReq && data.demoOtp ? data.demoOtp : '');
      setDemoOtp(data.demoOtp ?? null);
      if (data.otpLength === 4 || data.otpLength === 6) {
        setOtpLength(data.otpLength);
      }
      setOtpDeliveryInfo({
        channel: data.channel ?? activeChannel,
        maskedTarget: data.maskedTarget,
        relayPreview: data.relayPreview,
        businessNumber: data.businessNumber,
        cloudFallbackNotice: data.cloudFallbackNotice,
        demoOtpFallback: data.demoOtpFallback,
        expiryMinutes: data.expiryMinutes ?? whatsappOtpStatus?.otpExpiryMinutes ?? 5,
      });
      setResendCooldownSec(isDemoAdminReq ? 0 : 30);
    } catch {
      setError('Network error requesting verification code.');
    } finally {
      setBusy(false);
    }
  };

  const handleOtpLogin = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: selectedRole,
          channel: loginChannel,
          identifier: loginChannel === 'email' ? emailInput.trim() : phone.trim(),
          otp: otpInput.trim(),
          lat: detectedLiveArea?.lat,
          lng: detectedLiveArea?.lng,
          areaName: detectedLiveArea?.areaName,
        }),
      });
      const data = (await res.json()) as { token?: string; name?: string; error?: string };
      if (!res.ok || !data.token) {
        setError(data.error || 'Verification failed.');
        return;
      }
      onAuthenticated(selectedRole, data.token, data.name || 'YATRA Member');
    } catch {
      setError('Network error verifying code.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleLogin = async () => {
    setError(null);
    setBusy(true);
    try {
      const { user, idToken } = await signInWithGoogle();
      const res = await fetch('/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firebaseIdToken: idToken,
          lat: detectedLiveArea?.lat,
          lng: detectedLiveArea?.lng,
          areaName: detectedLiveArea?.areaName,
        }),
      });
      const data = (await res.json()) as { token?: string; name?: string; error?: string };
      if (!res.ok || !data.token) {
        setError(data.error || 'Google sign-in failed.');
        return;
      }
      onAuthenticated('user', data.token, data.name || user.displayName || 'YATRA Rider');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('popup-closed-by-user') || msg.includes('cancelled-popup-request')) {
        setError('Google sign-in was cancelled.');
      } else {
        setError('Unable to complete Firebase Google sign-in.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRequestRegistrationOtp = async (purpose: 'register_user' | 'register_driver') => {
    const channel = purpose === 'register_driver' ? drvRegChannel : userRegChannel;
    const targetIdentifier =
      purpose === 'register_driver'
        ? channel === 'email'
          ? drvRegEmail.trim()
          : regPhone.trim()
        : channel === 'email'
          ? userRegEmail.trim()
          : userRegPhone.trim();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: targetIdentifier,
          role: purpose === 'register_driver' ? 'driver' : 'user',
          purpose,
          channel,
        }),
      });
      const data = (await res.json()) as {
        sent?: boolean;
        channel?: 'whatsapp' | 'email';
        otpLength?: 4 | 6;
        expiryMinutes?: number;
        maskedTarget?: string;
        relayPreview?: boolean;
        demoOtp?: string;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || `Failed to send registration ${channel === 'email' ? 'email code' : 'WhatsApp OTP'}.`);
        return;
      }
      if (data.otpLength === 4 || data.otpLength === 6) {
        setOtpLength(data.otpLength);
      }
      const info = {
        channel: data.channel ?? channel,
        maskedTarget: data.maskedTarget,
        relayPreview: data.relayPreview,
        expiryMinutes: data.expiryMinutes ?? whatsappOtpStatus?.otpExpiryMinutes ?? 5,
      };
      if (purpose === 'register_driver') {
        setDrvRegOtpSent(true);
        setDrvRegOtp('');
        setDrvRegDemoOtp(data.demoOtp ?? null);
        setDrvRegOtpInfo(info);
      } else {
        setUserRegOtpSent(true);
        setUserRegOtp('');
        setUserRegDemoOtp(data.demoOtp ?? null);
        setUserRegOtpInfo(info);
      }
      setRegResendCooldownSec(30);
    } catch {
      setError('Network error requesting registration verification code.');
    } finally {
      setBusy(false);
    }
  };

  const handleDriverFastRegister = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/auth/driver/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: regName.trim(),
          phone: regPhone.trim(),
          email: drvRegEmail.trim(),
          verificationChannel: drvRegChannel,
          otp: drvRegOtp.trim(),
          areaName: regArea.trim(),
          lat: regCoords?.lat,
          lng: regCoords?.lng,
          gender: regGender,
          vehicleType: regVehicleType,
          vehicleName: regVehicleName.trim(),
          vehiclePlate: regVehiclePlate.trim(),
        }),
      });
      const data = (await res.json()) as { token?: string; name?: string; error?: string };
      if (!res.ok || !data.token) {
        setError(data.error || 'Captain registration failed.');
        return;
      }
      onAuthenticated('driver', data.token, data.name || regName.trim());
    } catch {
      setError('Network error during Captain registration.');
    } finally {
      setBusy(false);
    }
  };

  const handleUserRegister = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/auth/user/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: userRegName.trim(),
          phone: userRegPhone.trim(),
          otp: userRegOtp.trim(),
          email: userRegEmail.trim(),
          verificationChannel: userRegChannel,
          areaName: userRegArea.trim(),
          lat: userRegCoords?.lat,
          lng: userRegCoords?.lng,
        }),
      });
      const data = (await res.json()) as { token?: string; name?: string; error?: string };
      if (!res.ok || !data.token) {
        setError(data.error || 'User registration failed.');
        return;
      }
      onAuthenticated('user', data.token, data.name || userRegName.trim());
    } catch {
      setError('Network error during user registration.');
    } finally {
      setBusy(false);
    }
  };

  const handleAdminSubmit = async () => {
    setError(null);
    setBusy(true);
    const endpoint = adminMode === 'first-run-claim' ? '/api/auth/admin/claim' : '/api/auth/admin/login';
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: adminEmail.trim(),
          passcode: adminPasscode,
          otp: otpInput.trim(),
        }),
      });
      const data = (await res.json()) as { token?: string; name?: string; error?: string };
      if (!res.ok || !data.token) {
        setError(data.error || 'Admin sign-in failed.');
        return;
      }
      setAdminMode('claimed');
      onAuthenticated('admin', data.token, data.name || 'YATRA Admin');
    } catch {
      setError('Network error signing into Admin Console.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:py-12">
      <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12">
        {/* Brand & Service Coverage Column */}
        <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-[#0F2A5F] p-6 text-white sm:p-8 lg:col-span-6">
          <div>
            <div className="flex items-center gap-4">
              <img
                src="/src/assets/images/yatra_app_icon_1795440863262.jpg"
                alt="YATRA App Icon"
                referrerPolicy="no-referrer"
                className="h-16 w-16 rounded-2xl border border-amber-400/40 object-cover shadow-md"
              />
              <div>
                <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
                  {t(lang, 'appTitle')}
                </h1>
                <p className="text-sm text-amber-300">{t(lang, 'appSubtitle')}</p>
              </div>
            </div>

            <h2 className="mt-8 max-w-lg text-balance font-display text-2xl font-semibold leading-snug text-white sm:text-3xl">
              {t(lang, 'loginHeading')}
            </h2>
            <p className="mt-3 max-w-lg text-sm leading-relaxed text-slate-200">
              {t(lang, 'loginSubheading')}
            </p>

            <div className="mt-8 grid grid-cols-2 gap-4 border-t border-white/15 pt-6 text-sm sm:grid-cols-4">
              <div>
                <p className="font-mono text-lg font-bold tabular-nums text-amber-400">₹45</p>
                <p className="text-xs text-slate-300">{t(lang, 'bike')} · 3.2 km</p>
              </div>
              <div>
                <p className="font-mono text-lg font-bold tabular-nums text-amber-400">₹60</p>
                <p className="text-xs text-slate-300">{t(lang, 'toto')} · 3.2 km</p>
              </div>
              <div>
                <p className="font-mono text-lg font-bold tabular-nums text-amber-400">₹120</p>
                <p className="text-xs text-slate-300">{t(lang, 'car')} · 3.2 km</p>
              </div>
              <div>
                <p className="font-mono text-lg font-bold tabular-nums text-amber-400">₹50</p>
                <p className="text-xs text-slate-300">{t(lang, 'parcel')} · 30m</p>
              </div>
            </div>
          </div>

          <div className="mt-8 border-t border-white/15 pt-5 text-xs text-slate-300">
            <p className="font-medium text-white">{t(lang, 'serviceArea')}</p>
            <p className="mt-1 text-slate-300">{t(lang, 'heroTrust')}</p>
          </div>
        </div>

        {/* Role Portal Selector + Auth Form */}
        <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 lg:col-span-6">
          <div>
            <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => onSelectRole('user')}
                className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  selectedRole === 'user'
                    ? 'bg-[#0F2A5F] text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Smartphone className="h-4 w-4" />
                <span>{t(lang, 'userPortal')}</span>
              </button>
              <button
                type="button"
                onClick={() => onSelectRole('driver')}
                className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  selectedRole === 'driver'
                    ? 'bg-[#0F2A5F] text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <UserCheck className="h-4 w-4" />
                <span>{t(lang, 'driverPortal')}</span>
              </button>
              <button
                type="button"
                onClick={() => onSelectRole('admin')}
                className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  selectedRole === 'admin'
                    ? 'bg-[#0F2A5F] text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ShieldCheck className="h-4 w-4" />
                <span>{t(lang, 'adminPortal')}</span>
              </button>
            </div>

            {selectedRole !== 'admin' ? (
              <div className="mt-6 space-y-4">
                {/* Auto-Detected Live Area Strip (visible on both Login & Registration) */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    <LocateFixed className={`h-4 w-4 shrink-0 ${detectedLiveArea ? 'text-emerald-600' : 'text-[#0F2A5F]'}`} />
                    <div className="min-w-0">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        {t(lang, 'liveAreaLabel')}
                      </p>
                      <p className="truncate font-semibold text-slate-900">
                        {detectingArea
                          ? t(lang, 'autoDetectPrompt')
                          : detectedLiveArea
                            ? detectedLiveArea.areaName
                            : selectedRole === 'driver'
                              ? regArea
                              : userRegArea}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={detectingArea}
                    onClick={() =>
                      void handleDetectRegistrationArea(selectedRole === 'driver' ? 'driver' : 'user', true)
                    }
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[#0F2A5F]/25 bg-white px-2.5 text-[11px] font-bold text-[#0F2A5F] hover:bg-slate-100 disabled:opacity-50"
                  >
                    <LocateFixed className="h-3 w-3" />
                    <span>{detectingArea ? t(lang, 'detectingArea') : t(lang, 'autoDetectArea')}</span>
                  </button>
                </div>

                {selectedRole === 'user' && (
                  <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-1 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setUserAuthMode('login');
                      }}
                      className={`h-9 rounded-md font-bold transition-colors ${
                        userAuthMode === 'login'
                          ? 'bg-white text-[#0F2A5F] shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {t(lang, 'userLoginTab')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setUserAuthMode('register');
                      }}
                      className={`h-9 rounded-md font-bold transition-colors ${
                        userAuthMode === 'register'
                          ? 'bg-amber-500 text-slate-950 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {t(lang, 'userRegisterTab')}
                    </button>
                  </div>
                )}

                {selectedRole === 'driver' && (
                  <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-1 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setDriverAuthMode('login');
                      }}
                      className={`h-9 rounded-md font-bold transition-colors ${
                        driverAuthMode === 'login'
                          ? 'bg-white text-[#0F2A5F] shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {t(lang, 'captainLoginTab')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setDriverAuthMode('register');
                      }}
                      className={`h-9 rounded-md font-bold transition-colors ${
                        driverAuthMode === 'register'
                          ? 'bg-amber-500 text-slate-950 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {t(lang, 'captainFastRegTab')}
                    </button>
                  </div>
                )}

                {selectedRole === 'user' && userAuthMode === 'register' ? (
                  <div className="space-y-3 text-xs">
                    {/* Verification channel toggle: WhatsApp OTP vs Email Code */}
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                      <span className="text-[11px] font-semibold text-slate-600">
                        {t(lang, 'verifyWithLabel')}
                      </span>
                      <div className="grid grid-cols-2 gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setUserRegChannel('whatsapp');
                            setUserRegOtpSent(false);
                            setUserRegOtp('');
                            setUserRegDemoOtp(null);
                            setUserRegOtpInfo(null);
                            setRegResendCooldownSec(0);
                          }}
                          className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-bold transition-colors ${
                            userRegChannel === 'whatsapp'
                              ? 'bg-[#1fb858] text-white shadow-sm'
                              : 'bg-white text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <MessageSquare className="h-3 w-3" />
                          <span>{t(lang, 'authChannelWhatsapp')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setUserRegChannel('email');
                            setUserRegOtpSent(false);
                            setUserRegOtp('');
                            setUserRegDemoOtp(null);
                            setUserRegOtpInfo(null);
                            setRegResendCooldownSec(0);
                          }}
                          className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-bold transition-colors ${
                            userRegChannel === 'email'
                              ? 'bg-[#0F2A5F] text-white shadow-sm'
                              : 'bg-white text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Mail className="h-3 w-3" />
                          <span>{t(lang, 'authChannelEmail')}</span>
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block font-semibold text-slate-700">
                          {t(lang, 'userNameLabel')}
                        </label>
                        <input
                          type="text"
                          value={userRegName}
                          onChange={(e) => setUserRegName(e.target.value)}
                          placeholder="e.g. Rahul Banerjee"
                          className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-[#0F2A5F]"
                        />
                      </div>
                      {userRegChannel === 'whatsapp' ? (
                        <div>
                          <label className="mb-1 block font-semibold text-slate-700">
                            {t(lang, 'mobileNumber')}
                          </label>
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={userRegPhone}
                              onChange={(e) => {
                                setUserRegPhone(e.target.value);
                                if (userRegOtpSent) {
                                  setUserRegOtpSent(false);
                                  setUserRegOtp('');
                                  setUserRegDemoOtp(null);
                                }
                              }}
                              placeholder="+91 98300 77889"
                              className="h-10 flex-1 rounded-lg border border-slate-200 px-3 font-mono text-sm text-slate-900 outline-none focus:border-[#0F2A5F]"
                            />
                            {(whatsappOtpStatus?.requireRegistrationOtp ?? true) && (
                              <button
                                type="button"
                                disabled={busy || !userRegPhone.trim()}
                                onClick={() => void handleRequestRegistrationOtp('register_user')}
                                className="h-10 rounded-lg bg-[#1fb858] px-3 text-[11px] font-bold text-white transition-colors hover:bg-[#199e4b] disabled:opacity-50 whitespace-nowrap shrink-0"
                              >
                                {t(lang, 'sendWhatsappOtp')}
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div>
                          <label className="mb-1 block font-semibold text-slate-700">
                            {t(lang, 'emailAddressLabel')}
                          </label>
                          <div className="flex gap-2">
                            <input
                              type="email"
                              value={userRegEmail}
                              onChange={(e) => {
                                setUserRegEmail(e.target.value);
                                if (userRegOtpSent) {
                                  setUserRegOtpSent(false);
                                  setUserRegOtp('');
                                  setUserRegDemoOtp(null);
                                }
                              }}
                              placeholder="rahul@example.com"
                              className="h-10 flex-1 rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-[#0F2A5F]"
                            />
                            {(whatsappOtpStatus?.requireRegistrationOtp ?? true) && (
                              <button
                                type="button"
                                disabled={busy || !userRegEmail.trim()}
                                onClick={() => void handleRequestRegistrationOtp('register_user')}
                                className="h-10 rounded-lg bg-[#0F2A5F] px-3 text-[11px] font-bold text-white transition-colors hover:bg-[#16387A] disabled:opacity-50 whitespace-nowrap shrink-0"
                              >
                                {t(lang, 'sendEmailCode')}
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    {(whatsappOtpStatus?.requireRegistrationOtp ?? true) && userRegOtpSent && (
                      <div
                        className={`space-y-2.5 rounded-xl border p-3 ${
                          userRegOtpInfo?.channel === 'email'
                            ? 'border-blue-200 bg-blue-50/70'
                            : 'border-emerald-200 bg-emerald-50/70'
                        }`}
                      >
                        <div
                          className={`flex flex-wrap items-center justify-between gap-1 text-[11px] font-semibold ${
                            userRegOtpInfo?.channel === 'email' ? 'text-blue-950' : 'text-emerald-900'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5">
                            {userRegOtpInfo?.channel === 'email' ? (
                              <Mail className="h-3.5 w-3.5 text-[#0F2A5F]" />
                            ) : (
                              <MessageSquare className="h-3.5 w-3.5 text-[#1fb858]" />
                            )}
                            {userRegOtpInfo?.channel === 'email'
                              ? t(lang, 'emailCodeSentNotice')
                              : t(lang, 'whatsappOtpSentNotice')}
                          </span>
                          {userRegOtpInfo?.maskedTarget && (
                            <span className="font-mono">{userRegOtpInfo.maskedTarget}</span>
                          )}
                        </div>
                        {userRegDemoOtp && (
                          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-700">
                            <span>
                              {userRegOtpInfo?.channel === 'email'
                                ? t(lang, 'emailCodeRelayNote')
                                : t(lang, 'whatsappOtpRelayNote')}
                            </span>
                            <button
                              type="button"
                              onClick={() => setUserRegOtp(userRegDemoOtp)}
                              className="shrink-0 font-mono font-bold text-[#0F2A5F] underline"
                            >
                              OTP: {userRegDemoOtp}
                            </button>
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-[11px] font-semibold text-slate-700">
                            {t(lang, 'enterOtp').replace('4', String(otpLength))}
                          </label>
                          <button
                            type="button"
                            disabled={busy || regResendCooldownSec > 0}
                            onClick={() => void handleRequestRegistrationOtp('register_user')}
                            className="text-[11px] font-semibold text-[#0F2A5F] underline disabled:text-slate-400 disabled:no-underline"
                          >
                            {userRegOtpInfo?.channel === 'email'
                              ? t(lang, 'resendEmailCode')
                              : t(lang, 'resendWhatsappOtp')}
                            {regResendCooldownSec > 0 ? ` (${regResendCooldownSec}s)` : ''}
                          </button>
                        </div>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={otpLength}
                          value={userRegOtp}
                          onChange={(e) => setUserRegOtp(e.target.value.replace(/\D/g, '').slice(0, otpLength))}
                          placeholder={'•'.repeat(otpLength)}
                          className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-base tracking-widest text-slate-900 outline-none focus:border-[#0F2A5F]"
                        />
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {userRegChannel === 'whatsapp' ? (
                        <div>
                          <label className="mb-1 block font-semibold text-slate-700">
                            {t(lang, 'emailOptionalLabel')}
                          </label>
                          <input
                            type="email"
                            value={userRegEmail}
                            onChange={(e) => setUserRegEmail(e.target.value)}
                            placeholder="rahul@example.com"
                            className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-[#0F2A5F]"
                          />
                        </div>
                      ) : (
                        <div>
                          <label className="mb-1 block font-semibold text-slate-700">
                            {t(lang, 'mobileOptionalLabel')}
                          </label>
                          <input
                            type="text"
                            value={userRegPhone}
                            onChange={(e) => setUserRegPhone(e.target.value)}
                            placeholder="+91 98300 77889"
                            className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm text-slate-900 outline-none focus:border-[#0F2A5F]"
                          />
                        </div>
                      )}
                      <div>
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <label className="font-semibold text-slate-700">
                            {t(lang, 'homeCityLabel')}
                          </label>
                          <button
                            type="button"
                            disabled={detectingArea}
                            onClick={() => void handleDetectRegistrationArea('user', true)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F2A5F] hover:underline disabled:opacity-50"
                          >
                            <LocateFixed className="h-3 w-3" />
                            <span>{detectingArea ? t(lang, 'detectingArea') : t(lang, 'autoDetectArea')}</span>
                          </button>
                        </div>
                        <input
                          type="text"
                          value={userRegArea}
                          onChange={(e) => {
                            setUserEditedRegArea(true);
                            setUserRegArea(e.target.value);
                            setUserRegCoords(null);
                          }}
                          placeholder="e.g. Kolkata / Delhi / Bengaluru"
                          className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-[#0F2A5F]"
                        />
                        <select
                          value=""
                          onChange={(e) => {
                            const hub = INDIA_LOCATIONS.find((l) => l.label === e.target.value);
                            if (hub) {
                              setUserEditedRegArea(true);
                              setUserRegArea(`${hub.city}, ${hub.state}`);
                              setUserRegCoords({ lat: hub.lat, lng: hub.lng });
                              setDetectedLiveArea({
                                lat: hub.lat,
                                lng: hub.lng,
                                areaName: `${hub.city}, ${hub.state}`,
                              });
                              setAreaNotice({ tone: 'ok', text: `${hub.city}, ${hub.state}` });
                            }
                          }}
                          className="mt-1.5 h-8 w-full rounded-md border border-slate-200 bg-slate-50 px-2 text-[11px] font-medium text-slate-700 outline-none focus:border-[#0F2A5F]"
                        >
                          <option value="">{t(lang, 'pickIndiaHubQuick')}</option>
                          {INDIA_LOCATIONS.map((loc) => (
                            <option key={`usr-hub-${loc.label}`} value={loc.label}>
                              {loc.city}, {loc.state} — {loc.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {areaNotice && (
                      <p
                        className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                          areaNotice.tone === 'ok'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : 'border-amber-200 bg-amber-50 text-amber-900'
                        }`}
                      >
                        {areaNotice.text}
                      </p>
                    )}

                    <button
                      type="button"
                      disabled={
                        busy ||
                        ((whatsappOtpStatus?.requireRegistrationOtp ?? true) &&
                          (!userRegOtpSent || userRegOtp.trim().length < otpLength))
                      }
                      onClick={() => void handleUserRegister()}
                      className="h-11 w-full rounded-lg bg-[#0F2A5F] px-4 text-sm font-bold text-white transition-colors hover:bg-[#16387A] disabled:opacity-50"
                    >
                      {(whatsappOtpStatus?.requireRegistrationOtp ?? true)
                        ? userRegChannel === 'email'
                          ? t(lang, 'verifyEmailAndRegisterUser')
                          : t(lang, 'verifyAndRegisterUser')
                        : t(lang, 'registerUserCta')}
                    </button>

                    {whatsappOtpStatus?.googleSignInEnabled && (
                      <div className="border-t border-slate-100 pt-3">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleGoogleLogin()}
                          className="flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50"
                        >
                          <span className="font-display font-bold text-[#0F2A5F]">G</span>
                          <span>{t(lang, 'googleLogin')}</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : selectedRole === 'driver' && driverAuthMode === 'register' ? (
                  <div className="space-y-3 text-xs">
                    {/* Verification channel toggle: WhatsApp OTP vs Email Code */}
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                      <span className="text-[11px] font-semibold text-slate-600">
                        {t(lang, 'verifyWithLabel')}
                      </span>
                      <div className="grid grid-cols-2 gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setDrvRegChannel('whatsapp');
                            setDrvRegOtpSent(false);
                            setDrvRegOtp('');
                            setDrvRegDemoOtp(null);
                            setDrvRegOtpInfo(null);
                            setRegResendCooldownSec(0);
                          }}
                          className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-bold transition-colors ${
                            drvRegChannel === 'whatsapp'
                              ? 'bg-[#1fb858] text-white shadow-sm'
                              : 'bg-white text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <MessageSquare className="h-3 w-3" />
                          <span>{t(lang, 'authChannelWhatsapp')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setDrvRegChannel('email');
                            setDrvRegOtpSent(false);
                            setDrvRegOtp('');
                            setDrvRegDemoOtp(null);
                            setDrvRegOtpInfo(null);
                            setRegResendCooldownSec(0);
                          }}
                          className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-bold transition-colors ${
                            drvRegChannel === 'email'
                              ? 'bg-[#0F2A5F] text-white shadow-sm'
                              : 'bg-white text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Mail className="h-3 w-3" />
                          <span>{t(lang, 'authChannelEmail')}</span>
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block font-semibold text-slate-700">
                          {t(lang, 'captainNameLabel')}
                        </label>
                        <input
                          type="text"
                          value={regName}
                          onChange={(e) => setRegName(e.target.value)}
                          placeholder="e.g. Bikram Roy"
                          className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-[#0F2A5F]"
                        />
                      </div>
                      {drvRegChannel === 'whatsapp' ? (
                        <div>
                          <label className="mb-1 block font-semibold text-slate-700">
                            {t(lang, 'mobileNumber')}
                          </label>
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={regPhone}
                              onChange={(e) => {
                                setRegPhone(e.target.value);
                                if (drvRegOtpSent) {
                                  setDrvRegOtpSent(false);
                                  setDrvRegOtp('');
                                  setDrvRegDemoOtp(null);
                                }
                              }}
                              placeholder="+91 98300 11223"
                              className="h-10 flex-1 rounded-lg border border-slate-200 px-3 font-mono text-sm text-slate-900 outline-none focus:border-[#0F2A5F]"
                            />
                            {(whatsappOtpStatus?.requireRegistrationOtp ?? true) && (
                              <button
                                type="button"
                                disabled={busy || !regPhone.trim()}
                                onClick={() => void handleRequestRegistrationOtp('register_driver')}
                                className="h-10 rounded-lg bg-[#1fb858] px-3 text-[11px] font-bold text-white transition-colors hover:bg-[#199e4b] disabled:opacity-50 whitespace-nowrap shrink-0"
                              >
                                {t(lang, 'sendWhatsappOtp')}
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div>
                          <label className="mb-1 block font-semibold text-slate-700">
                            {t(lang, 'emailAddressLabel')}
                          </label>
                          <div className="flex gap-2">
                            <input
                              type="email"
                              value={drvRegEmail}
                              onChange={(e) => {
                                setDrvRegEmail(e.target.value);
                                if (drvRegOtpSent) {
                                  setDrvRegOtpSent(false);
                                  setDrvRegOtp('');
                                  setDrvRegDemoOtp(null);
                                }
                              }}
                              placeholder="captain@example.com"
                              className="h-10 flex-1 rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-[#0F2A5F]"
                            />
                            {(whatsappOtpStatus?.requireRegistrationOtp ?? true) && (
                              <button
                                type="button"
                                disabled={busy || !drvRegEmail.trim()}
                                onClick={() => void handleRequestRegistrationOtp('register_driver')}
                                className="h-10 rounded-lg bg-[#0F2A5F] px-3 text-[11px] font-bold text-white transition-colors hover:bg-[#16387A] disabled:opacity-50 whitespace-nowrap shrink-0"
                              >
                                {t(lang, 'sendEmailCode')}
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    {drvRegChannel === 'email' ? (
                      <div>
                        <label className="mb-1 block font-semibold text-slate-700">
                          {t(lang, 'mobileOptionalLabel')}
                        </label>
                        <input
                          type="text"
                          value={regPhone}
                          onChange={(e) => setRegPhone(e.target.value)}
                          placeholder="+91 98300 11223"
                          className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm text-slate-900 outline-none focus:border-[#0F2A5F]"
                        />
                      </div>
                    ) : (
                      <div>
                        <label className="mb-1 block font-semibold text-slate-700">
                          {t(lang, 'emailOptionalLabel')}
                        </label>
                        <input
                          type="email"
                          value={drvRegEmail}
                          onChange={(e) => setDrvRegEmail(e.target.value)}
                          placeholder="captain@example.com"
                          className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-[#0F2A5F]"
                        />
                      </div>
                    )}

                    {(whatsappOtpStatus?.requireRegistrationOtp ?? true) && drvRegOtpSent && (
                      <div
                        className={`space-y-2.5 rounded-xl border p-3 ${
                          drvRegOtpInfo?.channel === 'email'
                            ? 'border-blue-200 bg-blue-50/70'
                            : 'border-emerald-200 bg-emerald-50/70'
                        }`}
                      >
                        <div
                          className={`flex flex-wrap items-center justify-between gap-1 text-[11px] font-semibold ${
                            drvRegOtpInfo?.channel === 'email' ? 'text-blue-950' : 'text-emerald-900'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5">
                            {drvRegOtpInfo?.channel === 'email' ? (
                              <Mail className="h-3.5 w-3.5 text-[#0F2A5F]" />
                            ) : (
                              <MessageSquare className="h-3.5 w-3.5 text-[#1fb858]" />
                            )}
                            {drvRegOtpInfo?.channel === 'email'
                              ? t(lang, 'emailCodeSentNotice')
                              : t(lang, 'whatsappOtpSentNotice')}
                          </span>
                          {drvRegOtpInfo?.maskedTarget && (
                            <span className="font-mono">{drvRegOtpInfo.maskedTarget}</span>
                          )}
                        </div>
                        {drvRegDemoOtp && (
                          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-700">
                            <span>
                              {drvRegOtpInfo?.channel === 'email'
                                ? t(lang, 'emailCodeRelayNote')
                                : t(lang, 'whatsappOtpRelayNote')}
                            </span>
                            <button
                              type="button"
                              onClick={() => setDrvRegOtp(drvRegDemoOtp)}
                              className="shrink-0 font-mono font-bold text-[#0F2A5F] underline"
                            >
                              OTP: {drvRegDemoOtp}
                            </button>
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-[11px] font-semibold text-slate-700">
                            {t(lang, 'enterOtp').replace('4', String(otpLength))}
                          </label>
                          <button
                            type="button"
                            disabled={busy || regResendCooldownSec > 0}
                            onClick={() => void handleRequestRegistrationOtp('register_driver')}
                            className="text-[11px] font-semibold text-[#0F2A5F] underline disabled:text-slate-400 disabled:no-underline"
                          >
                            {drvRegOtpInfo?.channel === 'email'
                              ? t(lang, 'resendEmailCode')
                              : t(lang, 'resendWhatsappOtp')}
                            {regResendCooldownSec > 0 ? ` (${regResendCooldownSec}s)` : ''}
                          </button>
                        </div>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={otpLength}
                          value={drvRegOtp}
                          onChange={(e) => setDrvRegOtp(e.target.value.replace(/\D/g, '').slice(0, otpLength))}
                          placeholder={'•'.repeat(otpLength)}
                          className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-base tracking-widest text-slate-900 outline-none focus:border-[#0F2A5F]"
                        />
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <label className="font-semibold text-slate-700">
                            {t(lang, 'captainAreaLabel')}
                          </label>
                          <button
                            type="button"
                            disabled={detectingArea}
                            onClick={() => void handleDetectRegistrationArea('driver', true)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F2A5F] hover:underline disabled:opacity-50"
                          >
                            <LocateFixed className="h-3 w-3" />
                            <span>{detectingArea ? t(lang, 'detectingArea') : t(lang, 'autoDetectArea')}</span>
                          </button>
                        </div>
                        <input
                          type="text"
                          value={regArea}
                          onChange={(e) => {
                            setDriverEditedRegArea(true);
                            setRegArea(e.target.value);
                            setRegCoords(null);
                          }}
                          placeholder="e.g. Howrah / Delhi / Mumbai"
                          className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-[#0F2A5F]"
                        />
                        <select
                          value=""
                          onChange={(e) => {
                            const hub = INDIA_LOCATIONS.find((l) => l.label === e.target.value);
                            if (hub) {
                              setDriverEditedRegArea(true);
                              setRegArea(`${hub.city}, ${hub.state}`);
                              setRegCoords({ lat: hub.lat, lng: hub.lng });
                              setDetectedLiveArea({
                                lat: hub.lat,
                                lng: hub.lng,
                                areaName: `${hub.city}, ${hub.state}`,
                              });
                              setAreaNotice({ tone: 'ok', text: `${hub.city}, ${hub.state}` });
                            }
                          }}
                          className="mt-1.5 h-8 w-full rounded-md border border-slate-200 bg-slate-50 px-2 text-[11px] font-medium text-slate-700 outline-none focus:border-[#0F2A5F]"
                        >
                          <option value="">{t(lang, 'pickIndiaHubQuick')}</option>
                          {INDIA_LOCATIONS.map((loc) => (
                            <option key={`drv-hub-${loc.label}`} value={loc.label}>
                              {loc.city}, {loc.state} — {loc.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block font-semibold text-slate-700">
                          {t(lang, 'captainGenderLabel')}
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setRegGender('M')}
                            className={`h-10 rounded-lg border font-bold ${
                              regGender === 'M'
                                ? 'border-[#0F2A5F] bg-[#0F2A5F] text-white'
                                : 'border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            {t(lang, 'male')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setRegGender('F')}
                            className={`h-10 rounded-lg border font-bold ${
                              regGender === 'F'
                                ? 'border-[#0F2A5F] bg-[#0F2A5F] text-white'
                                : 'border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            {t(lang, 'femaleMohila')}
                          </button>
                        </div>
                      </div>
                    </div>

                    {areaNotice && (
                      <p
                        className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                          areaNotice.tone === 'ok'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : 'border-amber-200 bg-amber-50 text-amber-900'
                        }`}
                      >
                        {areaNotice.text}
                      </p>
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
                            onClick={() => setRegVehicleType(opt.id)}
                            className={`h-9 rounded-lg border font-bold transition-colors ${
                              regVehicleType === opt.id
                                ? 'border-[#0F2A5F] bg-[#0F2A5F] text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block font-semibold text-slate-700">
                          {t(lang, 'vehicleModelName')}
                        </label>
                        <input
                          type="text"
                          value={regVehicleName}
                          onChange={(e) => setRegVehicleName(e.target.value)}
                          placeholder={
                            regVehicleType === 'car'
                              ? 'e.g. Swift Dzire'
                              : regVehicleType === 'toto'
                                ? 'e.g. Bajaj Maxima Toto'
                                : 'e.g. Hero Splendor+'
                          }
                          className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-[#0F2A5F]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-semibold text-slate-700">
                          {t(lang, 'vehiclePlateLabel')}
                        </label>
                        <input
                          type="text"
                          value={regVehiclePlate}
                          onChange={(e) => setRegVehiclePlate(e.target.value)}
                          placeholder="e.g. WB-12-Y-5521"
                          className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm uppercase text-slate-900 outline-none focus:border-[#0F2A5F]"
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={
                        busy ||
                        ((whatsappOtpStatus?.requireRegistrationOtp ?? true) &&
                          (!drvRegOtpSent || drvRegOtp.trim().length < otpLength))
                      }
                      onClick={() => void handleDriverFastRegister()}
                      className="h-11 w-full rounded-lg bg-[#0F2A5F] px-4 text-sm font-bold text-white transition-colors hover:bg-[#16387A] disabled:opacity-50"
                    >
                      {(whatsappOtpStatus?.requireRegistrationOtp ?? true)
                        ? drvRegChannel === 'email'
                          ? t(lang, 'verifyEmailAndRegisterDriver')
                          : t(lang, 'verifyAndRegisterDriver')
                        : t(lang, 'registerAndProceedKyc')}
                    </button>
                    <p className="text-[11px] font-medium text-emerald-700">{t(lang, 'rcNotRequired')}</p>
                  </div>
                ) : (
                  <>
                    {/* Login Verification Channel Selector: WhatsApp OTP vs Email Code */}
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                      <span className="text-[11px] font-semibold text-slate-600">
                        {t(lang, 'verifyWithLabel')}
                      </span>
                      <div className="grid grid-cols-2 gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setLoginChannel('whatsapp');
                            setOtpSent(false);
                            setDemoOtp(null);
                            setOtpInput('');
                            setOtpDeliveryInfo(null);
                            setResendCooldownSec(0);
                          }}
                          className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-bold transition-colors ${
                            loginChannel === 'whatsapp'
                              ? 'bg-[#1fb858] text-white shadow-sm'
                              : 'bg-white text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <MessageSquare className="h-3 w-3" />
                          <span>{t(lang, 'authChannelWhatsapp')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setLoginChannel('email');
                            setOtpSent(false);
                            setDemoOtp(null);
                            setOtpInput('');
                            setOtpDeliveryInfo(null);
                            setResendCooldownSec(0);
                          }}
                          className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-bold transition-colors ${
                            loginChannel === 'email'
                              ? 'bg-[#0F2A5F] text-white shadow-sm'
                              : 'bg-white text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Mail className="h-3 w-3" />
                          <span>{t(lang, 'authChannelEmail')}</span>
                        </button>
                      </div>
                    </div>

                    <div>
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <label className="text-xs font-semibold text-slate-700">
                          {loginChannel === 'email' ? t(lang, 'emailAddressLabel') : t(lang, 'mobileNumber')}
                        </label>
                        {loginChannel === 'email' ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-[#0F2A5F] border border-blue-200">
                            <Mail className="h-3 w-3 text-[#0F2A5F]" />
                            {t(lang, 'emailCodeChannelLabel')}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 border border-emerald-200">
                            <MessageSquare className="h-3 w-3 text-[#1fb858]" />
                            {t(lang, 'whatsappOtpChannelLabel')}
                          </span>
                        )}
                      </div>
                      <div className="flex gap-2">
                        {loginChannel === 'email' ? (
                          <>
                            <input
                              type="email"
                              value={emailInput}
                              onChange={(e) => {
                                setEmailInput(e.target.value);
                                if (otpSent) {
                                  setOtpSent(false);
                                  setOtpInput('');
                                  setDemoOtp(null);
                                }
                              }}
                              placeholder={selectedRole === 'driver' ? 'rohan.das@yatra.in' : 'ananya.sen@example.com'}
                              className="h-11 flex-1 rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-[#0F2A5F]"
                            />
                            <button
                              type="button"
                              disabled={busy || !emailInput.trim()}
                              onClick={() => void handleRequestOtp()}
                              className="h-11 rounded-lg bg-[#0F2A5F] px-4 text-xs font-bold text-white transition-colors hover:bg-[#16387A] disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              {t(lang, 'sendEmailCode')}
                            </button>
                          </>
                        ) : (
                          <>
                            <input
                              type="text"
                              value={phone}
                              onChange={(e) => setPhone(e.target.value)}
                              className="h-11 flex-1 rounded-lg border border-slate-200 px-3 font-mono text-sm text-slate-900 outline-none focus:border-[#0F2A5F]"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleRequestOtp()}
                              className="h-11 rounded-lg bg-[#1fb858] px-4 text-xs font-bold text-white transition-colors hover:bg-[#199e4b] disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              {t(lang, 'sendWhatsappOtp')}
                            </button>
                          </>
                        )}
                      </div>
                      {loginChannel === 'email' ? (
                        <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-[#0F2A5F]">
                          <Mail className="h-3 w-3 shrink-0" />
                          <span>
                            {otpLength}-digit verification code sent to your registered email inbox
                          </span>
                        </p>
                      ) : whatsappOtpStatus?.businessNumber ? (
                        <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-emerald-700">
                          <MessageSquare className="h-3 w-3 shrink-0" />
                          <span>
                            {otpLength}-digit login code via YATRA WhatsApp Business ({whatsappOtpStatus.businessNumber})
                          </span>
                        </p>
                      ) : null}
                    </div>

                    {otpSent && (
                      <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                        <div
                          className={`rounded-lg border px-3 py-2 text-xs ${
                            otpDeliveryInfo?.channel === 'email'
                              ? 'border-blue-200 bg-blue-50 text-blue-950'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1 font-semibold">
                            <span className="inline-flex items-center gap-1.5">
                              {otpDeliveryInfo?.channel === 'email' ? (
                                <Mail className="h-3.5 w-3.5 text-[#0F2A5F]" />
                              ) : (
                                <MessageSquare className="h-3.5 w-3.5 text-[#1fb858]" />
                              )}
                              {otpDeliveryInfo?.channel === 'email'
                                ? t(lang, 'emailCodeSentNotice')
                                : t(lang, 'whatsappOtpSentNotice')}
                            </span>
                            {otpDeliveryInfo?.maskedTarget && (
                              <span className="font-mono text-[11px]">{otpDeliveryInfo.maskedTarget}</span>
                            )}
                          </div>
                          <p
                            className={`mt-0.5 text-[11px] ${
                              otpDeliveryInfo?.channel === 'email' ? 'text-blue-900' : 'text-emerald-800'
                            }`}
                          >
                            Valid for {otpDeliveryInfo?.expiryMinutes ?? 5} min ·{' '}
                            {otpDeliveryInfo?.channel === 'email'
                              ? demoOtp && otpDeliveryInfo?.relayPreview
                                ? t(lang, 'emailCodeRelayNote')
                                : t(lang, 'emailCodeCheckInbox')
                              : demoOtp && otpDeliveryInfo?.relayPreview
                                ? t(lang, 'whatsappOtpRelayNote')
                                : t(lang, 'whatsappOtpCheckPhone')}
                          </p>
                        </div>
                        {demoOtp && (
                          <div className="flex items-center justify-between gap-2 text-xs text-slate-700">
                            <span>
                              {otpDeliveryInfo?.channel === 'email'
                                ? t(lang, 'emailCodeRelayNote')
                                : t(lang, 'whatsappOtpRelayNote')}
                            </span>
                            <button
                              type="button"
                              onClick={() => setOtpInput(demoOtp)}
                              className="shrink-0 font-mono font-bold text-[#0F2A5F] underline"
                            >
                              OTP: {demoOtp}
                            </button>
                          </div>
                        )}
                        <div>
                          <div className="mb-1 flex items-center justify-between gap-2">
                            <label className="block text-xs font-semibold text-slate-700">
                              {t(lang, 'enterOtp').replace('4', String(otpLength))}
                            </label>
                            <button
                              type="button"
                              disabled={busy || resendCooldownSec > 0}
                              onClick={() => void handleRequestOtp()}
                              className="text-[11px] font-semibold text-[#0F2A5F] underline disabled:text-slate-400 disabled:no-underline"
                            >
                              {otpDeliveryInfo?.channel === 'email'
                                ? t(lang, 'resendEmailCode')
                                : t(lang, 'resendWhatsappOtp')}
                              {resendCooldownSec > 0 ? ` (${resendCooldownSec}s)` : ''}
                            </button>
                          </div>
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={otpLength}
                            value={otpInput}
                            onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, otpLength))}
                            placeholder={'•'.repeat(otpLength)}
                            className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-base tracking-widest text-slate-900 outline-none focus:border-[#0F2A5F]"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={busy || otpInput.trim().length < otpLength}
                          onClick={() => void handleOtpLogin()}
                          className="h-11 w-full rounded-lg bg-[#0F2A5F] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#16387A] disabled:opacity-50"
                        >
                          {t(lang, 'verifyLogin')}
                        </button>
                      </div>
                    )}

                    {selectedRole === 'user' && whatsappOtpStatus?.googleSignInEnabled && (
                      <div className="border-t border-slate-100 pt-4">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleGoogleLogin()}
                          className="flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50"
                        >
                          <span className="font-display font-bold text-[#0F2A5F]">G</span>
                          <span>{t(lang, 'googleLogin')}</span>
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            ) : (
              <div className="mt-6 space-y-4">
                {adminMode === 'first-run-claim' && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
                    <p className="font-semibold">{t(lang, 'adminClaimTitle')}</p>
                    <p className="mt-1 text-amber-900">{t(lang, 'adminClaimDesc')}</p>
                  </div>
                )}

                {/* Admin Verification Channel Selector: WhatsApp OTP vs Email Code */}
                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                  <span className="text-[11px] font-semibold text-slate-600">
                    {t(lang, 'verifyWithLabel')}
                  </span>
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setAdminLoginChannel('whatsapp');
                        setOtpSent(false);
                        setDemoOtp(null);
                        setOtpInput('');
                        setOtpDeliveryInfo(null);
                        setResendCooldownSec(0);
                      }}
                      className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-bold transition-colors ${
                        adminLoginChannel === 'whatsapp'
                          ? 'bg-[#1fb858] text-white shadow-sm'
                          : 'bg-white text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <MessageSquare className="h-3 w-3" />
                      <span>{t(lang, 'authChannelWhatsapp')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setAdminLoginChannel('email');
                        setOtpSent(false);
                        setDemoOtp(null);
                        setOtpInput('');
                        setOtpDeliveryInfo(null);
                        setResendCooldownSec(0);
                      }}
                      className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-bold transition-colors ${
                        adminLoginChannel === 'email'
                          ? 'bg-[#0F2A5F] text-white shadow-sm'
                          : 'bg-white text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Mail className="h-3 w-3" />
                      <span>{t(lang, 'authChannelEmail')}</span>
                    </button>
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      {t(lang, 'adminEmail')}
                    </label>
                    {adminLoginChannel === 'email' ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-[#0F2A5F] border border-blue-200">
                        <Mail className="h-3 w-3 text-[#0F2A5F]" />
                        {t(lang, 'emailCodeChannelLabel')}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 border border-emerald-200">
                        <MessageSquare className="h-3 w-3 text-[#1fb858]" />
                        {t(lang, 'whatsappOtpChannelLabel')}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={adminEmail}
                      onChange={(e) => setAdminEmail(e.target.value)}
                      className="h-11 min-w-[140px] flex-1 rounded-lg border border-slate-200 px-3 font-mono text-sm text-slate-900 outline-none focus:border-[#0F2A5F]"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRequestOtp(false)}
                      className={`h-11 rounded-lg px-3.5 text-xs font-bold text-white transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 ${
                        adminLoginChannel === 'email'
                          ? 'bg-[#0F2A5F] hover:bg-[#16387A]'
                          : 'bg-[#1fb858] hover:bg-[#199e4b]'
                      }`}
                    >
                      {adminLoginChannel === 'email' ? t(lang, 'sendEmailCode') : t(lang, 'sendWhatsappOtp')}
                    </button>
                    {(whatsappOtpStatus?.adminDemoOtpEnabled ?? true) && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRequestOtp(true)}
                        className="h-11 rounded-lg border border-[#0F2A5F] bg-slate-50 px-3 text-xs font-bold text-[#0F2A5F] transition-colors hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        {t(lang, 'adminDemoOtpBtn')}
                      </button>
                    )}
                  </div>
                </div>

                {adminLoginChannel === 'whatsapp' && !whatsappOtpStatus?.adminPhoneConfigured && (
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      {t(lang, 'adminOtpWhatsappTargetLabel')}
                    </label>
                    <input
                      type="text"
                      value={adminWhatsappPhone}
                      onChange={(e) => setAdminWhatsappPhone(e.target.value)}
                      placeholder="+91 98300 00112"
                      className="h-11 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm text-slate-900 outline-none focus:border-[#0F2A5F]"
                    />
                  </div>
                )}

                {adminLoginChannel === 'email' && !whatsappOtpStatus?.adminEmailConfigured && (
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      {t(lang, 'adminOtpEmailTargetLabel')}
                    </label>
                    <input
                      type="email"
                      value={adminOtpEmail}
                      onChange={(e) => setAdminOtpEmail(e.target.value)}
                      placeholder="admin@yatra.in"
                      className="h-11 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-[#0F2A5F]"
                    />
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    {t(lang, 'adminPassword')}
                  </label>
                  <input
                    type="password"
                    value={adminPasscode}
                    onChange={(e) => setAdminPasscode(e.target.value)}
                    placeholder="••••"
                    className="h-11 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm text-slate-900 outline-none focus:border-[#0F2A5F]"
                  />
                </div>

                {otpSent && (
                  <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <div
                      className={`rounded-lg border px-3 py-2 text-xs ${
                        otpDeliveryInfo?.channel === 'email'
                          ? 'border-blue-200 bg-blue-50 text-blue-950'
                          : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1 font-semibold">
                        <span className="inline-flex items-center gap-1.5">
                          {otpDeliveryInfo?.channel === 'email' ? (
                            <Mail className="h-3.5 w-3.5 text-[#0F2A5F]" />
                          ) : (
                            <MessageSquare className="h-3.5 w-3.5 text-[#1fb858]" />
                          )}
                          {otpDeliveryInfo?.channel === 'email'
                            ? t(lang, 'emailCodeSentNotice')
                            : t(lang, 'whatsappOtpSentNotice')}
                        </span>
                        {otpDeliveryInfo?.maskedTarget && (
                          <span className="font-mono text-[11px]">{otpDeliveryInfo.maskedTarget}</span>
                        )}
                      </div>
                      <p
                        className={`mt-0.5 text-[11px] ${
                          otpDeliveryInfo?.channel === 'email' ? 'text-blue-900' : 'text-emerald-800'
                        }`}
                      >
                        Valid for {otpDeliveryInfo?.expiryMinutes ?? 5} min ·{' '}
                        {otpDeliveryInfo?.cloudFallbackNotice
                          ? otpDeliveryInfo.cloudFallbackNotice
                          : otpDeliveryInfo?.demoOtpFallback
                            ? t(lang, 'adminDemoOtpNote')
                            : otpDeliveryInfo?.channel === 'email'
                              ? demoOtp && otpDeliveryInfo?.relayPreview
                                ? t(lang, 'emailCodeRelayNote')
                                : t(lang, 'emailCodeCheckInbox')
                              : demoOtp && otpDeliveryInfo?.relayPreview
                                ? t(lang, 'whatsappOtpRelayNote')
                                : t(lang, 'whatsappOtpCheckPhone')}
                      </p>
                    </div>
                    {demoOtp ? (
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-700">
                        <span>
                          {otpDeliveryInfo?.demoOtpFallback
                            ? t(lang, 'adminDemoOtpNote')
                            : otpDeliveryInfo?.channel === 'email'
                              ? t(lang, 'emailCodeRelayNote')
                              : t(lang, 'whatsappOtpRelayNote')}
                        </span>
                        <button
                          type="button"
                          onClick={() => setOtpInput(demoOtp)}
                          className="shrink-0 font-mono font-bold text-[#0F2A5F] underline"
                        >
                          OTP: {demoOtp}
                        </button>
                      </div>
                    ) : (whatsappOtpStatus?.adminDemoOtpEnabled ?? true) ? (
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-700">
                        <span>
                          {otpDeliveryInfo?.channel === 'email'
                            ? "Didn't receive the email code?"
                            : "Didn't receive on WhatsApp?"}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRequestOtp(true)}
                          className="shrink-0 font-semibold text-[#0F2A5F] underline disabled:opacity-50"
                        >
                          {t(lang, 'useDemoOtpInstead')}
                        </button>
                      </div>
                    ) : null}
                    <div>
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <label className="block text-xs font-semibold text-slate-700">
                          {t(lang, 'enterOtp').replace('4', String(otpLength))}
                        </label>
                        <button
                          type="button"
                          disabled={busy || resendCooldownSec > 0}
                          onClick={() => void handleRequestOtp(false)}
                          className="text-[11px] font-semibold text-[#0F2A5F] underline disabled:text-slate-400 disabled:no-underline"
                        >
                          {otpDeliveryInfo?.channel === 'email'
                            ? t(lang, 'resendEmailCode')
                            : t(lang, 'resendWhatsappOtp')}
                          {resendCooldownSec > 0 ? ` (${resendCooldownSec}s)` : ''}
                        </button>
                      </div>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={otpLength}
                        value={otpInput}
                        onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, otpLength))}
                        placeholder={'•'.repeat(otpLength)}
                        className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-base tracking-widest text-slate-900 outline-none focus:border-[#0F2A5F]"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={busy || !otpSent || otpInput.trim().length < otpLength || adminPasscode.length < 4}
                  onClick={() => void handleAdminSubmit()}
                  className="h-11 w-full rounded-lg bg-[#0F2A5F] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#16387A] disabled:opacity-50"
                >
                  {t(lang, 'adminSignIn')}
                </button>
              </div>
            )}

            {error && (
              <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                {error}
              </p>
            )}
          </div>

          <p className="mt-6 text-xs text-slate-500">
            All Over India · 28 States & 8 UTs · 24/7 Service
          </p>
        </div>
      </div>
    </div>
  );
}
