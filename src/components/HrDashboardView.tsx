import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Building2,
  CalendarDays,
  Database,
  History,
  Inbox,
  ShieldCheck,
  UserCog,
} from 'lucide-react';
import { apiFetch, useRealtimeSocket, useServerClock } from '../lib/api.ts';
import { HrInboxPanel } from './HrInboxPanel.tsx';
import { HrTimesheetPanel } from './HrTimesheetPanel.tsx';
import { HrOrgAndSystemPanel } from './HrOrgAndSystemPanel.tsx';
import { BranchGeofenceMap } from './BranchGeofenceMap.tsx';
import type { AuthUser, Branch, Department, Holiday, Kiosk, PayrollPeriod, PayrollPolicy, WorkSchedule } from '../types/dtr.ts';

interface HrDashboardViewProps {
  user: AuthUser;
}

type HrSection = 'live' | 'inbox' | 'timesheet' | 'users' | 'org' | 'policies' | 'audit' | 'backups';

export const HrDashboardView: React.FC<HrDashboardViewProps> = ({ user }) => {
  const serverNow = useServerClock();
  const isManager = user.role === 'manager';
  const [section, setSection] = useState<HrSection>('live');
  const [branchFilter, setBranchFilter] = useState(isManager && user.branchId ? user.branchId : 'all');
  const [orgTabTarget, setOrgTabTarget] = useState<{
    tab: 'employees' | 'branches' | 'departments' | 'schedules' | 'holidays';
    key: number;
  }>({ tab: 'employees', key: 0 });

  const [stats, setStats] = useState({
    totalEmployees: 0,
    present: 0,
    late: 0,
    notYetIn: 0,
    absent: 0,
    onLeave: 0,
    openFlags: 0,
    pendingRequests: 0,
    pendingDevices: 0,
  });
  const [liveLog, setLiveLog] = useState<any[]>([]);

  const [branches, setBranches] = useState<Branch[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [schedules, setSchedules] = useState<WorkSchedule[]>([]);
  const [kiosks, setKiosks] = useState<Kiosk[]>([]);
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [payrollPeriods, setPayrollPeriods] = useState<PayrollPeriod[]>([]);
  const [policy, setPolicy] = useState<PayrollPolicy | null>(null);

  useEffect(() => {
    if (isManager && user.branchId) {
      setBranchFilter(user.branchId);
    }
  }, [isManager, user.branchId]);

  const loadDashboard = useCallback(async () => {
    try {
      const effectiveBranch = isManager && user.branchId ? user.branchId : branchFilter;
      const data = await apiFetch(`/api/hr/dashboard?branchId=${effectiveBranch}`);
      setStats(data.stats);
      setLiveLog(data.liveLog || []);
    } catch {
      // ignore
    }
  }, [branchFilter, isManager, user.branchId]);

  const handleToggleLate = useCallback(
    async (recordId: string, markLate: boolean) => {
      try {
        await apiFetch(`/api/hr/attendance/${recordId}/status`, {
          method: 'POST',
          body: JSON.stringify({ isLate: markLate }),
        });
        await loadDashboard();
      } catch {
        // ignore
      }
    },
    [loadDashboard]
  );

  const loadOrgMetadata = useCallback(async () => {
    try {
      const data = await apiFetch('/api/org/metadata');
      setBranches(data.branches || []);
      setDepartments(data.departments || []);
      setSchedules(data.schedules || []);
      setKiosks(data.kiosks || []);
      setHolidays(data.holidays || []);
      setPayrollPeriods(data.payrollPeriods || []);
      setPolicy(data.policy || null);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadDashboard();
    loadOrgMetadata();
  }, [loadDashboard, loadOrgMetadata]);

  const [copiedCode, setCopiedCode] = useState(false);

  const wsConnected = useRealtimeSocket(
    useCallback(
      (evt) => {
        if (evt.companyId && evt.companyId !== user.companyId) return;
        if (['attendance:punch', 'attendance:undo', 'flag:reviewed', 'request:created', 'request:reviewed', 'device:pending', 'device:reviewed'].includes(evt.type)) {
          loadDashboard();
        }
        if (evt.type === 'schedule:updated') {
          loadOrgMetadata();
          loadDashboard();
        }
      },
      [loadDashboard, loadOrgMetadata, user.companyId]
    )
  );

  const totalInboxCount = stats.openFlags + stats.pendingRequests + stats.pendingDevices;
  const shiftProgressPct = stats.totalEmployees > 0 ? Math.round((stats.present / stats.totalEmployees) * 100) : 0;

  const allNavItems: {
    id: HrSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
    roles: AuthUser['role'][];
  }[] = [
    { id: 'live', label: 'Live Board', icon: Activity, roles: ['super_admin', 'hr_admin', 'manager'] },
    { id: 'inbox', label: 'Review Inbox', icon: Inbox, count: totalInboxCount, roles: ['super_admin', 'hr_admin', 'manager'] },
    { id: 'timesheet', label: 'DTR & Timesheet', icon: CalendarDays, roles: ['super_admin', 'hr_admin', 'manager'] },
    {
      id: 'users',
      label: user.role === 'super_admin' ? 'Users & Roles' : 'Users & Staff',
      icon: UserCog,
      roles: ['super_admin', 'hr_admin'],
    },
    { id: 'org', label: 'Organization', icon: Building2, roles: ['super_admin', 'hr_admin'] },
    { id: 'policies', label: 'Policies', icon: ShieldCheck, roles: ['super_admin'] },
    { id: 'audit', label: 'Audit Logs', icon: History, roles: ['super_admin', 'hr_admin'] },
    { id: 'backups', label: 'Backups', icon: Database, roles: ['super_admin'] },
  ];

  const navItems = allNavItems.filter((item) => item.roles.includes(user.role));
  const visibleBranches = isManager && user.branchId ? branches.filter((b) => b.id === user.branchId) : branches;

  return (
    <div className="min-h-[calc(100vh-65px)] w-full min-w-0 bg-slate-50 flex flex-col lg:flex-row">
      {/* Sidebar Navigation */}
      <aside className="w-full lg:w-60 shrink-0 min-w-0 bg-[#0B1220] text-slate-300 border-b lg:border-b-0 lg:border-r border-slate-800 p-3 sm:p-4 flex lg:flex-col gap-1.5 overflow-x-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setSection(item.id)}
              className={`flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-[#064E3B] text-white'
                  : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="w-4 h-4 shrink-0" />
                {item.label}
              </span>
              {item.count !== undefined && item.count > 0 && (
                <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-5 sm:space-y-6">
        {section === 'live' && (
          <>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 min-w-0">
              <div className="min-w-0">
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900 break-words">
                  Good morning, {user.fullName.split(' ')[0]}
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="font-medium text-slate-700 break-words">{policy?.company_name || user.companyName}</span>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(user.companyCode);
                      setCopiedCode(true);
                      setTimeout(() => setCopiedCode(false), 1800);
                    }}
                    className="font-mono text-xs text-emerald-700 hover:underline cursor-pointer"
                    title="Copy Company Code to connect other devices"
                  >
                    Code: {user.companyCode} {copiedCode ? '(Copied)' : ''}
                  </button>
                  <span aria-hidden="true">·</span>
                  <span>{serverNow.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {serverNow.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{wsConnected ? 'Realtime connected' : 'Syncing'}</span>
                </p>
              </div>

              {isManager ? (
                <div className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-700 font-medium w-full sm:w-auto max-w-full truncate">
                  Branch: {user.branchName || 'Assigned Branch'}
                </div>
              ) : (
                <select
                  value={branchFilter}
                  onChange={(e) => setBranchFilter(e.target.value)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-800 w-full sm:w-auto max-w-full"
                >
                  <option value="all">All Branches</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {stats.totalEmployees === 0 && (user.role === 'super_admin' || user.role === 'hr_admin') && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-bold text-emerald-950">No employees registered yet</h2>
                  <p className="text-xs text-emerald-800 mt-0.5">
                    Create HR, Manager, and Employee accounts from Users &amp; Roles to start tracking attendance.
                  </p>
                </div>
                <button
                  onClick={() => setSection('users')}
                  className="px-4 py-2 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold cursor-pointer"
                >
                  Open Users &amp; Roles
                </button>
              </div>
            )}

            {/* Shift Progress Card */}
            <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-lg font-bold text-slate-900 font-mono tabular-nums">
                    {stats.present} of {stats.totalEmployees} on shift are in
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {liveLog[0]
                      ? `Latest: ${liveLog[0].employee_name} recorded ${
                          liveLog[0].punch_type === 'time_in'
                            ? 'AM Time In'
                            : liveLog[0].punch_type === 'break_start'
                            ? 'AM Time Out (Lunch)'
                            : liveLog[0].punch_type === 'break_end'
                            ? 'PM Time In'
                            : 'PM Time Out'
                        } at ${new Date(liveLog[0].server_timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}`
                      : 'Waiting for first punch today'}
                  </div>
                </div>
                <span className="font-mono text-sm font-bold text-emerald-700">{shiftProgressPct}%</span>
              </div>

              <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#064E3B] rounded-full transition-all duration-300"
                  style={{ width: `${shiftProgressPct}%` }}
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 pt-2 border-t border-slate-100">
                <div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">{stats.present}</div>
                  <div className="text-xs text-slate-500">Present · on shift</div>
                </div>
                <div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-red-600">{stats.late}</div>
                  <div className="text-xs text-slate-500">Late · after grace</div>
                </div>
                <div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-700">{stats.notYetIn}</div>
                  <div className="text-xs text-slate-500">Not yet in</div>
                </div>
                <div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-700">{stats.absent}</div>
                  <div className="text-xs text-slate-500">Absent</div>
                </div>
                <div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700">{stats.onLeave}</div>
                  <div className="text-xs text-slate-500">On leave</div>
                </div>
                <button
                  onClick={() => setSection('inbox')}
                  className="text-left group cursor-pointer"
                >
                  <div className="text-2xl font-bold font-mono tabular-nums text-amber-600 group-hover:underline">
                    {totalInboxCount}
                  </div>
                  <div className="text-xs text-amber-700 font-medium">Needs review →</div>
                </button>
              </div>
            </div>

            {/* Needs Attention Split + Live Attendance Table */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
              <div className="lg:col-span-4 min-w-0 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-slate-900">Needs attention</h2>
                  <button
                    onClick={() => setSection('inbox')}
                    className="text-xs font-semibold text-emerald-700 hover:underline shrink-0 cursor-pointer"
                  >
                    Open inbox
                  </button>
                </div>

                <div className="divide-y divide-slate-100 text-sm">
                  <button
                    onClick={() => setSection('inbox')}
                    className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 cursor-pointer"
                  >
                    <span className="text-slate-700 min-w-0">Flagged punches (selfie / GPS)</span>
                    <span className="font-mono font-bold text-red-600 shrink-0">{stats.openFlags}</span>
                  </button>
                  <button
                    onClick={() => setSection('inbox')}
                    className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 cursor-pointer"
                  >
                    <span className="text-slate-700 min-w-0">Leave, OT &amp; correction requests</span>
                    <span className="font-mono font-bold text-amber-600 shrink-0">{stats.pendingRequests}</span>
                  </button>
                  <button
                    onClick={() => setSection('inbox')}
                    className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 cursor-pointer"
                  >
                    <span className="text-slate-700 min-w-0">New phone approvals</span>
                    <span className="font-mono font-bold text-slate-900 shrink-0">{stats.pendingDevices}</span>
                  </button>
                </div>
              </div>

              <div className="lg:col-span-8 min-w-0 w-full bg-white rounded-2xl border border-slate-200 overflow-hidden">
                <div className="px-4 sm:px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-slate-900">
                    Live activity log ({liveLog.length})
                  </h2>
                  <span className="text-xs text-slate-500">Server timestamps · All punches today</span>
                </div>

                {liveLog.length === 0 ? (
                  <div className="p-8 sm:p-10 text-center text-sm text-slate-500">
                    No attendance punches recorded yet today.
                  </div>
                ) : (
                  <div className="w-full overflow-x-auto">
                    <table className="w-full min-w-[560px] text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                        <tr>
                          <th className="py-2.5 px-4 font-semibold">Server time</th>
                          <th className="py-2.5 px-4 font-semibold">Employee</th>
                          <th className="py-2.5 px-3 font-semibold">Type</th>
                          <th className="py-2.5 px-3 font-semibold">Source · Device</th>
                          <th className="py-2.5 px-4 font-semibold text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {liveLog.map((row) => (
                          <tr key={row.id} className="hover:bg-slate-50/70">
                            <td className="py-3 px-4 font-mono tabular-nums font-medium text-slate-900">
                              {new Date(row.server_timestamp).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                              })}
                            </td>
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-2.5">
                                {(row.frame_pose_url || row.profile_photo_url) && (
                                  <img
                                    src={row.frame_pose_url || row.profile_photo_url}
                                    alt={row.employee_name}
                                    className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
                                  />
                                )}
                                <div>
                                  <div className="font-semibold text-slate-900">{row.employee_name}</div>
                                  <div className="text-slate-500">{row.branch_name}</div>
                                </div>
                              </div>
                            </td>
                            <td className="py-3 px-3 font-medium">
                              <span
                                className={
                                  row.punch_type === 'time_in' || row.punch_type === 'break_end'
                                    ? 'text-emerald-700'
                                    : 'text-slate-700'
                                }
                              >
                                {row.punch_type === 'time_in'
                                  ? 'AM IN'
                                  : row.punch_type === 'break_start'
                                  ? 'AM OUT'
                                  : row.punch_type === 'break_end'
                                  ? 'PM IN'
                                  : 'PM OUT'}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-slate-600">
                              <div>{row.punch_method.replace(/_/g, ' ')}</div>
                              {row.device_label && (
                                <div className="text-[11px] text-slate-400">{row.device_label}</div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right font-mono">
                              <div className="inline-flex flex-col items-end gap-1">
                                <div className="flex flex-wrap items-center justify-end gap-1.5">
                                  {row.verification_status === 'flagged' && (
                                    <span className="text-amber-700 font-semibold">Flagged</span>
                                  )}
                                  {row.verification_status === 'flagged' && row.late_minutes > 0 && (
                                    <span className="text-slate-300">·</span>
                                  )}
                                  {row.late_minutes > 0 ? (
                                    <span className="text-red-600 font-semibold">Late (+{row.late_minutes}m)</span>
                                  ) : row.verification_status !== 'flagged' ? (
                                    row.punch_type === 'time_in' || row.punch_type === 'break_end' ? (
                                      <span className="text-emerald-700 font-medium">On time</span>
                                    ) : (
                                      <span className="text-slate-500 font-medium">Recorded</span>
                                    )
                                  ) : null}
                                </div>
                                {(row.punch_type === 'time_in' || row.punch_type === 'break_end') && (
                                  <button
                                    type="button"
                                    onClick={() => handleToggleLate(row.id, !(row.late_minutes > 0))}
                                    className="font-sans text-[10px] font-semibold text-slate-500 hover:text-red-600 underline underline-offset-2 cursor-pointer"
                                  >
                                    {row.late_minutes > 0 ? 'Set on time' : 'Mark late'}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* Interactive HQ / Branch & Geofence Map */}
            <BranchGeofenceMap
              branches={visibleBranches}
              selectedBranchId={isManager && user.branchId ? user.branchId : branchFilter}
              title="Headquarter & Geofence Map"
              subtitle="Exact GPS coordinates and allowed clock-in geofence range"
              heightClassName="h-[300px] sm:h-[360px]"
              headerAction={
                (user.role === 'super_admin' || user.role === 'hr_admin') ? (
                  <button
                    type="button"
                    onClick={() => {
                      setOrgTabTarget((prev) => ({ tab: 'branches', key: prev.key + 1 }));
                      setSection('org');
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold text-emerald-800 cursor-pointer"
                  >
                    Manage locations
                  </button>
                ) : null
              }
            />
          </>
        )}

        {section === 'inbox' && <HrInboxPanel onUpdated={loadDashboard} />}

        {section === 'timesheet' && (
          <HrTimesheetPanel
            branches={visibleBranches}
            departments={departments}
            payrollPeriods={payrollPeriods}
            schedules={schedules}
            companyName={policy?.company_name || user.companyName}
          />
        )}

        {(section === 'users' || section === 'org' || section === 'policies' || section === 'audit' || section === 'backups') && (
          <HrOrgAndSystemPanel
            section={section}
            currentUser={user}
            branches={branches}
            departments={departments}
            schedules={schedules}
            kiosks={kiosks}
            holidays={holidays}
            policy={policy}
            onRefreshOrg={loadOrgMetadata}
            initialOrgTab={orgTabTarget.tab}
            initialOrgTabKey={orgTabTarget.key}
          />
        )}
      </main>
    </div>
  );
};
