import type { ShiftType } from '../types/dtr.ts';

export interface EffectiveScheduleForDate {
  scheduleId: string | null;
  scheduleName: string;
  shiftType: ShiftType;
  amIn: string;
  amOut: string | null;
  pmIn: string | null;
  pmOut: string;
  breakMinutes: number;
  graceMinutes: number;
  roundingMinutes: number;
  expectedDailyMinutes: number;
  workingDays: number[];
  isWorkingDay: boolean;
  isRestDay: boolean;
  usedFridayNormalFallback: boolean;
  nightDiffStart: string;
  nightDiffEnd: string;
}

export function parseHHMM(hhmm: string | null | undefined): number {
  if (!hhmm) return 0;
  const [h, m] = String(hhmm).split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

export function parseDayArray(raw: unknown, fallback: number[]): number[] {
  if (Array.isArray(raw)) {
    return raw.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
      }
    } catch {
      return fallback;
    }
  }
  return fallback;
}

export function computeExpectedDailyMinutes(sched: any): number {
  const amIn = sched?.am_in || sched?.start_time || '08:00';
  const amOut = sched?.am_out ?? null;
  const pmIn = sched?.pm_in ?? null;
  const pmOut = sched?.pm_out || sched?.end_time || '17:00';

  if (sched?.shift_type !== 'night' && amIn && amOut && pmIn && pmOut) {
    const amSpan = Math.max(0, parseHHMM(amOut) - parseHHMM(amIn));
    const pmSpan = Math.max(0, parseHHMM(pmOut) - parseHHMM(pmIn));
    if (amSpan + pmSpan > 0) return amSpan + pmSpan;
  }

  return Math.round((Number(sched?.core_hours_required) || 8) * 60);
}

export function findNormalSchedule(allSchedules: any[]): any | null {
  if (!allSchedules || allSchedules.length === 0) return null;
  return (
    allSchedules.find((s) => !s.is_compressed && s.shift_type === 'fixed' && /normal|day/i.test(String(s.name || ''))) ||
    allSchedules.find((s) => !s.is_compressed && s.shift_type === 'fixed') ||
    allSchedules.find((s) => !s.is_compressed) ||
    allSchedules[0]
  );
}

export function resolveEffectiveScheduleForDate(
  assignedSchedule: any | null | undefined,
  allCompanySchedules: any[],
  dateStr: string,
  globalGraceMinutes = 15,
  globalRoundingMinutes = 0
): EffectiveScheduleForDate {
  const baseSched = assignedSchedule || findNormalSchedule(allCompanySchedules);
  const dObj = new Date(`${dateStr}T00:00:00Z`);
  const dow = dObj.getUTCDay(); // 0=Sun, 1=Mon ... 5=Fri, 6=Sat

  let effective = baseSched;
  let usedFridayNormalFallback = false;

  if (baseSched && Boolean(baseSched.is_compressed) && Boolean(baseSched.friday_follows_normal) && dow === 5) {
    const fridayTarget =
      (baseSched.friday_schedule_id
        ? allCompanySchedules.find((s) => s.id === baseSched.friday_schedule_id)
        : null) || findNormalSchedule(allCompanySchedules);
    if (fridayTarget) {
      effective = fridayTarget;
      usedFridayNormalFallback = true;
    }
  }

  if (!effective) {
    const defaultWorking = [1, 2, 3, 4, 5];
    const isWorkingDay = defaultWorking.includes(dow);
    return {
      scheduleId: null,
      scheduleName: 'Normal Schedule (8:00 AM - 5:00 PM)',
      shiftType: 'fixed',
      amIn: '08:00',
      amOut: '12:00',
      pmIn: '13:00',
      pmOut: '17:00',
      breakMinutes: 60,
      graceMinutes: globalGraceMinutes,
      roundingMinutes: globalRoundingMinutes,
      expectedDailyMinutes: 480,
      workingDays: defaultWorking,
      isWorkingDay,
      isRestDay: !isWorkingDay,
      usedFridayNormalFallback: false,
      nightDiffStart: '22:00',
      nightDiffEnd: '06:00',
    };
  }

  const restDaysFallback = parseDayArray(effective.rest_days, [0, 6]);
  const derivedWorking = [0, 1, 2, 3, 4, 5, 6].filter((d) => !restDaysFallback.includes(d));
  const workingDays = parseDayArray(effective.working_days, derivedWorking);

  const isWorkingDay = workingDays.includes(dow);
  const amIn = effective.am_in || effective.start_time || '08:00';
  const amOut = effective.am_out ?? (effective.shift_type === 'split' ? effective.end_time : null);
  const pmIn = effective.pm_in ?? (effective.shift_type === 'split' ? effective.split_start_time : null);
  const pmOut = effective.pm_out || (effective.shift_type === 'split' ? effective.split_end_time || effective.end_time : effective.end_time) || '17:00';

  return {
    scheduleId: effective.id || null,
    scheduleName: usedFridayNormalFallback
      ? `${effective.name} (Friday Normal)`
      : effective.name || 'Standard Schedule',
    shiftType: (effective.shift_type || 'fixed') as ShiftType,
    amIn,
    amOut: amOut || null,
    pmIn: pmIn || null,
    pmOut,
    breakMinutes: effective.break_minutes ?? 60,
    graceMinutes: effective.grace_period_minutes ?? globalGraceMinutes,
    roundingMinutes: effective.rounding_rule_minutes ?? globalRoundingMinutes,
    expectedDailyMinutes: computeExpectedDailyMinutes(effective),
    workingDays,
    isWorkingDay,
    isRestDay: !isWorkingDay,
    usedFridayNormalFallback,
    nightDiffStart: effective.night_diff_start || '22:00',
    nightDiffEnd: effective.night_diff_end || '06:00',
  };
}
