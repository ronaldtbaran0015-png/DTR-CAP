import React, { useEffect, useState } from 'react';
import {
  Monitor,
  Smartphone,
  Building2,
  ShieldCheck,
  KeyRound,
  Loader2,
  PlusCircle,
  LogIn,
  CheckCircle2,
  MapPin,
  Menu,
  X,
  Info,
  ArrowLeft,
  Share2,
} from 'lucide-react';
import { apiFetch, setMemorySessionToken } from '../lib/api.ts';
import { PWAInstallButton } from './PWAInstallControls.tsx';
import { ShareAppModal } from './ShareAppModal.tsx';
import type { AuthUser } from '../types/dtr.ts';

interface AuthGateProps {
  onAuthenticated: (user: AuthUser, defaultMode?: 'hr' | 'mobile') => void;
  onLaunchKiosk: (companyCode?: string) => void;
}

const LAST_COMPANY_KEY = 'capt_dtr_last_company_code';

function suggestCompanyCode(name: string): string {
  const cleaned = name
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (cleaned.length === 0) return '';
  const prefix = cleaned[0].slice(0, 6);
  const suffix = String(Math.floor(10 + (name.length * 17) % 89));
  return `${prefix}-${suffix}`;
}

export const AuthGate: React.FC<AuthGateProps> = ({ onAuthenticated, onLaunchKiosk }) => {
  const [workspaceOption, setWorkspaceOption] = useState<'connect' | 'create'>('connect');
  const [allowSelfRegistration, setAllowSelfRegistration] = useState<boolean>(false);
  const [canProvisionCompany, setCanProvisionCompany] = useState<boolean>(false);
  const [setupRequired, setSetupRequired] = useState<boolean>(false);
  const [provisioningKeyRequired, setProvisioningKeyRequired] = useState<boolean>(false);
  const [setupKey, setSetupKey] = useState<string>('');
  const [checkingRegStatus, setCheckingRegStatus] = useState<boolean>(true);
  const [activeView, setActiveView] = useState<'auth' | 'about'>('auth');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  // Connect to Existing Company state
  const [companyCode, setCompanyCode] = useState(() => {
    try {
      return localStorage.getItem(LAST_COMPANY_KEY) || '';
    } catch {
      return '';
    }
  });
  const [verifiedCompanyName, setVerifiedCompanyName] = useState<string | null>(null);
  const [lookupChecking, setLookupChecking] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Create New Company + System Admin state
  const [newCompanyName, setNewCompanyName] = useState('');
  const [newCompanyCode, setNewCompanyCode] = useState('');
  const [codeManuallyEdited, setCodeManuallyEdited] = useState(false);
  const [newBranchName, setNewBranchName] = useState('Headquarters');
  const [newBranchCoords, setNewBranchCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [detectingGps, setDetectingGps] = useState(false);
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminConfirmPassword, setAdminConfirmPassword] = useState('');

  // Recovery & feedback state
  const [authSubMode, setAuthSubMode] = useState<'login' | 'recover'>('login');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [recoveryMessage, setRecoveryMessage] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/companies/registration-status', { cache: 'no-store' })
      .then(async (r) => {
        const ct = r.headers.get('content-type') || '';
        return r.ok && ct.includes('application/json') ? r.json() : null;
      })
      .then((res) => {
        if (!active || !res) return;
        const allowed = Boolean(res.allowSelfRegistration);
        const keyReq = Boolean(res.provisioningKeyRequired);
        const needsSetup = Boolean(res.setupRequired);
        const canProv = Boolean(res.canProvisionCompany ?? (allowed || keyReq));
        setAllowSelfRegistration(allowed);
        setSetupRequired(needsSetup);
        setProvisioningKeyRequired(keyReq);
        setCanProvisionCompany(canProv);
        if (needsSetup && !keyReq) {
          setWorkspaceOption('create');
        } else {
          setWorkspaceOption('connect');
        }
      })
      .catch(() => {
        if (active) {
          setAllowSelfRegistration(false);
          setCanProvisionCompany(false);
        }
      })
      .finally(() => {
        if (active) setCheckingRegStatus(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const trimmed = companyCode.trim().toUpperCase();
    if (trimmed.length < 3) {
      setVerifiedCompanyName(null);
      return;
    }
    const timer = setTimeout(async () => {
      setLookupChecking(true);
      try {
        const r = await fetch(`/api/companies/lookup?code=${encodeURIComponent(trimmed)}`, { cache: 'no-store' });
        const ct = r.headers.get('content-type') || '';
        const res = r.ok && ct.includes('application/json') ? await r.json() : null;
        setVerifiedCompanyName(res?.found ? res.name : null);
      } catch {
        setVerifiedCompanyName(null);
      } finally {
        setLookupChecking(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [companyCode]);

  const handleCompanyNameChange = (val: string) => {
    setNewCompanyName(val);
    if (!codeManuallyEdited) {
      setNewCompanyCode(suggestCompanyCode(val));
    }
  };

  const handleConnectLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const normalizedCode = companyCode.trim().toUpperCase();
    if (!normalizedCode) {
      setError('Enter your Company Code to connect');
      return;
    }
    setLoading(true);
    try {
      const data = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ companyCode: normalizedCode, email, password }),
      });
      try {
        localStorage.setItem(LAST_COMPANY_KEY, data.user.companyCode);
      } catch {
        // ignore storage restrictions
      }
      setMemorySessionToken(data.token);
      const preferred = ['hr_admin', 'super_admin', 'manager'].includes(data.user.role) ? 'hr' : 'mobile';
      onAuthenticated(data.user, preferred);
    } catch (err: any) {
      setError(err.message || 'Sign in failed');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (adminPassword !== adminConfirmPassword) {
      setError('Passwords do not match');
      return;
    }
    if (adminPassword.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }
    const normalizedCode = newCompanyCode.trim().toUpperCase();
    if (!/^[A-Z0-9-]{3,24}$/.test(normalizedCode)) {
      setError('Company Code must be 3–24 characters using letters, numbers, or hyphens');
      return;
    }
    if (provisioningKeyRequired && !setupKey.trim()) {
      setError('Owner Setup Key is required to initialize the company workspace.');
      return;
    }
    setLoading(true);
    try {
      const headers: Record<string, string> = {};
      if (setupKey.trim()) {
        headers['x-provisioning-key'] = setupKey.trim();
      }
      const data = await apiFetch<{ token: string; user: AuthUser }>('/api/companies/register', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          companyName: newCompanyName,
          companyCode: normalizedCode,
          branchName: newBranchName || 'Headquarters',
          branchLatitude: newBranchCoords?.lat,
          branchLongitude: newBranchCoords?.lng,
          fullName: adminName,
          email: adminEmail,
          password: adminPassword,
        }),
      });
      setSetupKey('');
      try {
        localStorage.setItem(LAST_COMPANY_KEY, data.user.companyCode);
      } catch {
        // ignore
      }
      setMemorySessionToken(data.token);
      onAuthenticated(data.user, 'hr');
    } catch (err: any) {
      setError(err.message || 'Company registration failed');
    } finally {
      setLoading(false);
    }
  };

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setRecoveryMessage(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/request-reset', {
        method: 'POST',
        body: JSON.stringify({ companyCode: companyCode.trim().toUpperCase(), email }),
      });
      setRecoveryMessage(res.message);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          companyCode: companyCode.trim().toUpperCase(),
          email,
          code: recoveryCode,
          newPassword,
        }),
      });
      setRecoveryMessage(res.message);
      setAuthSubMode('login');
      setPassword('');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full min-w-0 bg-[#0B1220] text-slate-100 flex flex-col">
      {/* Responsive Header */}
      <header className="border-b border-slate-800/80 w-full">
        <div className="px-4 sm:px-6 lg:px-10 py-3.5 flex items-center justify-between gap-4 min-w-0">
          <button
            type="button"
            onClick={() => {
              setActiveView('auth');
              setMobileNavOpen(false);
            }}
            className="text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer hover:text-emerald-300 transition-colors"
          >
            CAPT.DTR
          </button>

          <div className="hidden md:flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveView((v) => (v === 'about' ? 'auth' : 'about'))}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeView === 'about'
                  ? 'bg-slate-800 text-emerald-300 border border-slate-700'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
              }`}
            >
              <Info className="w-4 h-4 shrink-0" />
              About
            </button>
            <button
              type="button"
              onClick={() => setShareOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium text-slate-300 hover:text-white hover:bg-slate-800/70 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Share2 className="w-4 h-4 shrink-0" />
              Share
            </button>
            <PWAInstallButton variant="dark" />
            <button
              type="button"
              onClick={() => onLaunchKiosk(workspaceOption === 'connect' && companyCode.trim() ? companyCode.trim().toUpperCase() : undefined)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Monitor className="w-4 h-4 shrink-0" />
              Launch Lobby Kiosk
            </button>
          </div>

          {/* Mobile Hamburger Toggle */}
          <button
            type="button"
            onClick={() => setMobileNavOpen((v) => !v)}
            aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileNavOpen}
            className="md:hidden inline-flex items-center justify-center min-w-[42px] min-h-[42px] rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-100 shrink-0 cursor-pointer"
          >
            {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>

        {/* Mobile Dropdown Menu */}
        {mobileNavOpen && (
          <div className="md:hidden border-t border-slate-800 bg-[#0D1628] px-4 py-3.5 space-y-2.5">
            <button
              type="button"
              onClick={() => {
                setActiveView('auth');
                setMobileNavOpen(false);
              }}
              className={`w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                activeView === 'auth'
                  ? 'bg-slate-800 text-emerald-300 border border-slate-700'
                  : 'bg-slate-900 hover:bg-slate-800 text-slate-100 border border-slate-700/80'
              }`}
            >
              <LogIn className="w-4 h-4 shrink-0" />
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveView('about');
                setMobileNavOpen(false);
              }}
              className={`w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                activeView === 'about'
                  ? 'bg-slate-800 text-emerald-300 border border-slate-700'
                  : 'bg-slate-900 hover:bg-slate-800 text-slate-100 border border-slate-700/80'
              }`}
            >
              <Info className="w-4 h-4 shrink-0" />
              About
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                setShareOpen(true);
              }}
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-100 border border-slate-700/80 text-sm font-medium transition-colors cursor-pointer"
            >
              <Share2 className="w-4 h-4 shrink-0 text-emerald-400" />
              Share (QR Code)
            </button>
            <PWAInstallButton variant="dark" fullWidth />
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                onLaunchKiosk(workspaceOption === 'connect' && companyCode.trim() ? companyCode.trim().toUpperCase() : undefined);
              }}
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-sm font-medium transition-colors cursor-pointer"
            >
              <Monitor className="w-4 h-4 shrink-0" />
              Launch Lobby Kiosk
            </button>
          </div>
        )}
      </header>

      <main className="flex-1 w-full min-w-0 mx-auto px-4 sm:px-6 py-6 sm:py-10 lg:py-12 flex flex-col items-center">
        {activeView === 'about' ? (
          /* About View: System Overview & Multi-Device Access */
          <div className="w-full max-w-4xl min-w-0 space-y-6 sm:space-y-8">
            <button
              type="button"
              onClick={() => setActiveView('auth')}
              className="inline-flex items-center gap-2 text-sm font-medium text-emerald-400 hover:text-emerald-300 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              Back to Sign In
            </button>

            <div className="space-y-3 sm:space-y-4">
              <p className="text-sm font-medium text-emerald-400 tracking-wide">
                Workforce Timekeeping &amp; DTR Management
              </p>
              <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-white leading-[1.12] text-balance break-words">
                One shared attendance workspace across every device.
              </h1>
              <p className="text-base text-slate-300 max-w-2xl leading-relaxed">
                Connect to your company workspace from any laptop, phone, or lobby tablet using your Company Code. Once initialized, public company creation is automatically locked for security—new accounts are provisioned strictly by your System Admin or HR.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <button
                type="button"
                onClick={() => onLaunchKiosk(workspaceOption === 'connect' && companyCode.trim() ? companyCode.trim().toUpperCase() : undefined)}
                className="text-left p-5 rounded-xl bg-slate-900/90 border border-slate-800 hover:border-emerald-600/70 transition-colors cursor-pointer group"
              >
                <Monitor className="w-5 h-5 text-emerald-400 mb-3" />
                <div className="font-semibold text-white group-hover:text-emerald-300 transition-colors">
                  QR Attendance Kiosk
                </div>
                <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                  20s rotating signed QR + offline PIN backup for tablets &amp; laptops.
                </p>
              </button>

              <div className="p-5 rounded-xl bg-slate-900/90 border border-slate-800">
                <Smartphone className="w-5 h-5 text-emerald-400 mb-3" />
                <div className="font-semibold text-white">Employee Mobile App</div>
                <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                  Scan QR, verify geofence &amp; pose, view DTR, and file leave/OT.
                </p>
              </div>

              <div className="p-5 rounded-xl bg-slate-900/90 border border-slate-800">
                <Building2 className="w-5 h-5 text-emerald-400 mb-3" />
                <div className="font-semibold text-white">Admin &amp; HR Console</div>
                <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                  Isolated per company with role-based access, approvals, and DTR exports.
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-slate-900/70 border border-slate-800 p-5 space-y-3">
              <h2 className="text-sm font-semibold text-white">Role-Based Access Control</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-300">
                <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800/80">
                  <div className="font-semibold text-emerald-400">System Admin</div>
                  <p className="text-slate-400 mt-1">Creates the company workspace, manages HR/Managers/Employees, policies, and backups.</p>
                </div>
                <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800/80">
                  <div className="font-semibold text-emerald-400">HR</div>
                  <p className="text-slate-400 mt-1">Manages staff, branches, schedules, approvals, audit logs, and payroll DTR exports.</p>
                </div>
                <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800/80">
                  <div className="font-semibold text-emerald-400">Manager</div>
                  <p className="text-slate-400 mt-1">Reviews live attendance, flags, devices, and requests scoped to their assigned branch.</p>
                </div>
                <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800/80">
                  <div className="font-semibold text-emerald-400">Employee</div>
                  <p className="text-slate-400 mt-1">Clocks in/out via QR + selfie pose, checks personal DTR, and files leave or OT requests.</p>
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 pt-1">
              <button
                type="button"
                onClick={() => setActiveView('auth')}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-sm font-medium transition-colors cursor-pointer"
              >
                <LogIn className="w-4 h-4 shrink-0" />
                Go to Sign In
              </button>
              <button
                type="button"
                onClick={() => onLaunchKiosk(workspaceOption === 'connect' && companyCode.trim() ? companyCode.trim().toUpperCase() : undefined)}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-100 text-sm font-medium transition-colors cursor-pointer"
              >
                <Monitor className="w-4 h-4 shrink-0" />
                Launch Lobby Kiosk
              </button>
            </div>
          </div>
        ) : (
          /* Default View: Login first; New Company tab shown during first-run OR when Owner Setup Key is configured */
          <div className={`w-full min-w-0 mx-auto ${canProvisionCompany && workspaceOption === 'create' ? 'max-w-xl' : 'max-w-lg'} space-y-4`}>
            <div className="w-full min-w-0 bg-white text-slate-900 rounded-2xl border border-slate-200 p-4 sm:p-7 shadow-xl">
              {canProvisionCompany && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 sm:gap-2 p-1.5 rounded-xl bg-slate-100 mb-6">
                  <button
                    type="button"
                    onClick={() => {
                      setWorkspaceOption('connect');
                      setAuthSubMode('login');
                      setError(null);
                      setRecoveryMessage(null);
                    }}
                    className={`min-h-[42px] flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                      workspaceOption === 'connect'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <LogIn className="w-4 h-4 text-emerald-700 shrink-0" />
                    Connect to Existing
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setWorkspaceOption('create');
                      setError(null);
                      setRecoveryMessage(null);
                    }}
                    className={`min-h-[42px] flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                      workspaceOption === 'create'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <PlusCircle className="w-4 h-4 text-emerald-700 shrink-0" />
                    {provisioningKeyRequired
                      ? 'New Company (Key)'
                      : setupRequired
                        ? 'Initial Setup'
                        : 'New Company'}
                  </button>
                </div>
              )}

          {error && (
            <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700 break-words">
              {error}
            </div>
          )}

          {recoveryMessage && (
            <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 break-words">
              {recoveryMessage}
            </div>
          )}

          {(!canProvisionCompany || workspaceOption === 'connect') ? (
            <div className="min-w-0">
              <div className="flex items-start justify-between gap-3 mb-5">
                <div className="min-w-0">
                  <h2 className="text-xl font-bold text-slate-900 break-words">
                    {authSubMode === 'login' ? 'Connect to Your Company' : 'Recover Account Password'}
                  </h2>
                  <p className="text-sm text-slate-500 mt-1">
                    {authSubMode === 'login'
                      ? 'Enter your Company Code and account credentials from any device.'
                      : 'Enter your Company Code, work email, and 6-digit recovery code.'}
                  </p>
                </div>
                <ShieldCheck className="w-6 h-6 text-emerald-700 shrink-0 mt-0.5" />
              </div>

              {authSubMode === 'login' ? (
                <form onSubmit={handleConnectLogin} className="space-y-4">
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-1.5">
                      <label className="block text-sm font-medium text-slate-700">Company Code</label>
                      {lookupChecking ? (
                        <span className="text-xs text-slate-400">Checking…</span>
                      ) : verifiedCompanyName ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 min-w-0">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate max-w-[200px]">{verifiedCompanyName}</span>
                        </span>
                      ) : companyCode.trim().length >= 3 ? (
                        <span className="text-xs text-amber-600">Company code not found</span>
                      ) : null}
                    </div>
                    <input
                      type="text"
                      required
                      value={companyCode}
                      onChange={(e) => setCompanyCode(e.target.value.toUpperCase())}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm font-mono uppercase tracking-wider focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      placeholder="e.g. ACME-01 or CAPT-01"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">Work Email</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      placeholder="name@company.com"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="block text-sm font-medium text-slate-700">Password</label>
                      <button
                        type="button"
                        onClick={() => {
                          setAuthSubMode('recover');
                          setError(null);
                          setRecoveryMessage(null);
                        }}
                        className="text-xs font-medium text-emerald-700 hover:underline cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      placeholder="Enter password"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white font-medium text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                    Connect &amp; Sign In
                  </button>
                </form>
              ) : (
                <div className="space-y-4">
                  <form onSubmit={handleRequestReset} className="space-y-3">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Company Code</label>
                      <input
                        type="text"
                        required
                        value={companyCode}
                        onChange={(e) => setCompanyCode(e.target.value.toUpperCase())}
                        className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm font-mono uppercase"
                        placeholder="e.g. ACME-01"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Work Email</label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full py-2 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium cursor-pointer"
                    >
                      Send Recovery Code
                    </button>
                  </form>

                  <form onSubmit={handleConfirmReset} className="space-y-3 pt-3 border-t border-slate-200">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">6-Digit Code</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]{6}"
                        maxLength={6}
                        required
                        value={recoveryCode}
                        onChange={(e) => setRecoveryCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm font-mono tracking-widest"
                        placeholder="123456"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">New Password</label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm"
                        placeholder="Minimum 8 characters"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full py-2 px-4 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white text-sm font-medium flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <KeyRound className="w-4 h-4" />
                      Reset Password
                    </button>
                  </form>

                  <button
                    type="button"
                    onClick={() => setAuthSubMode('login')}
                    className="w-full text-center text-xs text-slate-500 hover:text-slate-800 cursor-pointer pt-1"
                  >
                    Back to Sign In
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div>
              <div className="mb-5">
                <h2 className="text-xl font-bold text-slate-900">Create New Company Workspace</h2>
                <p className="text-sm text-slate-500 mt-1">
                  Set up an isolated workspace for a new company and register its primary System Admin.
                </p>
              </div>

              <form onSubmit={handleCreateCompany} className="space-y-3.5">
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Company Name</label>
                    <input
                      type="text"
                      required
                      value={newCompanyName}
                      onChange={(e) => handleCompanyNameChange(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      placeholder="e.g. Acme Logistics"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Company Code</label>
                    <input
                      type="text"
                      required
                      value={newCompanyCode}
                      onChange={(e) => {
                        setCodeManuallyEdited(true);
                        setNewCompanyCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''));
                      }}
                      className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      placeholder="e.g. ACME-01"
                    />
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-3 items-end">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Main Branch Name</label>
                    <input
                      type="text"
                      required
                      value={newBranchName}
                      onChange={(e) => setNewBranchName(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      placeholder="Headquarters"
                    />
                  </div>
                  <div>
                    <button
                      type="button"
                      disabled={detectingGps}
                      onClick={() => {
                        if (!navigator.geolocation) {
                          setError('GPS geolocation is not supported on this browser.');
                          return;
                        }
                        setDetectingGps(true);
                        setError(null);
                        navigator.geolocation.getCurrentPosition(
                          (pos) => {
                            setNewBranchCoords({
                              lat: Number(pos.coords.latitude.toFixed(6)),
                              lng: Number(pos.coords.longitude.toFixed(6)),
                            });
                            setDetectingGps(false);
                          },
                          () => {
                            setDetectingGps(false);
                            setError('Could not read GPS location. Allow location permission or edit branch coordinates later in Admin.');
                          },
                          { enableHighAccuracy: true, timeout: 8000 }
                        );
                      }}
                      className="w-full py-2 px-3 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      {detectingGps
                        ? 'Detecting GPS…'
                        : newBranchCoords
                          ? `GPS Set (${newBranchCoords.lat.toFixed(3)}, ${newBranchCoords.lng.toFixed(3)})`
                          : 'Use Current GPS for Office'}
                    </button>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200 grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">System Admin Full Name</label>
                    <input
                      type="text"
                      required
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      placeholder="e.g. Elena Reyes"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Admin Work Email</label>
                    <input
                      type="email"
                      required
                      value={adminEmail}
                      onChange={(e) => setAdminEmail(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      placeholder="admin@company.com"
                    />
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Password (8+ chars)</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      placeholder="Create password"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Confirm Password</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={adminConfirmPassword}
                      onChange={(e) => setAdminConfirmPassword(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      placeholder="Re-enter password"
                    />
                  </div>
                </div>

                {provisioningKeyRequired ? (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                    <label className="block text-xs font-semibold text-slate-800">Owner Setup Key (Required)</label>
                    <input
                      type="password"
                      required
                      value={setupKey}
                      onChange={(e) => setSetupKey(e.target.value)}
                      autoComplete="off"
                      className="w-full px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      placeholder="Enter COMPANY_PROVISIONING_KEY"
                    />
                    <p className="text-[11px] text-slate-500">
                      Each company gets its own isolated workspace, Company Code, System Admin, employees, and attendance records. Only operators with the Owner Setup Key can add new companies.
                    </p>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 leading-relaxed">
                    <strong>Multi-company tip:</strong> After creating the first company, public setup locks automatically. Set <span className="font-mono font-semibold">COMPANY_PROVISIONING_KEY</span> in Secrets to securely add more separate companies (e.g. LGU Bato, TESDA) anytime—each with its own isolated admin and data.
                  </div>
                )}

                <p className="text-xs text-slate-500">
                  Share your <span className="font-mono font-semibold text-slate-700">{newCompanyCode || 'COMPANY-CODE'}</span> with HR, Managers, Employees, and lobby kiosks so they can connect from any device.
                </p>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white font-medium text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                  Create Company &amp; Register System Admin
                </button>
              </form>
            </div>
          )}
            </div>

            {!checkingRegStatus && !canProvisionCompany && !allowSelfRegistration && (
              <p className="text-center text-[11px] text-slate-400">
                New company provisioning is locked. Contact the platform owner or set <span className="font-mono">COMPANY_PROVISIONING_KEY</span> in Secrets to add another isolated company workspace.
              </p>
            )}

            <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs">
              <button
                type="button"
                onClick={() => setActiveView('about')}
                className="inline-flex items-center gap-1.5 text-slate-400 hover:text-emerald-300 transition-colors cursor-pointer"
              >
                <Info className="w-3.5 h-3.5 shrink-0" />
                About CAPT.DTR
              </button>
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                className="inline-flex items-center gap-1.5 text-slate-400 hover:text-emerald-300 transition-colors cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5 shrink-0" />
                Share App QR
              </button>
            </div>
          </div>
        )}
      </main>

      <ShareAppModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        companyCode={companyCode.trim() ? companyCode.trim().toUpperCase() : undefined}
      />
    </div>
  );
};
