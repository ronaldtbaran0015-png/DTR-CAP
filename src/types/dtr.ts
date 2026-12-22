export type UserRole = 'employee' | 'manager' | 'hr_admin' | 'super_admin';

export type ShiftType = 'fixed' | 'flexi' | 'split' | 'night';

export type PunchType = 'time_in' | 'time_out' | 'break_start' | 'break_end';
export type PunchMethod = 'kiosk_qr' | 'kiosk_pin' | 'offline_pin_sync' | 'hr_correction';
export type VerificationStatus = 'verified' | 'flagged' | 'rejected';

export type RequestStatus = 'pending' | 'info_requested' | 'approved' | 'rejected' | 'cancelled';

export interface AuthUser {
  id: string;
  companyId: string;
  companyCode: string;
  companyName: string;
  email: string;
  fullName: string;
  role: UserRole;
  employeeId: string | null;
  employeeNumber: string | null;
  branchId: string | null;
  branchName?: string | null;
  departmentId: string | null;
  avatarUrl: string | null;
}

export interface UserAccount {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  branch_id: string | null;
  branch_name: string | null;
  is_active: number | boolean;
  created_at: string;
  employee_id: string | null;
  employee_number: string | null;
  position_title: string | null;
  department_id: string | null;
  department_name: string | null;
  schedule_id: string | null;
  schedule_name: string | null;
  employment_status: string | null;
  allow_field_exception: number | boolean | null;
}

export interface Branch {
  id: string;
  code: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  geofence_radius_meters: number;
  timezone: string;
  is_active: number | boolean;
}

export interface Department {
  id: string;
  code: string;
  name: string;
  branch_id: string | null;
  branch_name?: string;
}

export interface WorkSchedule {
  id: string;
  name: string;
  shift_type: ShiftType;
  start_time: string;
  end_time: string;
  am_in?: string;
  am_out?: string | null;
  pm_in?: string | null;
  pm_out?: string;
  split_start_time: string | null;
  split_end_time: string | null;
  break_minutes: number;
  grace_period_minutes: number;
  rounding_rule_minutes: number;
  core_hours_required: number;
  working_days?: string | number[];
  rest_days: string | number[];
  is_compressed?: number | boolean;
  friday_follows_normal?: number | boolean;
  friday_schedule_id?: string | null;
  night_diff_start: string;
  night_diff_end: string;
}

export interface Employee {
  id: string;
  profile_id: string | null;
  employee_number: string;
  first_name: string;
  last_name: string;
  email: string;
  position_title: string;
  role?: UserRole;
  department_id: string;
  department_name?: string;
  branch_id: string;
  branch_name?: string;
  schedule_id?: string;
  schedule_name?: string;
  profile_photo_url: string | null;
  face_enrolled?: number | boolean;
  face_enrolled_at?: string | null;
  face_photo_url?: string | null;
  leave_balance_days: number;
  allow_field_exception: number | boolean;
  employment_status: 'active' | 'on_leave' | 'suspended' | 'resigned';
  hired_at: string;
}

export interface Kiosk {
  id: string;
  code: string;
  name: string;
  branch_id: string;
  branch_name?: string;
  location_label: string;
  is_active: number | boolean;
  last_heartbeat_at: string;
}

export interface RegisteredDevice {
  id: string;
  employee_id: string;
  employee_name?: string;
  employee_number?: string;
  device_fingerprint: string;
  device_label: string;
  platform: string;
  status: 'pending' | 'approved' | 'revoked';
  approved_by?: string | null;
  approved_at: string | null;
  last_seen_at: string;
  created_at: string;
}

export interface AttendanceRecord {
  id: string;
  employee_id: string;
  employee_name?: string;
  employee_number?: string;
  department_name?: string;
  branch_id: string;
  branch_name?: string;
  kiosk_id: string | null;
  kiosk_name?: string | null;
  work_date: string;
  punch_type: PunchType;
  punch_method: PunchMethod;
  server_timestamp: string;
  original_timestamp: string | null;
  is_corrected: number | boolean;
  verification_status: VerificationStatus;
  late_minutes: number;
  undertime_minutes: number;
  device_label?: string | null;
}

export interface AttendanceFlag {
  id: string;
  attendance_id: string;
  employee_id: string;
  employee_name: string;
  employee_number: string;
  position_title: string;
  branch_name: string;
  profile_photo_url: string | null;
  punch_type: PunchType;
  server_timestamp: string;
  flag_type: string;
  severity: 'low' | 'medium' | 'high';
  reason: string;
  status: 'open' | 'verified' | 'rejected';
  pose_prompt: string;
  frame_neutral_url: string | null;
  frame_pose_url: string | null;
  liveness_motion_score: number;
  geofence_distance_meters: number | null;
  face_match_status?: 'matched' | 'mismatch' | 'no_face' | 'not_enrolled' | null;
  face_match_score?: number | null;
  face_distance?: number | null;
  face_photo_url?: string | null;
  late_minutes?: number;
  device_label: string | null;
  review_notes: string | null;
  reviewed_at: string | null;
}

export interface LeaveRequest {
  id: string;
  employee_id: string;
  employee_name?: string;
  employee_number?: string;
  branch_name?: string;
  leave_type: 'vacation' | 'sick' | 'emergency' | 'maternity_paternity' | 'unpaid';
  date_from: string;
  date_to: string;
  day_portion: 'whole' | 'half_am' | 'half_pm';
  working_days_count: number;
  reason: string;
  status: RequestStatus;
  reviewer_notes: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface OvertimeRequest {
  id: string;
  employee_id: string;
  employee_name?: string;
  employee_number?: string;
  branch_name?: string;
  work_date: string;
  minutes_requested: number;
  reason: string;
  status: RequestStatus;
  reviewer_notes: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface CorrectionRequest {
  id: string;
  employee_id: string;
  employee_name?: string;
  employee_number?: string;
  branch_name?: string;
  work_date: string;
  punch_type: 'time_in' | 'time_out';
  requested_timestamp: string;
  is_next_day_night_shift: number | boolean;
  target_attendance_id: string | null;
  original_timestamp?: string | null;
  reason: string;
  status: RequestStatus;
  reviewer_notes: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface Holiday {
  id: string;
  holiday_date: string;
  name: string;
  holiday_type: 'regular' | 'special_non_working';
  pay_multiplier: number;
  branch_id: string | null;
}

export interface PayrollPeriod {
  id: string;
  label: string;
  start_date: string;
  end_date: string;
  status: 'open' | 'locked' | 'exported';
}

export interface PayrollPolicy {
  id: string;
  company_name: string;
  default_grace_minutes: number;
  rounding_rule_minutes: number;
  require_selfie_pose: number | boolean;
  require_registered_device: number | boolean;
  geofence_strict_mode: number | boolean;
  min_liveness_motion_score: number;
  night_diff_rate_percent: number;
  overtime_rate_percent: number;
  regular_holiday_multiplier: number;
  special_holiday_multiplier: number;
  auto_backup_interval_minutes: number;
  require_face_match?: number | boolean;
  face_match_threshold?: number;
}

export interface AuditLog {
  id: string;
  actor_name: string;
  action: string;
  entity_type: string;
  entity_id: string;
  before_state: string | null;
  after_state: string | null;
  created_at: string;
}

export interface NotificationItem {
  id: string;
  employee_id: string;
  title: string;
  message: string;
  category: 'attendance' | 'request' | 'device' | 'security';
  is_read: number | boolean;
  created_at: string;
}

export interface DtrDayRow {
  date: string;
  dayOfWeek: string;
  dayNumber: number;
  isRestDay: boolean;
  appliedScheduleName?: string;
  holidayName: string | null;
  holidayType: string | null;
  amArrival: string | null;
  amArrivalOriginal: string | null;
  amDeparture: string | null;
  pmArrival: string | null;
  pmDeparture: string | null;
  pmDepartureOriginal: string | null;
  amLateMinutes: number;
  pmLateMinutes: number;
  amInLate: boolean;
  pmInLate: boolean;
  missingEntries: string[];
  regularHours: number;
  lateMinutes: number;
  undertimeMinutes: number;
  overtimeMinutes: number;
  approvedOvertimeMinutes: number;
  nightDiffMinutes: number;
  isAbsent: boolean;
  onLeave: boolean;
  statusLabel: string;
  flagsCount: number;
}

export interface TimesheetSummaryRow {
  employeeId: string;
  employeeNumber: string;
  fullName: string;
  departmentName: string;
  branchName: string;
  scheduleName: string;
  regularHours: number;
  lateMinutes: number;
  undertimeMinutes: number;
  overtimeHours: number;
  nightDiffHours: number;
  absencesCount: number;
  holidaysCount: number;
  leaveDaysCount: number;
  days: DtrDayRow[];
}

export interface BackupRecord {
  id: string;
  filename: string;
  backupType: 'automatic' | 'manual';
  sizeBytes: number;
  recordCount: number;
  checksum: string;
  status: 'valid' | 'corrupted';
  createdBy: string;
  createdAt: string;
}
