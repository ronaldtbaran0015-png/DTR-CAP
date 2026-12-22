import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const DB_PATH = path.join(DATA_DIR, 'capt_dtr.db');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = DELETE;');
db.exec('PRAGMA foreign_keys = ON;');

export function hashPassword(password: string, existingSalt?: string): string {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, key] = storedHash.split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function hashPin(pin: string): string {
  return crypto.createHash('sha256').update(`capt_dtr_pin:${pin}`).digest('hex');
}

function generateAvatarSvgDataUrl(initials: string, bg: string, skin: string, hair: string, glasses = false): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
    <rect width="120" height="120" fill="${bg}"/>
    <circle cx="60" cy="112" r="42" fill="#1e293b"/>
    <rect x="50" y="72" width="20" height="20" rx="8" fill="${skin}"/>
    <circle cx="60" cy="54" r="24" fill="${skin}"/>
    <path d="M35 50 C35 28 85 28 85 50 C85 38 72 32 60 32 C48 32 35 38 35 50 Z" fill="${hair}"/>
    <circle cx="51" cy="54" r="2.6" fill="#0f172a"/>
    <circle cx="69" cy="54" r="2.6" fill="#0f172a"/>
    ${glasses ? '<rect x="42" y="48" width="16" height="11" rx="3" fill="none" stroke="#0f172a" stroke-width="2"/><rect x="62" y="48" width="16" height="11" rx="3" fill="none" stroke="#0f172a" stroke-width="2"/><line x1="58" y1="53" x2="62" y2="53" stroke="#0f172a" stroke-width="2"/>' : ''}
    <path d="M53 65 Q60 70 67 65" fill="none" stroke="#0f172a" stroke-width="2.2" stroke-linecap="round"/>
    <text x="108" y="112" text-anchor="end" font-family="sans-serif" font-size="10" fill="rgba(255,255,255,0.45)">${initials}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function initializeDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS companies (
      id TEXT PRIMARY KEY,
      company_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Asia/Manila',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('employee', 'manager', 'hr_admin', 'super_admin')),
      branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
      avatar_url TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      reset_token TEXT,
      reset_expires_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, email)
    );

    CREATE TABLE IF NOT EXISTS branches (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      address TEXT NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      geofence_radius_meters INTEGER NOT NULL DEFAULT 150,
      timezone TEXT NOT NULL DEFAULT 'Asia/Manila',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, code)
    );

    CREATE TABLE IF NOT EXISTS departments (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, code)
    );

    CREATE TABLE IF NOT EXISTS work_schedules (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      shift_type TEXT NOT NULL CHECK (shift_type IN ('fixed', 'flexi', 'split', 'night')),
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      am_in TEXT NOT NULL DEFAULT '08:00',
      am_out TEXT DEFAULT '12:00',
      pm_in TEXT DEFAULT '13:00',
      pm_out TEXT NOT NULL DEFAULT '17:00',
      split_start_time TEXT,
      split_end_time TEXT,
      break_minutes INTEGER NOT NULL DEFAULT 60,
      grace_period_minutes INTEGER NOT NULL DEFAULT 15,
      rounding_rule_minutes INTEGER NOT NULL DEFAULT 0,
      core_hours_required REAL NOT NULL DEFAULT 8.0,
      working_days TEXT NOT NULL DEFAULT '[1,2,3,4,5]',
      rest_days TEXT NOT NULL DEFAULT '[0,6]',
      is_compressed INTEGER NOT NULL DEFAULT 0,
      friday_follows_normal INTEGER NOT NULL DEFAULT 1,
      friday_schedule_id TEXT,
      night_diff_start TEXT NOT NULL DEFAULT '22:00',
      night_diff_end TEXT NOT NULL DEFAULT '06:00',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, name)
    );

    CREATE TABLE IF NOT EXISTS employees (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      profile_id TEXT UNIQUE REFERENCES profiles(id) ON DELETE SET NULL,
      employee_number TEXT NOT NULL,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      email TEXT NOT NULL,
      position_title TEXT NOT NULL,
      department_id TEXT NOT NULL REFERENCES departments(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      pin_hash TEXT NOT NULL,
      profile_photo_url TEXT,
      face_descriptor TEXT,
      face_photo_url TEXT,
      face_enrolled_at TEXT,
      leave_balance_days REAL NOT NULL DEFAULT 15.0,
      allow_field_exception INTEGER NOT NULL DEFAULT 0,
      employment_status TEXT NOT NULL DEFAULT 'active' CHECK (employment_status IN ('active', 'on_leave', 'suspended', 'resigned')),
      hired_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, employee_number),
      UNIQUE(company_id, email)
    );

    CREATE TABLE IF NOT EXISTS schedule_assignments (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      schedule_id TEXT NOT NULL REFERENCES work_schedules(id),
      effective_from TEXT NOT NULL,
      effective_to TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS kiosks (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      location_label TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      last_heartbeat_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, code)
    );

    CREATE TABLE IF NOT EXISTS qr_tokens (
      nonce TEXT PRIMARY KEY,
      kiosk_id TEXT NOT NULL REFERENCES kiosks(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      issued_at_ms INTEGER NOT NULL,
      expires_at_ms INTEGER NOT NULL,
      used_at_ms INTEGER,
      used_by_employee_id TEXT
    );

    CREATE TABLE IF NOT EXISTS registered_devices (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      device_fingerprint TEXT NOT NULL,
      device_label TEXT NOT NULL,
      platform TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'revoked')),
      approved_by TEXT,
      approved_at TEXT,
      last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(employee_id, device_fingerprint)
    );

    CREATE TABLE IF NOT EXISTS attendance_records (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id),
      kiosk_id TEXT REFERENCES kiosks(id) ON DELETE SET NULL,
      work_date TEXT NOT NULL,
      punch_type TEXT NOT NULL CHECK (punch_type IN ('time_in', 'time_out', 'break_start', 'break_end')),
      punch_method TEXT NOT NULL CHECK (punch_method IN ('kiosk_qr', 'kiosk_pin', 'offline_pin_sync', 'hr_correction')),
      server_timestamp TEXT NOT NULL,
      original_timestamp TEXT,
      is_corrected INTEGER NOT NULL DEFAULT 0,
      verification_status TEXT NOT NULL DEFAULT 'verified' CHECK (verification_status IN ('verified', 'flagged', 'rejected')),
      late_minutes INTEGER NOT NULL DEFAULT 0,
      undertime_minutes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS attendance_evidence (
      id TEXT PRIMARY KEY,
      attendance_id TEXT NOT NULL UNIQUE REFERENCES attendance_records(id) ON DELETE CASCADE,
      device_id TEXT REFERENCES registered_devices(id) ON DELETE SET NULL,
      qr_nonce TEXT,
      pose_prompt TEXT NOT NULL,
      frame_neutral_url TEXT,
      frame_pose_url TEXT,
      liveness_motion_score REAL NOT NULL DEFAULT 0,
      latitude REAL,
      longitude REAL,
      geofence_distance_meters INTEGER,
      face_match_status TEXT,
      face_match_score REAL,
      face_distance REAL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS attendance_flags (
      id TEXT PRIMARY KEY,
      attendance_id TEXT NOT NULL REFERENCES attendance_records(id) ON DELETE CASCADE,
      employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      flag_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'high',
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'verified', 'rejected')),
      reviewed_by TEXT,
      reviewed_at TEXT,
      review_notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS leave_requests (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      leave_type TEXT NOT NULL,
      date_from TEXT NOT NULL,
      date_to TEXT NOT NULL,
      day_portion TEXT NOT NULL DEFAULT 'whole',
      working_days_count REAL NOT NULL DEFAULT 1.0,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'info_requested', 'approved', 'rejected', 'cancelled')),
      reviewer_notes TEXT,
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS overtime_requests (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      work_date TEXT NOT NULL,
      minutes_requested INTEGER NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'info_requested', 'approved', 'rejected', 'cancelled')),
      reviewer_notes TEXT,
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS correction_requests (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      work_date TEXT NOT NULL,
      punch_type TEXT NOT NULL CHECK (punch_type IN ('time_in', 'time_out')),
      requested_timestamp TEXT NOT NULL,
      is_next_day_night_shift INTEGER NOT NULL DEFAULT 0,
      target_attendance_id TEXT REFERENCES attendance_records(id) ON DELETE SET NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'info_requested', 'approved', 'rejected', 'cancelled')),
      reviewer_notes TEXT,
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS holidays (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      holiday_date TEXT NOT NULL,
      name TEXT NOT NULL,
      holiday_type TEXT NOT NULL CHECK (holiday_type IN ('regular', 'special_non_working')),
      pay_multiplier REAL NOT NULL DEFAULT 2.0,
      branch_id TEXT REFERENCES branches(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, holiday_date)
    );

    CREATE TABLE IF NOT EXISTS payroll_periods (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'locked', 'exported')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payroll_policies (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      company_name TEXT NOT NULL,
      default_grace_minutes INTEGER NOT NULL DEFAULT 15,
      rounding_rule_minutes INTEGER NOT NULL DEFAULT 0,
      require_selfie_pose INTEGER NOT NULL DEFAULT 1,
      require_registered_device INTEGER NOT NULL DEFAULT 1,
      geofence_strict_mode INTEGER NOT NULL DEFAULT 1,
      min_liveness_motion_score REAL NOT NULL DEFAULT 1.5,
      night_diff_rate_percent REAL NOT NULL DEFAULT 10.0,
      overtime_rate_percent REAL NOT NULL DEFAULT 125.0,
      regular_holiday_multiplier REAL NOT NULL DEFAULT 2.0,
      special_holiday_multiplier REAL NOT NULL DEFAULT 1.3,
      auto_backup_interval_minutes INTEGER NOT NULL DEFAULT 30,
      require_face_match INTEGER NOT NULL DEFAULT 1,
      face_match_threshold REAL NOT NULL DEFAULT 0.55
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
      actor_profile_id TEXT,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      before_state TEXT,
      after_state TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      category TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS db_backups (
      id TEXT PRIMARY KEY,
      company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      backup_type TEXT NOT NULL CHECK (backup_type IN ('automatic', 'manual')),
      size_bytes INTEGER NOT NULL,
      record_count INTEGER NOT NULL,
      checksum TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'valid',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_att_emp_date ON attendance_records(employee_id, work_date);
    CREATE INDEX IF NOT EXISTS idx_att_server_ts ON attendance_records(server_timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_flags_open ON attendance_flags(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_logs(created_at DESC);
  `);

  migrateSingleTenantToMultiTenant();
  ensureWorkScheduleColumns();
  ensureFaceIdColumns();
  ensureEnvAdminSeed();
}

function ensureFaceIdColumns() {
  const migrations: Array<[string, string, string]> = [
    ['employees', 'face_descriptor', `ALTER TABLE employees ADD COLUMN face_descriptor TEXT;`],
    ['employees', 'face_photo_url', `ALTER TABLE employees ADD COLUMN face_photo_url TEXT;`],
    ['employees', 'face_enrolled_at', `ALTER TABLE employees ADD COLUMN face_enrolled_at TEXT;`],
    ['attendance_evidence', 'face_match_status', `ALTER TABLE attendance_evidence ADD COLUMN face_match_status TEXT;`],
    ['attendance_evidence', 'face_match_score', `ALTER TABLE attendance_evidence ADD COLUMN face_match_score REAL;`],
    ['attendance_evidence', 'face_distance', `ALTER TABLE attendance_evidence ADD COLUMN face_distance REAL;`],
    ['payroll_policies', 'require_face_match', `ALTER TABLE payroll_policies ADD COLUMN require_face_match INTEGER NOT NULL DEFAULT 1;`],
    ['payroll_policies', 'face_match_threshold', `ALTER TABLE payroll_policies ADD COLUMN face_match_threshold REAL NOT NULL DEFAULT 0.55;`],
  ];
  for (const [table, col, sql] of migrations) {
    if (!hasColumn(table, col)) {
      db.exec(sql);
    }
  }
}

export function getOrCreateSecret(key: string): string {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined;
  if (row?.value) return row.value;
  const generated = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)').run(key, generated);
  const stored = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string };
  return stored.value;
}

function hasColumn(table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return cols.some((c) => c.name === column);
}

function migrateSingleTenantToMultiTenant() {
  if (hasColumn('profiles', 'company_id')) {
    return;
  }

  // Existing single-tenant SQLite database detected — migrate cleanly into comp-default ('CAPT-01')
  const existingPolicy = db.prepare('SELECT company_name FROM payroll_policies LIMIT 1').get() as { company_name: string } | undefined;
  const defaultName = existingPolicy?.company_name || 'CAPT.DTR Organization';
  const defaultCompanyId = 'comp-default';

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(`
      INSERT OR IGNORE INTO companies (id, company_code, name, timezone, is_active)
      VALUES (?, 'CAPT-01', ?, 'Asia/Manila', 1)
    `).run(defaultCompanyId, defaultName);

    // 1. Rebuild profiles with company_id + UNIQUE(company_id, email)
    const branchColExpr = hasColumn('profiles', 'branch_id') ? 'branch_id' : 'NULL';
    db.exec(`
      CREATE TABLE profiles_new (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        email TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        full_name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('employee', 'manager', 'hr_admin', 'super_admin')),
        branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
        avatar_url TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        reset_token TEXT,
        reset_expires_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(company_id, email)
      );
      INSERT INTO profiles_new (id, company_id, email, password_hash, full_name, role, branch_id, avatar_url, is_active, reset_token, reset_expires_at, created_at, updated_at)
      SELECT id, '${defaultCompanyId}', email, password_hash, full_name, role, ${branchColExpr}, avatar_url, is_active, reset_token, reset_expires_at, created_at, updated_at FROM profiles;
      DROP TABLE profiles;
      ALTER TABLE profiles_new RENAME TO profiles;
    `);

    // 2. Rebuild branches
    db.exec(`
      CREATE TABLE branches_new (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        address TEXT NOT NULL,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        geofence_radius_meters INTEGER NOT NULL DEFAULT 150,
        timezone TEXT NOT NULL DEFAULT 'Asia/Manila',
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(company_id, code)
      );
      INSERT INTO branches_new (id, company_id, code, name, address, latitude, longitude, geofence_radius_meters, timezone, is_active, created_at)
      SELECT id, '${defaultCompanyId}', code, name, address, latitude, longitude, geofence_radius_meters, timezone, is_active, created_at FROM branches;
      DROP TABLE branches;
      ALTER TABLE branches_new RENAME TO branches;
    `);

    // 3. Rebuild departments
    db.exec(`
      CREATE TABLE departments_new (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(company_id, code)
      );
      INSERT INTO departments_new (id, company_id, code, name, branch_id, created_at)
      SELECT id, '${defaultCompanyId}', code, name, branch_id, created_at FROM departments;
      DROP TABLE departments;
      ALTER TABLE departments_new RENAME TO departments;
    `);

    // 4. Rebuild work_schedules
    db.exec(`
      CREATE TABLE work_schedules_new (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        shift_type TEXT NOT NULL CHECK (shift_type IN ('fixed', 'flexi', 'split', 'night')),
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        split_start_time TEXT,
        split_end_time TEXT,
        break_minutes INTEGER NOT NULL DEFAULT 60,
        grace_period_minutes INTEGER NOT NULL DEFAULT 15,
        rounding_rule_minutes INTEGER NOT NULL DEFAULT 0,
        core_hours_required REAL NOT NULL DEFAULT 8.0,
        rest_days TEXT NOT NULL DEFAULT '[0,6]',
        night_diff_start TEXT NOT NULL DEFAULT '22:00',
        night_diff_end TEXT NOT NULL DEFAULT '06:00',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(company_id, name)
      );
      INSERT INTO work_schedules_new (id, company_id, name, shift_type, start_time, end_time, split_start_time, split_end_time, break_minutes, grace_period_minutes, rounding_rule_minutes, core_hours_required, rest_days, night_diff_start, night_diff_end, created_at)
      SELECT id, '${defaultCompanyId}', name, shift_type, start_time, end_time, split_start_time, split_end_time, break_minutes, grace_period_minutes, rounding_rule_minutes, core_hours_required, rest_days, night_diff_start, night_diff_end, created_at FROM work_schedules;
      DROP TABLE work_schedules;
      ALTER TABLE work_schedules_new RENAME TO work_schedules;
    `);

    // 5. Rebuild employees
    db.exec(`
      CREATE TABLE employees_new (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        profile_id TEXT UNIQUE REFERENCES profiles(id) ON DELETE SET NULL,
        employee_number TEXT NOT NULL,
        first_name TEXT NOT NULL,
        last_name TEXT NOT NULL,
        email TEXT NOT NULL,
        position_title TEXT NOT NULL,
        department_id TEXT NOT NULL REFERENCES departments(id),
        branch_id TEXT NOT NULL REFERENCES branches(id),
        pin_hash TEXT NOT NULL,
        profile_photo_url TEXT,
        leave_balance_days REAL NOT NULL DEFAULT 15.0,
        allow_field_exception INTEGER NOT NULL DEFAULT 0,
        employment_status TEXT NOT NULL DEFAULT 'active' CHECK (employment_status IN ('active', 'on_leave', 'suspended', 'resigned')),
        hired_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(company_id, employee_number),
        UNIQUE(company_id, email)
      );
      INSERT INTO employees_new (id, company_id, profile_id, employee_number, first_name, last_name, email, position_title, department_id, branch_id, pin_hash, profile_photo_url, leave_balance_days, allow_field_exception, employment_status, hired_at, created_at)
      SELECT id, '${defaultCompanyId}', profile_id, employee_number, first_name, last_name, email, position_title, department_id, branch_id, pin_hash, profile_photo_url, leave_balance_days, allow_field_exception, employment_status, hired_at, created_at FROM employees;
      DROP TABLE employees;
      ALTER TABLE employees_new RENAME TO employees;
    `);

    // 6. Rebuild kiosks
    db.exec(`
      CREATE TABLE kiosks_new (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        location_label TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        last_heartbeat_at TEXT NOT NULL DEFAULT (datetime('now')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(company_id, code)
      );
      INSERT INTO kiosks_new (id, company_id, code, name, branch_id, location_label, is_active, last_heartbeat_at, created_at)
      SELECT id, '${defaultCompanyId}', code, name, branch_id, location_label, is_active, last_heartbeat_at, created_at FROM kiosks;
      DROP TABLE kiosks;
      ALTER TABLE kiosks_new RENAME TO kiosks;
    `);

    // 7. Rebuild holidays
    db.exec(`
      CREATE TABLE holidays_new (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        holiday_date TEXT NOT NULL,
        name TEXT NOT NULL,
        holiday_type TEXT NOT NULL CHECK (holiday_type IN ('regular', 'special_non_working')),
        pay_multiplier REAL NOT NULL DEFAULT 2.0,
        branch_id TEXT REFERENCES branches(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(company_id, holiday_date)
      );
      INSERT INTO holidays_new (id, company_id, holiday_date, name, holiday_type, pay_multiplier, branch_id, created_at)
      SELECT id, '${defaultCompanyId}', holiday_date, name, holiday_type, pay_multiplier, branch_id, created_at FROM holidays;
      DROP TABLE holidays;
      ALTER TABLE holidays_new RENAME TO holidays;
    `);

    // 8. Add company_id to payroll_periods, payroll_policies, audit_logs, db_backups
    for (const tbl of ['payroll_periods', 'payroll_policies', 'audit_logs', 'db_backups']) {
      if (!hasColumn(tbl, 'company_id')) {
        db.exec(`ALTER TABLE ${tbl} ADD COLUMN company_id TEXT;`);
        db.prepare(`UPDATE ${tbl} SET company_id = ? WHERE company_id IS NULL`).run(defaultCompanyId);
      }
    }

    db.exec('COMMIT;');
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore
    }
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

function ensureWorkScheduleColumns() {
  const migrations: [string, string][] = [
    ['am_in', `ALTER TABLE work_schedules ADD COLUMN am_in TEXT;`],
    ['am_out', `ALTER TABLE work_schedules ADD COLUMN am_out TEXT;`],
    ['pm_in', `ALTER TABLE work_schedules ADD COLUMN pm_in TEXT;`],
    ['pm_out', `ALTER TABLE work_schedules ADD COLUMN pm_out TEXT;`],
    ['working_days', `ALTER TABLE work_schedules ADD COLUMN working_days TEXT;`],
    ['is_compressed', `ALTER TABLE work_schedules ADD COLUMN is_compressed INTEGER NOT NULL DEFAULT 0;`],
    ['friday_follows_normal', `ALTER TABLE work_schedules ADD COLUMN friday_follows_normal INTEGER NOT NULL DEFAULT 1;`],
    ['friday_schedule_id', `ALTER TABLE work_schedules ADD COLUMN friday_schedule_id TEXT;`],
  ];

  for (const [col, sql] of migrations) {
    if (!hasColumn('work_schedules', col)) {
      db.exec(sql);
    }
  }

  // Backfill AM/PM & working_days for pre-existing schedules where newly added columns are NULL
  const existing = db.prepare('SELECT * FROM work_schedules').all() as any[];
  for (const row of existing) {
    const restDays: number[] = (() => {
      try {
        return JSON.parse(row.rest_days || '[0,6]');
      } catch {
        return [0, 6];
      }
    })();
    const derivedWorking = [0, 1, 2, 3, 4, 5, 6].filter((d) => !restDays.includes(d));
    const amIn = row.am_in ?? row.start_time ?? '08:00';
    const pmOut = row.pm_out ?? (row.shift_type === 'split' ? (row.split_end_time || row.end_time) : row.end_time) ?? '17:00';
    const amOut = row.am_out !== null && row.am_out !== undefined
      ? row.am_out
      : row.shift_type === 'night'
        ? '02:00'
        : row.shift_type === 'split'
          ? (row.end_time || '12:00')
          : '12:00';
    const pmIn = row.pm_in !== null && row.pm_in !== undefined
      ? row.pm_in
      : row.shift_type === 'night'
        ? '03:00'
        : row.shift_type === 'split'
          ? (row.split_start_time || '14:00')
          : '13:00';
    const workingDaysJson = row.working_days || JSON.stringify(derivedWorking.length ? derivedWorking : [1, 2, 3, 4, 5]);

    if (row.am_in == null || row.pm_out == null || row.working_days == null) {
      db.prepare(`
        UPDATE work_schedules
        SET am_in = COALESCE(am_in, ?),
            am_out = COALESCE(am_out, ?),
            pm_in = COALESCE(pm_in, ?),
            pm_out = COALESCE(pm_out, ?),
            working_days = COALESCE(working_days, ?)
        WHERE id = ?
      `).run(amIn, amOut, pmIn, pmOut, workingDaysJson, row.id);
    }
  }

  // Ensure every active company has a Compressed Schedule option seeded if missing
  const companies = db.prepare('SELECT id FROM companies').all() as { id: string }[];
  for (const c of companies) {
    const hasCompressed = db
      .prepare(`SELECT id FROM work_schedules WHERE company_id = ? AND (is_compressed = 1 OR LOWER(name) LIKE '%compressed%')`)
      .get(c.id);
    if (!hasCompressed) {
      const normalSched = db
        .prepare(`SELECT id FROM work_schedules WHERE company_id = ? AND is_compressed = 0 AND shift_type = 'fixed' ORDER BY created_at ASC LIMIT 1`)
        .get(c.id) as { id: string } | undefined;
      const suffix = c.id.replace(/[^a-zA-Z0-9]/g, '').slice(-8);
      db.prepare(`
        INSERT OR IGNORE INTO work_schedules (
          id, company_id, name, shift_type, start_time, end_time, am_in, am_out, pm_in, pm_out,
          break_minutes, grace_period_minutes, rounding_rule_minutes, core_hours_required,
          working_days, rest_days, is_compressed, friday_follows_normal, friday_schedule_id
        ) VALUES (?, ?, ?, 'fixed', '07:00', '18:00', '07:00', '12:00', '13:00', '18:00', 60, 15, 0, 10.0, '[1,2,3,4]', '[0,5,6]', 1, 1, ?)
      `).run(`sch-${suffix}-comp`, c.id, 'Compressed Schedule (Mon-Thu 7AM-6PM)', normalSched?.id || null);
    }
  }
}

export function seedCompanyDefaults(
  companyId: string,
  companyName: string,
  initialBranchName = 'Headquarters',
  initialBranchAddress = 'Main Office',
  branchLatitude = 14.5873,
  branchLongitude = 121.0615,
  geofenceRadiusMeters = 180
) {
  const today = new Date();
  const fmtDate = (d: Date) => d.toISOString().slice(0, 10);
  const suffix = companyId.replace(/[^a-zA-Z0-9]/g, '').slice(-8);

  const policyId = `policy-${suffix}`;
  db.prepare(`
    INSERT INTO payroll_policies (
      id, company_id, company_name, default_grace_minutes, rounding_rule_minutes,
      require_selfie_pose, require_registered_device, geofence_strict_mode,
      min_liveness_motion_score, night_diff_rate_percent, overtime_rate_percent,
      regular_holiday_multiplier, special_holiday_multiplier, auto_backup_interval_minutes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(policyId, companyId, companyName, 15, 0, 1, 1, 1, 1.5, 10.0, 125.0, 2.0, 1.3, 30);

  const hqBranchId = `br-${suffix}-hq`;
  db.prepare(`
    INSERT INTO branches (id, company_id, code, name, address, latitude, longitude, geofence_radius_meters, timezone)
    VALUES (?, ?, 'HQ-01', ?, ?, ?, ?, ?, 'Asia/Manila')
  `).run(hqBranchId, companyId, initialBranchName, initialBranchAddress, branchLatitude, branchLongitude, geofenceRadiusMeters);

  const depts = [
    [`dept-${suffix}-ops`, 'OPS', 'Operations', hqBranchId],
    [`dept-${suffix}-eng`, 'ENG', 'Engineering & IT', hqBranchId],
    [`dept-${suffix}-hr`, 'HRD', 'Human Resources', hqBranchId],
    [`dept-${suffix}-fin`, 'FIN', 'Finance & Payroll', hqBranchId],
  ];
  for (const d of depts) {
    db.prepare(`INSERT INTO departments (id, company_id, code, name, branch_id) VALUES (?, ?, ?, ?, ?)`).run(
      d[0],
      companyId,
      d[1],
      d[2],
      d[3]
    );
  }

  const normalId = `sch-${suffix}-day`;
  const schedules = [
    [normalId, 'Normal Schedule (8:00 AM - 5:00 PM)', 'fixed', '08:00', '17:00', '08:00', '12:00', '13:00', '17:00', null, null, 60, 15, 0, 8.0, '[1,2,3,4,5]', '[0,6]', 0, 1, null],
    [`sch-${suffix}-comp`, 'Compressed Schedule (Mon-Thu 7AM-6PM)', 'fixed', '07:00', '18:00', '07:00', '12:00', '13:00', '18:00', null, null, 60, 15, 0, 10.0, '[1,2,3,4]', '[0,5,6]', 1, 1, normalId],
    [`sch-${suffix}-night`, 'Night Shift (10:00 PM - 6:00 AM)', 'night', '22:00', '06:00', '22:00', '02:00', '03:00', '06:00', null, null, 60, 15, 0, 8.0, '[1,2,3,4,5]', '[0,6]', 0, 0, null],
    [`sch-${suffix}-flexi`, 'Flexi Core (7:00 AM - 7:00 PM)', 'flexi', '07:00', '19:00', '07:00', '12:00', '13:00', '19:00', null, null, 60, 30, 15, 8.0, '[1,2,3,4,5]', '[0,6]', 0, 0, null],
  ];
  for (const s of schedules) {
    db.prepare(`
      INSERT INTO work_schedules (
        id, company_id, name, shift_type, start_time, end_time, am_in, am_out, pm_in, pm_out,
        split_start_time, split_end_time, break_minutes, grace_period_minutes, rounding_rule_minutes,
        core_hours_required, working_days, rest_days, is_compressed, friday_follows_normal, friday_schedule_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(s[0], companyId, ...s.slice(1));
  }

  db.prepare(`INSERT INTO kiosks (id, company_id, code, name, branch_id, location_label) VALUES (?, ?, 'KIOSK-01', 'Main Lobby Terminal', ?, 'Main Entrance Reception')`).run(
    `kiosk-${suffix}-hq`,
    companyId,
    hqBranchId
  );

  db.prepare(`INSERT INTO holidays (id, company_id, holiday_date, name, holiday_type, pay_multiplier) VALUES (?, ?, ?, 'Christmas Day', 'regular', 2.0)`).run(
    `hol-${suffix}-1`,
    companyId,
    `${today.getFullYear()}-12-25`
  );
  db.prepare(`INSERT INTO holidays (id, company_id, holiday_date, name, holiday_type, pay_multiplier) VALUES (?, ?, ?, 'Rizal Day', 'regular', 2.0)`).run(
    `hol-${suffix}-2`,
    companyId,
    `${today.getFullYear()}-12-30`
  );

  const monthStart = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`;
  const midMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-15`;
  const monthEnd = fmtDate(new Date(today.getFullYear(), today.getMonth() + 1, 0));
  db.prepare(`INSERT INTO payroll_periods (id, company_id, label, start_date, end_date, status) VALUES (?, ?, 'First Cutoff (1st - 15th)', ?, ?, 'open')`).run(
    `pp-${suffix}-1`,
    companyId,
    monthStart,
    midMonth
  );
  db.prepare(`INSERT INTO payroll_periods (id, company_id, label, start_date, end_date, status) VALUES (?, ?, 'Second Cutoff (16th - End)', ?, ?, 'open')`).run(
    `pp-${suffix}-2`,
    companyId,
    `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-16`,
    monthEnd
  );

  return { hqBranchId, policyId };
}

function ensureEnvAdminSeed() {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPass = process.env.ADMIN_PASSWORD;
  if (!adminEmail || !adminPass || adminPass.length < 8) return;

  const companyCode = (process.env.COMPANY_CODE || 'CAPT-01').trim().toUpperCase();
  const companyName = (process.env.COMPANY_NAME || 'CAPT.DTR Organization').trim();
  let company = db.prepare('SELECT id FROM companies WHERE UPPER(company_code) = ?').get(companyCode) as { id: string } | undefined;
  if (!company) {
    const cid = `comp-${Date.now()}`;
    db.prepare(`INSERT INTO companies (id, company_code, name) VALUES (?, ?, ?)`).run(cid, companyCode, companyName);
    seedCompanyDefaults(cid, companyName);
    company = { id: cid };
  }

  const existing = db
    .prepare('SELECT id FROM profiles WHERE company_id = ? AND LOWER(email) = LOWER(?)')
    .get(company.id, adminEmail) as { id: string } | undefined;
  const passHash = hashPassword(adminPass);
  if (existing) {
    db.prepare(`UPDATE profiles SET password_hash = ?, role = 'super_admin', is_active = 1, updated_at = datetime('now') WHERE id = ?`).run(
      passHash,
      existing.id
    );
  } else {
    db.prepare(`
      INSERT INTO profiles (id, company_id, email, password_hash, full_name, role, is_active)
      VALUES (?, ?, ?, ?, 'System Administrator', 'super_admin', 1)
    `).run(`prof-admin-${Date.now()}`, company.id, adminEmail, passHash);
  }
}

export function createUserAvatarSvg(fullName: string, role: string): string {
  const parts = fullName.trim().split(/\s+/);
  const initials = ((parts[0]?.[0] || '') + (parts[1]?.[0] || parts[0]?.[1] || '')).toUpperCase() || 'U';
  const bg = role === 'super_admin' ? '#0f172a' : role === 'hr_admin' ? '#064e3b' : role === 'manager' ? '#1e3a8a' : '#334155';
  return generateAvatarSvgDataUrl(initials, bg, '#e2a988', '#1e1b18', role === 'super_admin' || role === 'hr_admin');
}

export function getBackupDirectory() {
  return BACKUP_DIR;
}
