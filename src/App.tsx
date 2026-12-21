import { useEffect, useState } from 'react';
import { LogOut, Monitor, Smartphone, Building2, Loader2, Menu, X, BookOpen, Share2 } from 'lucide-react';
import { AuthGate } from './components/AuthGate.tsx';
import { KioskView } from './components/KioskView.tsx';
import { EmployeeMobileView } from './components/EmployeeMobileView.tsx';
import { HrDashboardView } from './components/HrDashboardView.tsx';
import { ManualsView } from './components/ManualsView.tsx';
import { ShareAppModal } from './components/ShareAppModal.tsx';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallControls.tsx';
import { apiFetch, getMemorySessionToken, getSavedWorkspaceMode, setMemorySessionToken, setSavedWorkspaceMode } from './lib/api.ts';
import type { AuthUser } from './types/dtr.ts';

type WorkspaceMode = 'hr' | 'mobile' | 'kiosk' | 'manuals';

const ROLE_LABELS: Record<AuthUser['role'], string> = {
  super_admin: 'System Admin',
  hr_admin: 'HR',
  manager: 'Manager',
  employee: 'Employee',
};

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [restoringSession, setRestoringSession] = useState(() => Boolean(getMemorySessionToken()));
  const [mode, setMode] = useState<WorkspaceMode>(() => {
    const saved = getSavedWorkspaceMode();
    return saved === 'hr' || saved === 'mobile' || saved === 'kiosk' ? saved : 'hr';
  });
  const [kioskStandalone, setKioskStandalone] = useState(false);
  const [kioskCompanyCode, setKioskCompanyCode] = useState<string | undefined>(undefined);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  useEffect(() => {
    const onQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  useEffect(() => {
    const token = getMemorySessionToken();
    if (!token) {
      setRestoringSession(false);
      return;
    }
    let active = true;
    apiFetch<{ user: AuthUser }>('/api/auth/me')
      .then((res) => {
        if (!active || !res?.user) return;
        setUser(res.user);
        const isConsole = ['hr_admin', 'super_admin', 'manager'].includes(res.user.role);
        const saved = getSavedWorkspaceMode();
        if (saved === 'mobile' && (Boolean(res.user.employeeId) || res.user.role === 'employee')) {
          setMode('mobile');
        } else if ((saved === 'hr' || saved === 'kiosk') && isConsole) {
          setMode(saved);
        } else {
          setMode(isConsole ? 'hr' : 'mobile');
        }
      })
      .catch((err: any) => {
        if (!active) return;
        if (err?.status === 401 || err?.status === 403) {
          setMemorySessionToken(null);
          setSavedWorkspaceMode(null);
        }
      })
      .finally(() => {
        if (active) setRestoringSession(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const updateMode = (nextMode: WorkspaceMode) => {
    setMode(nextMode);
    setSavedWorkspaceMode(nextMode);
    setMobileMenuOpen(false);
  };

  const handleSignOut = () => {
    setMemorySessionToken(null);
    setSavedWorkspaceMode(null);
    setUser(null);
    setKioskStandalone(false);
    setKioskCompanyCode(undefined);
    setMobileMenuOpen(false);
  };

  if (restoringSession) {
    return (
      <div className="min-h-screen bg-[#0B1220] text-slate-200 flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-sm font-medium">
          <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
          Restoring your workspace session…
        </div>
      </div>
    );
  }

  if (kioskStandalone && !user) {
    return (
      <>
        <KioskView
          companyCode={kioskCompanyCode}
          onBack={() => {
            setKioskStandalone(false);
            setKioskCompanyCode(undefined);
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  if (!user) {
    return (
      <>
        <AuthGate
          onAuthenticated={(u, defaultMode) => {
            setUser(u);
            updateMode(defaultMode || 'mobile');
          }}
          onLaunchKiosk={(code) => {
            setKioskCompanyCode(code);
            setKioskStandalone(true);
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  if (mode === 'kiosk') {
    return (
      <>
        <KioskView
          companyCode={user.companyCode}
          onBack={() => updateMode(['hr_admin', 'super_admin', 'manager'].includes(user.role) ? 'hr' : 'mobile')}
        />
        <OfflineIndicator />
      </>
    );
  }

  const isConsoleRole = ['hr_admin', 'super_admin', 'manager'].includes(user.role);
  const canUseMobileApp = Boolean(user.employeeId) || user.role === 'employee';
  const deskLabel =
    user.role === 'super_admin'
      ? 'System Admin'
      : user.role === 'hr_admin'
        ? 'HR Desk'
        : 'Manager Desk';

  return (
    <div className="min-h-screen w-full min-w-0 bg-slate-50 text-slate-900">
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}
      {/* Responsive Top Navigation Bar */}
      <header className="no-print sticky top-0 z-30 w-full bg-[#0B1220] text-white border-b border-slate-800">
        <div className="px-4 sm:px-6 h-16 flex items-center justify-between gap-3 min-w-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0">
              CAPT.DTR
            </div>
            <span className="lg:hidden text-[11px] font-mono text-emerald-300 truncate max-w-[140px] sm:max-w-[220px]">
              {user.companyCode}
            </span>
          </div>

          {/* Desktop Navigation */}
          <nav className="hidden lg:flex items-center gap-5 xl:gap-6 text-sm font-medium shrink-0">
            {isConsoleRole && (
              <button
                type="button"
                onClick={() => updateMode('hr')}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                  mode === 'hr'
                    ? 'border-emerald-400 text-white'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                <Building2 className="w-4 h-4 shrink-0" />
                {deskLabel}
              </button>
            )}
            {canUseMobileApp && (
              <button
                type="button"
                onClick={() => updateMode('mobile')}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                  mode === 'mobile'
                    ? 'border-emerald-400 text-white'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                <Smartphone className="w-4 h-4 shrink-0" />
                Employee App
              </button>
            )}
            {isConsoleRole && (
              <button
                type="button"
                onClick={() => updateMode('kiosk')}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 py-1 border-b-2 border-transparent text-slate-400 hover:text-white transition-colors cursor-pointer"
              >
                <Monitor className="w-4 h-4 shrink-0" />
                QR Kiosk
              </button>
            )}
            <button
              type="button"
              onClick={() => updateMode('manuals')}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                mode === 'manuals'
                  ? 'border-emerald-400 text-white'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              <BookOpen className="w-4 h-4 shrink-0" />
              Manuals
            </button>
          </nav>

          {/* Desktop Actions */}
          <div className="hidden lg:flex items-center gap-2.5 xl:gap-3 min-w-0 shrink-0">
            <span className="hidden xl:inline text-xs text-slate-300 truncate max-w-[200px]">
              {user.fullName} · {ROLE_LABELS[user.role]} ·{' '}
              <span className="font-mono text-emerald-300">{user.companyCode}</span>
            </span>
            <button
              type="button"
              onClick={() => setShareOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Share app QR code"
            >
              <Share2 className="w-3.5 h-3.5 shrink-0" />
              Share
            </button>
            <PWAInstallButton variant="dark" />
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              Sign out
            </button>
          </div>

          {/* Mobile / Tablet Menu Button */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
            className="lg:hidden inline-flex items-center justify-center min-w-[42px] min-h-[42px] rounded-lg bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-slate-100 shrink-0 cursor-pointer"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>

        {/* Accessible Mobile / Tablet Slide-Down Menu */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-slate-800 bg-[#0D1628] px-4 py-4 space-y-3">
            <div className="pb-3 border-b border-slate-800 text-xs">
              <div className="font-semibold text-white truncate">{user.fullName}</div>
              <div className="text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2">
                <span>{ROLE_LABELS[user.role]}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-emerald-300">{user.companyCode}</span>
              </div>
            </div>

            <nav className="flex flex-col gap-1.5" aria-label="Mobile workspace navigation">
              {isConsoleRole && (
                <button
                  type="button"
                  onClick={() => updateMode('hr')}
                  className={`w-full min-h-[42px] flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors text-left cursor-pointer ${
                    mode === 'hr'
                      ? 'bg-[#064E3B] text-white'
                      : 'text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  <Building2 className="w-4 h-4 shrink-0" />
                  {deskLabel}
                </button>
              )}
              {canUseMobileApp && (
                <button
                  type="button"
                  onClick={() => updateMode('mobile')}
                  className={`w-full min-h-[42px] flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors text-left cursor-pointer ${
                    mode === 'mobile'
                      ? 'bg-[#064E3B] text-white'
                      : 'text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  <Smartphone className="w-4 h-4 shrink-0" />
                  Employee App
                </button>
              )}
              {isConsoleRole && (
                <button
                  type="button"
                  onClick={() => updateMode('kiosk')}
                  className="w-full min-h-[42px] flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-sm font-medium text-slate-200 hover:bg-slate-800 transition-colors text-left cursor-pointer"
                >
                  <Monitor className="w-4 h-4 shrink-0" />
                  Launch Lobby Kiosk
                </button>
              )}
              <button
                type="button"
                onClick={() => updateMode('manuals')}
                className={`w-full min-h-[42px] flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors text-left cursor-pointer ${
                  mode === 'manuals'
                    ? 'bg-[#064E3B] text-white'
                    : 'text-slate-200 hover:bg-slate-800'
                }`}
              >
                <BookOpen className="w-4 h-4 shrink-0" />
                Manuals
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setShareOpen(true);
                }}
                className="w-full min-h-[42px] flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-sm font-medium text-slate-200 hover:bg-slate-800 transition-colors text-left cursor-pointer"
              >
                <Share2 className="w-4 h-4 shrink-0 text-emerald-400" />
                Share App QR
              </button>
            </nav>

            <div className="pt-3 border-t border-slate-800 flex flex-col sm:flex-row gap-2">
              <PWAInstallButton variant="dark" fullWidth className="sm:flex-1" />
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full sm:flex-1 min-h-[42px] inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sm font-medium text-slate-100 transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                Sign out
              </button>
            </div>
          </div>
        )}
      </header>

      {mode === 'manuals' ? (
        <main className="w-full min-w-0 px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          <ManualsView
            variant="light"
            onBack={() => updateMode(isConsoleRole ? 'hr' : 'mobile')}
          />
        </main>
      ) : mode === 'hr' && isConsoleRole ? (
        <HrDashboardView user={user} />
      ) : (
        <EmployeeMobileView user={user} />
      )}
      <ShareAppModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        companyCode={user.companyCode}
      />
      <OfflineIndicator />
    </div>
  );
}
