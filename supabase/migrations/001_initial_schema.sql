-- CAPT.DTR — Complete Supabase PostgreSQL Schema & Row Level Security (RLS) Migration
-- Run in Supabase SQL Editor or via `supabase db push`.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. PROFILES (Linked to auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'employee' CHECK (role IN ('employee', 'manager', 'hr_admin', 'super_admin')),
  avatar_url TEXT,
  assigned_branch_ids UUID[] NOT NULL DEFAULT '{}',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. BRANCHES
CREATE TABLE IF NOT EXISTS public.branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  geofence_radius_meters INTEGER NOT NULL DEFAULT 150 CHECK (geofence_radius_meters > 0),
  timezone TEXT NOT NULL DEFAULT 'Asia/Manila',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. DEPARTMENTS
CREATE TABLE IF NOT EXISTS public.departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL,
  manager_employee_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. WORK SCHEDULES (Supports fixed, flexi, split, night shifts + configurable grace & rounding)
CREATE TABLE IF NOT EXISTS public.work_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  shift_type TEXT NOT NULL CHECK (shift_type IN ('fixed', 'flexi', 'split', 'night')),
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  split_start_time TIME,
  split_end_time TIME,
  break_minutes INTEGER NOT NULL DEFAULT 60,
  grace_period_minutes INTEGER NOT NULL DEFAULT 15,
  rounding_rule_minutes INTEGER NOT NULL DEFAULT 0,
  core_hours_required NUMERIC(4,2) NOT NULL DEFAULT 8.00,
  rest_days INTEGER[] NOT NULL DEFAULT '{0,6}', -- 0=Sun, 6=Sat
  night_diff_start TIME NOT NULL DEFAULT '22:00',
  night_diff_end TIME NOT NULL DEFAULT '06:00',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. EMPLOYEES
CREATE TABLE IF NOT EXISTS public.employees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID UNIQUE REFERENCES public.profiles(id) ON DELETE SET NULL,
  employee_number TEXT NOT NULL UNIQUE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  position_title TEXT NOT NULL,
  department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  pin_hash TEXT NOT NULL,
  profile_photo_url TEXT,
  leave_balance_days NUMERIC(5,2) NOT NULL DEFAULT 15.00,
  allow_field_exception BOOLEAN NOT NULL DEFAULT FALSE,
  employment_status TEXT NOT NULL DEFAULT 'active' CHECK (employment_status IN ('active', 'on_leave', 'suspended', 'resigned')),
  hired_at DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. SCHEDULE ASSIGNMENTS
CREATE TABLE IF NOT EXISTS public.schedule_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  schedule_id UUID NOT NULL REFERENCES public.work_schedules(id) ON DELETE RESTRICT,
  effective_from DATE NOT NULL,
  effective_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. KIOSKS
CREATE TABLE IF NOT EXISTS public.kiosks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  location_label TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. REGISTERED DEVICES
CREATE TABLE IF NOT EXISTS public.registered_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  device_fingerprint TEXT NOT NULL,
  device_label TEXT NOT NULL,
  platform TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'revoked')),
  approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(employee_id, device_fingerprint)
);

-- 9. ATTENDANCE RECORDS
CREATE TABLE IF NOT EXISTS public.attendance_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  kiosk_id UUID REFERENCES public.kiosks(id) ON DELETE SET NULL,
  work_date DATE NOT NULL,
  punch_type TEXT NOT NULL CHECK (punch_type IN ('time_in', 'time_out', 'break_start', 'break_end')),
  punch_method TEXT NOT NULL CHECK (punch_method IN ('kiosk_qr', 'kiosk_pin', 'offline_pin_sync', 'hr_correction')),
  server_timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  original_timestamp TIMESTAMPTZ,
  is_corrected BOOLEAN NOT NULL DEFAULT FALSE,
  verification_status TEXT NOT NULL DEFAULT 'verified' CHECK (verification_status IN ('verified', 'flagged', 'rejected')),
  late_minutes INTEGER NOT NULL DEFAULT 0,
  undertime_minutes INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. ATTENDANCE EVIDENCE
CREATE TABLE IF NOT EXISTS public.attendance_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id UUID NOT NULL UNIQUE REFERENCES public.attendance_records(id) ON DELETE CASCADE,
  device_id UUID REFERENCES public.registered_devices(id) ON DELETE SET NULL,
  qr_nonce TEXT,
  pose_prompt TEXT NOT NULL,
  frame_neutral_url TEXT,
  frame_pose_url TEXT,
  liveness_motion_score NUMERIC(4,2) NOT NULL DEFAULT 0,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  geofence_distance_meters INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. ATTENDANCE FLAGS
CREATE TABLE IF NOT EXISTS public.attendance_flags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id UUID NOT NULL REFERENCES public.attendance_records(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  flag_type TEXT NOT NULL CHECK (flag_type IN ('low_liveness_motion', 'outside_geofence', 'impossible_jump', 'unregistered_device', 'offline_sync_review')),
  severity TEXT NOT NULL DEFAULT 'high' CHECK (severity IN ('low', 'medium', 'high')),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'verified', 'rejected')),
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. LEAVE REQUESTS
CREATE TABLE IF NOT EXISTS public.leave_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  leave_type TEXT NOT NULL CHECK (leave_type IN ('vacation', 'sick', 'emergency', 'maternity_paternity', 'unpaid')),
  date_from DATE NOT NULL,
  date_to DATE NOT NULL,
  day_portion TEXT NOT NULL DEFAULT 'whole' CHECK (day_portion IN ('whole', 'half_am', 'half_pm')),
  working_days_count NUMERIC(4,1) NOT NULL DEFAULT 1.0,
  reason TEXT NOT NULL,
  attachment_url TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'info_requested', 'approved', 'rejected', 'cancelled')),
  reviewer_notes TEXT,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. OVERTIME REQUESTS
CREATE TABLE IF NOT EXISTS public.overtime_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  work_date DATE NOT NULL,
  minutes_requested INTEGER NOT NULL CHECK (minutes_requested > 0),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'info_requested', 'approved', 'rejected', 'cancelled')),
  reviewer_notes TEXT,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. CORRECTION REQUESTS
CREATE TABLE IF NOT EXISTS public.correction_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  work_date DATE NOT NULL,
  punch_type TEXT NOT NULL CHECK (punch_type IN ('time_in', 'time_out')),
  requested_timestamp TIMESTAMPTZ NOT NULL,
  is_next_day_night_shift BOOLEAN NOT NULL DEFAULT FALSE,
  target_attendance_id UUID REFERENCES public.attendance_records(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'info_requested', 'approved', 'rejected', 'cancelled')),
  reviewer_notes TEXT,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 15. HOLIDAYS
CREATE TABLE IF NOT EXISTS public.holidays (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  holiday_date DATE NOT NULL UNIQUE,
  name TEXT NOT NULL,
  holiday_type TEXT NOT NULL CHECK (holiday_type IN ('regular', 'special_non_working')),
  pay_multiplier NUMERIC(4,2) NOT NULL DEFAULT 2.00,
  branch_id UUID REFERENCES public.branches(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 16. PAYROLL PERIODS
CREATE TABLE IF NOT EXISTS public.payroll_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  label TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'locked', 'exported')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 17. AUDIT LOGS (Immutable)
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_state JSONB,
  after_state JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 18. NOTIFICATIONS
CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('attendance', 'request', 'device', 'security')),
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- INDEXES
CREATE INDEX IF NOT EXISTS idx_attendance_emp_date ON public.attendance_records(employee_id, work_date);
CREATE INDEX IF NOT EXISTS idx_attendance_branch_time ON public.attendance_records(branch_id, server_timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_flags_status ON public.attendance_flags(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leave_emp ON public.leave_requests(employee_id, status);
CREATE INDEX IF NOT EXISTS idx_ot_emp ON public.overtime_requests(employee_id, status);
CREATE INDEX IF NOT EXISTS idx_corr_emp ON public.correction_requests(employee_id, status);
CREATE INDEX IF NOT EXISTS idx_audit_created ON public.audit_logs(created_at DESC);

-- ENABLE RLS
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schedule_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kiosks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.registered_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.overtime_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.correction_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.holidays ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- HELPER FUNCTIONS FOR RLS
CREATE OR REPLACE FUNCTION public.is_hr_or_admin()
RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role IN ('hr_admin', 'super_admin', 'manager') AND is_active = TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.current_employee_id()
RETURNS UUID LANGUAGE SQL STABLE SECURITY DEFINER AS $$
  SELECT id FROM public.employees WHERE profile_id = auth.uid() LIMIT 1;
$$;

-- RLS POLICIES
CREATE POLICY "Users read own profile or HR reads all" ON public.profiles
  FOR SELECT USING (id = auth.uid() OR public.is_hr_or_admin());

CREATE POLICY "Employees read org reference data" ON public.branches
  FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "HR manages branches" ON public.branches
  FOR ALL USING (public.is_hr_or_admin());

CREATE POLICY "Employees read departments" ON public.departments
  FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "HR manages departments" ON public.departments
  FOR ALL USING (public.is_hr_or_admin());

CREATE POLICY "Employees read schedules" ON public.work_schedules
  FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "HR manages schedules" ON public.work_schedules
  FOR ALL USING (public.is_hr_or_admin());

CREATE POLICY "Employee reads self or HR reads branch" ON public.employees
  FOR SELECT USING (profile_id = auth.uid() OR public.is_hr_or_admin());
CREATE POLICY "HR manages employees" ON public.employees
  FOR ALL USING (public.is_hr_or_admin());

CREATE POLICY "Employee reads own attendance or HR reads all" ON public.attendance_records
  FOR SELECT USING (employee_id = public.current_employee_id() OR public.is_hr_or_admin());
CREATE POLICY "Employee inserts own attendance" ON public.attendance_records
  FOR INSERT WITH CHECK (employee_id = public.current_employee_id() OR public.is_hr_or_admin());

CREATE POLICY "Employee reads own devices or HR manages" ON public.registered_devices
  FOR SELECT USING (employee_id = public.current_employee_id() OR public.is_hr_or_admin());
CREATE POLICY "Employee registers own pending device" ON public.registered_devices
  FOR INSERT WITH CHECK (employee_id = public.current_employee_id() AND status = 'pending');
CREATE POLICY "HR approves or revokes devices" ON public.registered_devices
  FOR UPDATE USING (public.is_hr_or_admin());

CREATE POLICY "Employee manages own leave requests" ON public.leave_requests
  FOR SELECT USING (employee_id = public.current_employee_id() OR public.is_hr_or_admin());
CREATE POLICY "Employee creates leave requests" ON public.leave_requests
  FOR INSERT WITH CHECK (employee_id = public.current_employee_id());
CREATE POLICY "HR reviews leave requests" ON public.leave_requests
  FOR UPDATE USING (public.is_hr_or_admin());

CREATE POLICY "Employee manages own OT requests" ON public.overtime_requests
  FOR SELECT USING (employee_id = public.current_employee_id() OR public.is_hr_or_admin());
CREATE POLICY "Employee creates OT requests" ON public.overtime_requests
  FOR INSERT WITH CHECK (employee_id = public.current_employee_id());
CREATE POLICY "HR reviews OT requests" ON public.overtime_requests
  FOR UPDATE USING (public.is_hr_or_admin());

CREATE POLICY "Employee manages own correction requests" ON public.correction_requests
  FOR SELECT USING (employee_id = public.current_employee_id() OR public.is_hr_or_admin());
CREATE POLICY "Employee creates correction requests" ON public.correction_requests
  FOR INSERT WITH CHECK (employee_id = public.current_employee_id());
CREATE POLICY "HR reviews correction requests" ON public.correction_requests
  FOR UPDATE USING (public.is_hr_or_admin());

CREATE POLICY "HR reads flags" ON public.attendance_flags
  FOR ALL USING (public.is_hr_or_admin());

CREATE POLICY "HR reads audit logs" ON public.audit_logs
  FOR SELECT USING (public.is_hr_or_admin());

CREATE POLICY "Employee reads own notifications" ON public.notifications
  FOR SELECT USING (employee_id = public.current_employee_id());
CREATE POLICY "Employee updates own notifications" ON public.notifications
  FOR UPDATE USING (employee_id = public.current_employee_id());

-- Enable Realtime on live tables
ALTER PUBLICATION supabase_realtime ADD TABLE public.attendance_records;
ALTER PUBLICATION supabase_realtime ADD TABLE public.attendance_flags;
ALTER PUBLICATION supabase_realtime ADD TABLE public.registered_devices;
ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
