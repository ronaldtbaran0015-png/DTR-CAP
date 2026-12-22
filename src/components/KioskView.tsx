import React, { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  Delete,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  Wifi,
  WifiOff,
  Clock,
} from 'lucide-react';
import { useRealtimeSocket, useServerClock } from '../lib/api.ts';
import { CameraPoseCapture } from './CameraPoseCapture.tsx';

interface KioskViewProps {
  companyCode?: string;
  onBack?: () => void;
}

interface KioskItem {
  id: string;
  company_id?: string;
  company_code?: string;
  company_name?: string;
  code: string;
  name: string;
  branch_id: string;
  branch_name: string;
  branch_address: string;
  location_label: string;
}

interface RecentPunch {
  id: string;
  employee_name: string;
  employee_number: string;
  punch_type: string;
  punch_method: string;
  server_timestamp: string;
  verification_status: string;
  late_minutes: number;
  profile_photo_url?: string;
}

interface OfflinePinItem {
  localId: string;
  employeeNumber: string;
  pin: string;
  kioskId: string;
  punchType: 'time_in' | 'break_start' | 'break_end' | 'time_out';
  posePrompt: string;
  frameNeutralUrl: string;
  framePoseUrl: string;
  livenessMotionScore: number;
  faceDescriptor?: number[] | null;
  faceDetected?: boolean;
  faceConfidence?: number;
  offlineCapturedAt: string;
}

const OFFLINE_QUEUE_KEY = 'capt_dtr_offline_pin_queue';

export const KioskView: React.FC<KioskViewProps> = ({ companyCode, onBack }) => {
  const serverNow = useServerClock();
  const [activeCompanyCode, setActiveCompanyCode] = useState<string>(companyCode || '');
  const [companyCodeInput, setCompanyCodeInput] = useState<string>(companyCode || '');
  const [companyName, setCompanyName] = useState<string>('');
  const [companyError, setCompanyError] = useState<string | null>(null);
  const [kiosks, setKiosks] = useState<KioskItem[]>([]);
  const [selectedKioskId, setSelectedKioskId] = useState<string>('');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrToken, setQrToken] = useState<string>('');
  const [secondsLeft, setSecondsLeft] = useState<number>(20);
  const [recentPunches, setRecentPunches] = useState<RecentPunch[]>([]);
  const [copied, setCopied] = useState(false);

  // PIN Attendance Modal
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinStep, setPinStep] = useState<'keypad' | 'pose' | 'done'>('keypad');
  const [activeField, setActiveField] = useState<'emp' | 'pin'>('emp');
  const [employeeNumber, setEmployeeNumber] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [pinPunchType, setPinPunchType] = useState<'time_in' | 'break_start' | 'break_end' | 'time_out'>('time_in');
  const [posePrompt, setPosePrompt] = useState('Show a thumbs up');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinSuccessMsg, setPinSuccessMsg] = useState<string | null>(null);
  const [pinValidating, setPinValidating] = useState(false);

  // Offline Queue Support
  const [simulateOffline, setSimulateOffline] = useState(false);
  const [offlineQueue, setOfflineQueue] = useState<OfflinePinItem[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) || '[]');
    } catch {
      return [];
    }
  });

  const selectedKiosk = kiosks.find((k) => k.id === selectedKioskId);

  const loadKiosks = useCallback(async (codeToLoad: string) => {
    if (!codeToLoad.trim()) {
      setKiosks([]);
      setSelectedKioskId('');
      return;
    }
    setCompanyError(null);
    try {
      const resp = await fetch(`/api/kiosks?companyCode=${encodeURIComponent(codeToLoad.trim().toUpperCase())}`);
      const res = await resp.json();
      if (!resp.ok) {
        setCompanyError(res.error || 'Company code not found');
        setKiosks([]);
        setSelectedKioskId('');
        return;
      }
      const list: KioskItem[] = res.kiosks || [];
      setKiosks(list);
      setCompanyName(res.company?.name || list[0]?.company_name || codeToLoad.toUpperCase());
      if (list.length > 0) {
        setSelectedKioskId((prev) => (prev && list.some((k) => k.id === prev) ? prev : list[0].id));
      } else {
        setSelectedKioskId('');
      }
    } catch {
      setCompanyError('Unable to reach server to verify Company Code');
    }
  }, []);

  const loadRecent = useCallback(async (kioskId: string) => {
    if (!kioskId) return;
    const res = await fetch(`/api/kiosk/${kioskId}/recent`).then((r) => r.json());
    setRecentPunches(res.recent || []);
  }, []);

  const refreshQrToken = useCallback(async (kioskId: string) => {
    if (!kioskId || simulateOffline) return;
    try {
      const data = await fetch(`/api/kiosk/${kioskId}/qr-token`, { method: 'POST' }).then((r) => r.json());
      if (data.token) {
        setQrToken(data.token);
        const url = await QRCode.toDataURL(data.token, {
          width: 340,
          margin: 2,
          color: { dark: '#0B1220', light: '#FFFFFF' },
        });
        setQrDataUrl(url);
        setSecondsLeft(20);
        // Also expose latest token in sessionStorage for single-browser testing convenience
        sessionStorage.setItem('capt_dtr_latest_kiosk_qr', data.token);
      }
    } catch {
      // ignore offline error
    }
  }, [simulateOffline]);

  useEffect(() => {
    if (activeCompanyCode) {
      loadKiosks(activeCompanyCode);
    }
  }, [activeCompanyCode, loadKiosks]);

  useEffect(() => {
    if (!selectedKioskId) return;
    refreshQrToken(selectedKioskId);
    loadRecent(selectedKioskId);

    const countdownTimer = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          refreshQrToken(selectedKioskId);
          return 20;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(countdownTimer);
  }, [selectedKioskId, refreshQrToken, loadRecent]);

  // WebSocket live updates scoped to active kiosk's company
  const wsConnected = useRealtimeSocket(
    useCallback(
      (evt) => {
        if (evt.type === 'attendance:punch' || evt.type === 'attendance:undo') {
          if (selectedKioskId && (!evt.companyId || !selectedKiosk?.company_id || evt.companyId === selectedKiosk.company_id)) {
            loadRecent(selectedKioskId);
          }
        }
      },
      [selectedKioskId, selectedKiosk?.company_id, loadRecent]
    )
  );

  // Auto-sync offline PIN queue when back online
  useEffect(() => {
    if (simulateOffline || offlineQueue.length === 0) return;
    let cancelled = false;
    const syncQueue = async () => {
      const remaining: OfflinePinItem[] = [];
      for (const item of offlineQueue) {
        try {
          const res = await fetch('/api/kiosk/pin-punch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(item),
          });
          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            // Drop invalid credential / duplicate / bad-sequence entries rather than looping forever
            if (![400, 401, 409].includes(res.status)) {
              remaining.push(item);
            } else {
              console.warn('Dropped invalid/duplicate offline PIN entry:', errData.error);
            }
          }
        } catch {
          remaining.push(item);
        }
      }
      if (!cancelled) {
        setOfflineQueue(remaining);
        localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(remaining));
        if (selectedKioskId) loadRecent(selectedKioskId);
      }
    };
    syncQueue();
    return () => {
      cancelled = true;
    };
  }, [simulateOffline, offlineQueue, selectedKioskId, loadRecent]);

  const handleCopyToken = () => {
    if (!qrToken) return;
    navigator.clipboard?.writeText(qrToken);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleKeypadDigit = (digit: string) => {
    if (activeField === 'emp') {
      if (employeeNumber.length < 6) setEmployeeNumber((v) => v + digit);
    } else {
      if (pinCode.length < 6) setPinCode((v) => v + digit);
    }
  };

  const handleKeypadBackspace = () => {
    if (activeField === 'emp') setEmployeeNumber((v) => v.slice(0, -1));
    else setPinCode((v) => v.slice(0, -1));
  };

  const handleContinuePinToPose = async () => {
    if (pinValidating) return;
    setPinError(null);
    if (!employeeNumber.trim() || pinCode.trim().length < 4) {
      setPinError('Enter your employee number and 4-digit PIN.');
      return;
    }
    setPinValidating(true);
    try {
      if (!simulateOffline && selectedKioskId) {
        const valRes = await fetch('/api/kiosk/pin-validate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            employeeNumber,
            pin: pinCode,
            kioskId: selectedKioskId,
            punchType: pinPunchType,
          }),
        });
        const valData = await valRes.json().catch(() => ({}));
        if (!valRes.ok) {
          setPinError(valData.error || 'PIN verification failed');
          return;
        }
        const ch = await fetch('/api/attendance/challenge').then((r) => r.json());
        setPosePrompt(ch.posePrompt || 'Show a thumbs up');
      } else {
        setPosePrompt('Show a thumbs up');
      }
      setPinStep('pose');
    } catch {
      setPosePrompt('Show a thumbs up');
      setPinStep('pose');
    } finally {
      setPinValidating(false);
    }
  };

  const handlePinPoseCaptured = async (evidence: {
    frameNeutralUrl: string;
    framePoseUrl: string;
    livenessMotionScore: number;
    faceDescriptor?: number[] | null;
    faceDetected?: boolean;
    faceConfidence?: number;
  }) => {
    if (!selectedKioskId) return;
    setPinError(null);

    if (simulateOffline || !navigator.onLine) {
      const queued: OfflinePinItem = {
        localId: `off-${Date.now()}`,
        employeeNumber,
        pin: pinCode,
        kioskId: selectedKioskId,
        punchType: pinPunchType,
        posePrompt,
        ...evidence,
        offlineCapturedAt: new Date().toISOString(),
      };
      const updated = [...offlineQueue, queued];
      setOfflineQueue(updated);
      localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(updated));
      setPinSuccessMsg(`Saved offline for Employee #${employeeNumber}. Will sync automatically when online.`);
      setPinStep('done');
      return;
    }

    try {
      const res = await fetch('/api/kiosk/pin-punch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeNumber,
          pin: pinCode,
          kioskId: selectedKioskId,
          punchType: pinPunchType,
          posePrompt,
          ...evidence,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPinError(data.error || 'PIN verification failed');
        setPinStep('keypad');
        return;
      }
      const punchVerb =
        pinPunchType === 'time_in'
          ? 'AM IN'
          : pinPunchType === 'break_start'
          ? 'AM OUT (Lunch)'
          : pinPunchType === 'break_end'
          ? 'PM IN'
          : 'PM OUT';
      const faceNote =
        data.faceMatch?.status === 'matched'
          ? ` Face ID Verified (${data.faceMatch.score ?? 100}%).`
          : data.faceMatch?.status === 'mismatch'
          ? ` Face ID mismatch (${data.faceMatch.score ?? 0}%) — flagged for HR review.`
          : data.faceMatch?.status === 'no_face'
          ? ' No face detected — flagged for HR review.'
          : '';
      setPinSuccessMsg(
        `${data.record.employee_name} recorded ${punchVerb} at ${new Date(
          data.record.server_timestamp
        ).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.${faceNote}`
      );
      setPinStep('done');
      loadRecent(selectedKioskId);
    } catch {
      setPinError('Network error while recording PIN punch.');
      setPinStep('keypad');
    }
  };

  const resetPinModal = () => {
    setPinModalOpen(false);
    setPinStep('keypad');
    setPinCode('');
    setPinError(null);
    setPinSuccessMsg(null);
  };

  if (!activeCompanyCode || (kiosks.length === 0 && companyError)) {
    return (
      <div className="min-h-screen bg-[#063A2B] text-white flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl bg-[#04241A] border border-emerald-800 p-7 space-y-5 shadow-2xl">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-xl font-bold text-white">Connect Lobby QR Kiosk</h1>
              <p className="text-xs text-emerald-200/80 mt-1">
                Enter your Company Code to pair this tablet or laptop terminal.
              </p>
            </div>
            {onBack && (
              <button
                onClick={onBack}
                className="p-2 rounded-lg bg-emerald-900/70 hover:bg-emerald-800 text-emerald-100 cursor-pointer"
                title="Back"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
          </div>

          {companyError && (
            <div className="p-3 rounded-lg bg-red-950/80 border border-red-700 text-xs text-red-200">
              {companyError}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const clean = companyCodeInput.trim().toUpperCase();
              if (!clean) return;
              setActiveCompanyCode(clean);
            }}
            className="space-y-4"
          >
            <div>
              <label className="block text-xs font-medium text-emerald-200 mb-1.5">Company Code</label>
              <input
                type="text"
                required
                value={companyCodeInput}
                onChange={(e) => setCompanyCodeInput(e.target.value.toUpperCase())}
                placeholder="e.g. ACME-01 or CAPT-01"
                className="w-full px-3.5 py-2.5 rounded-lg bg-emerald-950 border border-emerald-700 text-white font-mono uppercase text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm cursor-pointer"
            >
              Connect Kiosk Terminal
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full min-w-0 bg-[#063A2B] text-white flex flex-col">
      {/* Kiosk Header */}
      <header className="px-4 sm:px-6 lg:px-10 py-3.5 sm:py-4 bg-[#052E22] border-b border-emerald-900/80 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 sm:gap-4">
        <div className="flex items-start sm:items-center gap-3 sm:gap-4 min-w-0">
          {onBack && (
            <button
              onClick={onBack}
              className="p-2 rounded-lg bg-emerald-900/60 hover:bg-emerald-800 text-emerald-100 transition-colors shrink-0 cursor-pointer"
              title="Exit Kiosk"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-bold tracking-tight text-white break-words">
              {companyName || selectedKiosk?.company_name || 'CAPT.DTR Workspace'}
            </h1>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-emerald-200/80">
              <span className="font-mono">{activeCompanyCode}</span>
              <span aria-hidden="true">·</span>
              <span>{selectedKiosk?.branch_name || 'Main Branch'}</span>
              <span aria-hidden="true">·</span>
              <span>{selectedKiosk?.location_label || 'Lobby Kiosk'}</span>
              {!companyCode && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveCompanyCode('');
                      setKiosks([]);
                      setSelectedKioskId('');
                      setCompanyError(null);
                    }}
                    className="underline text-emerald-300 hover:text-white cursor-pointer"
                  >
                    Switch company
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2.5 sm:gap-4 w-full lg:w-auto min-w-0">
          <select
            value={selectedKioskId}
            onChange={(e) => setSelectedKioskId(e.target.value)}
            className="w-full sm:w-auto max-w-full min-w-0 bg-emerald-950/90 border border-emerald-800 text-emerald-100 text-xs rounded-lg px-3 py-2 focus:outline-none"
          >
            {kiosks.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name} ({k.branch_name})
              </option>
            ))}
          </select>

          <button
            onClick={() => setSimulateOffline((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border transition-colors shrink-0 cursor-pointer ${
              simulateOffline
                ? 'bg-amber-900/70 border-amber-500 text-amber-100'
                : 'bg-emerald-900/50 border-emerald-700 text-emerald-200 hover:bg-emerald-900'
            }`}
            title="Test offline PIN queuing"
          >
            {simulateOffline ? <WifiOff className="w-3.5 h-3.5" /> : <Wifi className="w-3.5 h-3.5" />}
            {simulateOffline ? 'Offline Mode' : wsConnected ? 'Live Sync' : 'Online'}
          </button>

          <div className="text-right shrink-0">
            <div className="text-xl sm:text-2xl lg:text-3xl font-bold font-mono tabular-nums tracking-tight text-white">
              {serverNow.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </div>
            <div className="text-[11px] sm:text-xs text-emerald-200/80">
              {serverNow.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} · Server time
            </div>
          </div>
        </div>
      </header>

      {/* Main Kiosk Workspace */}
      <main className="flex-1 max-w-6xl w-full min-w-0 mx-auto px-4 sm:px-6 py-5 sm:py-8 grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-stretch">
        {/* Left: Rotating Signed QR Display */}
        <section className="lg:col-span-7 min-w-0 bg-white text-slate-900 rounded-2xl p-5 sm:p-7 lg:p-9 shadow-2xl flex flex-col items-center justify-between">
          <div className="w-full flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-lg sm:text-xl font-bold text-slate-900">Scan to clock in or out</h2>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Open CAPT.DTR on your phone and scan this screen.
              </p>
            </div>
            <button
              onClick={() => refreshQrToken(selectedKioskId)}
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors shrink-0 cursor-pointer"
              title="Rotate QR immediately"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>

          <div className="my-5 sm:my-6 relative w-full flex justify-center">
            {simulateOffline ? (
              <div className="w-full max-w-[288px] aspect-square rounded-2xl border-2 border-dashed border-amber-400 bg-amber-50 flex flex-col items-center justify-center p-5 text-center">
                <WifiOff className="w-10 h-10 text-amber-600 mb-3" />
                <p className="text-sm font-semibold text-amber-900">Kiosk Offline</p>
                <p className="text-xs text-amber-700 mt-1">
                  Signed QR rotation paused. Employees can still clock in using their PIN.
                </p>
              </div>
            ) : qrDataUrl ? (
              <div className="p-3 rounded-2xl border border-slate-200 bg-white shadow-sm w-full max-w-[312px]">
                <img
                  src={qrDataUrl}
                  alt="Rotating Attendance QR Code"
                  className="w-full aspect-square h-auto block"
                />
              </div>
            ) : (
              <div className="w-full max-w-[288px] aspect-square rounded-2xl bg-slate-100 animate-pulse" />
            )}
          </div>

          <div className="w-full space-y-3">
            <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-600 transition-all duration-1000 ease-linear"
                style={{ width: `${(secondsLeft / 20) * 100}%` }}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span className="font-mono tabular-nums">
                Signed single-use QR · refreshes in <strong className="text-slate-800">{secondsLeft}s</strong>
              </span>
              <button
                type="button"
                onClick={handleCopyToken}
                className="inline-flex items-center gap-1.5 text-emerald-700 hover:text-emerald-900 font-medium cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                {copied ? 'Copied active QR payload' : 'Copy QR token for mobile test'}
              </button>
            </div>
          </div>
        </section>

        {/* Right: PIN Option + Live Recently Clocked */}
        <section className="lg:col-span-5 min-w-0 flex flex-col gap-5">
          <button
            onClick={() => setPinModalOpen(true)}
            className="w-full p-4 sm:p-5 rounded-2xl bg-[#04241A] border border-emerald-700/70 hover:border-emerald-400 text-left transition-colors flex flex-wrap items-center justify-between gap-3 cursor-pointer"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-11 h-11 rounded-xl bg-emerald-800/70 flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5 text-emerald-300" />
              </div>
              <div className="min-w-0">
                <div className="text-base font-semibold text-white">No phone? Use PIN</div>
                <div className="text-xs text-emerald-200/80 mt-0.5">
                  Clock in with employee ID, PIN &amp; camera pose check
                </div>
              </div>
            </div>
            <span className="text-xs font-medium text-emerald-300 whitespace-nowrap shrink-0">Open keypad →</span>
          </button>

          {offlineQueue.length > 0 && (
            <div className="p-4 rounded-xl bg-amber-950/80 border border-amber-600/60 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Clock className="w-4 h-4 text-amber-400 shrink-0" />
                <div className="text-xs">
                  <div className="font-semibold text-amber-200">
                    {offlineQueue.length} offline PIN punch{offlineQueue.length > 1 ? 'es' : ''} queued
                  </div>
                  <div className="text-amber-300/80">
                    {simulateOffline ? 'Waiting for internet connection...' : 'Syncing automatically...'}
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="flex-1 rounded-2xl bg-[#04241A] border border-emerald-900/80 p-5 flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-semibold text-white">Just clocked at this kiosk</h3>
              <span className="text-xs text-emerald-300/80 font-mono tabular-nums">
                {recentPunches.length} recent
              </span>
            </div>

            {recentPunches.length === 0 ? (
              <div className="flex-1 flex items-center justify-center text-center text-xs text-emerald-200/60 py-12">
                No punches recorded on this kiosk yet today.
              </div>
            ) : (
              <div className="space-y-2.5 overflow-y-auto max-h-[380px] pr-1">
                {recentPunches.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-3 p-3 rounded-xl bg-emerald-950/60 border border-emerald-900/60"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {p.profile_photo_url ? (
                        <img
                          src={p.profile_photo_url}
                          alt={p.employee_name}
                          className="w-9 h-9 rounded-full object-cover border border-emerald-700 shrink-0"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-full bg-emerald-800 flex items-center justify-center text-xs font-bold shrink-0">
                          {p.employee_name.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-white truncate">{p.employee_name}</div>
                        <div className="text-xs text-emerald-200/70">
                          {p.punch_type === 'time_in'
                            ? 'AM Time In'
                            : p.punch_type === 'break_start'
                            ? 'AM Out (Lunch)'
                            : p.punch_type === 'break_end'
                            ? 'PM Time In'
                            : 'PM Time Out'}
                          <span aria-hidden="true"> · </span>
                          {p.punch_method === 'kiosk_qr'
                            ? 'QR'
                            : p.punch_method === 'offline_pin_sync'
                            ? 'Offline PIN'
                            : 'PIN'}
                          {p.verification_status === 'flagged' && (
                            <span className="text-amber-300"> · Flagged</span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-mono tabular-nums font-semibold text-white">
                        {new Date(p.server_timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </div>
                      {p.late_minutes > 0 && (
                        <div className="text-[11px] font-mono text-red-300">+{p.late_minutes}m late</div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </main>

      {/* PIN Modal */}
      {pinModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-slate-950 border border-slate-800 p-5 sm:p-6 text-white shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-lg font-bold">Check in with your PIN</h3>
                <p className="text-xs text-slate-400">
                  Enter your Employee # and 4-digit Kiosk PIN
                </p>
              </div>
              <button
                onClick={resetPinModal}
                className="text-xs text-slate-400 hover:text-white px-2 py-1 cursor-pointer"
              >
                Close
              </button>
            </div>

            {pinError && (
              <div className="mb-4 p-3 rounded-lg bg-red-950/80 border border-red-700 text-xs text-red-200 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>{pinError}</span>
              </div>
            )}

            {pinStep === 'keypad' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-900">
                  {(
                    [
                      { id: 'time_in', label: 'AM Time In' },
                      { id: 'break_start', label: 'AM Out (Lunch)' },
                      { id: 'break_end', label: 'PM Time In' },
                      { id: 'time_out', label: 'PM Time Out' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPinPunchType(opt.id)}
                      className={`py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        pinPunchType === opt.id
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveField('emp')}
                    className={`p-3 rounded-xl border text-left cursor-pointer ${
                      activeField === 'emp'
                        ? 'border-emerald-500 bg-slate-900'
                        : 'border-slate-800 bg-slate-900/50'
                    }`}
                  >
                    <div className="text-[11px] text-slate-400">Employee #</div>
                    <div className="text-lg font-mono tabular-nums font-bold mt-0.5">
                      {employeeNumber || '----'}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveField('pin')}
                    className={`p-3 rounded-xl border text-left cursor-pointer ${
                      activeField === 'pin'
                        ? 'border-emerald-500 bg-slate-900'
                        : 'border-slate-800 bg-slate-900/50'
                    }`}
                  >
                    <div className="text-[11px] text-slate-400">4-Digit PIN</div>
                    <div className="text-lg font-mono tabular-nums font-bold mt-0.5">
                      {'•'.repeat(pinCode.length) || '----'}
                    </div>
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => handleKeypadDigit(d)}
                      className="h-12 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-lg font-mono font-semibold cursor-pointer"
                    >
                      {d}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      if (activeField === 'emp') setEmployeeNumber('');
                      else setPinCode('');
                    }}
                    className="h-12 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-300 cursor-pointer"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => handleKeypadDigit('0')}
                    className="h-12 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-lg font-mono font-semibold cursor-pointer"
                  >
                    0
                  </button>
                  <button
                    type="button"
                    onClick={handleKeypadBackspace}
                    className="h-12 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 flex items-center justify-center text-slate-300 cursor-pointer"
                  >
                    <Delete className="w-4 h-4" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleContinuePinToPose}
                  disabled={pinValidating}
                  className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 font-semibold text-sm cursor-pointer"
                >
                  {pinValidating ? 'Checking PIN & Attendance…' : 'Continue to Pose Check'}
                </button>
              </div>
            )}

            {pinStep === 'pose' && (
              <CameraPoseCapture
                posePrompt={posePrompt}
                onCaptured={handlePinPoseCaptured}
                onCancel={() => setPinStep('keypad')}
                submitLabel="Capture Pose & Clock Punch"
              />
            )}

            {pinStep === 'done' && (
              <div className="py-6 text-center space-y-4">
                <CheckCircle2 className="w-12 h-12 text-emerald-400 mx-auto" />
                <div className="text-base font-semibold">{pinSuccessMsg}</div>
                <button
                  type="button"
                  onClick={resetPinModal}
                  className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 font-semibold text-sm cursor-pointer"
                >
                  Done
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
