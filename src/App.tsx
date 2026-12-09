import { useCallback, useEffect, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { t } from './i18n';
import type { AppLang, PortalRole } from './types';
import { openAuthenticatedStream } from './utils/openAuthenticatedStream';
import { AuthGate } from './components/AuthGate';
import { useFirebase } from './components/FirebaseContext';
import { UserPortal } from './components/UserPortal';
import { DriverPortal } from './components/DriverPortal';
import { AdminPortal } from './components/AdminPortal';

const GOOGLE_MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) ?? '';

interface RoleSession {
  token: string;
  name: string;
}

export default function App() {
  const { signOutFirebase } = useFirebase();
  const [lang, setLang] = useState<AppLang>('en');
  const [activeRole, setActiveRole] = useState<PortalRole>('user');
  const [sessions, setSessions] = useState<Partial<Record<PortalRole, RoleSession>>>({});
  const [refreshTick, setRefreshTick] = useState(0);
  const [quotaExceeded, setQuotaExceeded] = useState(false);

  // Listen for Google Maps Platform Demo Key Quota Events
  useEffect(() => {
    const onQuotaExceeded = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  const handleSignOutRole = useCallback((role: PortalRole) => {
    setSessions((prev) => {
      const existing = prev[role];
      if (existing?.token) {
        void fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${existing.token}` },
        }).catch(() => {});
      }
      const next = { ...prev };
      delete next[role];
      return next;
    });
    if (role === 'user') {
      void signOutFirebase().catch(() => {});
    }
  }, [signOutFirebase]);

  const activeSession = sessions[activeRole];

  // Real-time authenticated SSE sync for active portal session
  useEffect(() => {
    if (!activeSession?.token) return;
    return openAuthenticatedStream({
      token: activeSession.token,
      events: {
        state_update: () => {
          setRefreshTick((n) => n + 1);
        },
      },
      onUnauthorized: () => {
        handleSignOutRole(activeRole);
      },
    });
  }, [activeSession?.token, activeRole, handleSignOutRole]);

  const handleAuthenticated = (role: PortalRole, token: string, name: string) => {
    setSessions((prev) => ({ ...prev, [role]: { token, name } }));
    setActiveRole(role);
    setRefreshTick((n) => n + 1);
  };

  return (
    <APIProvider
      apiKey={GOOGLE_MAPS_API_KEY}
      language={lang}
      region="IN"
      libraries={['places', 'routes', 'marker']}
    >
      <div className="min-h-screen bg-slate-50 text-slate-900">
        {quotaExceeded && (
          <div className="sticky top-0 z-50 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-center text-xs text-amber-900 shadow-sm md:text-sm">
            <span>
              Google Maps Platform quota reached. If you are the app owner, visit{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-amber-950 underline hover:text-amber-800"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
          </div>
        )}

        {/* Strict 3-Zone Top Navigation Bar */}
        <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur-md">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-4 py-3.5 sm:px-6">
            {/* Zone 1: Single-line Brand Wordmark */}
            <button
              type="button"
              onClick={() => setActiveRole('user')}
              className="font-display text-xl font-extrabold tracking-tight text-[#0F2A5F] whitespace-nowrap shrink-0"
            >
              YATRA
            </button>

            {/* Zone 2: Clean Single-line Portal Switcher Links */}
            <nav className="flex items-center gap-6 overflow-x-auto text-sm font-semibold">
              {(
                [
                  { id: 'user', label: t(lang, 'userPortal') },
                  { id: 'driver', label: t(lang, 'driverPortal') },
                  { id: 'admin', label: t(lang, 'adminPortal') },
                ] as Array<{ id: PortalRole; label: string }>
              ).map((item) => {
                const isActive = activeRole === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveRole(item.id)}
                    className={`border-b-2 pb-0.5 transition-colors whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'border-[#0F2A5F] text-[#0F2A5F]'
                        : 'border-transparent text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>

            {/* Zone 3: Single Primary Language Action */}
            <div className="shrink-0">
              <button
                type="button"
                onClick={() => setLang((prev) => (prev === 'en' ? 'hi' : 'en'))}
                className="min-h-[40px] rounded-lg bg-[#0F2A5F] px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-[#16387A] whitespace-nowrap shrink-0"
              >
                {lang === 'en' ? 'हिन्दी / EN' : 'English / HI'}
              </button>
            </div>
          </div>
        </header>

        {/* Active Role Session Strip when signed in */}
        {activeSession && (
          <div className="border-b border-slate-200 bg-slate-100/70">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2 text-xs sm:px-6">
              <span className="text-slate-600">
                {t(lang, activeRole === 'user' ? 'userPortal' : activeRole === 'driver' ? 'driverPortal' : 'adminPortal')} ·{' '}
                <strong className="text-slate-900">{activeSession.name}</strong>
              </span>
              <button
                type="button"
                onClick={() => handleSignOutRole(activeRole)}
                className="font-semibold text-red-700 hover:underline"
              >
                {t(lang, 'logout')}
              </button>
            </div>
          </div>
        )}

        <main>
          {!activeSession ? (
            <AuthGate
              lang={lang}
              selectedRole={activeRole}
              onSelectRole={setActiveRole}
              onAuthenticated={handleAuthenticated}
            />
          ) : activeRole === 'user' ? (
            <UserPortal
              lang={lang}
              token={activeSession.token}
              refreshTick={refreshTick}
              onSessionExpired={() => handleSignOutRole('user')}
            />
          ) : activeRole === 'driver' ? (
            <DriverPortal
              lang={lang}
              token={activeSession.token}
              refreshTick={refreshTick}
              onSessionExpired={() => handleSignOutRole('driver')}
            />
          ) : (
            <AdminPortal
              lang={lang}
              token={activeSession.token}
              refreshTick={refreshTick}
              onSessionExpired={() => handleSignOutRole('admin')}
            />
          )}
        </main>

        <footer className="mt-12 border-t border-slate-200 bg-white">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-5 text-xs text-slate-500 sm:px-6">
            <span>YATRA · {t(lang, 'serviceArea')}</span>
            <span>{t(lang, 'heroTrust')}</span>
          </div>
        </footer>
      </div>
    </APIProvider>
  );
}
