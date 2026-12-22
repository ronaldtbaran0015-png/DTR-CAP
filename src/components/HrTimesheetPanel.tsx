import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Download, FileSpreadsheet, Printer, Search, X } from 'lucide-react';
import { apiFetch, useRealtimeSocket } from '../lib/api.ts';
import {
  exportEmployeeDtrPdf,
  exportTimesheetToCsv,
  exportTimesheetToExcel,
  exportTimesheetToPdf,
} from '../lib/exports.ts';
import type { Branch, Department, PayrollPeriod, TimesheetSummaryRow, WorkSchedule } from '../types/dtr.ts';

interface HrTimesheetPanelProps {
  branches: Branch[];
  departments: Department[];
  payrollPeriods: PayrollPeriod[];
  schedules?: WorkSchedule[];
  companyName: string;
}

export const HrTimesheetPanel: React.FC<HrTimesheetPanelProps> = ({
  branches,
  departments,
  payrollPeriods,
  schedules,
  companyName,
}) => {
  const today = new Date();
  const [startDate, setStartDate] = useState(
    `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`
  );
  const [endDate, setEndDate] = useState(today.toISOString().slice(0, 10));
  const [branchId, setBranchId] = useState('all');
  const [departmentId, setDepartmentId] = useState('all');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<TimesheetSummaryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedEmpId, setExpandedEmpId] = useState<string | null>(null);
  const [printEmployee, setPrintEmployee] = useState<TimesheetSummaryRow | null>(null);

  const loadTimesheet = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        startDate,
        endDate,
        branchId,
        departmentId,
        search,
      });
      const data = await apiFetch<{ timesheets: TimesheetSummaryRow[] }>(`/api/dtr/timesheet?${qs.toString()}`);
      setRows(data.timesheets || []);
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate, branchId, departmentId, search]);

  useEffect(() => {
    loadTimesheet();
  }, [loadTimesheet, schedules]);

  useRealtimeSocket(
    useCallback(
      (evt) => {
        if (['schedule:updated', 'attendance:punch', 'attendance:undo', 'request:reviewed', 'flag:reviewed'].includes(evt.type)) {
          loadTimesheet();
        }
      },
      [loadTimesheet]
    )
  );

  const handleApplyCutoff = (periodId: string) => {
    const found = payrollPeriods.find((p) => p.id === periodId);
    if (found) {
      setStartDate(found.start_date);
      setEndDate(found.end_date);
    }
  };

  return (
    <div className="space-y-5 min-w-0 w-full">
      <div className="flex flex-wrap items-center justify-between gap-4 min-w-0">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Timesheet &amp; DTR</h2>
          <p className="text-sm text-slate-500">
            Configurable shift computation across regular, night, flexi, and split schedules.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => exportTimesheetToExcel(rows, startDate, endDate)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            Excel
          </button>
          <button
            onClick={() => exportTimesheetToCsv(rows, startDate, endDate)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-slate-600" />
            CSV
          </button>
          <button
            onClick={() => exportTimesheetToPdf(rows, startDate, endDate, companyName)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-red-600" />
            PDF
          </button>
          <button
            onClick={() => rows[0] && setPrintEmployee(rows[0])}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print DTR
          </button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 min-w-0">
        <div className="min-w-0">
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Cutoff Preset</label>
          <select
            onChange={(e) => handleApplyCutoff(e.target.value)}
            defaultValue=""
            className="w-full min-w-0 px-3 py-2 rounded-lg border border-slate-300 text-xs"
          >
            <option value="">Custom date range</option>
            {payrollPeriods.map((pp: any) => (
              <option key={pp.id} value={pp.id}>
                {pp.label} ({pp.start_date || pp.startDate})
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 min-w-0">
          <div className="min-w-0">
            <label className="block text-[11px] font-medium text-slate-500 mb-1">From</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full min-w-0 px-2 py-2 rounded-lg border border-slate-300 text-xs font-mono"
            />
          </div>
          <div className="min-w-0">
            <label className="block text-[11px] font-medium text-slate-500 mb-1">To</label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full min-w-0 px-2 py-2 rounded-lg border border-slate-300 text-xs font-mono"
            />
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Branch</label>
          <select
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
          >
            <option value="all">All branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Department</label>
          <select
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
          >
            <option value="all">All departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Search Employee</label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name or employee no."
              className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-300 text-xs"
            />
          </div>
        </div>
      </div>

      {/* Timesheet Summary Table */}
      <div className="bg-white rounded-2xl border border-slate-200 w-full min-w-0 overflow-x-auto">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Computing timesheets...</div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No employees match the selected filters.
          </div>
        ) : (
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-3 px-4 font-semibold">Employee</th>
                <th className="py-3 px-3 font-semibold">Branch · Dept</th>
                <th className="py-3 px-3 font-semibold text-right">Reg h</th>
                <th className="py-3 px-3 font-semibold text-right">Late m</th>
                <th className="py-3 px-3 font-semibold text-right">UT m</th>
                <th className="py-3 px-3 font-semibold text-right">OT h</th>
                <th className="py-3 px-3 font-semibold text-right">ND h</th>
                <th className="py-3 px-3 font-semibold text-right">Abs</th>
                <th className="py-3 px-3 font-semibold text-right">HOL</th>
                <th className="py-3 px-4 font-semibold text-right">Form 48</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => {
                const isOpen = expandedEmpId === r.employeeId;
                return (
                  <React.Fragment key={r.employeeId}>
                    <tr className="hover:bg-slate-50/80">
                      <td className="py-3 px-4">
                        <button
                          onClick={() => setExpandedEmpId(isOpen ? null : r.employeeId)}
                          className="flex items-center gap-2 text-left cursor-pointer"
                        >
                          {isOpen ? (
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                          )}
                          <div>
                            <div className="font-semibold text-slate-900">{r.fullName}</div>
                            <div className="text-[11px] font-mono text-slate-500">
                              #{r.employeeNumber} · {r.scheduleName}
                            </div>
                          </div>
                        </button>
                      </td>
                      <td className="py-3 px-3 text-slate-600">
                        {r.branchName} · {r.departmentName}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {r.regularHours.toFixed(2)}
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-mono tabular-nums font-semibold ${
                          r.lateMinutes > 0 ? 'text-red-600' : 'text-slate-500'
                        }`}
                      >
                        {r.lateMinutes}
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-mono tabular-nums ${
                          r.undertimeMinutes > 0 ? 'text-amber-700 font-semibold' : 'text-slate-500'
                        }`}
                      >
                        {r.undertimeMinutes}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                        {r.overtimeHours.toFixed(2)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                        {r.nightDiffHours.toFixed(2)}
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-mono tabular-nums ${
                          r.absencesCount > 0 ? 'text-red-600 font-semibold' : 'text-slate-500'
                        }`}
                      >
                        {r.absencesCount}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                        {r.holidaysCount}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          onClick={() => setPrintEmployee(r)}
                          className="text-emerald-700 hover:underline font-medium cursor-pointer"
                        >
                          DTR View
                        </button>
                      </td>
                    </tr>

                    {isOpen && (
                      <tr className="bg-slate-50/70">
                        <td colSpan={10} className="px-6 py-4">
                          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2">
                            {r.days.map((d) => (
                              <div
                                key={d.date}
                                className="p-2.5 rounded-lg bg-white border border-slate-200 text-[11px] space-y-1.5"
                              >
                                <div className="flex justify-between font-semibold text-slate-800">
                                  <span>
                                    {d.dayOfWeek} {d.date}
                                  </span>
                                  <span
                                    className={
                                      d.statusLabel === 'Absent' || d.statusLabel === 'Missing log' || d.lateMinutes > 0
                                        ? 'text-red-600'
                                        : 'text-slate-500'
                                    }
                                  >
                                    {d.statusLabel}
                                  </span>
                                </div>
                                {d.appliedScheduleName && d.appliedScheduleName !== r.scheduleName && (
                                  <div className="text-[10px] text-emerald-700 font-medium">
                                    Schedule: {d.appliedScheduleName}
                                  </div>
                                )}
                                {d.amArrival || d.amDeparture || d.pmArrival || d.pmDeparture ? (
                                  <div className="font-mono text-slate-700 space-y-0.5">
                                    <div className="flex flex-wrap items-center gap-1">
                                      <span className="text-slate-400">AM:</span>
                                      {d.amArrivalOriginal && (
                                        <span className="line-through text-slate-400">{d.amArrivalOriginal}</span>
                                      )}
                                      <span
                                        className={
                                          d.amInLate ? 'text-red-600 font-bold bg-red-50 px-1 rounded' : 'inline-block min-w-[2.5rem]'
                                        }
                                        title={d.amInLate ? `AM late (${d.amLateMinutes}m)` : undefined}
                                      >
                                        {d.amArrival || ''}
                                      </span>
                                      <span className="text-slate-400">–</span>
                                      <span className="inline-block min-w-[2.5rem]">{d.amDeparture || ''}</span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1">
                                      <span className="text-slate-400">PM:</span>
                                      <span
                                        className={
                                          d.pmInLate ? 'text-red-600 font-bold bg-red-50 px-1 rounded' : 'inline-block min-w-[2.5rem]'
                                        }
                                        title={d.pmInLate ? `PM late (${d.pmLateMinutes}m)` : undefined}
                                      >
                                        {d.pmArrival || ''}
                                      </span>
                                      <span className="text-slate-400">–</span>
                                      {d.pmDepartureOriginal && (
                                        <span className="line-through text-slate-400">{d.pmDepartureOriginal}</span>
                                      )}
                                      <span className="inline-block min-w-[2.5rem]">{d.pmDeparture || ''}</span>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="font-mono text-slate-400">
                                    {d.holidayName || d.statusLabel}
                                  </div>
                                )}
                                {(d.regularHours > 0 || d.lateMinutes > 0 || d.undertimeMinutes > 0 || (d.missingEntries && d.missingEntries.length > 0)) && (
                                  <div className="flex flex-wrap items-center gap-2 text-[10px] pt-0.5 border-t border-slate-100">
                                    {d.regularHours > 0 && <span className="text-slate-600 font-mono">{d.regularHours.toFixed(2)}h</span>}
                                    {d.lateMinutes > 0 && <span className="text-red-600 font-semibold">Late {d.lateMinutes}m</span>}
                                    {d.undertimeMinutes > 0 && <span className="text-amber-700 font-semibold">UT {d.undertimeMinutes}m</span>}
                                    {d.missingEntries && d.missingEntries.length > 0 && (
                                      <span className="text-red-600 font-medium">Missing: {d.missingEntries.join(', ')}</span>
                                    )}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Printable Civil Service Form No. 48 DTR Modal */}
      {printEmployee && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm overflow-y-auto p-3 sm:p-8 flex justify-center items-start">
          <div className="w-full max-w-3xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden dtr-print-page">
            <div className="no-print px-4 sm:px-6 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium min-w-0">
                Printable Daily Time Record (Form No. 48)
              </span>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  onClick={() => exportEmployeeDtrPdf(printEmployee, startDate, endDate, companyName)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium cursor-pointer"
                >
                  Download PDF
                </button>
                <button
                  onClick={() => window.print()}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold cursor-pointer"
                >
                  Print
                </button>
                <button
                  onClick={() => setPrintEmployee(null)}
                  className="p-1 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 sm:p-8 text-slate-900 space-y-5">
              <div className="text-center space-y-1">
                <div className="text-[11px] text-slate-500">Civil Service Form No. 48</div>
                <h3 className="text-lg font-bold tracking-wide">DAILY TIME RECORD</h3>
                <div className="text-xs text-slate-600 break-words">{companyName}</div>
                <div className="text-base font-bold pt-2 border-b border-slate-400 inline-block px-6 sm:px-10 max-w-full break-words">
                  {printEmployee.fullName}
                </div>
                <div className="text-[11px] text-slate-500 break-words">
                  Employee #{printEmployee.employeeNumber} · {printEmployee.branchName} · {printEmployee.departmentName}
                </div>
              </div>

              <div className="flex flex-wrap justify-between gap-2 text-xs border-y border-slate-200 py-2">
                <span>
                  For the period: <strong className="font-mono">{startDate}</strong> to{' '}
                  <strong className="font-mono">{endDate}</strong>
                </span>
                <span>Schedule: {printEmployee.scheduleName}</span>
              </div>

              <div className="w-full overflow-x-auto">
              <table className="w-full min-w-[520px] border-collapse border border-slate-400 text-[11px]">
                <thead>
                  <tr className="bg-slate-100">
                    <th rowSpan={2} className="border border-slate-400 py-1 px-2 text-center">
                      Day
                    </th>
                    <th colSpan={2} className="border border-slate-400 py-1 px-2 text-center">
                      A.M.
                    </th>
                    <th colSpan={2} className="border border-slate-400 py-1 px-2 text-center">
                      P.M.
                    </th>
                    <th colSpan={2} className="border border-slate-400 py-1 px-2 text-center">
                      Undertime / Late
                    </th>
                  </tr>
                  <tr className="bg-slate-50">
                    <th className="border border-slate-400 py-1 px-2">Arrival</th>
                    <th className="border border-slate-400 py-1 px-2">Departure</th>
                    <th className="border border-slate-400 py-1 px-2">Arrival</th>
                    <th className="border border-slate-400 py-1 px-2">Departure</th>
                    <th className="border border-slate-400 py-1 px-2">Hours</th>
                    <th className="border border-slate-400 py-1 px-2">Minutes</th>
                  </tr>
                </thead>
                <tbody>
                  {printEmployee.days.map((d) => {
                    const totalPen = d.lateMinutes + d.undertimeMinutes;
                    const penH = Math.floor(totalPen / 60);
                    const penM = totalPen % 60;
                    return (
                      <tr key={d.date} className="font-mono tabular-nums">
                        <td className="border border-slate-300 py-1 px-2 text-center font-semibold">
                          {d.dayNumber} {d.dayOfWeek}
                        </td>
                        {d.holidayName || (d.isRestDay && !d.amArrival) || d.onLeave ? (
                          <td colSpan={4} className="border border-slate-300 py-1 px-2 text-center font-sans text-slate-600">
                            {d.holidayName || d.statusLabel}
                          </td>
                        ) : (
                          <>
                            <td
                              className={`border border-slate-300 py-1 px-2 text-center ${
                                d.amInLate ? 'text-red-600 font-bold bg-red-50' : ''
                              }`}
                            >
                              {d.amArrivalOriginal && (
                                <span className="line-through text-slate-400 mr-1">{d.amArrivalOriginal}</span>
                              )}
                              {d.amArrival || ''}
                            </td>
                            <td className="border border-slate-300 py-1 px-2 text-center">{d.amDeparture || ''}</td>
                            <td
                              className={`border border-slate-300 py-1 px-2 text-center ${
                                d.pmInLate ? 'text-red-600 font-bold bg-red-50' : ''
                              }`}
                            >
                              {d.pmArrival || ''}
                            </td>
                            <td className="border border-slate-300 py-1 px-2 text-center">
                              {d.pmDepartureOriginal && (
                                <span className="line-through text-slate-400 mr-1">{d.pmDepartureOriginal}</span>
                              )}
                              {d.pmDeparture || ''}
                            </td>
                          </>
                        )}
                        <td className="border border-slate-300 py-1 px-2 text-center">{penH || ''}</td>
                        <td className="border border-slate-300 py-1 px-2 text-center">{penM || ''}</td>
                      </tr>
                    );
                  })}
                  <tr className="bg-slate-50 font-bold">
                    <td colSpan={5} className="border border-slate-400 py-1.5 px-2 text-right">
                      TOTAL REGULAR HOURS: {printEmployee.regularHours.toFixed(2)} hrs · OT: {printEmployee.overtimeHours.toFixed(2)} hrs
                    </td>
                    <td className="border border-slate-400 py-1.5 px-2 text-center font-mono">
                      {Math.floor((printEmployee.lateMinutes + printEmployee.undertimeMinutes) / 60)}
                    </td>
                    <td className="border border-slate-400 py-1.5 px-2 text-center font-mono">
                      {(printEmployee.lateMinutes + printEmployee.undertimeMinutes) % 60}
                    </td>
                  </tr>
                </tbody>
              </table>
              </div>

              <div className="text-[11px] text-slate-500 flex items-center gap-2">
                <span className="inline-block w-2.5 h-2.5 rounded-sm bg-red-100 border border-red-400 shrink-0" />
                <span>Red bold timestamps indicate late AM or PM arrival against the employee&apos;s assigned schedule.</span>
              </div>

              <div className="pt-2 text-xs text-slate-700 space-y-6">
                <p className="italic">
                  I certify on my honor that the above is a true and correct report of the hours of work performed, record of which was made daily at the time of arrival and departure from office.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-8 sm:gap-12 pt-4">
                  <div className="border-t border-slate-400 pt-1 text-center">Employee Signature</div>
                  <div className="border-t border-slate-400 pt-1 text-center">Verified By (HR / In-Charge)</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
