import { db } from '../db/database.ts';
import { parseHHMM, resolveEffectiveScheduleForDate } from './scheduleResolver.ts';
import { formatCompanyTime24, getCompanyDateString, getCompanyMinutesOfDay, getCompanyTimezone } from './timeUtils.ts';
import type { DtrDayRow, TimesheetSummaryRow } from '../types/dtr.ts';

function toLocalMinutes(isoString: string, timeZone: string): number {
  return getCompanyMinutesOfDay(isoString, timeZone);
}

function formatTime24(isoString: string | null, timeZone: string): string | null {
  return formatCompanyTime24(isoString, timeZone);
}

function applyRounding(minutes: number, roundingStep: number): number {
  if (!roundingStep || roundingStep <= 1) return minutes;
  return Math.round(minutes / roundingStep) * roundingStep;
}

function computeNightDiffMinutes(inMin: number, outMin: number, ndStart: number, ndEnd: number): number {
  let effectiveOut = outMin;
  if (effectiveOut < inMin) effectiveOut += 1440;
  let overlap = 0;
  const windows = [
    [0, ndEnd],
    [ndStart, ndEnd + 1440],
    [ndStart + 1440, ndEnd + 2880],
  ];
  for (const [wStart, wEnd] of windows) {
    const start = Math.max(inMin, wStart);
    const end = Math.min(effectiveOut, wEnd);
    if (end > start) overlap += end - start;
  }
  return overlap;
}

function getDateRange(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  const cur = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  let safety = 0;
  while (cur <= end && safety < 62) {
    dates.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
    safety++;
  }
  return dates;
}

export function calculateTimesheets(params: {
  companyId: string;
  startDate: string;
  endDate: string;
  branchId?: string;
  departmentId?: string;
  employeeId?: string;
  search?: string;
}): TimesheetSummaryRow[] {
  const policy = db.prepare('SELECT * FROM payroll_policies WHERE company_id = ? LIMIT 1').get(params.companyId) as any;
  const globalGrace = policy?.default_grace_minutes ?? 15;
  const globalRounding = policy?.rounding_rule_minutes ?? 0;

  const allSchedules = db.prepare('SELECT * FROM work_schedules WHERE company_id = ?').all(params.companyId) as any[];
  const scheduleMap = new Map<string, any>();
  for (const s of allSchedules) scheduleMap.set(s.id, s);

  let empSql = `
    SELECT e.*, d.name as department_name, b.name as branch_name,
      sa.schedule_id as assigned_schedule_id
    FROM employees e
    JOIN departments d ON d.id = e.department_id
    JOIN branches b ON b.id = e.branch_id
    LEFT JOIN schedule_assignments sa ON sa.employee_id = e.id
    WHERE e.company_id = ? AND e.employment_status != 'resigned'
  `;
  const sqlParams: any[] = [params.companyId];

  if (params.branchId && params.branchId !== 'all') {
    empSql += ' AND e.branch_id = ?';
    sqlParams.push(params.branchId);
  }
  if (params.departmentId && params.departmentId !== 'all') {
    empSql += ' AND e.department_id = ?';
    sqlParams.push(params.departmentId);
  }
  if (params.employeeId) {
    empSql += ' AND e.id = ?';
    sqlParams.push(params.employeeId);
  }
  if (params.search && params.search.trim()) {
    empSql += ' AND (LOWER(e.first_name || " " || e.last_name) LIKE ? OR LOWER(e.employee_number) LIKE ?)';
    const q = `%${params.search.trim().toLowerCase()}%`;
    sqlParams.push(q, q);
  }
  empSql += ' ORDER BY e.last_name ASC, e.first_name ASC';

  const employees = db.prepare(empSql).all(...sqlParams) as any[];
  const dates = getDateRange(params.startDate, params.endDate);
  const holidays = db
    .prepare('SELECT * FROM holidays WHERE company_id = ? AND holiday_date BETWEEN ? AND ?')
    .all(params.companyId, params.startDate, params.endDate) as any[];
  const holidayMap = new Map<string, any>();
  for (const h of holidays) holidayMap.set(h.holiday_date, h);

  const companyTz = getCompanyTimezone(params.companyId);
  const todayStr = getCompanyDateString(Date.now(), companyTz);

  return employees.map((emp) => {
    const assignedSched = emp.assigned_schedule_id ? scheduleMap.get(emp.assigned_schedule_id) : null;

    const records = db.prepare(`
      SELECT * FROM attendance_records
      WHERE employee_id = ? AND work_date BETWEEN ? AND ? AND verification_status != 'rejected'
      ORDER BY server_timestamp ASC
    `).all(emp.id, params.startDate, params.endDate) as any[];

    const leaves = db.prepare(`
      SELECT * FROM leave_requests
      WHERE employee_id = ? AND status = 'approved' AND date_to >= ? AND date_from <= ?
    `).all(emp.id, params.startDate, params.endDate) as any[];

    const ots = db.prepare(`
      SELECT * FROM overtime_requests
      WHERE employee_id = ? AND status = 'approved' AND work_date BETWEEN ? AND ?
    `).all(emp.id, params.startDate, params.endDate) as any[];

    const flags = db.prepare(`
      SELECT af.attendance_id FROM attendance_flags af
      JOIN attendance_records ar ON ar.id = af.attendance_id
      WHERE af.employee_id = ? AND af.status = 'open' AND ar.work_date BETWEEN ? AND ?
    `).all(emp.id, params.startDate, params.endDate) as any[];

    const flagSet = new Set(flags.map((f) => f.attendance_id));

    let totalRegHours = 0;
    let totalLateMins = 0;
    let totalUtMins = 0;
    let totalOtHours = 0;
    let totalNdHours = 0;
    let absencesCount = 0;
    let holidaysCount = 0;
    let leaveDaysCount = 0;

    const days: DtrDayRow[] = dates.map((dateStr) => {
      const dObj = new Date(`${dateStr}T00:00:00Z`);
      const dow = dObj.getUTCDay();
      const dayNames = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
      const eff = resolveEffectiveScheduleForDate(assignedSched, allSchedules, dateStr, globalGrace, globalRounding);

      const isRestDay = eff.isRestDay;
      const holiday = holidayMap.get(dateStr);
      if (holiday) holidaysCount++;

      const onLeave = leaves.some((l) => dateStr >= l.date_from && dateStr <= l.date_to);
      if (onLeave && !isRestDay && !holiday) leaveDaysCount++;

      const dayRecs = records.filter((r) => r.work_date === dateStr);
      const inRec = dayRecs.find((r) => r.punch_type === 'time_in');
      const breakStartRec = dayRecs.find((r) => r.punch_type === 'break_start');
      const breakEndRec = dayRecs.find((r) => r.punch_type === 'break_end');
      const outRec = [...dayRecs].reverse().find((r) => r.punch_type === 'time_out');

      const flagsCount = dayRecs.filter((r) => flagSet.has(r.id)).length;
      const otReq = ots.find((o) => o.work_date === dateStr);
      const approvedOtMins = otReq ? otReq.minutes_requested : 0;

      const schedAmInMin = parseHHMM(eff.amIn);
      const schedAmOutMin = eff.amOut ? parseHHMM(eff.amOut) : null;
      const schedPmInMin = eff.pmIn ? parseHHMM(eff.pmIn) : null;
      const schedPmOutMin = parseHHMM(eff.pmOut);

      let amLateMinutes = 0;
      let pmLateMinutes = 0;
      let utMins = 0;
      let regHours = 0;
      let otMins = 0;
      let ndMins = 0;
      let isAbsent = false;
      const missingEntries: string[] = [];

      if (inRec) {
        const inMin = applyRounding(toLocalMinutes(inRec.server_timestamp, companyTz), eff.roundingMinutes);
        if (eff.shiftType !== 'flexi' && !isRestDay && !holiday) {
          if (inMin > schedAmInMin + eff.graceMinutes) {
            amLateMinutes = inMin - schedAmInMin;
          }
        }

        if (breakEndRec && schedPmInMin !== null && eff.shiftType !== 'flexi' && !isRestDay && !holiday) {
          let pmInMin = applyRounding(toLocalMinutes(breakEndRec.server_timestamp, companyTz), eff.roundingMinutes);
          if (eff.shiftType === 'night' && pmInMin < inMin) pmInMin += 1440;
          let effPmSchedIn = schedPmInMin;
          if (eff.shiftType === 'night' && effPmSchedIn < schedAmInMin) effPmSchedIn += 1440;
          if (pmInMin > effPmSchedIn + eff.graceMinutes) {
            pmLateMinutes = pmInMin - effPmSchedIn;
          }
        }

        const expectedMins = eff.expectedDailyMinutes;

        if (outRec) {
          let outMin = applyRounding(toLocalMinutes(outRec.server_timestamp, companyTz), eff.roundingMinutes);
          if (eff.shiftType === 'night' && outMin < inMin) {
            outMin += 1440;
          }

          let netWorked = 0;
          if (breakStartRec && breakEndRec) {
            let amOutMin = applyRounding(toLocalMinutes(breakStartRec.server_timestamp, companyTz), eff.roundingMinutes);
            let pmInMin = applyRounding(toLocalMinutes(breakEndRec.server_timestamp, companyTz), eff.roundingMinutes);
            if (eff.shiftType === 'night' && amOutMin < inMin) amOutMin += 1440;
            if (eff.shiftType === 'night' && pmInMin < inMin) pmInMin += 1440;
            netWorked = Math.max(0, amOutMin - inMin) + Math.max(0, outMin - pmInMin);
          } else {
            const rawWorked = Math.max(0, outMin - inMin);
            const lunchBreakDuration =
              schedAmOutMin !== null && schedPmInMin !== null && schedPmInMin > schedAmOutMin
                ? schedPmInMin - schedAmOutMin
                : eff.breakMinutes;
            netWorked = Math.max(0, rawWorked - (rawWorked > 300 ? lunchBreakDuration : 0));
          }

          if (!isRestDay && !holiday && eff.shiftType !== 'flexi') {
            if (breakStartRec && schedAmOutMin !== null) {
              let amOutMin = applyRounding(toLocalMinutes(breakStartRec.server_timestamp, companyTz), eff.roundingMinutes);
              let effSchedAmOut = schedAmOutMin;
              if (eff.shiftType === 'night' && amOutMin < inMin) amOutMin += 1440;
              if (eff.shiftType === 'night' && effSchedAmOut < schedAmInMin) effSchedAmOut += 1440;
              if (amOutMin < effSchedAmOut) {
                utMins += effSchedAmOut - amOutMin;
              }
            }
            let effSchedEnd = schedPmOutMin;
            if (eff.shiftType === 'night' && effSchedEnd < schedAmInMin) effSchedEnd += 1440;
            if (outMin < effSchedEnd) {
              utMins += effSchedEnd - outMin;
            }
          } else if (eff.shiftType === 'flexi' && netWorked < expectedMins) {
            utMins = expectedMins - netWorked;
          }

          if (breakStartRec && !breakEndRec && dateStr < todayStr) {
            missingEntries.push('PM Arrival');
          } else if (!breakStartRec && breakEndRec && dateStr < todayStr) {
            missingEntries.push('AM Departure');
          }

          regHours = Number((Math.min(netWorked, expectedMins) / 60).toFixed(2));
          if (netWorked > expectedMins) {
            otMins = netWorked - expectedMins;
          }
          ndMins = computeNightDiffMinutes(inMin, outMin, parseHHMM(eff.nightDiffStart), parseHHMM(eff.nightDiffEnd));
        } else {
          // No final Time Out yet
          if (breakStartRec && !breakEndRec) {
            if (dateStr < todayStr) missingEntries.push('PM Arrival', 'PM Departure');
          } else if (dateStr < todayStr) {
            missingEntries.push('PM Departure');
          }
          if (breakStartRec && dateStr < todayStr) {
            let amOutMin = applyRounding(toLocalMinutes(breakStartRec.server_timestamp, companyTz), eff.roundingMinutes);
            if (eff.shiftType === 'night' && amOutMin < inMin) amOutMin += 1440;
            regHours = Number((Math.max(0, amOutMin - inMin) / 60).toFixed(2));
          } else {
            regHours = 0;
          }
        }
      } else if (breakEndRec && schedPmInMin !== null && eff.shiftType !== 'flexi' && !isRestDay && !holiday) {
        // Employee skipped AM Time In & AM Out, started directly at PM Time In
        const pmInMin = applyRounding(toLocalMinutes(breakEndRec.server_timestamp, companyTz), eff.roundingMinutes);
        if (pmInMin > schedPmInMin + eff.graceMinutes) {
          pmLateMinutes = pmInMin - schedPmInMin;
        }
        if (outRec) {
          const outMin = applyRounding(toLocalMinutes(outRec.server_timestamp, companyTz), eff.roundingMinutes);
          const netWorked = Math.max(0, outMin - pmInMin);
          regHours = Number((Math.min(netWorked, eff.expectedDailyMinutes) / 60).toFixed(2));
          if (outMin < schedPmOutMin) utMins += schedPmOutMin - outMin;
        }
      } else if (!isRestDay && !holiday && !onLeave && dateStr < todayStr) {
        isAbsent = true;
        absencesCount++;
      }

      const lateMins = amLateMinutes + pmLateMinutes;
      totalRegHours += regHours;
      totalLateMins += lateMins;
      totalUtMins += utMins;
      totalOtHours += Number((approvedOtMins / 60).toFixed(2));
      totalNdHours += Number((ndMins / 60).toFixed(2));

      let statusLabel = 'Present';
      if (holiday) statusLabel = 'Holiday';
      else if (isRestDay && !inRec) statusLabel = 'Rest day';
      else if (onLeave) statusLabel = 'On leave';
      else if (isAbsent) statusLabel = 'Absent';
      else if (inRec && !outRec) {
        if (dateStr === todayStr) {
          statusLabel = breakStartRec && !breakEndRec ? 'Lunch / Break' : 'In progress';
        } else {
          statusLabel = 'Missing log';
        }
      } else if (missingEntries.length > 0 && dateStr < todayStr) {
        statusLabel = 'Missing log';
      } else if (!inRec && dateStr >= todayStr) {
        statusLabel = 'Scheduled';
      }

      return {
        date: dateStr,
        dayOfWeek: dayNames[dow],
        dayNumber: dObj.getUTCDate(),
        isRestDay,
        appliedScheduleName: eff.scheduleName,
        holidayName: holiday?.name || null,
        holidayType: holiday?.holiday_type || null,
        amArrival: formatTime24(inRec?.server_timestamp ?? null, companyTz),
        amArrivalOriginal: formatTime24(inRec?.original_timestamp ?? null, companyTz),
        amDeparture: formatTime24(breakStartRec?.server_timestamp ?? null, companyTz),
        pmArrival: formatTime24(breakEndRec?.server_timestamp ?? null, companyTz),
        pmDeparture: formatTime24(outRec?.server_timestamp ?? null, companyTz),
        pmDepartureOriginal: formatTime24(outRec?.original_timestamp ?? null, companyTz),
        amLateMinutes,
        pmLateMinutes,
        amInLate: amLateMinutes > 0,
        pmInLate: pmLateMinutes > 0,
        missingEntries,
        regularHours: regHours,
        lateMinutes: lateMins,
        undertimeMinutes: utMins,
        overtimeMinutes: otMins,
        approvedOvertimeMinutes: approvedOtMins,
        nightDiffMinutes: ndMins,
        isAbsent,
        onLeave,
        statusLabel,
        flagsCount,
      };
    });

    const primarySchedName = assignedSched?.name || resolveEffectiveScheduleForDate(null, allSchedules, dates[0] || todayStr).scheduleName;

    return {
      employeeId: emp.id,
      employeeNumber: emp.employee_number,
      fullName: `${emp.last_name}, ${emp.first_name}`,
      departmentName: emp.department_name,
      branchName: emp.branch_name,
      scheduleName: primarySchedName,
      regularHours: Number(totalRegHours.toFixed(2)),
      lateMinutes: totalLateMins,
      undertimeMinutes: totalUtMins,
      overtimeHours: Number(totalOtHours.toFixed(2)),
      nightDiffHours: Number(totalNdHours.toFixed(2)),
      absencesCount,
      holidaysCount,
      leaveDaysCount,
      days,
    };
  });
}
