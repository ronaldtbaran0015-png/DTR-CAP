import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertCircle,
  Bell,
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  FileText,
  MapPin,
  QrCode,
  RefreshCw,
  ScanFace,
  ShieldAlert,
  Smartphone,
  Undo2,
  User,
  X,
} from 'lucide-react';
import { apiFetch, getDeviceFingerprint, useRealtimeSocket, useServerClock } from '../lib/api.ts';
import { CameraPoseCapture } from './CameraPoseCapture.tsx';
import { FaceEnrollmentModal } from './FaceEnrollmentModal.tsx';
import type {
  AttendanceRecord,
  AuthUser,
  CorrectionRequest,
  DtrDayRow,
  LeaveRequest,
  NotificationItem,
  OvertimeRequest,
  PunchType,
  RegisteredDevice,
} from '../types/dtr.ts';

interface EmployeeMobileViewProps {
  user: AuthUser;
}

type MobileTab = 'clock' | 'dtr' | 'requests' | 'me';

export const EmployeeMobileView: React.FC<EmployeeMobileViewProps> = ({ user }) => {
  const serverNow = useServerClock();
  const [tab, setTab] = useState<MobileTab>('clock');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [employee, setEmployee] = useState<any>(null);
  const [effectiveSchedule, setEffectiveSchedule] = useState<any>(null);
  const [companyTimezone, setCompanyTimezone] = useState<string>('Asia/Manila');
  const [todayPunches, setTodayPunches] = useState<AttendanceRecord[]>([]);
  const [devices, setDevices] = useState<RegisteredDevice[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  // DTR
  const [dtrDays, setDtrDays] = useState<DtrDayRow[]>([]);
  const [dtrStart, setDtrStart] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 13);
    return d.toISOString().slice(0, 10);
  });
  const [dtrEnd, setDtrEnd] = useState(() => new Date().toISOString().slice(0, 10));

  // Requests
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [overtimes, setOvertimes] = useState<OvertimeRequest[]>([]);
  const [corrections, setCorrections] = useState<CorrectionRequest[]>([]);
  const [reqSubTab, setReqSubTab] = useState<'leave' | 'overtime' | 'correction'>('leave');
  const [showNewReqModal, setShowNewReqModal] = useState(false);

  // Request Form states
  const [leaveType, setLeaveType] = useState<'vacation' | 'sick' | 'emergency'>('vacation');
  const [leaveFrom, setLeaveFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [leaveTo, setLeaveTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [dayPortion, setDayPortion] = useState<'whole' | 'half_am' | 'half_pm'>('whole');
  const [leaveReason, setLeaveReason] = useState('');

  const [otDate, setOtDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [otHours, setOtHours] = useState(1);
  const [otMinutes, setOtMinutes] = useState(0);
  const [otReason, setOtReason] = useState('');

  const [corrDate, setCorrDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [corrType, setCorrType] = useState<'time_in' | 'time_out'>('time_out');
  const [corrTime, setCorrTime] = useState('17:05');
  const [corrNextDay, setCorrNextDay] = useState(false);
  const [corrReason, setCorrReason] = useState('');

  // Clock-in / Verification flow
  const [punchModalOpen, setPunchModalOpen] = useState(false);
  const [punchStep, setPunchStep] = useState<'qr' | 'pose' | 'error'>('qr');
  const [pendingPunchType, setPendingPunchType] = useState<PunchType>('time_in');
  const [qrInput, setQrInput] = useState('');
  const [scanCapturedAtMs, setScanCapturedAtMs] = useState<number>(Date.now());
  const [posePrompt, setPosePrompt] = useState('Turn your head to the left');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [simulateRemoteGps, setSimulateRemoteGps] = useState(false);
  const [punchErrorMsg, setPunchErrorMsg] = useState<string | null>(null);

  // Recent punch Undo banner (30s)
  const [lastUndoablePunch, setLastUndoablePunch] = useState<{
    id: string;
    timeLabel: string;
    branch: string;
    expiresAt: number;
    faceMatch?: { status: string; score: number | null; distance: number | null } | null;
  } | null>(null);
  const [undoSecondsLeft, setUndoSecondsLeft] = useState(0);
  const [faceEnrollOpen, setFaceEnrollOpen] = useState(false);

  // QR Webcam scanner
  const qrVideoRef = useRef<HTMLVideoElement | null>(null);
  const qrStreamRef = useRef<MediaStream | null>(null);
  const qrPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const [qrCamActive, setQrCamActive] = useState(false);
  const [qrCamError, setQrCamError] = useState<string | null>(null);
  const [qrCamRetryNonce, setQrCamRetryNonce] = useState(0);
  const [registeringDevice, setRegisteringDevice] = useState(false);
  const [checkingPunch, setCheckingPunch] = useState(false);

  const currentDevice = getDeviceFingerprint();

  const loadSummary = useCallback(async () => {
    try {
      setError(null);
      const data = await apiFetch('/api/employee/me/summary');
      setEmployee(data.employee);
      setEffectiveSchedule(data.effectiveSchedule || null);
      setTodayPunches(data.todayPunches || []);
      if (data.companyTimezone) setCompanyTimezone(data.companyTimezone);
      setDevices(data.devices || []);
      setNotifications(data.notifications || []);
    } catch (err: any) {
      setError(err.message || 'Unable to load employee profile');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDtr = useCallback(async () => {
    try {
      const data = await apiFetch(`/api/dtr/timesheet?startDate=${dtrStart}&endDate=${dtrEnd}`);
      const row = data.timesheets?.[0];
      setDtrDays(row?.days ? [...row.days].reverse() : []);
    } catch {
      // ignore
    }
  }, [dtrStart, dtrEnd]);

  const loadRequests = useCallback(async () => {
    try {
      const data = await apiFetch('/api/requests?scope=mine');
      setLeaves(data.leaves || []);
      setOvertimes(data.overtimes || []);
      setCorrections(data.corrections || []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadSummary();
    loadDtr();
    loadRequests();
  }, [loadSummary, loadDtr, loadRequests]);

  useRealtimeSocket(
    useCallback(
      (evt) => {
        if (['attendance:punch', 'attendance:undo', 'device:reviewed', 'request:reviewed', 'flag:reviewed', 'schedule:updated'].includes(evt.type)) {
          loadSummary();
          loadDtr();
          loadRequests();
        }
      },
      [loadSummary, loadDtr, loadRequests]
    )
  );

  // Undo countdown
  useEffect(() => {
    if (!lastUndoablePunch) return;
    const t = setInterval(() => {
      const rem = Math.ceil((lastUndoablePunch.expiresAt - Date.now()) / 1000);
      if (rem <= 0) {
        setLastUndoablePunch(null);
        setUndoSecondsLeft(0);
      } else {
        setUndoSecondsLeft(rem);
      }
    }, 500);
    return () => clearInterval(t);
  }, [lastUndoablePunch]);

  // Grab geolocation when available
  useEffect(() => {
    navigator.geolocation?.getCurrentPosition(
      (pos) => setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => {},
      { enableHighAccuracy: true, timeout: 6000 }
    );
  }, []);

  const proceedToPoseRef = useRef<(tokenOverride?: string) => void>(() => {});

  // QR Webcam scanner loop when modal is on step 'qr'
  useEffect(() => {
    if (!punchModalOpen || punchStep !== 'qr') {
      qrStreamRef.current?.getTracks().forEach((t) => t.stop());
      qrStreamRef.current = null;
      if (qrVideoRef.current) {
        qrVideoRef.current.srcObject = null;
      }
      setQrCamActive(false);
      setQrCamError(null);
      return;
    }

    let stopped = false;
    let rafId = 0;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    const startCamera = async () => {
      setQrCamError(null);
      setQrCamActive(false);

      if (!navigator.mediaDevices?.getUserMedia) {
        setQrCamError(
          window.isSecureContext
            ? 'Live camera API is unavailable in this browser. Use "Scan QR Photo" or paste token below.'
            : 'Camera requires HTTPS or localhost. Use "Scan QR Photo" or open via HTTPS.'
        );
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' }, width: { ideal: 720 }, height: { ideal: 720 } },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }

        if (stopped) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        qrStreamRef.current = stream;
        const videoEl = qrVideoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          videoEl.setAttribute('playsinline', 'true');
          videoEl.muted = true;
          try {
            await videoEl.play();
          } catch {
            // Autoplay fallback handled by playsInline + muted
          }
          if (!stopped) {
            setQrCamActive(true);
          }
        }

        const scanFrame = () => {
          if (stopped) return;
          const v = qrVideoRef.current;
          if (v && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0 && ctx) {
            canvas.width = v.videoWidth;
            canvas.height = v.videoHeight;
            ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(imgData.data, imgData.width, imgData.height);
            if (code?.data?.startsWith('CAPTDTR.')) {
              setQrInput(code.data);
              proceedToPoseRef.current(code.data);
              return;
            }
          }
          rafId = requestAnimationFrame(scanFrame);
        };
        rafId = requestAnimationFrame(scanFrame);
      } catch (err: any) {
        if (stopped) return;
        setQrCamActive(false);
        const name = err?.name || '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setQrCamError('Camera permission was blocked. Allow camera access and tap Retry, or use Scan QR Photo.');
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setQrCamError('No camera was detected on this device. Use Scan QR Photo or load the live Kiosk QR below.');
        } else if (name === 'NotReadableError' || name === 'TrackStartError') {
          setQrCamError('Camera is busy in another app/tab. Close it and tap Retry.');
        } else {
          setQrCamError(err?.message || 'Unable to open live camera. Use Scan QR Photo or load Kiosk QR below.');
        }
      }
    };

    startCamera();

    return () => {
      stopped = true;
      cancelAnimationFrame(rafId);
      qrStreamRef.current?.getTracks().forEach((t) => t.stop());
      qrStreamRef.current = null;
      if (qrVideoRef.current) {
        qrVideoRef.current.srcObject = null;
      }
    };
  }, [punchModalOpen, punchStep, qrCamRetryNonce]);

  const activeTodayPunches = todayPunches.filter((p) => p.verification_status !== 'rejected');
  const hasTimeInToday = activeTodayPunches.some((p) => p.punch_type === 'time_in');
  const hasAmOutToday = activeTodayPunches.some((p) => p.punch_type === 'break_start');
  const hasPmInToday = activeTodayPunches.some((p) => p.punch_type === 'break_end');
  const hasTimeOutToday = activeTodayPunches.some((p) => p.punch_type === 'time_out');
  const shiftCompletedToday = hasTimeInToday && hasTimeOutToday;
  const isOnLunchBreak = hasTimeInToday && hasAmOutToday && !hasPmInToday && !hasTimeOutToday;
  const isClockedIn = hasTimeInToday && !hasTimeOutToday;

  const parseHHMMClient = (hhmm?: string | null, fallback = 0) => {
    if (!hhmm || !hhmm.includes(':')) return fallback;
    const [h, m] = hhmm.split(':').map(Number);
    return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
  };

  const getCompanyNowMinutes = () => {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: companyTimezone || 'Asia/Manila',
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
      }).formatToParts(serverNow);
      const hRaw = Number(parts.find((p) => p.type === 'hour')?.value || 0);
      const m = Number(parts.find((p) => p.type === 'minute')?.value || 0);
      return (hRaw === 24 ? 0 : hRaw) * 60 + m;
    } catch {
      return serverNow.getHours() * 60 + serverNow.getMinutes();
    }
  };

  const nowLocalMin = getCompanyNowMinutes();
  const isNightShift = effectiveSchedule?.shiftType === 'night';
  const schedPmInMin = parseHHMMClient(effectiveSchedule?.pmIn, 13 * 60);
  const schedPmOutMin = parseHHMMClient(effectiveSchedule?.pmOut, 17 * 60);
  const isAfternoonPhase = !isNightShift && nowLocalMin >= schedPmInMin;
  const isEndOfShiftPhase = !isNightShift && nowLocalMin >= schedPmOutMin - 60;

  const formatTime12Short = (hhmm?: string | null) => {
    if (!hhmm || !hhmm.includes(':')) return '—';
    const [hStr, mStr] = hhmm.split(':');
    const h = Number(hStr);
    const m = Number(mStr);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
    const suffix = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
  };

  const getPunchLabel = (punchType: string) => {
    if (punchType === 'time_in') return 'AM Time In';
    if (punchType === 'break_start') return 'AM Time Out (Lunch)';
    if (punchType === 'break_end') return 'PM Time In';
    return 'PM Time Out';
  };

  const registeredMatch = devices.find((d) => d.device_fingerprint === currentDevice.fingerprint);
  const otherApprovedDevices = devices.filter(
    (d) => d.status === 'approved' && d.device_fingerprint !== currentDevice.fingerprint
  );
  const missingDays = dtrDays.filter((d) => d.statusLabel === 'Missing log' || (d.missingEntries && d.missingEntries.length > 0));

  const openPunchFlow = async (type: PunchType) => {
    if (checkingPunch) return;
    if (shiftCompletedToday) {
      setError('Shift completed for today: Time In and Time Out are already recorded. File a Correction Request if an adjustment is needed.');
      return;
    }
    setError(null);
    setCheckingPunch(true);
    try {
      await apiFetch(`/api/attendance/validate-punch?punchType=${encodeURIComponent(type)}`);
    } catch (err: any) {
      setError(err?.message || 'Unable to verify punch eligibility.');
      await loadSummary();
      setCheckingPunch(false);
      return;
    }
    setCheckingPunch(false);

    setPendingPunchType(type);
    setPunchErrorMsg(null);
    setQrCamError(null);
    setQrInput(sessionStorage.getItem('capt_dtr_latest_kiosk_qr') || '');
    setPunchStep('qr');
    setPunchModalOpen(true);
    navigator.geolocation?.getCurrentPosition(
      (pos) => setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => {},
      { enableHighAccuracy: true, timeout: 6000 }
    );
  };

  const proceedToPoseCheck = async (tokenOverride?: string) => {
    const token = (tokenOverride ?? qrInput).trim();
    if (!token.startsWith('CAPTDTR.')) {
      setPunchErrorMsg('Scan or paste a valid active Kiosk QR token first.');
      return;
    }
    // Stop rear QR camera explicitly before switching to front selfie camera
    qrStreamRef.current?.getTracks().forEach((t) => t.stop());
    qrStreamRef.current = null;
    if (qrVideoRef.current) {
      qrVideoRef.current.srcObject = null;
    }
    setQrCamActive(false);

    setQrInput(token);
    setScanCapturedAtMs(Date.now());
    try {
      const ch = await apiFetch<{ posePrompt: string }>('/api/attendance/challenge');
      setPosePrompt(ch.posePrompt);
    } catch {
      setPosePrompt('Turn your head to the left');
    }
    setPunchStep('pose');
  };
  proceedToPoseRef.current = proceedToPoseCheck;

  const handleQrPhotoSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPunchErrorMsg(null);
    const img = new Image();
    const objUrl = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 1024 / Math.max(img.width, img.height));
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imgData.data, imgData.width, imgData.height);
        if (code?.data?.startsWith('CAPTDTR.')) {
          setQrInput(code.data);
          proceedToPoseCheck(code.data);
        } else {
          setPunchErrorMsg('No active CAPTDTR Kiosk QR code was detected in that photo. Try moving closer or lighting the screen.');
        }
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      setPunchErrorMsg('Could not read the selected image.');
    };
    img.src = objUrl;
  };

  const handleFetchActiveKioskQr = async () => {
    try {
      setPunchErrorMsg(null);
      const kiosksRes = await apiFetch<{ kiosks: any[] }>(`/api/kiosks?companyCode=${encodeURIComponent(user.companyCode)}`);
      const match = (kiosksRes.kiosks || []).find((k: any) => k.branch_id === employee?.branch_id) || kiosksRes.kiosks?.[0];
      if (!match) {
        setPunchErrorMsg('No active Kiosk terminal found for your company.');
        return;
      }
      const qrRes = await apiFetch<{ token?: string }>(`/api/kiosk/${match.id}/qr-token`, { method: 'POST' });
      if (qrRes.token) {
        setQrInput(qrRes.token);
      }
    } catch (err: any) {
      setPunchErrorMsg(err?.message || 'Unable to fetch active Kiosk QR token.');
    }
  };

  const handleSubmitPosePunch = async (evidence: {
    frameNeutralUrl: string;
    framePoseUrl: string;
    livenessMotionScore: number;
    faceDescriptor?: number[] | null;
    faceDetected?: boolean;
    faceConfidence?: number;
  }) => {
    setPunchErrorMsg(null);
    // Use real GPS if inside/provided, otherwise branch coordinates for office test, or +0.15 deg (~16.4 km away) if simulating remote!
    const effLat = simulateRemoteGps
      ? (employee?.branch_lat || 14.5873) + 0.147
      : coords?.lat ?? employee?.branch_lat ?? 14.5873;
    const effLng = simulateRemoteGps
      ? (employee?.branch_lng || 121.0615) + 0.015
      : coords?.lng ?? employee?.branch_lng ?? 121.0615;

    try {
      const res = await apiFetch<{
        record: AttendanceRecord;
        flagged: boolean;
        faceMatch?: { status: string; score: number | null; distance: number | null };
      }>('/api/attendance/punch', {
        method: 'POST',
        body: JSON.stringify({
          qrToken: qrInput,
          punchType: pendingPunchType,
          latitude: effLat,
          longitude: effLng,
          deviceFingerprint: currentDevice.fingerprint,
          deviceLabel: currentDevice.label,
          platform: currentDevice.platform,
          posePrompt,
          scanCapturedAtMs,
          ...evidence,
        }),
      });
      setPunchModalOpen(false);
      setLastUndoablePunch({
        id: res.record.id,
        timeLabel: new Date(res.record.server_timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        branch: res.record.branch_name || employee?.branch_name || 'Office',
        expiresAt: Date.now() + 30000,
        faceMatch: res.faceMatch || null,
      });
      setUndoSecondsLeft(30);
      loadSummary();
      loadDtr();
    } catch (err: any) {
      setPunchErrorMsg(err.message || 'Verification failed');
      setPunchStep('error');
    }
  };

  const handleUndoRecent = async () => {
    if (!lastUndoablePunch) return;
    try {
      await apiFetch(`/api/attendance/${lastUndoablePunch.id}/undo`, { method: 'POST' });
      setLastUndoablePunch(null);
      loadSummary();
      loadDtr();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleRegisterCurrentDevice = async (allowReRequest = false) => {
    if (registeringDevice) return;
    setRegisteringDevice(true);
    setError(null);
    try {
      await apiFetch('/api/devices/register', {
        method: 'POST',
        body: JSON.stringify({
          deviceFingerprint: currentDevice.fingerprint,
          deviceLabel: currentDevice.label,
          platform: currentDevice.platform,
          allowReRequest,
        }),
      });
      await loadSummary();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setRegisteringDevice(false);
    }
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (reqSubTab === 'leave') {
        await apiFetch('/api/requests/leave', {
          method: 'POST',
          body: JSON.stringify({ leaveType, dateFrom: leaveFrom, dateTo: leaveTo, dayPortion, reason: leaveReason }),
        });
        setLeaveReason('');
      } else if (reqSubTab === 'overtime') {
        await apiFetch('/api/requests/overtime', {
          method: 'POST',
          body: JSON.stringify({ workDate: otDate, minutesRequested: otHours * 60 + otMinutes, reason: otReason }),
        });
        setOtReason('');
      } else {
        await apiFetch('/api/requests/correction', {
          method: 'POST',
          body: JSON.stringify({
            workDate: corrDate,
            punchType: corrType,
            timeHHMM: corrTime,
            isNextDayNightShift: corrNextDay,
            reason: corrReason,
          }),
        });
        setCorrReason('');
      }
      setShowNewReqModal(false);
      loadRequests();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleCancelRequest = async (type: string, id: string) => {
    await apiFetch(`/api/requests/${type}/${id}/cancel`, { method: 'POST' });
    loadRequests();
  };

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto p-6 grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 h-96 rounded-2xl bg-slate-200 animate-pulse" />
        <div className="lg:col-span-7 h-96 rounded-2xl bg-slate-200 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-65px)] w-full min-w-0 bg-slate-50 pb-24 lg:pb-10">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-6 min-w-0">
        {error && (
          <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700 flex flex-wrap items-center justify-between gap-2">
            <span className="break-words min-w-0">{error}</span>
            <button onClick={() => setError(null)} className="text-xs font-semibold shrink-0 cursor-pointer">
              Dismiss
            </button>
          </div>
        )}

        {/* Desktop Sub-Navigation Tabs (Hidden on mobile where bottom tab bar handles it) */}
        <div className="hidden lg:flex items-center justify-between gap-4 mb-6 pb-4 border-b border-slate-200 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            {(
              [
                { id: 'clock', label: 'Time In / Out' },
                { id: 'dtr', label: 'My DTR' },
                { id: 'requests', label: 'Requests' },
                { id: 'me', label: 'Profile & Devices' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  tab === t.id
                    ? 'bg-[#064E3B] text-white'
                    : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="text-xs text-slate-500 truncate min-w-0">
            {employee?.first_name} {employee?.last_name} · #{employee?.employee_number} · {employee?.branch_name}
          </div>
        </div>

        {/* TAB 1: CLOCK IN / OUT */}
        {tab === 'clock' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
            {/* Hero Clock Card */}
            <div className="lg:col-span-5 min-w-0 rounded-2xl bg-[#0B3B2B] text-white p-5 sm:p-6 shadow-lg space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs text-emerald-200/80">
                <span>{serverNow.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</span>
                <span className="truncate">{employee?.branch_name}</span>
              </div>

              <div className="min-w-0">
                <div className="text-3xl sm:text-5xl font-bold font-mono tabular-nums tracking-tight text-white">
                  {serverNow.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </div>
                <div className="text-xs text-emerald-200/80 mt-1 break-words">
                  Server time · {employee?.schedule_name}
                </div>
                {effectiveSchedule && (
                  <div className="text-[11px] text-emerald-100/90 mt-1 font-mono">
                    {effectiveSchedule.isRestDay
                      ? 'Today: Rest Day / Non-Working Day'
                      : `Today: ${formatTime12Short(effectiveSchedule.amIn)}–${formatTime12Short(effectiveSchedule.amOut)} / ${formatTime12Short(effectiveSchedule.pmIn)}–${formatTime12Short(effectiveSchedule.pmOut)}`}
                    {effectiveSchedule.name && effectiveSchedule.name !== employee?.schedule_name && (
                      <span className="font-sans text-emerald-300"> ({effectiveSchedule.name})</span>
                    )}
                  </div>
                )}
              </div>

              {/* 30-second Undo Banner */}
              {lastUndoablePunch && (
                <div
                  className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 ${
                    lastUndoablePunch.faceMatch?.status === 'mismatch' || lastUndoablePunch.faceMatch?.status === 'no_face'
                      ? 'bg-amber-950/90 border-amber-500/60'
                      : 'bg-emerald-950/90 border-emerald-500/50'
                  }`}
                >
                  <div>
                    <div
                      className={`text-xs font-semibold ${
                        lastUndoablePunch.faceMatch?.status === 'mismatch' || lastUndoablePunch.faceMatch?.status === 'no_face'
                          ? 'text-amber-300'
                          : 'text-emerald-300'
                      }`}
                    >
                      Time is recorded · {lastUndoablePunch.timeLabel}
                    </div>
                    <div className="text-[11px] text-emerald-100/80">
                      {lastUndoablePunch.branch} · server time
                      {lastUndoablePunch.faceMatch?.status === 'matched' &&
                        ` · Face ID Verified (${lastUndoablePunch.faceMatch.score ?? 100}%)`}
                      {lastUndoablePunch.faceMatch?.status === 'mismatch' &&
                        ` · Face ID Mismatch (${lastUndoablePunch.faceMatch.score ?? 0}%) — Flagged for HR`}
                      {lastUndoablePunch.faceMatch?.status === 'no_face' &&
                        ' · No Face Detected — Flagged for HR'}
                    </div>
                  </div>
                  <button
                    onClick={handleUndoRecent}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium cursor-pointer shrink-0"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    Undo ({undoSecondsLeft}s)
                  </button>
                </div>
              )}

              {/* Face ID Enrollment Prompt Banner */}
              {!employee?.face_enrolled && (
                <div className="p-3.5 rounded-xl bg-emerald-950/80 border border-emerald-500/50 text-emerald-100 text-xs flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="font-semibold flex items-center gap-1.5">
                      <ScanFace className="w-4 h-4 text-emerald-300 shrink-0" />
                      Register Face ID for selfie verification
                    </div>
                    <p className="text-emerald-200/80 leading-relaxed">
                      Enroll your face once so every clock-in selfie verifies your identity automatically.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFaceEnrollOpen(true)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs cursor-pointer shrink-0"
                  >
                    Register Face ID
                  </button>
                </div>
              )}

              {/* Device Approval Warning Banner */}
              {(!registeredMatch || registeredMatch.status === 'pending') && (
                <div className="p-3.5 rounded-xl bg-amber-950/90 border border-amber-500/60 text-amber-100 text-xs space-y-2">
                  <div className="font-semibold">
                    {registeredMatch ? 'Waiting for HR device approval' : `New device detected (${currentDevice.label})`}
                  </div>
                  <p className="text-amber-200/85 leading-relaxed">
                    {registeredMatch
                      ? `This device (${currentDevice.label}) is pending HR approval. Punches will be flagged until approved.`
                      : otherApprovedDevices.length > 0
                      ? `You already approved ${otherApprovedDevices[0].device_label}, but each separate phone or computer must be registered and approved individually.`
                      : `Register ${currentDevice.label} so HR can approve it for verified punches.`}
                  </p>
                  {!registeredMatch && (
                    <button
                      onClick={() => handleRegisterCurrentDevice(false)}
                      disabled={registeringDevice}
                      className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-semibold text-xs cursor-pointer"
                    >
                      {registeringDevice ? 'Registering…' : 'Register This Device'}
                    </button>
                  )}
                </div>
              )}

              {registeredMatch?.status === 'revoked' && (
                <div className="p-3.5 rounded-xl bg-red-950/90 border border-red-500/60 text-red-100 text-xs space-y-2">
                  <div className="font-semibold">Device access revoked ({currentDevice.label})</div>
                  <p className="text-red-200/85 leading-relaxed">
                    HR revoked this browser/device. You cannot punch from it until HR re-approves it.
                  </p>
                  <button
                    onClick={() => handleRegisterCurrentDevice(true)}
                    disabled={registeringDevice}
                    className="px-3 py-1.5 rounded-lg bg-red-500 hover:bg-red-400 disabled:opacity-60 text-white font-semibold text-xs cursor-pointer"
                  >
                    {registeringDevice ? 'Sending Request…' : 'Request Re-Approval'}
                  </button>
                </div>
              )}

              {/* Primary 4-Punch Clock Controls */}
              {shiftCompletedToday ? (
                <div className="space-y-1.5">
                  <button
                    type="button"
                    disabled
                    className="w-full min-h-[52px] rounded-xl bg-emerald-900/70 border border-emerald-500/40 text-emerald-100 font-semibold text-sm flex items-center justify-center gap-2 cursor-not-allowed"
                  >
                    <CheckCircle2 className="w-5 h-5 text-emerald-300" />
                    Shift Completed Today (AM &amp; PM Recorded)
                  </button>
                  <p className="text-[11px] text-emerald-200/75 text-center">
                    Duplicate punches on the same date are blocked. Use Correction for adjustments.
                  </p>
                </div>
              ) : isEndOfShiftPhase && (hasTimeInToday || hasPmInToday) ? (
                <div className="space-y-2">
                  <button
                    onClick={() => openPunchFlow('time_out')}
                    disabled={checkingPunch}
                    className="w-full min-h-[52px] rounded-xl bg-white text-[#064E3B] hover:bg-emerald-50 disabled:opacity-60 font-bold text-base transition-colors flex items-center justify-center gap-2.5 shadow-sm cursor-pointer"
                  >
                    <QrCode className="w-5 h-5" />
                    {checkingPunch ? 'Checking attendance…' : 'PM Time Out (Scan Kiosk QR)'}
                  </button>
                  {!hasPmInToday && (
                    <button
                      onClick={() => openPunchFlow('break_end')}
                      disabled={checkingPunch}
                      className="w-full py-2 rounded-xl bg-emerald-900/60 hover:bg-emerald-900 border border-emerald-700/70 text-emerald-100 text-xs font-semibold cursor-pointer"
                    >
                      Record PM Time In Instead
                    </button>
                  )}
                  {(!hasAmOutToday || !hasPmInToday) && (
                    <p className="text-[11px] text-emerald-200/80 text-center">
                      Skipped morning/lunch punches remain blank. Use Correction if an adjustment is needed.
                    </p>
                  )}
                </div>
              ) : isAfternoonPhase && !hasPmInToday ? (
                <div className="space-y-2">
                  <button
                    onClick={() => openPunchFlow('break_end')}
                    disabled={checkingPunch}
                    className="w-full min-h-[52px] rounded-xl bg-white text-[#064E3B] hover:bg-emerald-50 disabled:opacity-60 font-bold text-base transition-colors flex items-center justify-center gap-2.5 shadow-sm cursor-pointer"
                  >
                    <QrCode className="w-5 h-5" />
                    {checkingPunch ? 'Checking attendance…' : 'PM Time In (Scan Kiosk QR)'}
                  </button>
                  <button
                    onClick={() => openPunchFlow('time_out')}
                    disabled={checkingPunch}
                    className="w-full py-2 rounded-xl bg-emerald-900/60 hover:bg-emerald-900 border border-emerald-700/70 text-emerald-100 text-xs font-semibold cursor-pointer"
                  >
                    End Shift Now (PM Time Out)
                  </button>
                  {(!hasTimeInToday || !hasAmOutToday) && (
                    <p className="text-[11px] text-emerald-200/80 text-center">
                      Forgotten morning punches stay blank automatically.
                    </p>
                  )}
                </div>
              ) : !hasTimeInToday ? (
                <div className="space-y-2">
                  <button
                    onClick={() => openPunchFlow('time_in')}
                    disabled={checkingPunch}
                    className="w-full min-h-[52px] rounded-xl bg-white text-[#064E3B] hover:bg-emerald-50 disabled:opacity-60 font-bold text-base transition-colors flex items-center justify-center gap-2.5 shadow-sm cursor-pointer"
                  >
                    <QrCode className="w-5 h-5" />
                    {checkingPunch ? 'Checking attendance…' : 'AM Time In (Scan Kiosk QR)'}
                  </button>
                  {isAfternoonPhase && (
                    <button
                      onClick={() => openPunchFlow('time_out')}
                      disabled={checkingPunch}
                      className="w-full py-2 rounded-xl bg-emerald-900/60 hover:bg-emerald-900 border border-emerald-700/70 text-emerald-100 text-xs font-semibold cursor-pointer"
                    >
                      PM Time Out (Leave AM Blank)
                    </button>
                  )}
                </div>
              ) : !hasAmOutToday && !isAfternoonPhase ? (
                <div className="space-y-2">
                  <button
                    onClick={() => openPunchFlow('break_start')}
                    disabled={checkingPunch}
                    className="w-full min-h-[52px] rounded-xl bg-white text-[#064E3B] hover:bg-emerald-50 disabled:opacity-60 font-bold text-base transition-colors flex items-center justify-center gap-2.5 shadow-sm cursor-pointer"
                  >
                    <QrCode className="w-5 h-5" />
                    {checkingPunch ? 'Checking attendance…' : 'AM Time Out / Lunch (Scan Kiosk QR)'}
                  </button>
                  <button
                    onClick={() => openPunchFlow('time_out')}
                    disabled={checkingPunch}
                    className="w-full py-2 rounded-xl bg-emerald-900/60 hover:bg-emerald-900 border border-emerald-700/70 text-emerald-100 text-xs font-semibold cursor-pointer"
                  >
                    End Shift Now (Final Time Out)
                  </button>
                </div>
              ) : isOnLunchBreak ? (
                <div className="space-y-2">
                  <button
                    onClick={() => openPunchFlow('break_end')}
                    disabled={checkingPunch}
                    className="w-full min-h-[52px] rounded-xl bg-white text-[#064E3B] hover:bg-emerald-50 disabled:opacity-60 font-bold text-base transition-colors flex items-center justify-center gap-2.5 shadow-sm cursor-pointer"
                  >
                    <QrCode className="w-5 h-5" />
                    {checkingPunch ? 'Checking attendance…' : 'PM Time In (Scan Kiosk QR)'}
                  </button>
                  <button
                    onClick={() => openPunchFlow('time_out')}
                    disabled={checkingPunch}
                    className="w-full py-2 rounded-xl bg-emerald-900/60 hover:bg-emerald-900 border border-emerald-700/70 text-emerald-100 text-xs font-semibold cursor-pointer"
                  >
                    End Shift Early (Final Time Out)
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => openPunchFlow('time_out')}
                  disabled={checkingPunch}
                  className="w-full min-h-[52px] rounded-xl bg-white text-[#064E3B] hover:bg-emerald-50 disabled:opacity-60 font-bold text-base transition-colors flex items-center justify-center gap-2.5 shadow-sm cursor-pointer"
                >
                  <QrCode className="w-5 h-5" />
                  {checkingPunch ? 'Checking attendance…' : 'PM Time Out (Scan Kiosk QR)'}
                </button>
              )}

              {/* Quick action shortcuts */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                <button
                  onClick={() => {
                    setReqSubTab('leave');
                    setShowNewReqModal(true);
                  }}
                  className="py-2.5 px-2 rounded-xl bg-emerald-900/50 hover:bg-emerald-900 text-xs font-medium text-emerald-100 text-center cursor-pointer"
                >
                  Leave
                </button>
                <button
                  onClick={() => {
                    setReqSubTab('overtime');
                    setShowNewReqModal(true);
                  }}
                  className="py-2.5 px-2 rounded-xl bg-emerald-900/50 hover:bg-emerald-900 text-xs font-medium text-emerald-100 text-center cursor-pointer"
                >
                  Overtime
                </button>
                <button
                  onClick={() => {
                    setReqSubTab('correction');
                    setShowNewReqModal(true);
                  }}
                  className="py-2.5 px-2 rounded-xl bg-emerald-900/50 hover:bg-emerald-900 text-xs font-medium text-emerald-100 text-center cursor-pointer"
                >
                  Correction
                </button>
                <button
                  onClick={() => setTab('dtr')}
                  className="py-2.5 px-2 rounded-xl bg-emerald-900/50 hover:bg-emerald-900 text-xs font-medium text-emerald-100 text-center cursor-pointer"
                >
                  My DTR
                </button>
              </div>
            </div>

            {/* Right Column: Security Readiness, Today's Punches, Missing Logs */}
            <div className="lg:col-span-7 min-w-0 space-y-5">
              {/* Today's Status */}
              <div className="rounded-2xl bg-white border border-slate-200 p-4 sm:p-5 space-y-3 min-w-0">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900">Today’s Attendance</h2>
                  <span className="text-xs font-medium text-emerald-700">
                    {todayPunches.length === 0
                      ? 'Not yet clocked in'
                      : isOnLunchBreak
                      ? 'On Lunch Break'
                      : isClockedIn
                      ? 'Currently On Shift'
                      : 'Shift Completed'}
                  </span>
                </div>

                {todayPunches.length === 0 ? (
                  <p className="text-sm text-slate-500 py-2">
                    No punches recorded today yet. Scan the lobby kiosk QR when you arrive.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {todayPunches.map((p: any) => (
                      <div key={p.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                        <div className="flex items-center gap-3">
                          {p.frame_pose_url && (
                            <img
                              src={p.frame_pose_url}
                              alt="Selfie verification"
                              className="w-9 h-9 rounded-full object-cover border border-slate-200 shrink-0"
                            />
                          )}
                          <div>
                            <span className="font-medium text-slate-900">
                              {getPunchLabel(p.punch_type)}
                            </span>
                            <span className="text-xs text-slate-500 ml-2">
                              {p.kiosk_name || p.branch_name} · {p.verification_status}
                            </span>
                            {p.face_match_status && p.face_match_status !== 'not_enrolled' && (
                              <span
                                className={`text-[11px] font-semibold ml-2 ${
                                  p.face_match_status === 'matched'
                                    ? 'text-emerald-700'
                                    : p.face_match_status === 'mismatch'
                                    ? 'text-red-600'
                                    : 'text-amber-700'
                                }`}
                              >
                                {p.face_match_status === 'matched'
                                  ? `Face ID Verified${typeof p.face_match_score === 'number' ? ` (${p.face_match_score}%)` : ''}`
                                  : p.face_match_status === 'mismatch'
                                  ? `Face Mismatch${typeof p.face_match_score === 'number' ? ` (${p.face_match_score}%)` : ''}`
                                  : 'No Face Detected'}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="text-right">
                          <span
                            className={`font-mono tabular-nums font-semibold ${
                              p.late_minutes > 0 ? 'text-red-600' : 'text-slate-900'
                            }`}
                          >
                            {new Date(p.server_timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                          {p.late_minutes > 0 && (
                            <div className="text-[11px] font-semibold text-red-600">+{p.late_minutes}m late</div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Security Verification Status */}
              <div className="rounded-2xl bg-white border border-slate-200 p-5 divide-y divide-slate-100">
                <div className="pb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <ScanFace className="w-4 h-4 text-slate-500" />
                    <span className="text-sm font-medium text-slate-800">Face ID Biometric</span>
                  </div>
                  {employee?.face_enrolled ? (
                    <span className="text-xs font-medium text-emerald-700">Enrolled</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setFaceEnrollOpen(true)}
                      className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                    >
                      Register Now →
                    </button>
                  )}
                </div>

                <div className="py-3 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <Camera className="w-4 h-4 text-slate-500" />
                    <span className="text-sm font-medium text-slate-800">Camera &amp; Pose Check</span>
                  </div>
                  <span className="text-xs font-medium text-emerald-700">Ready</span>
                </div>

                <div className="py-3 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <MapPin className="w-4 h-4 text-slate-500" />
                    <span className="text-sm font-medium text-slate-800">Geofence Location</span>
                  </div>
                  <span className="text-xs font-medium text-emerald-700">
                    {coords ? 'GPS Locked' : 'Branch Default Ready'}
                  </span>
                </div>

                <div className="pt-3 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <Smartphone className="w-4 h-4 text-slate-500" />
                    <div>
                      <div className="text-sm font-medium text-slate-800">This Device</div>
                      <div className="text-xs text-slate-500">{currentDevice.label}</div>
                    </div>
                  </div>
                  <span
                    className={`text-xs font-medium ${
                      registeredMatch?.status === 'approved'
                        ? 'text-emerald-700'
                        : registeredMatch?.status === 'revoked'
                        ? 'text-red-600'
                        : 'text-amber-600'
                    }`}
                  >
                    {registeredMatch?.status === 'approved'
                      ? 'Approved'
                      : registeredMatch?.status === 'revoked'
                      ? 'Revoked'
                      : 'Needs HR Approval'}
                  </span>
                </div>
              </div>

              {/* Missing Logs Alert */}
              {missingDays.length > 0 && (
                <div className="rounded-2xl bg-red-50 border border-red-200 p-5 space-y-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-red-800">
                    <AlertCircle className="w-4 h-4" />
                    Missing logs ({missingDays.length})
                  </div>
                  <p className="text-xs text-red-700">
                    {missingDays[0].date} has a Time In without a matching Time Out.
                  </p>
                  <button
                    onClick={() => {
                      setCorrDate(missingDays[0].date);
                      setCorrType('time_out');
                      setReqSubTab('correction');
                      setShowNewReqModal(true);
                    }}
                    className="text-xs font-semibold text-red-800 underline cursor-pointer"
                  >
                    File a correction →
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: PERSONAL DTR */}
        {tab === 'dtr' && (
          <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">My Daily Time Record (DTR)</h2>
                <p className="text-xs text-slate-500">
                  Original punches remain visible with strikethrough when HR approves a correction.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <input
                  type="date"
                  value={dtrStart}
                  onChange={(e) => setDtrStart(e.target.value)}
                  className="flex-1 sm:flex-initial min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-mono"
                />
                <span className="text-xs text-slate-400">to</span>
                <input
                  type="date"
                  value={dtrEnd}
                  onChange={(e) => setDtrEnd(e.target.value)}
                  className="flex-1 sm:flex-initial min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-mono"
                />
              </div>
            </div>

            <div className="divide-y divide-slate-100">
              {dtrDays.map((day) => (
                <div key={day.date} className="py-3.5 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        {day.dayOfWeek}, {day.date}
                      </span>
                      {day.appliedScheduleName && (
                        <span className="text-[11px] text-slate-500">{day.appliedScheduleName}</span>
                      )}
                    </div>
                    <div className="text-xs font-mono tabular-nums text-slate-700 flex flex-wrap items-center gap-x-3 gap-y-1">
                      {day.amArrival || day.amDeparture || day.pmArrival || day.pmDeparture ? (
                        <>
                          <span>
                            <span className="font-sans text-slate-400 mr-1">AM:</span>
                            {day.amArrivalOriginal && (
                              <span className="line-through text-slate-400 mr-1.5">{day.amArrivalOriginal}</span>
                            )}
                            <span
                              className={
                                day.amInLate ? 'text-red-600 font-bold bg-red-50 px-1 rounded' : 'inline-block min-w-[2.5rem]'
                              }
                            >
                              {day.amArrival || ''}
                            </span>
                            <span className="mx-1 text-slate-400">–</span>
                            <span className="inline-block min-w-[2.5rem]">{day.amDeparture || ''}</span>
                          </span>
                          <span>
                            <span className="font-sans text-slate-400 mr-1">PM:</span>
                            <span
                              className={
                                day.pmInLate ? 'text-red-600 font-bold bg-red-50 px-1 rounded' : 'inline-block min-w-[2.5rem]'
                              }
                            >
                              {day.pmArrival || ''}
                            </span>
                            <span className="mx-1 text-slate-400">–</span>
                            {day.pmDepartureOriginal && (
                              <span className="line-through text-slate-400 mr-1.5">{day.pmDepartureOriginal}</span>
                            )}
                            <span className="inline-block min-w-[2.5rem]">{day.pmDeparture || ''}</span>
                          </span>
                        </>
                      ) : (
                        <span className="text-slate-400">{day.holidayName || day.statusLabel}</span>
                      )}
                    </div>
                    {(day.regularHours > 0 || day.lateMinutes > 0 || day.undertimeMinutes > 0 || day.approvedOvertimeMinutes > 0 || (day.missingEntries && day.missingEntries.length > 0)) && (
                      <div className="text-xs flex flex-wrap items-center gap-3 pt-0.5">
                        {day.regularHours > 0 && (
                          <span className="text-slate-600 font-mono">{day.regularHours.toFixed(2)} hrs</span>
                        )}
                        {day.lateMinutes > 0 && (
                          <span className="text-red-600 font-semibold">Late {day.lateMinutes}m</span>
                        )}
                        {day.undertimeMinutes > 0 && (
                          <span className="text-amber-700 font-medium">Undertime {day.undertimeMinutes}m</span>
                        )}
                        {day.approvedOvertimeMinutes > 0 && (
                          <span className="text-emerald-700 font-medium">
                            Approved OT {day.approvedOvertimeMinutes}m
                          </span>
                        )}
                        {day.missingEntries && day.missingEntries.length > 0 && (
                          <span className="text-red-600 font-medium">
                            Missing: {day.missingEntries.join(', ')}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="text-right">
                    <span
                      className={`text-xs font-semibold ${
                        day.statusLabel === 'Missing log' || day.statusLabel === 'Absent'
                          ? 'text-red-600'
                          : day.statusLabel === 'Present'
                          ? 'text-emerald-700'
                          : 'text-slate-500'
                      }`}
                    >
                      {day.statusLabel}
                    </span>
                    {day.statusLabel === 'Missing log' && (
                      <div>
                        <button
                          onClick={() => {
                            setCorrDate(day.date);
                            setCorrType('time_out');
                            setReqSubTab('correction');
                            setShowNewReqModal(true);
                          }}
                          className="text-xs text-emerald-700 underline cursor-pointer mt-0.5"
                        >
                          File a correction
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 3: REQUESTS */}
        {tab === 'requests' && (
          <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">My Requests</h2>
                <p className="text-xs text-slate-500">
                  Submit and track leave, overtime, and attendance correction filings.
                </p>
              </div>
              <button
                onClick={() => setShowNewReqModal(true)}
                className="px-4 py-2 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white text-sm font-medium cursor-pointer"
              >
                New Request
              </button>
            </div>

            <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-xl w-full sm:w-fit">
              {(['leave', 'overtime', 'correction'] as const).map((st) => (
                <button
                  key={st}
                  onClick={() => setReqSubTab(st)}
                  className={`flex-1 sm:flex-initial px-3.5 py-1.5 rounded-lg text-xs font-semibold capitalize cursor-pointer ${
                    reqSubTab === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>

            <div className="divide-y divide-slate-100">
              {reqSubTab === 'leave' &&
                (leaves.length === 0 ? (
                  <p className="text-sm text-slate-500 py-6">No leave requests yet.</p>
                ) : (
                  leaves.map((l) => (
                    <div key={l.id} className="py-3.5 flex items-start justify-between gap-4">
                      <div className="space-y-1">
                        <div className="text-sm font-semibold text-slate-900 capitalize">
                          {l.leave_type.replace('_', ' ')} · {l.date_from} to {l.date_to} ({l.working_days_count}d)
                        </div>
                        <p className="text-xs text-slate-600">{l.reason}</p>
                        {l.reviewer_notes && (
                          <p className="text-xs text-emerald-700">HR note: {l.reviewer_notes}</p>
                        )}
                      </div>
                      <div className="text-right space-y-1">
                        <span
                          className={`text-xs font-semibold capitalize ${
                            l.status === 'approved'
                              ? 'text-emerald-700'
                              : l.status === 'rejected'
                              ? 'text-red-600'
                              : 'text-amber-700'
                          }`}
                        >
                          {l.status.replace('_', ' ')}
                        </span>
                        {l.status === 'pending' && (
                          <div>
                            <button
                              onClick={() => handleCancelRequest('leave', l.id)}
                              className="text-xs text-slate-500 hover:text-red-600 underline cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                ))}

              {reqSubTab === 'overtime' &&
                (overtimes.length === 0 ? (
                  <p className="text-sm text-slate-500 py-6">No overtime requests yet.</p>
                ) : (
                  overtimes.map((o) => (
                    <div key={o.id} className="py-3.5 flex items-start justify-between gap-4">
                      <div className="space-y-1">
                        <div className="text-sm font-semibold text-slate-900">
                          {Math.floor(o.minutes_requested / 60)}h {o.minutes_requested % 60}m on {o.work_date}
                        </div>
                        <p className="text-xs text-slate-600">{o.reason}</p>
                        {o.reviewer_notes && (
                          <p className="text-xs text-emerald-700">HR note: {o.reviewer_notes}</p>
                        )}
                      </div>
                      <span
                        className={`text-xs font-semibold capitalize ${
                          o.status === 'approved'
                            ? 'text-emerald-700'
                            : o.status === 'rejected'
                            ? 'text-red-600'
                            : 'text-amber-700'
                        }`}
                      >
                        {o.status.replace('_', ' ')}
                      </span>
                    </div>
                  ))
                ))}

              {reqSubTab === 'correction' &&
                (corrections.length === 0 ? (
                  <p className="text-sm text-slate-500 py-6">No correction requests yet.</p>
                ) : (
                  corrections.map((c) => (
                    <div key={c.id} className="py-3.5 flex items-start justify-between gap-4">
                      <div className="space-y-1">
                        <div className="text-sm font-semibold text-slate-900">
                          {c.punch_type === 'time_in' ? 'Time In' : 'Time Out'} on {c.work_date} →{' '}
                          <span className="font-mono">
                            {new Date(c.requested_timestamp).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600">{c.reason}</p>
                        {c.reviewer_notes && (
                          <p className="text-xs text-emerald-700">HR note: {c.reviewer_notes}</p>
                        )}
                      </div>
                      <span
                        className={`text-xs font-semibold capitalize ${
                          c.status === 'approved'
                            ? 'text-emerald-700'
                            : c.status === 'rejected'
                            ? 'text-red-600'
                            : 'text-amber-700'
                        }`}
                      >
                        {c.status.replace('_', ' ')}
                      </span>
                    </div>
                  ))
                ))}
            </div>
          </div>
        )}

        {/* TAB 4: PROFILE & DEVICES */}
        {tab === 'me' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
            <div className="lg:col-span-5 min-w-0 bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
              <div className="flex items-center gap-4 min-w-0">
                {employee?.profile_photo_url && (
                  <img
                    src={employee.profile_photo_url}
                    alt={employee.first_name}
                    className="w-16 h-16 rounded-full object-cover border border-slate-200 shrink-0"
                  />
                )}
                <div className="min-w-0">
                  <h2 className="text-lg font-bold text-slate-900 break-words">
                    {employee?.first_name} {employee?.last_name}
                  </h2>
                  <p className="text-xs text-slate-500 break-words">
                    {employee?.position_title} · #{employee?.employee_number}
                  </p>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 space-y-2.5 text-sm">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">Branch</span>
                  <span className="font-medium text-slate-900 text-right">{employee?.branch_name}</span>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">Department</span>
                  <span className="font-medium text-slate-900 text-right">{employee?.department_name}</span>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">Work Schedule</span>
                  <span className="font-medium text-slate-900 text-right">{employee?.schedule_name}</span>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">Leave Balance</span>
                  <span className="font-mono font-semibold text-emerald-700">
                    {employee?.leave_balance_days} days
                  </span>
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 min-w-0 space-y-6">
              <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {employee?.face_photo_url ? (
                      <img
                        src={employee.face_photo_url}
                        alt="Registered Face ID"
                        className="w-12 h-12 rounded-xl object-cover border border-emerald-200 shrink-0"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
                        <ScanFace className="w-6 h-6 text-emerald-700" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <h3 className="text-base font-bold text-slate-900">Face ID Registration</h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {employee?.face_enrolled
                          ? `Enrolled${employee.face_enrolled_at ? ` on ${new Date(employee.face_enrolled_at).toLocaleDateString()}` : ''}. Used to verify every clock-in selfie.`
                          : 'Not yet registered. Enroll your face so selfies match your profile automatically.'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFaceEnrollOpen(true)}
                    className="px-3.5 py-2 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold cursor-pointer shrink-0"
                  >
                    {employee?.face_enrolled ? 'Re-enroll Face ID' : 'Register Face ID'}
                  </button>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-slate-900">Registered Devices</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Each phone or computer browser has its own fingerprint and requires separate HR approval.
                    </p>
                  </div>
                  {!registeredMatch && (
                    <button
                      onClick={() => handleRegisterCurrentDevice(false)}
                      disabled={registeringDevice}
                      className="px-3 py-1.5 rounded-lg bg-[#064E3B] disabled:opacity-60 text-white text-xs font-medium cursor-pointer shrink-0"
                    >
                      {registeringDevice ? 'Registering…' : 'Register Current Browser'}
                    </button>
                  )}
                </div>
                <div className="divide-y divide-slate-100">
                  {devices.map((d) => {
                    const isThisDevice = d.device_fingerprint === currentDevice.fingerprint;
                    return (
                      <div key={d.id} className="py-3 flex flex-wrap items-start justify-between gap-3 text-sm min-w-0">
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-slate-900 flex flex-wrap items-center gap-2">
                            <span className="break-words">{d.device_label}</span>
                            {isThisDevice && (
                              <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded shrink-0">
                                This Device
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 font-mono break-all">{d.device_fingerprint}</div>
                        </div>
                        <span
                          className={`text-xs font-semibold capitalize shrink-0 ${
                            d.status === 'approved'
                              ? 'text-emerald-700'
                              : d.status === 'revoked'
                              ? 'text-red-600'
                              : 'text-amber-700'
                          }`}
                        >
                          {d.status}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Bell className="w-4 h-4 text-slate-500" />
                    Notifications
                  </h3>
                  <button
                    onClick={() => apiFetch('/api/notifications/mark-read', { method: 'POST' }).then(loadSummary)}
                    className="text-xs text-emerald-700 hover:underline cursor-pointer"
                  >
                    Mark all read
                  </button>
                </div>
                <div className="divide-y divide-slate-100">
                  {notifications.length === 0 ? (
                    <p className="text-xs text-slate-500 py-3">No notifications.</p>
                  ) : (
                    notifications.map((n) => (
                      <div key={n.id} className="py-2.5">
                        <div className="text-sm font-medium text-slate-900">{n.title}</div>
                        <p className="text-xs text-slate-600 mt-0.5">{n.message}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-4 min-h-16 pb-[env(safe-area-inset-bottom)]">
        {(
          [
            { id: 'clock', label: 'Time in/out', icon: Clock },
            { id: 'dtr', label: 'My DTR', icon: Calendar },
            { id: 'requests', label: 'Requests', icon: FileText },
            { id: 'me', label: 'Me', icon: User },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`flex flex-col items-center justify-center min-h-[44px] py-1.5 px-1 cursor-pointer ${
                active ? 'text-[#064E3B]' : 'text-slate-500'
              }`}
            >
              <Icon className="w-5 h-5 shrink-0" />
              <span className="text-[10px] sm:text-[11px] font-medium mt-0.5 truncate max-w-full">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* QR + Geofence + Pose Verification Modal */}
      {punchModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-slate-950 border border-slate-800 p-4 sm:p-6 text-white shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {getPunchLabel(pendingPunchType)} Verification
              </h3>
              <button onClick={() => setPunchModalOpen(false)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            {punchStep === 'qr' && (
              <div className="space-y-4">
                <div className="relative rounded-xl overflow-hidden bg-slate-900 border border-slate-800 aspect-square max-h-60 flex items-center justify-center">
                  <video
                    ref={qrVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className={`w-full h-full object-cover transition-opacity duration-200 ${
                      qrCamActive ? 'opacity-100' : 'opacity-0'
                    }`}
                  />
                  {!qrCamActive && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-5 text-slate-400 space-y-2.5 bg-slate-900/95">
                      <QrCode className="w-10 h-10 mx-auto text-emerald-400" />
                      <p className="text-xs leading-relaxed text-slate-300">
                        {qrCamError || 'Starting rear camera... Point camera at the Kiosk QR screen.'}
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setQrCamRetryNonce((n) => n + 1)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-white cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" /> Retry Camera
                        </button>
                        <button
                          type="button"
                          onClick={() => qrPhotoInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-xs font-medium text-white cursor-pointer"
                        >
                          <Camera className="w-3.5 h-3.5" /> Scan QR Photo
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="absolute inset-6 border-2 border-emerald-400/70 rounded-xl pointer-events-none" />
                  <input
                    ref={qrPhotoInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handleQrPhotoSelected}
                    className="hidden"
                  />
                </div>

                {punchErrorMsg && (
                  <div className="p-2.5 rounded-lg bg-red-950 border border-red-700 text-xs text-red-200">
                    {punchErrorMsg}
                  </div>
                )}

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-slate-300">Kiosk QR Payload</label>
                    <button
                      type="button"
                      onClick={handleFetchActiveKioskQr}
                      className="text-xs text-emerald-400 hover:underline cursor-pointer"
                    >
                      Grab Live Branch Kiosk QR
                    </button>
                  </div>
                  <input
                    type="text"
                    value={qrInput}
                    onChange={(e) => setQrInput(e.target.value)}
                    placeholder="CAPTDTR...."
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs font-mono text-white"
                  />
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={simulateRemoteGps}
                    onChange={(e) => setSimulateRemoteGps(e.target.checked)}
                    className="rounded border-slate-600"
                  />
                  Simulate being 16.4 km outside office geofence (test rejection)
                </label>

                <button
                  type="button"
                  onClick={() => proceedToPoseCheck()}
                  className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 font-semibold text-sm cursor-pointer"
                >
                  Verify QR &amp; Proceed to Selfie Pose
                </button>
              </div>
            )}

            {punchStep === 'pose' && (
              <div className="space-y-3">
                <div className="p-2.5 rounded-lg bg-emerald-950/70 border border-emerald-800 text-xs text-emerald-200 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    QR scanned at {new Date(scanCapturedAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. That’s the time recorded.
                  </span>
                </div>
                <CameraPoseCapture
                  posePrompt={posePrompt}
                  onCaptured={handleSubmitPosePunch}
                  onCancel={() => setPunchStep('qr')}
                />
              </div>
            )}

            {punchStep === 'error' && (
              <div className="space-y-4 py-3 text-center">
                <ShieldAlert className="w-11 h-11 text-red-400 mx-auto" />
                <div className="space-y-2">
                  <h4 className="text-base font-bold text-red-300">Attendance Blocked</h4>
                  <p className="text-xs text-slate-300 leading-relaxed">{punchErrorMsg}</p>
                  {punchErrorMsg?.includes('km from') && (
                    <p className="text-[11px] text-amber-200/90 bg-amber-950/60 border border-amber-800/70 rounded-lg p-2.5 leading-relaxed text-left">
                      Admin/HR Tip: Set your office’s real GPS location in{' '}
                      <strong className="text-white">Organization → Branches &amp; Kiosks → Edit GPS / Radius</strong>{' '}
                      (tap <strong className="text-white">Use My Current GPS</strong>), or enable{' '}
                      <strong className="text-white">Field Exception</strong> for this employee.
                    </p>
                  )}
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => setPunchStep('qr')}
                    className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-sm font-semibold cursor-pointer"
                  >
                    Try Again
                  </button>
                  <button
                    onClick={() => setPunchModalOpen(false)}
                    className="px-4 py-2.5 rounded-xl border border-slate-700 text-sm text-slate-300 cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* New Request Modal */}
      {showNewReqModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">New Request</h3>
              <button onClick={() => setShowNewReqModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl">
              {(['correction', 'overtime', 'leave'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setReqSubTab(t)}
                  className={`py-1.5 rounded-lg text-xs font-semibold capitalize cursor-pointer ${
                    reqSubTab === t ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <form onSubmit={handleSubmitRequest} className="space-y-3.5 text-sm">
              {reqSubTab === 'leave' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Leave Type</label>
                    <select
                      value={leaveType}
                      onChange={(e) => setLeaveType(e.target.value as any)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300"
                    >
                      <option value="vacation">Vacation Leave ({employee?.leave_balance_days} days left)</option>
                      <option value="sick">Sick Leave</option>
                      <option value="emergency">Emergency Leave</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="min-w-0">
                      <label className="block text-xs font-medium text-slate-700 mb-1">From</label>
                      <input
                        type="date"
                        required
                        value={leaveFrom}
                        onChange={(e) => setLeaveFrom(e.target.value)}
                        className="w-full min-w-0 px-3 py-2 rounded-lg border border-slate-300 font-mono text-xs"
                      />
                    </div>
                    <div className="min-w-0">
                      <label className="block text-xs font-medium text-slate-700 mb-1">To</label>
                      <input
                        type="date"
                        required
                        value={leaveTo}
                        onChange={(e) => setLeaveTo(e.target.value)}
                        className="w-full min-w-0 px-3 py-2 rounded-lg border border-slate-300 font-mono text-xs"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Whole or Half Day</label>
                    <select
                      value={dayPortion}
                      onChange={(e) => setDayPortion(e.target.value as any)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300"
                    >
                      <option value="whole">Whole Day</option>
                      <option value="half_am">Half Day (AM)</option>
                      <option value="half_pm">Half Day (PM)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Reason</label>
                    <textarea
                      required
                      rows={3}
                      value={leaveReason}
                      onChange={(e) => setLeaveReason(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      placeholder="Brief explanation..."
                    />
                  </div>
                </>
              )}

              {reqSubTab === 'overtime' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Date Worked</label>
                    <input
                      type="date"
                      required
                      value={otDate}
                      onChange={(e) => setOtDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Hours</label>
                      <input
                        type="number"
                        min={0}
                        max={12}
                        value={otHours}
                        onChange={(e) => setOtHours(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Minutes</label>
                      <input
                        type="number"
                        min={0}
                        max={55}
                        step={5}
                        value={otMinutes}
                        onChange={(e) => setOtMinutes(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Reason</label>
                    <textarea
                      required
                      rows={3}
                      value={otReason}
                      onChange={(e) => setOtReason(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      placeholder="What work needed extra hours, and who requested it?"
                    />
                  </div>
                </>
              )}

              {reqSubTab === 'correction' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="min-w-0">
                      <label className="block text-xs font-medium text-slate-700 mb-1">Work Date</label>
                      <input
                        type="date"
                        required
                        value={corrDate}
                        onChange={(e) => setCorrDate(e.target.value)}
                        className="w-full min-w-0 px-3 py-2 rounded-lg border border-slate-300 font-mono text-xs"
                      />
                    </div>
                    <div className="min-w-0">
                      <label className="block text-xs font-medium text-slate-700 mb-1">Which Punch</label>
                      <select
                        value={corrType}
                        onChange={(e) => setCorrType(e.target.value as any)}
                        className="w-full min-w-0 px-3 py-2 rounded-lg border border-slate-300"
                      >
                        <option value="time_in">Time In</option>
                        <option value="time_out">Time Out</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Correct Time</label>
                    <input
                      type="time"
                      required
                      value={corrTime}
                      onChange={(e) => setCorrTime(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={corrNextDay}
                      onChange={(e) => setCorrNextDay(e.target.checked)}
                    />
                    This time is after midnight, on the next day (night shift)
                  </label>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Reason</label>
                    <textarea
                      required
                      rows={3}
                      value={corrReason}
                      onChange={(e) => setCorrReason(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      placeholder="Explain why the punch was missed or needs adjustment..."
                    />
                  </div>
                </>
              )}

              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-[#064E3B] hover:bg-[#047857] text-white font-semibold cursor-pointer"
              >
                Submit Request
              </button>
            </form>
          </div>
        </div>
      )}

      <FaceEnrollmentModal
        open={faceEnrollOpen}
        onClose={() => setFaceEnrollOpen(false)}
        isReEnroll={Boolean(employee?.face_enrolled)}
        onEnrolled={() => {
          loadSummary();
        }}
      />
    </div>
  );
};
