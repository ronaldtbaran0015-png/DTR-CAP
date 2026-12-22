import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, HelpCircle, Smartphone, Trash2, X } from 'lucide-react';
import { apiFetch, useRealtimeSocket } from '../lib/api.ts';
import type {
  AttendanceFlag,
  CorrectionRequest,
  LeaveRequest,
  OvertimeRequest,
  RegisteredDevice,
} from '../types/dtr.ts';

interface HrInboxPanelProps {
  onUpdated: () => void;
}

export const HrInboxPanel: React.FC<HrInboxPanelProps> = ({ onUpdated }) => {
  const [subTab, setSubTab] = useState<'flags' | 'corrections' | 'overtime' | 'leave' | 'devices'>('flags');
  const [flags, setFlags] = useState<AttendanceFlag[]>([]);
  const [selectedFlagIdx, setSelectedFlagIdx] = useState(0);
  const [reviewNotes, setReviewNotes] = useState('');

  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [overtimes, setOvertimes] = useState<OvertimeRequest[]>([]);
  const [corrections, setCorrections] = useState<CorrectionRequest[]>([]);
  const [devices, setDevices] = useState<RegisteredDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [flagsRes, reqRes, devRes] = await Promise.all([
        apiFetch<{ flags: AttendanceFlag[] }>('/api/hr/flags?status=open'),
        apiFetch<{ leaves: LeaveRequest[]; overtimes: OvertimeRequest[]; corrections: CorrectionRequest[] }>('/api/requests'),
        apiFetch<{ devices: RegisteredDevice[] }>('/api/devices'),
      ]);
      setFlags(flagsRes.flags || []);
      setLeaves(reqRes.leaves || []);
      setOvertimes(reqRes.overtimes || []);
      setCorrections(reqRes.corrections || []);
      setDevices(devRes.devices || []);
      setSelectedFlagIdx(0);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useRealtimeSocket(
    useCallback(
      (evt) => {
        if (['device:pending', 'device:reviewed', 'flag:reviewed', 'request:created', 'request:reviewed', 'attendance:punch'].includes(evt.type)) {
          loadAll();
        }
      },
      [loadAll]
    )
  );

  const activeFlag = flags[selectedFlagIdx] || null;

  const handleReviewFlag = useCallback(
    async (flagId: string, decision: 'verified' | 'rejected', opts?: { markLate?: boolean }) => {
      await apiFetch(`/api/hr/flags/${flagId}/review`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          notes: reviewNotes,
          ...(typeof opts?.markLate === 'boolean' ? { markLate: opts.markLate } : {}),
        }),
      });
      setReviewNotes('');
      await loadAll();
      onUpdated();
    },
    [reviewNotes, loadAll, onUpdated]
  );

  // Keyboard shortcuts J / K / V / X for rapid flag triage
  useEffect(() => {
    if (subTab !== 'flags' || !activeFlag) return;
    const onKey = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;
      if (e.key.toLowerCase() === 'j') {
        setSelectedFlagIdx((i) => Math.min(flags.length - 1, i + 1));
      } else if (e.key.toLowerCase() === 'k') {
        setSelectedFlagIdx((i) => Math.max(0, i - 1));
      } else if (e.key.toLowerCase() === 'v') {
        handleReviewFlag(activeFlag.id, 'verified');
      } else if (e.key.toLowerCase() === 'x') {
        handleReviewFlag(activeFlag.id, 'rejected');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [subTab, activeFlag, flags.length, handleReviewFlag]);

  const handleReviewRequest = async (
    type: 'leave' | 'overtime' | 'correction',
    id: string,
    decision: 'approved' | 'rejected' | 'info_requested'
  ) => {
    const notes = decision === 'info_requested' ? prompt('What additional info should the employee provide?') || 'Please provide additional details.' : '';
    await apiFetch(`/api/requests/${type}/${id}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision, notes }),
    });
    await loadAll();
    onUpdated();
  };

  const handleReviewDevice = async (id: string, decision: 'approved' | 'revoked', replaceExisting = false) => {
    setActionError(null);
    try {
      await apiFetch(`/api/devices/${id}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision, replaceExisting }),
      });
      await loadAll();
      onUpdated();
    } catch (err: any) {
      setActionError(err?.message || 'Unable to update device status');
    }
  };

  const handleDeleteDevice = async (id: string) => {
    setActionError(null);
    try {
      await apiFetch(`/api/devices/${id}`, { method: 'DELETE' });
      await loadAll();
      onUpdated();
    } catch (err: any) {
      setActionError(err?.message || 'Unable to remove device');
    }
  };

  const pendingCorrs = corrections.filter((c) => ['pending', 'info_requested'].includes(c.status));
  const pendingOts = overtimes.filter((o) => ['pending', 'info_requested'].includes(o.status));
  const pendingLeaves = leaves.filter((l) => ['pending', 'info_requested'].includes(l.status));
  const pendingDevices = devices.filter((d) => d.status === 'pending');

  return (
    <div className="space-y-6 min-w-0 w-full">
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4 min-w-0">
        <div className="min-w-0">
          <h2 className="text-xl font-bold text-slate-900">HR Review Inbox</h2>
          <p className="text-sm text-slate-500">
            Review flagged punches, corrections, leave/overtime filings, and new employee phones.
          </p>
        </div>

        <div className="w-full xl:w-auto max-w-full overflow-x-auto">
          <div className="inline-flex sm:flex sm:flex-wrap gap-1 p-1 bg-slate-200/70 rounded-xl min-w-0">
            {(
              [
                { id: 'flags', label: `Flagged punches (${flags.length})` },
                { id: 'corrections', label: `Corrections (${pendingCorrs.length})` },
                { id: 'overtime', label: `Overtime (${pendingOts.length})` },
                { id: 'leave', label: `Leave (${pendingLeaves.length})` },
                { id: 'devices', label: `New phones (${pendingDevices.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                onClick={() => setSubTab(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  subTab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {actionError && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between">
          <span>{actionError}</span>
          <button onClick={() => setActionError(null)} className="font-semibold cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {loading ? (
        <div className="h-64 rounded-2xl bg-slate-200 animate-pulse" />
      ) : (
        <>
          {/* FLAGGED PUNCHES (Side-by-side selfie & pose comparison) */}
          {subTab === 'flags' &&
            (flags.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">
                All flagged attendance punches have been reviewed.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
                <div className="lg:col-span-4 min-w-0 bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
                  {flags.map((f, idx) => (
                    <button
                      key={f.id}
                      onClick={() => setSelectedFlagIdx(idx)}
                      className={`w-full p-4 text-left transition-colors cursor-pointer ${
                        idx === selectedFlagIdx ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900 truncate">{f.employee_name}</span>
                        <span className="text-xs font-mono text-slate-500 shrink-0">
                          {new Date(f.server_timestamp).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 truncate">
                        #{f.employee_number} · {f.branch_name}
                      </div>
                      <div className="text-xs text-red-700 font-medium mt-1.5 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{f.flag_type.replace(/_/g, ' ')}</span>
                      </div>
                    </button>
                  ))}
                </div>

                {activeFlag && (
                  <div className="lg:col-span-8 min-w-0 bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 space-y-5">
                    <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
                      <div className="min-w-0">
                        <h3 className="text-lg font-bold text-slate-900 break-words">{activeFlag.employee_name}</h3>
                        <p className="text-xs text-slate-500">
                          Employee #{activeFlag.employee_number} · {activeFlag.position_title} ·{' '}
                          {activeFlag.branch_name}
                        </p>
                      </div>
                      <div className="text-right text-xs text-slate-500 space-y-1">
                        <div className="font-mono font-semibold text-slate-900">
                          {activeFlag.punch_type === 'time_in'
                            ? 'AM Time In'
                            : activeFlag.punch_type === 'break_start'
                            ? 'AM Time Out (Lunch)'
                            : activeFlag.punch_type === 'break_end'
                            ? 'PM Time In'
                            : 'PM Time Out'}{' '}
                          · {new Date(activeFlag.server_timestamp).toLocaleString()}
                        </div>
                        {(activeFlag.punch_type === 'time_in' || activeFlag.punch_type === 'break_end') && (
                          <div className={`font-semibold ${Number((activeFlag as any).late_minutes || 0) > 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                            Status:{' '}
                            {Number((activeFlag as any).late_minutes || 0) > 0
                              ? `Late (+${(activeFlag as any).late_minutes}m)`
                              : 'On time'}
                          </div>
                        )}
                        <div>Keys: J / K next · V verify · X reject</div>
                      </div>
                    </div>

                    {/* Three-frame evidence strip matching video */}
                    <div className="grid sm:grid-cols-3 gap-4">
                      <div className="space-y-1.5">
                        <div className="aspect-square rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                          <img
                            src={(activeFlag as any).face_photo_url || activeFlag.profile_photo_url || ''}
                            alt="Registered Face ID reference"
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="text-xs font-medium text-slate-600 text-center">
                          {(activeFlag as any).face_photo_url ? 'Registered Face ID' : 'Profile photo'}
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <div className="aspect-square rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                          <img
                            src={activeFlag.frame_neutral_url || activeFlag.profile_photo_url || ''}
                            alt="Frame 1 neutral"
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="text-xs font-medium text-slate-600 text-center">Frame 1 · Neutral</div>
                      </div>
                      <div className="space-y-1.5">
                        <div className="aspect-square rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                          <img
                            src={activeFlag.frame_pose_url || activeFlag.profile_photo_url || ''}
                            alt="Frame 2 pose"
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="text-xs font-medium text-slate-600 text-center">
                          Frame 2 · {activeFlag.pose_prompt}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 bg-slate-50 rounded-xl px-4 py-2.5 border border-slate-200">
                      <span>
                        Face ID Match:{' '}
                        {(activeFlag as any).face_match_status === 'matched' ? (
                          <strong className="font-mono text-emerald-700">
                            Matched ({(activeFlag as any).face_match_score ?? 100}%)
                          </strong>
                        ) : (activeFlag as any).face_match_status === 'mismatch' ? (
                          <strong className="font-mono text-red-700">
                            Mismatch ({(activeFlag as any).face_match_score ?? 0}%)
                          </strong>
                        ) : (activeFlag as any).face_match_status === 'no_face' ? (
                          <strong className="text-amber-700">No Face Detected</strong>
                        ) : (
                          <strong className="text-slate-500">Not Enrolled</strong>
                        )}
                      </span>
                      <span>
                        Motion:{' '}
                        <strong className="font-mono text-slate-900">
                          {activeFlag.liveness_motion_score.toFixed(1)}
                        </strong>{' '}
                        (still &lt; 1.5)
                      </span>
                      {activeFlag.geofence_distance_meters !== null && (
                        <span>
                          GPS distance:{' '}
                          <strong className="font-mono text-slate-900">
                            {activeFlag.geofence_distance_meters} m
                          </strong>
                        </span>
                      )}
                    </div>

                    <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800 space-y-1">
                      <div className="font-semibold flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        Flag Reason
                      </div>
                      <p className="text-xs leading-relaxed">{activeFlag.reason}</p>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 pt-2">
                      <input
                        type="text"
                        value={reviewNotes}
                        onChange={(e) => setReviewNotes(e.target.value)}
                        placeholder="Optional review note for audit trail..."
                        className="w-full sm:flex-1 sm:min-w-[180px] min-w-0 px-3.5 py-2 rounded-lg border border-slate-300 text-sm"
                      />
                      <button
                        onClick={() => handleReviewFlag(activeFlag.id, 'verified')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white text-sm font-semibold cursor-pointer"
                      >
                        <Check className="w-4 h-4" />
                        Verify Punch
                      </button>
                      {(activeFlag.punch_type === 'time_in' || activeFlag.punch_type === 'break_end') && (
                        <button
                          onClick={() => handleReviewFlag(activeFlag.id, 'verified', { markLate: true })}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold cursor-pointer"
                        >
                          <AlertTriangle className="w-4 h-4" />
                          Mark Late &amp; Verify
                        </button>
                      )}
                      <button
                        onClick={() => handleReviewFlag(activeFlag.id, 'rejected')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                        Reject
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}

          {/* CORRECTIONS */}
          {subTab === 'corrections' && (
            <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
              {corrections.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">No correction requests.</div>
              ) : (
                corrections.map((c) => (
                  <div key={c.id} className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 min-w-0">
                    <div className="space-y-1 min-w-0 flex-1 max-w-2xl">
                      <div className="text-sm font-semibold text-slate-900 break-words">
                        {c.employee_name} · #{c.employee_number} · {c.branch_name}
                      </div>
                      <div className="text-xs font-mono text-slate-700 break-words">
                        {c.punch_type === 'time_in' ? 'Time In' : 'Time Out'} on {c.work_date}:{' '}
                        <span className="text-red-600">
                          {c.original_timestamp
                            ? new Date(c.original_timestamp).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : 'Missing'}
                        </span>{' '}
                        →{' '}
                        <strong className="text-emerald-700">
                          {new Date(c.requested_timestamp).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </strong>
                        {c.is_next_day_night_shift ? ' (next day night shift)' : ''}
                      </div>
                      <p className="text-xs text-slate-600 break-words">{c.reason}</p>
                    </div>

                    {['pending', 'info_requested'].includes(c.status) ? (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          onClick={() => handleReviewRequest('correction', c.id, 'approved')}
                          className="px-3.5 py-1.5 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold cursor-pointer"
                        >
                          Approve
                        </button>
                        <button
                          onClick={() => handleReviewRequest('correction', c.id, 'info_requested')}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-medium cursor-pointer"
                        >
                          Ask Info
                        </button>
                        <button
                          onClick={() => handleReviewRequest('correction', c.id, 'rejected')}
                          className="px-3 py-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-medium cursor-pointer"
                        >
                          Reject
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs font-semibold capitalize text-slate-500">{c.status}</span>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* OVERTIME */}
          {subTab === 'overtime' && (
            <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
              {overtimes.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">No overtime requests.</div>
              ) : (
                overtimes.map((o) => (
                  <div key={o.id} className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 min-w-0">
                    <div className="space-y-1 min-w-0 flex-1 max-w-2xl">
                      <div className="text-sm font-semibold text-slate-900 break-words">
                        {o.employee_name} · {Math.floor(o.minutes_requested / 60)}h {o.minutes_requested % 60}m on{' '}
                        {o.work_date}
                      </div>
                      <p className="text-xs text-slate-600 break-words">{o.reason}</p>
                    </div>
                    {['pending', 'info_requested'].includes(o.status) ? (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          onClick={() => handleReviewRequest('overtime', o.id, 'approved')}
                          className="px-3.5 py-1.5 rounded-lg bg-[#064E3B] text-white text-xs font-semibold cursor-pointer"
                        >
                          Approve
                        </button>
                        <button
                          onClick={() => handleReviewRequest('overtime', o.id, 'info_requested')}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-xs font-medium cursor-pointer"
                        >
                          <HelpCircle className="w-3.5 h-3.5 inline mr-1" />
                          Ask Info
                        </button>
                        <button
                          onClick={() => handleReviewRequest('overtime', o.id, 'rejected')}
                          className="px-3 py-1.5 rounded-lg border border-red-200 text-red-700 text-xs font-medium cursor-pointer"
                        >
                          Reject
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs font-semibold capitalize text-slate-500">{o.status}</span>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* LEAVE */}
          {subTab === 'leave' && (
            <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
              {leaves.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">No leave requests.</div>
              ) : (
                leaves.map((l) => (
                  <div key={l.id} className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 min-w-0">
                    <div className="space-y-1 min-w-0 flex-1 max-w-2xl">
                      <div className="text-sm font-semibold text-slate-900 capitalize break-words">
                        {l.employee_name} · {l.leave_type.replace('_', ' ')} ({l.working_days_count} working days)
                      </div>
                      <div className="text-xs font-mono text-slate-500">
                        {l.date_from} to {l.date_to}
                      </div>
                      <p className="text-xs text-slate-600 break-words">{l.reason}</p>
                    </div>
                    {['pending', 'info_requested'].includes(l.status) ? (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          onClick={() => handleReviewRequest('leave', l.id, 'approved')}
                          className="px-3.5 py-1.5 rounded-lg bg-[#064E3B] text-white text-xs font-semibold cursor-pointer"
                        >
                          Approve
                        </button>
                        <button
                          onClick={() => handleReviewRequest('leave', l.id, 'info_requested')}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-xs font-medium cursor-pointer"
                        >
                          Ask Info
                        </button>
                        <button
                          onClick={() => handleReviewRequest('leave', l.id, 'rejected')}
                          className="px-3 py-1.5 rounded-lg border border-red-200 text-red-700 text-xs font-medium cursor-pointer"
                        >
                          Reject
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs font-semibold capitalize text-slate-500">{l.status}</span>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* REGISTERED DEVICES */}
          {subTab === 'devices' && (
            <div className="bg-white rounded-2xl border border-slate-200 min-w-0 w-full overflow-hidden">
              {devices.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  No registered devices yet.
                </div>
              ) : (
                <>
                  {/* Mobile stacked cards */}
                  <div className="md:hidden divide-y divide-slate-100">
                    {devices.map((d) => {
                      const otherApproved = devices.filter(
                        (o) => o.employee_id === d.employee_id && o.id !== d.id && o.status === 'approved'
                      );
                      return (
                        <div key={d.id} className="p-4 space-y-3">
                          <div className="flex items-start justify-between gap-2 min-w-0">
                            <div className="min-w-0">
                              <div className="font-semibold text-sm text-slate-900 break-words">{d.employee_name}</div>
                              <div className="text-xs text-slate-500 font-mono">#{d.employee_number}</div>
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
                          <div className="space-y-1 text-xs min-w-0">
                            <div className="flex items-center gap-2 text-slate-800">
                              <Smartphone className="w-4 h-4 text-slate-400 shrink-0" />
                              <span className="break-words">{d.device_label}</span>
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 break-all">
                              {d.device_fingerprint}
                            </div>
                            {otherApproved.length > 0 && d.status === 'pending' && (
                              <div className="text-[11px] text-amber-700">
                                Already has approved: {otherApproved.map((o) => o.device_label).join(', ')}
                              </div>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {d.status !== 'approved' && (
                              <button
                                onClick={() => handleReviewDevice(d.id, 'approved', false)}
                                className="px-3 py-1.5 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold cursor-pointer"
                              >
                                Approve
                              </button>
                            )}
                            {d.status !== 'approved' && otherApproved.length > 0 && (
                              <button
                                onClick={() => handleReviewDevice(d.id, 'approved', true)}
                                className="px-3 py-1.5 rounded-lg border border-emerald-600 text-emerald-800 hover:bg-emerald-50 text-xs font-semibold cursor-pointer"
                              >
                                Approve &amp; Replace Old
                              </button>
                            )}
                            {d.status !== 'revoked' && (
                              <button
                                onClick={() => handleReviewDevice(d.id, 'revoked', false)}
                                className="px-3 py-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-medium cursor-pointer"
                              >
                                Revoke
                              </button>
                            )}
                            <button
                              onClick={() => handleDeleteDevice(d.id)}
                              title="Remove device entry"
                              className="inline-flex items-center px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 hover:border-red-200 text-xs cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop table */}
                  <div className="hidden md:block w-full overflow-x-auto">
                    <table className="w-full min-w-[680px] text-left text-sm">
                      <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                        <tr>
                          <th className="py-3 px-4 font-semibold">Employee</th>
                          <th className="py-3 px-4 font-semibold">Device</th>
                          <th className="py-3 px-4 font-semibold">Fingerprint</th>
                          <th className="py-3 px-4 font-semibold">Status</th>
                          <th className="py-3 px-4 font-semibold text-right">Decision</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {devices.map((d) => {
                          const otherApproved = devices.filter(
                            (o) => o.employee_id === d.employee_id && o.id !== d.id && o.status === 'approved'
                          );
                          return (
                            <tr key={d.id} className="hover:bg-slate-50/70">
                              <td className="py-3 px-4">
                                <div className="font-medium text-slate-900">{d.employee_name}</div>
                                <div className="text-xs text-slate-500 font-mono">#{d.employee_number}</div>
                              </td>
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-2 text-slate-800">
                                  <Smartphone className="w-4 h-4 text-slate-400 shrink-0" />
                                  <span>{d.device_label}</span>
                                </div>
                                {otherApproved.length > 0 && d.status === 'pending' && (
                                  <div className="text-[11px] text-amber-700 mt-0.5">
                                    Already has approved: {otherApproved.map((o) => o.device_label).join(', ')}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-4 font-mono text-xs text-slate-500 break-all">{d.device_fingerprint}</td>
                              <td className="py-3 px-4">
                                <span
                                  className={`text-xs font-semibold capitalize ${
                                    d.status === 'approved'
                                      ? 'text-emerald-700'
                                      : d.status === 'revoked'
                                      ? 'text-red-600'
                                      : 'text-amber-700'
                                  }`}
                                >
                                  {d.status}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                                {d.status !== 'approved' && (
                                  <button
                                    onClick={() => handleReviewDevice(d.id, 'approved', false)}
                                    className="px-3 py-1 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold cursor-pointer"
                                  >
                                    Approve
                                  </button>
                                )}
                                {d.status !== 'approved' && otherApproved.length > 0 && (
                                  <button
                                    onClick={() => handleReviewDevice(d.id, 'approved', true)}
                                    title="Approve this device and revoke older approved devices for this employee"
                                    className="px-3 py-1 rounded-lg border border-emerald-600 text-emerald-800 hover:bg-emerald-50 text-xs font-semibold cursor-pointer"
                                  >
                                    Approve &amp; Replace Old
                                  </button>
                                )}
                                {d.status !== 'revoked' && (
                                  <button
                                    onClick={() => handleReviewDevice(d.id, 'revoked', false)}
                                    className="px-3 py-1 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-medium cursor-pointer"
                                  >
                                    Revoke
                                  </button>
                                )}
                                <button
                                  onClick={() => handleDeleteDevice(d.id)}
                                  title="Remove device entry"
                                  className="inline-flex items-center px-2 py-1 rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 hover:border-red-200 text-xs cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
