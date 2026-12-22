import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { createUserAvatarSvg, db, getOrCreateSecret, hashPassword, hashPin, initializeDatabase, seedCompanyDefaults, verifyPassword } from './src/db/database.ts';
import { calculateTimesheets } from './src/server/dtrCalculator.ts';
import { computeExpectedDailyMinutes, parseDayArray, parseHHMM, resolveEffectiveScheduleForDate } from './src/server/scheduleResolver.ts';
import { createDatabaseBackup, listBackups, resolveBackupFile, restoreBackup, validateBackup } from './src/server/backupService.ts';
import { checkSupabaseConnection, hydrateFromSupabase, isSupabaseSyncEnabled, pullUpdatesFromSupabase, pushChangesToSupabase, scheduleSupabaseSync } from './src/server/supabaseSync.ts';
import { checkResendConfiguration, isResendConfigured, sendPasswordResetEmail } from './src/server/email.ts';
import { formatCompanyTimeShort, getCompanyDateString, getCompanyMinutesOfDay, getCompanyTimezone } from './src/server/timeUtils.ts';
import type { AuthUser, UserRole } from './src/types/dtr.ts';

initializeDatabase();

let QR_SECRET = process.env.QR_SIGNING_SECRET || '';
let SESSION_SECRET = process.env.SESSION_SECRET || '';

const POSE_CHALLENGES = [
  'Turn your head to the left',
  'Turn your head to the right',
  'Close your eyes for a second',
  'Show a thumbs up',
  'Look slightly up',
];

function signPayload(payloadStr: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payloadStr).digest('base64url');
}

function createSessionToken(user: AuthUser): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      cid: user.companyId,
      email: user.email,
      role: user.role,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
    })
  ).toString('base64url');
  const sig = signPayload(payload, SESSION_SECRET);
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string): { sub: string; cid: string; email: string; role: UserRole } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = signPayload(payload, SESSION_SECRET);
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed.exp || Date.now() > parsed.exp || !parsed.cid) return null;
    return parsed;
  } catch {
    return null;
  }
}

function isNumericEmployeeNumber(value: string): boolean {
  return /^\d+$/.test(value);
}

function isValidNumericPin(value: string): boolean {
  return /^\d{4,6}$/.test(value);
}

function getNextNumericEmployeeNumber(companyId: string): string {
  const rows = db
    .prepare('SELECT employee_number FROM employees WHERE company_id = ?')
    .all(companyId) as { employee_number: string }[];
  let maxNum = 0;
  for (const row of rows) {
    const v = String(row.employee_number || '').trim();
    if (/^\d+$/.test(v)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return String(maxNum + 1).padStart(4, '0');
}

function ensureEmployeeRecordForProfile(
  profileId: string,
  companyId: string,
  opts: {
    forceCreate?: boolean;
    employeeNumber?: string;
    positionTitle?: string;
    departmentId?: string;
    branchId?: string;
    scheduleId?: string;
    pin?: string;
    allowFieldException?: boolean;
  } = {}
): any | null {
  const existing = db
    .prepare('SELECT * FROM employees WHERE profile_id = ? AND company_id = ?')
    .get(profileId, companyId) as any;
  if (existing) return existing;

  const profile = db
    .prepare('SELECT * FROM profiles WHERE id = ? AND company_id = ?')
    .get(profileId, companyId) as any;
  if (!profile) return null;

  // Recover an orphaned employee row with the same company + email
  const orphan = db
    .prepare(`SELECT * FROM employees WHERE company_id = ? AND LOWER(email) = LOWER(?) AND (profile_id IS NULL OR profile_id = '')`)
    .get(companyId, profile.email) as any;
  if (orphan) {
    db.prepare('UPDATE employees SET profile_id = ? WHERE id = ?').run(profileId, orphan.id);
    return { ...orphan, profile_id: profileId };
  }

  // Only auto-create when explicitly requested or when the account role is employee
  if (!opts.forceCreate && profile.role !== 'employee') {
    return null;
  }

  const branchRow =
    (opts.branchId && db.prepare('SELECT id FROM branches WHERE id = ? AND company_id = ?').get(opts.branchId, companyId)) ||
    (profile.branch_id && db.prepare('SELECT id FROM branches WHERE id = ? AND company_id = ?').get(profile.branch_id, companyId)) ||
    db.prepare('SELECT id FROM branches WHERE company_id = ? ORDER BY created_at ASC LIMIT 1').get(companyId);

  const deptRow =
    (opts.departmentId && db.prepare('SELECT id FROM departments WHERE id = ? AND company_id = ?').get(opts.departmentId, companyId)) ||
    db.prepare('SELECT id FROM departments WHERE company_id = ? ORDER BY created_at ASC LIMIT 1').get(companyId);

  if (!branchRow || !deptRow) {
    return null;
  }

  const schedRow =
    (opts.scheduleId && db.prepare('SELECT id FROM work_schedules WHERE id = ? AND company_id = ?').get(opts.scheduleId, companyId)) ||
    db.prepare('SELECT id FROM work_schedules WHERE company_id = ? ORDER BY is_compressed ASC, created_at ASC LIMIT 1').get(companyId);

  const requestedEmpNum = opts.employeeNumber ? String(opts.employeeNumber).trim() : '';
  const empNum = requestedEmpNum && isNumericEmployeeNumber(requestedEmpNum)
    ? requestedEmpNum
    : getNextNumericEmployeeNumber(companyId);

  const nameParts = String(profile.full_name || 'Employee').trim().split(/\s+/);
  const firstName = nameParts[0] || 'Employee';
  const lastName = nameParts.slice(1).join(' ') || '-';
  const eid = `emp-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const rawPin = opts.pin && isValidNumericPin(String(opts.pin).trim()) ? String(opts.pin).trim() : String(crypto.randomInt(1000, 9999));
  const avatar = profile.avatar_url || createUserAvatarSvg(profile.full_name || 'Employee', profile.role);

  db.prepare(`
    INSERT INTO employees (id, company_id, profile_id, employee_number, first_name, last_name, email, position_title, department_id, branch_id, pin_hash, profile_photo_url, allow_field_exception, hired_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    eid,
    companyId,
    profileId,
    empNum,
    firstName,
    lastName,
    String(profile.email).toLowerCase(),
    String(opts.positionTitle || (profile.role === 'employee' ? 'Staff' : String(profile.role).replace('_', ' '))).trim(),
    (deptRow as { id: string }).id,
    (branchRow as { id: string }).id,
    hashPin(rawPin),
    avatar,
    opts.allowFieldException ? 1 : 0,
    new Date().toISOString().slice(0, 10)
  );

  if (schedRow) {
    db.prepare('INSERT INTO schedule_assignments (id, employee_id, schedule_id, effective_from) VALUES (?, ?, ?, ?)').run(
      `sa-${eid}-${Date.now()}`,
      eid,
      (schedRow as { id: string }).id,
      new Date().toISOString().slice(0, 10)
    );
  }

  return db.prepare('SELECT * FROM employees WHERE id = ?').get(eid) as any;
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function parseFaceDescriptor(raw: unknown): number[] | null {
  let arr: unknown = raw;
  if (typeof raw === 'string') {
    try {
      arr = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(arr) || arr.length !== 128) return null;
  const out: number[] = [];
  for (let i = 0; i < 128; i++) {
    const v = Number(arr[i]);
    if (!Number.isFinite(v) || Math.abs(v) > 10) return null;
    out.push(v);
  }
  return out;
}

function euclideanFaceDistance(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < 128; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Number(Math.sqrt(sum).toFixed(4));
}

function faceDistanceToScore(distance: number): number {
  const normalized = Math.max(0, Math.min(1, (distance - 0.15) / 0.85));
  return Math.round((1 - normalized) * 100);
}

function isSafeImageDataUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500000) return null;
  if (!/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) return null;
  return trimmed;
}

function isSafeEvidenceImage(raw: unknown, fallback: string): string {
  const dataUrl = isSafeImageDataUrl(raw);
  if (dataUrl) return dataUrl;
  return fallback;
}

function verifyEmployeeFace(
  policy: any,
  emp: any,
  submittedDescriptorRaw: unknown,
  faceDetectedRaw: unknown
): {
  status: 'matched' | 'mismatch' | 'no_face' | 'not_enrolled';
  score: number | null;
  distance: number | null;
  flag: { type: string; severity: 'low' | 'medium' | 'high'; reason: string } | null;
} {
  const storedDescriptor = parseFaceDescriptor(emp?.face_descriptor);
  if (!storedDescriptor) {
    return { status: 'not_enrolled', score: null, distance: null, flag: null };
  }
  const requireFaceMatch = policy?.require_face_match !== 0;
  const rawThreshold = Number(policy?.face_match_threshold);
  const threshold = Number.isFinite(rawThreshold) ? Math.min(0.75, Math.max(0.35, rawThreshold)) : 0.55;

  const submittedDescriptor = parseFaceDescriptor(submittedDescriptorRaw);
  const detected = faceDetectedRaw !== false && Boolean(submittedDescriptor);

  if (!detected || !submittedDescriptor) {
    return {
      status: 'no_face',
      score: 0,
      distance: null,
      flag: requireFaceMatch
        ? {
            type: 'no_face_detected',
            severity: 'medium',
            reason: 'No clear face was detected in the punch selfie to verify against the registered Face ID.',
          }
        : null,
    };
  }

  const distance = euclideanFaceDistance(storedDescriptor, submittedDescriptor);
  const score = faceDistanceToScore(distance);

  if (distance <= threshold) {
    return { status: 'matched', score, distance, flag: null };
  }

  return {
    status: 'mismatch',
    score,
    distance,
    flag: requireFaceMatch
      ? {
          type: 'face_mismatch',
          severity: 'high',
          reason: `Face ID mismatch: selfie similarity is ${score}% (distance ${distance.toFixed(2)} exceeds threshold ${threshold.toFixed(2)}). Please compare against the registered Face ID photo.`,
        }
      : null,
  };
}

function cascadeDeleteUserAndEmployee(
  companyId: string,
  profileId: string | null,
  employeeId: string | null
): {
  attendanceRecords: number;
  flags: number;
  requests: number;
  devices: number;
  notifications: number;
} {
  const counts = { attendanceRecords: 0, flags: 0, requests: 0, devices: 0, notifications: 0 };

  if (employeeId) {
    counts.flags += Number(
      db.prepare('DELETE FROM attendance_flags WHERE employee_id = ?').run(employeeId).changes || 0
    );
    counts.flags += Number(
      db.prepare('DELETE FROM attendance_flags WHERE attendance_id IN (SELECT id FROM attendance_records WHERE employee_id = ?)').run(employeeId).changes || 0
    );
    db.prepare('DELETE FROM attendance_evidence WHERE attendance_id IN (SELECT id FROM attendance_records WHERE employee_id = ?)').run(employeeId);
    db.prepare('UPDATE correction_requests SET target_attendance_id = NULL WHERE target_attendance_id IN (SELECT id FROM attendance_records WHERE employee_id = ?)').run(employeeId);
    db.prepare('UPDATE attendance_evidence SET device_id = NULL WHERE device_id IN (SELECT id FROM registered_devices WHERE employee_id = ?)').run(employeeId);
    counts.requests += Number(db.prepare('DELETE FROM correction_requests WHERE employee_id = ?').run(employeeId).changes || 0);
    counts.requests += Number(db.prepare('DELETE FROM overtime_requests WHERE employee_id = ?').run(employeeId).changes || 0);
    counts.requests += Number(db.prepare('DELETE FROM leave_requests WHERE employee_id = ?').run(employeeId).changes || 0);
    counts.attendanceRecords = Number(db.prepare('DELETE FROM attendance_records WHERE employee_id = ?').run(employeeId).changes || 0);
    counts.devices = Number(db.prepare('DELETE FROM registered_devices WHERE employee_id = ?').run(employeeId).changes || 0);
    counts.notifications = Number(db.prepare('DELETE FROM notifications WHERE employee_id = ?').run(employeeId).changes || 0);
    db.prepare('DELETE FROM schedule_assignments WHERE employee_id = ?').run(employeeId);
    db.prepare('UPDATE qr_tokens SET used_by_employee_id = NULL WHERE used_by_employee_id = ?').run(employeeId);
    db.prepare('DELETE FROM employees WHERE id = ? AND company_id = ?').run(employeeId, companyId);
  }

  if (profileId) {
    db.prepare('UPDATE registered_devices SET approved_by = NULL WHERE approved_by = ?').run(profileId);
    db.prepare('UPDATE attendance_flags SET reviewed_by = NULL WHERE reviewed_by = ?').run(profileId);
    db.prepare('UPDATE leave_requests SET reviewed_by = NULL WHERE reviewed_by = ?').run(profileId);
    db.prepare('UPDATE overtime_requests SET reviewed_by = NULL WHERE reviewed_by = ?').run(profileId);
    db.prepare('UPDATE correction_requests SET reviewed_by = NULL WHERE reviewed_by = ?').run(profileId);
    db.prepare('UPDATE audit_logs SET actor_profile_id = NULL WHERE company_id = ? AND actor_profile_id = ?').run(companyId, profileId);
    db.prepare('DELETE FROM profiles WHERE id = ? AND company_id = ?').run(profileId, companyId);
  }

  return counts;
}

function getAuthUserByProfileId(profileId: string): AuthUser | null {
  const row = db
    .prepare(`
      SELECT p.id, p.company_id, c.company_code, c.name as company_name, c.is_active as company_active,
             p.email, p.full_name, p.role, p.avatar_url, p.is_active,
             p.branch_id as profile_branch_id,
             e.id as employee_id, e.employee_number, e.branch_id as emp_branch_id, e.department_id,
             COALESCE(eb.name, pb.name) as branch_name
      FROM profiles p
      JOIN companies c ON c.id = p.company_id
      LEFT JOIN employees e ON e.profile_id = p.id
      LEFT JOIN branches eb ON eb.id = e.branch_id
      LEFT JOIN branches pb ON pb.id = p.branch_id
      WHERE p.id = ?
    `)
    .get(profileId) as any;
  if (!row || !row.is_active || !row.company_active) return null;
  return {
    id: row.id,
    companyId: row.company_id,
    companyCode: row.company_code,
    companyName: row.company_name,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    employeeId: row.employee_id || null,
    employeeNumber: row.employee_number || null,
    branchId: row.emp_branch_id || row.profile_branch_id || null,
    branchName: row.branch_name || null,
    departmentId: row.department_id || null,
    avatarUrl: row.avatar_url || null,
  };
}

interface AuthedRequest extends Request {
  authUser?: AuthUser;
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const decoded = verifySessionToken(token);
  if (!decoded) {
    res.status(401).json({ error: 'Session expired or invalid' });
    return;
  }
  let user = getAuthUserByProfileId(decoded.sub);
  if (!user) {
    await pullUpdatesFromSupabase(true);
    user = getAuthUserByProfileId(decoded.sub);
  }
  if (!user || user.companyId !== decoded.cid) {
    res.status(401).json({ error: 'Account inactive or session invalid' });
    return;
  }
  req.authUser = user;
  next();
}

function requireRoles(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser || !roles.includes(req.authUser.role)) {
      res.status(403).json({ error: 'Insufficient role permissions for this action' });
      return;
    }
    if (req.authUser.role === 'manager' && !req.authUser.branchId) {
      res.status(403).json({ error: 'Manager account must be assigned to a branch' });
      return;
    }
    next();
  };
}

const requireAdminStaff = requireRoles('super_admin', 'hr_admin', 'manager');
const requireHrOrAdmin = requireRoles('super_admin', 'hr_admin');
const requireSuperAdmin = requireRoles('super_admin');

function recordAudit(actor: AuthUser, action: string, entityType: string, entityId: string, beforeState: unknown, afterState: unknown) {
  db.prepare(`
    INSERT INTO audit_logs (id, company_id, actor_profile_id, actor_name, action, entity_type, entity_id, before_state, after_state)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    `aud-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    actor.companyId,
    actor.id,
    actor.fullName,
    action,
    entityType,
    entityId,
    beforeState ? JSON.stringify(beforeState) : null,
    afterState ? JSON.stringify(afterState) : null
  );
}

async function startServer() {
  // Hydrate SQLite from Supabase BEFORE loading/generating signing secrets
  // so tokens and company records persist cleanly across restarts & deployments.
  await hydrateFromSupabase();
  if (!QR_SECRET) QR_SECRET = getOrCreateSecret('qr_signing_secret');
  if (!SESSION_SECRET) SESSION_SECRET = getOrCreateSecret('session_secret');
  scheduleSupabaseSync();

  const app = express();
  app.use(express.json({ limit: '6mb' }));

  // Automatically push changed/deleted rows to Supabase after successful mutations
  app.use((req, res, next) => {
    if (
      req.path.startsWith('/api') &&
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
      !/^\/api\/kiosk\/[^/]+\/qr-token$/i.test(req.path) &&
      req.path !== '/api/auth/login'
    ) {
      res.on('finish', () => {
        if (res.statusCode < 400) {
          scheduleSupabaseSync();
        }
      });
    }
    next();
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const broadcastEvent = (type: string, payload: unknown, companyId?: string | null) => {
    const message = JSON.stringify({
      type,
      payload,
      companyId: companyId || null,
      serverTime: new Date().toISOString(),
    });
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    });
  };

  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'connected', serverTime: new Date().toISOString() }));
  });

  // Server-side scheduled automatic backups per active company
  setInterval(() => {
    try {
      const companies = db.prepare('SELECT id FROM companies WHERE is_active = 1').all() as { id: string }[];
      for (const comp of companies) {
        createDatabaseBackup('automatic', 'System Scheduler', comp.id);
        broadcastEvent('backup:created', { type: 'automatic' }, comp.id);
      }
    } catch (err) {
      console.error('Scheduled backup failed:', err);
    }
  }, 30 * 60 * 1000);

  // ---------------- SERVER TIME ----------------
  app.get('/api/time', (_req, res) => {
    res.json({
      serverTime: new Date().toISOString(),
      epochMs: Date.now(),
      timezone: 'Asia/Manila',
    });
  });

  // Safe diagnostic endpoint (returns booleans/counts only — never secrets or URLs)
  app.get('/api/system/storage-check', async (_req, res) => {
    const status = await checkSupabaseConnection();
    res.json(status);
  });

  // System Admin manual sync between Local SQLite and Supabase Cloud
  app.post('/api/system/sync-now', requireAuth, requireSuperAdmin, async (_req, res) => {
    const pushResult = await pushChangesToSupabase();
    const status = await checkSupabaseConnection();
    if (pushResult.skipped) {
      res.json({
        ok: true,
        skipped: true,
        message: status.message,
        storage: status,
      });
      return;
    }
    if (!pushResult.ok) {
      res.status(502).json({
        ok: false,
        error: pushResult.error || 'Cloud sync failed. Your data remains safely saved in Local SQLite.',
        storage: status,
      });
      return;
    }
    res.json({
      ok: true,
      message: 'Synced Local SQLite and Supabase Cloud successfully.',
      storage: status,
    });
  });

  // Safe email diagnostic endpoint (returns status only — never API keys or recipient addresses)
  app.get('/api/system/email-check', async (_req, res) => {
    const status = await checkResendConfiguration();
    res.json(status);
  });

  // ---------------- MULTI-COMPANY LOOKUP, REGISTRATION & AUTH ----------------
  app.get('/api/companies/lookup', async (req, res) => {
    const code = String(req.query.code || '').trim().toUpperCase();
    if (!code || code.length < 2) {
      res.json({ found: false });
      return;
    }
    let comp = db
      .prepare('SELECT id, company_code, name FROM companies WHERE UPPER(company_code) = ? AND is_active = 1')
      .get(code) as { id: string; company_code: string; name: string } | undefined;
    if (!comp) {
      await pullUpdatesFromSupabase(true);
      comp = db
        .prepare('SELECT id, company_code, name FROM companies WHERE UPPER(company_code) = ? AND is_active = 1')
        .get(code) as { id: string; company_code: string; name: string } | undefined;
    }
    if (!comp) {
      res.json({ found: false });
      return;
    }
    res.json({ found: true, companyCode: comp.company_code, name: comp.name });
  });

  const provKeyFailures = new Map<string, { count: number; windowStart: number }>();

  function isProvisioningKeyConfigured(): boolean {
    return (process.env.COMPANY_PROVISIONING_KEY || '').trim().length > 0;
  }

  function isValidProvisioningKey(provided: string | undefined): boolean {
    const configured = (process.env.COMPANY_PROVISIONING_KEY || '').trim();
    if (!configured || !provided) return false;
    const expectedHash = crypto.createHash('sha256').update(configured, 'utf8').digest();
    const providedHash = crypto.createHash('sha256').update(String(provided).trim(), 'utf8').digest();
    return crypto.timingSafeEqual(expectedHash, providedHash);
  }

  app.get('/api/companies/registration-status', async (_req, res) => {
    let row = db.prepare('SELECT COUNT(*) as cnt FROM companies WHERE is_active = 1').get() as { cnt: number };
    if ((!row || row.cnt === 0) && isSupabaseSyncEnabled()) {
      await pullUpdatesFromSupabase(true);
      row = db.prepare('SELECT COUNT(*) as cnt FROM companies WHERE is_active = 1').get() as { cnt: number };
    }
    const setupRequired = !row || row.cnt === 0;
    const provisioningKeyRequired = isProvisioningKeyConfigured();
    res.json({
      allowSelfRegistration: setupRequired && !provisioningKeyRequired,
      setupRequired,
      provisioningKeyRequired,
      canProvisionCompany: setupRequired || provisioningKeyRequired,
    });
  });

  app.post('/api/companies/register', async (req, res) => {
    const suppliedProvKey = typeof req.headers['x-provisioning-key'] === 'string' ? req.headers['x-provisioning-key'] : undefined;
    const provKeyConfigured = isProvisioningKeyConfigured();
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const nowMs = Date.now();
    const failEntry = provKeyFailures.get(clientIp);
    if (provKeyConfigured && failEntry && nowMs - failEntry.windowStart < 15 * 60 * 1000 && failEntry.count >= 10) {
      res.status(429).json({ error: 'Too many invalid setup key attempts. Please wait 15 minutes and try again.' });
      return;
    }

    const hasValidProvKey = isValidProvisioningKey(suppliedProvKey);

    // If COMPANY_PROVISIONING_KEY is configured, ALWAYS require it — even for the very first company.
    if (provKeyConfigured && !hasValidProvKey) {
      const nextCount = !failEntry || nowMs - failEntry.windowStart >= 15 * 60 * 1000 ? 1 : failEntry.count + 1;
      provKeyFailures.set(clientIp, {
        count: nextCount,
        windowStart: !failEntry || nowMs - failEntry.windowStart >= 15 * 60 * 1000 ? nowMs : failEntry.windowStart,
      });
      res.status(403).json({
        error: 'A valid Owner Setup Key is required to create a company workspace.',
      });
      return;
    }
    if (hasValidProvKey) {
      provKeyFailures.delete(clientIp);
    }

    // Ensure cloud state is checked before deciding whether initial setup is allowed
    if (!hasValidProvKey && isSupabaseSyncEnabled()) {
      const preCheck = db.prepare('SELECT COUNT(*) as cnt FROM companies WHERE is_active = 1').get() as { cnt: number };
      if (!preCheck || preCheck.cnt === 0) {
        await pullUpdatesFromSupabase(true);
      }
    }

    const { companyName, companyCode, branchName, branchAddress, branchLatitude, branchLongitude, geofenceRadiusMeters, fullName, email, password } = req.body || {};
    const trimmedCompany = String(companyName || '').trim();
    const normalizedCode = String(companyCode || '').trim().toUpperCase();
    const trimmedBranch = String(branchName || 'Headquarters').trim() || 'Headquarters';
    const trimmedBranchAddress = String(branchAddress || 'Main Office').trim() || 'Main Office';
    const latNum = typeof branchLatitude === 'number' && Number.isFinite(branchLatitude) ? branchLatitude : 14.5873;
    const lngNum = typeof branchLongitude === 'number' && Number.isFinite(branchLongitude) ? branchLongitude : 121.0615;
    const radNum = typeof geofenceRadiusMeters === 'number' && geofenceRadiusMeters >= 30 ? Math.round(geofenceRadiusMeters) : 180;
    const trimmedName = String(fullName || '').trim();
    const trimmedEmail = String(email || '').trim().toLowerCase();
    const rawPass = String(password || '');

    if (!trimmedCompany || trimmedCompany.length < 2) {
      res.status(400).json({ error: 'Company name is required (at least 2 characters)' });
      return;
    }
    if (!/^[A-Z0-9-]{3,24}$/.test(normalizedCode)) {
      res.status(400).json({ error: 'Company Code must be 3–24 characters using letters, numbers, or hyphens (e.g. ACME-01)' });
      return;
    }
    if (!trimmedName || trimmedName.length < 2) {
      res.status(400).json({ error: 'System Admin full name is required' });
      return;
    }
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      res.status(400).json({ error: 'Valid System Admin work email is required' });
      return;
    }
    if (rawPass.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters' });
      return;
    }

    const companyId = `comp-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const pid = `prof-admin-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const avatar = createUserAvatarSvg(trimmedName, 'super_admin');
    const passHash = hashPassword(rawPass);

    try {
      db.exec('BEGIN IMMEDIATE');
      const activeCount = db
        .prepare('SELECT COUNT(*) as cnt FROM companies WHERE is_active = 1')
        .get() as { cnt: number };
      if (activeCount && activeCount.cnt > 0 && !hasValidProvKey) {
        db.exec('ROLLBACK');
        res.status(403).json({
          error: 'Public company registration is locked because a company workspace is already registered. Sign in with your Company Code, or contact your System Admin.',
        });
        return;
      }

      const dupCode = db
        .prepare('SELECT id FROM companies WHERE UPPER(company_code) = ?')
        .get(normalizedCode);
      if (dupCode) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: `Company Code "${normalizedCode}" is already taken. Choose another code or connect to it.` });
        return;
      }

      db.prepare('INSERT INTO companies (id, company_code, name, timezone, is_active) VALUES (?, ?, ?, ?, 1)').run(
        companyId,
        normalizedCode,
        trimmedCompany,
        'Asia/Manila'
      );

      seedCompanyDefaults(companyId, trimmedCompany, trimmedBranch, trimmedBranchAddress, latNum, lngNum, radNum);

      db.prepare(`
        INSERT INTO profiles (id, company_id, email, password_hash, full_name, role, avatar_url, is_active)
        VALUES (?, ?, ?, ?, ?, 'super_admin', ?, 1)
      `).run(pid, companyId, trimmedEmail, passHash, trimmedName, avatar);

      db.prepare(`
        INSERT INTO audit_logs (id, company_id, actor_profile_id, actor_name, action, entity_type, entity_id, after_state)
        VALUES (?, ?, ?, ?, 'REGISTER_COMPANY', 'company', ?, ?)
      `).run(
        `aud-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        companyId,
        pid,
        trimmedName,
        companyId,
        JSON.stringify({
          companyCode: normalizedCode,
          companyName: trimmedCompany,
          adminEmail: trimmedEmail,
          registrationMode: hasValidProvKey ? 'provisioning_key' : 'initial_setup',
        })
      );

      db.exec('COMMIT');
    } catch (err: any) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      res.status(500).json({ error: err.message || 'Failed to register company workspace' });
      return;
    }

    try {
      createDatabaseBackup('automatic', 'System Scheduler', companyId);
    } catch {
      // non-fatal
    }

    const user = getAuthUserByProfileId(pid);
    if (!user) {
      res.status(500).json({ error: 'Failed to load created System Admin session' });
      return;
    }
    // Persist the new company and System Admin immediately and surface real Supabase errors
    if (isSupabaseSyncEnabled()) {
      const syncResult = await pushChangesToSupabase();
      if (!syncResult.ok) {
        try {
          db.prepare('PRAGMA foreign_keys = ON;').run();
          db.prepare('DELETE FROM companies WHERE id = ?').run(companyId);
        } catch {
          // ignore cleanup failure
        }
        res.status(502).json({
          error: syncResult.error || 'Failed to save your company workspace to Supabase. Please check your Supabase setup and try again.',
        });
        return;
      }
    }
    const token = createSessionToken(user);
    res.status(201).json({ token, user });
  });

  app.post('/api/auth/login', async (req, res) => {
    const { companyCode, email, password } = req.body || {};
    const normalizedCode = String(companyCode || '').trim().toUpperCase();
    const trimmedEmail = String(email || '').trim().toLowerCase();
    if (!normalizedCode || !trimmedEmail || !password) {
      res.status(400).json({ error: 'Company Code, work email, and password are required' });
      return;
    }
    let company = db
      .prepare('SELECT id, is_active FROM companies WHERE UPPER(company_code) = ?')
      .get(normalizedCode) as { id: string; is_active: number } | undefined;
    let row = company
      ? (db.prepare('SELECT * FROM profiles WHERE company_id = ? AND LOWER(email) = LOWER(?)').get(company.id, trimmedEmail) as any)
      : null;

    if (!company || !row) {
      await pullUpdatesFromSupabase(true);
      company = db
        .prepare('SELECT id, is_active FROM companies WHERE UPPER(company_code) = ?')
        .get(normalizedCode) as { id: string; is_active: number } | undefined;
      row = company
        ? (db.prepare('SELECT * FROM profiles WHERE company_id = ? AND LOWER(email) = LOWER(?)').get(company.id, trimmedEmail) as any)
        : null;
    }

    if (!company || !company.is_active) {
      res.status(401).json({ error: 'Invalid Company Code or credentials' });
      return;
    }
    if (!row || !verifyPassword(String(password), row.password_hash)) {
      res.status(401).json({ error: 'Invalid Company Code, email, or password' });
      return;
    }
    const user = getAuthUserByProfileId(row.id);
    if (!user) {
      res.status(403).json({ error: 'Account is deactivated' });
      return;
    }
    const token = createSessionToken(user);
    res.json({ token, user });
  });

  const resetEmailCooldowns = new Map<string, number>();
  const resetIpWindows = new Map<string, { count: number; windowStart: number }>();
  const resetVerifyAttempts = new Map<string, { count: number; windowStart: number }>();
  const RESET_COOLDOWN_MS = 60 * 1000;
  const RESET_WINDOW_MS = 15 * 60 * 1000;
  const RESET_MAX_IP_PER_WINDOW = 10;
  const RESET_MAX_VERIFY_ATTEMPTS = 5;

  function hashResetCode(code: string): string {
    return crypto.createHash('sha256').update(code.trim()).digest('hex');
  }

  function verifyResetCode(submitted: string, storedHash: string | null | undefined): boolean {
    if (!storedHash || !/^\d{6}$/.test(submitted.trim())) return false;
    const candidateHex = hashResetCode(submitted);
    const a = Buffer.from(candidateHex, 'hex');
    const b = Buffer.from(storedHash, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  app.post('/api/auth/request-reset', async (req, res) => {
    const { companyCode, email } = req.body || {};
    const normalizedCode = String(companyCode || '').trim().toUpperCase();
    const normalizedEmail = String(email || '').trim().toLowerCase();

    if (!normalizedCode || !normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      res.status(400).json({ error: 'Valid Company Code and email are required' });
      return;
    }

    const clientIp = String(req.ip || req.socket.remoteAddress || 'unknown');
    const now = Date.now();
    const ipEntry = resetIpWindows.get(clientIp);
    if (!ipEntry || now - ipEntry.windowStart > RESET_WINDOW_MS) {
      resetIpWindows.set(clientIp, { count: 1, windowStart: now });
    } else if (ipEntry.count >= RESET_MAX_IP_PER_WINDOW) {
      res.status(429).json({ error: 'Too many recovery requests. Please wait 15 minutes and try again.' });
      return;
    } else {
      ipEntry.count += 1;
    }

    if (!isResendConfigured()) {
      res.json({
        message: 'Email delivery is not configured yet. Please contact your System Administrator to reset your password under Users & Roles.',
      });
      return;
    }

    const genericSuccessMessage =
      'If that account exists in the company workspace, a 6-digit recovery code has been sent to your email. Please check your inbox and spam folder.';

    const accountKey = `${normalizedCode}:${normalizedEmail}`;
    const lastSentAt = resetEmailCooldowns.get(accountKey);
    if (lastSentAt && now - lastSentAt < RESET_COOLDOWN_MS) {
      res.json({ message: genericSuccessMessage });
      return;
    }
    resetEmailCooldowns.set(accountKey, now);

    let company = db
      .prepare('SELECT id, name, company_code FROM companies WHERE UPPER(company_code) = ? AND is_active = 1')
      .get(normalizedCode) as { id: string; name: string; company_code: string } | undefined;
    let row = company
      ? (db
          .prepare('SELECT id, email, full_name, is_active FROM profiles WHERE company_id = ? AND LOWER(email) = LOWER(?)')
          .get(company.id, normalizedEmail) as { id: string; email: string; full_name: string; is_active: number } | undefined)
      : undefined;

    if (!company || !row) {
      await pullUpdatesFromSupabase(true);
      company = db
        .prepare('SELECT id, name, company_code FROM companies WHERE UPPER(company_code) = ? AND is_active = 1')
        .get(normalizedCode) as { id: string; name: string; company_code: string } | undefined;
      row = company
        ? (db
            .prepare('SELECT id, email, full_name, is_active FROM profiles WHERE company_id = ? AND LOWER(email) = LOWER(?)')
            .get(company.id, normalizedEmail) as { id: string; email: string; full_name: string; is_active: number } | undefined)
        : undefined;
    }

    if (company && row && row.is_active) {
      const resetCode = String(crypto.randomInt(100000, 1000000));
      const expires = new Date(now + RESET_WINDOW_MS).toISOString();
      db.prepare('UPDATE profiles SET reset_token = ?, reset_expires_at = ? WHERE id = ?').run(
        hashResetCode(resetCode),
        expires,
        row.id
      );
      resetVerifyAttempts.delete(accountKey);
      scheduleSupabaseSync();

      const emailResult = await sendPasswordResetEmail({
        to: row.email,
        fullName: row.full_name,
        companyName: company.name,
        companyCode: company.company_code,
        resetCode,
        expiresInMinutes: 15,
      });

      if (!emailResult.sent) {
        console.error('[Resend] Password recovery email failed:', emailResult.error);
      }
    }

    res.json({ message: genericSuccessMessage });
  });

  app.post('/api/auth/reset-password', async (req, res) => {
    const { companyCode, email, code, newPassword } = req.body || {};
    const normalizedCode = String(companyCode || '').trim().toUpperCase();
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const submittedCode = String(code || '').trim();

    if (!normalizedCode || !normalizedEmail || !submittedCode || !newPassword || String(newPassword).length < 8) {
      res.status(400).json({ error: 'Valid Company Code, email, 6-digit recovery code, and 8+ character password required' });
      return;
    }

    const accountKey = `${normalizedCode}:${normalizedEmail}`;
    const now = Date.now();
    const attemptEntry = resetVerifyAttempts.get(accountKey);
    if (attemptEntry && now - attemptEntry.windowStart <= RESET_WINDOW_MS && attemptEntry.count >= RESET_MAX_VERIFY_ATTEMPTS) {
      res.status(429).json({ error: 'Too many invalid attempts. Please request a new recovery code.' });
      return;
    }

    let company = db
      .prepare('SELECT id FROM companies WHERE UPPER(company_code) = ? AND is_active = 1')
      .get(normalizedCode) as { id: string } | undefined;
    let row = company
      ? (db
          .prepare('SELECT * FROM profiles WHERE company_id = ? AND LOWER(email) = LOWER(?)')
          .get(company.id, normalizedEmail) as any)
      : null;

    if (!company || !row) {
      await pullUpdatesFromSupabase(true);
      company = db
        .prepare('SELECT id FROM companies WHERE UPPER(company_code) = ? AND is_active = 1')
        .get(normalizedCode) as { id: string } | undefined;
      row = company
        ? (db
            .prepare('SELECT * FROM profiles WHERE company_id = ? AND LOWER(email) = LOWER(?)')
            .get(company.id, normalizedEmail) as any)
        : null;
    }

    if (!company || !row) {
      res.status(400).json({ error: 'Invalid or expired recovery code' });
      return;
    }

    const expired = !row.reset_expires_at || new Date(row.reset_expires_at).getTime() < now;
    if (expired || !verifyResetCode(submittedCode, row.reset_token)) {
      const nextCount =
        attemptEntry && now - attemptEntry.windowStart <= RESET_WINDOW_MS ? attemptEntry.count + 1 : 1;
      resetVerifyAttempts.set(accountKey, {
        count: nextCount,
        windowStart: attemptEntry && now - attemptEntry.windowStart <= RESET_WINDOW_MS ? attemptEntry.windowStart : now,
      });
      if (nextCount >= RESET_MAX_VERIFY_ATTEMPTS) {
        db.prepare('UPDATE profiles SET reset_token = NULL, reset_expires_at = NULL WHERE id = ?').run(row.id);
        scheduleSupabaseSync();
      }
      res.status(400).json({ error: 'Invalid or expired recovery code' });
      return;
    }

    resetVerifyAttempts.delete(accountKey);
    db.prepare('UPDATE profiles SET password_hash = ?, reset_token = NULL, reset_expires_at = NULL WHERE id = ?').run(
      hashPassword(String(newPassword)),
      row.id
    );
    scheduleSupabaseSync();
    res.json({ message: 'Password updated successfully. You may now sign in.' });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.authUser });
  });

  // ---------------- KIOSK & ROTATING QR ----------------
  app.get('/api/kiosks', (req: AuthedRequest, res) => {
    const rawCode = String(req.query.companyCode || '').trim().toUpperCase();
    let companyId: string | null = null;
    let companyMeta: { id: string; company_code: string; name: string } | undefined;

    if (rawCode) {
      companyMeta = db
        .prepare('SELECT id, company_code, name FROM companies WHERE UPPER(company_code) = ? AND is_active = 1')
        .get(rawCode) as any;
      if (!companyMeta) {
        res.status(404).json({ error: `Company Code "${rawCode}" not found` });
        return;
      }
      companyId = companyMeta.id;
    } else if (req.headers.authorization?.startsWith('Bearer ')) {
      const decoded = verifySessionToken(req.headers.authorization.slice('Bearer '.length).trim());
      if (decoded) {
        const user = getAuthUserByProfileId(decoded.sub);
        if (user && user.companyId === decoded.cid) {
          companyId = user.companyId;
          companyMeta = { id: user.companyId, company_code: user.companyCode, name: user.companyName };
        }
      }
    }

    if (!companyId || !companyMeta) {
      res.status(400).json({ error: 'Company Code is required to load kiosks' });
      return;
    }

    const kiosks = db
      .prepare(`
        SELECT k.*, b.name as branch_name, b.address as branch_address, b.latitude, b.longitude, b.geofence_radius_meters,
               c.company_code, c.name as company_name
        FROM kiosks k
        JOIN branches b ON b.id = k.branch_id
        JOIN companies c ON c.id = k.company_id
        WHERE k.company_id = ?
        ORDER BY k.name ASC
      `)
      .all(companyId);
    res.json({ kiosks, company: { code: companyMeta.company_code, name: companyMeta.name } });
  });

  app.post('/api/kiosks', requireAuth, requireHrOrAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const { code, name, branchId, locationLabel } = req.body || {};
    const cleanCode = String(code || '').trim();
    const cleanName = String(name || '').trim();
    if (!cleanCode || !cleanName || !branchId) {
      res.status(400).json({ error: 'Code, name, and branchId are required' });
      return;
    }
    const branch = db.prepare('SELECT id FROM branches WHERE id = ? AND company_id = ?').get(String(branchId), actor.companyId);
    if (!branch) {
      res.status(404).json({ error: 'Branch not found in your company' });
      return;
    }
    const id = `kiosk-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    try {
      db.prepare('INSERT INTO kiosks (id, company_id, code, name, branch_id, location_label) VALUES (?, ?, ?, ?, ?, ?)').run(
        id, actor.companyId, cleanCode, cleanName, String(branchId), String(locationLabel || 'Main Desk').trim()
      );
    } catch (err: any) {
      if (String(err?.message || '').includes('UNIQUE')) {
        res.status(409).json({ error: `A kiosk with code "${cleanCode}" already exists` });
        return;
      }
      res.status(400).json({ error: err?.message || 'Failed to register kiosk' });
      return;
    }
    recordAudit(actor, 'CREATE_KIOSK', 'kiosk', id, null, { code: cleanCode, name: cleanName, branchId });
    res.status(201).json({ id });
  });

  app.post('/api/kiosk/:kioskId/qr-token', (req, res) => {
    const kiosk = db
      .prepare(`
        SELECT k.*, b.name as branch_name, c.name as company_name, c.company_code
        FROM kiosks k
        JOIN branches b ON b.id = k.branch_id
        JOIN companies c ON c.id = k.company_id
        WHERE k.id = ? AND k.is_active = 1 AND c.is_active = 1
      `)
      .get(req.params.kioskId) as any;
    if (!kiosk) {
      res.status(404).json({ error: 'Active kiosk not found' });
      return;
    }
    const now = Date.now();
    const ttlMs = 20000;
    const expiresAtMs = now + ttlMs;
    const nonce = crypto.randomBytes(12).toString('hex');

    db.prepare('UPDATE kiosks SET last_heartbeat_at = ? WHERE id = ?').run(new Date(now).toISOString(), kiosk.id);
    db.prepare('DELETE FROM qr_tokens WHERE expires_at_ms < ?').run(now - 60000);
    db.prepare('INSERT INTO qr_tokens (nonce, kiosk_id, branch_id, issued_at_ms, expires_at_ms) VALUES (?, ?, ?, ?, ?)').run(
      nonce, kiosk.id, kiosk.branch_id, now, expiresAtMs
    );

    const payloadObj = {
      v: 1,
      n: nonce,
      c: kiosk.company_id,
      k: kiosk.id,
      b: kiosk.branch_id,
      iat: now,
      exp: expiresAtMs,
    };
    const encoded = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
    const sig = signPayload(encoded, QR_SECRET);
    const tokenString = `CAPTDTR.${encoded}.${sig}`;

    res.json({
      token: tokenString,
      nonce,
      companyId: kiosk.company_id,
      companyName: kiosk.company_name,
      kioskId: kiosk.id,
      kioskName: kiosk.name,
      branchId: kiosk.branch_id,
      branchName: kiosk.branch_name,
      issuedAtMs: now,
      expiresAtMs,
      ttlSeconds: 20,
    });
  });

  app.get('/api/kiosk/:kioskId/recent', (req, res) => {
    const rows = db
      .prepare(`
        SELECT ar.id, ar.punch_type, ar.punch_method, ar.server_timestamp, ar.verification_status, ar.late_minutes,
               e.first_name || ' ' || e.last_name as employee_name, e.employee_number, e.profile_photo_url
        FROM attendance_records ar
        JOIN employees e ON e.id = ar.employee_id
        WHERE ar.kiosk_id = ?
        ORDER BY ar.server_timestamp DESC
        LIMIT 12
      `)
      .all(req.params.kioskId);
    res.json({ recent: rows });
  });

  // ---------------- ATTENDANCE CHALLENGE & PUNCH ----------------
  app.get('/api/attendance/challenge', (_req, res) => {
    const posePrompt = POSE_CHALLENGES[crypto.randomInt(0, POSE_CHALLENGES.length)];
    res.json({
      posePrompt,
      serverTime: new Date().toISOString(),
    });
  });

  function verifyAndConsumeQrToken(tokenString: string): { valid: boolean; reason?: string; kioskId?: string; branchId?: string; nonce?: string; scanTimestampMs?: number } {
    if (!tokenString || !tokenString.startsWith('CAPTDTR.')) {
      return { valid: false, reason: 'Unrecognized QR code format' };
    }
    const parts = tokenString.split('.');
    if (parts.length !== 3) return { valid: false, reason: 'Malformed QR signature' };
    const [, encoded, sig] = parts;
    const expected = signPayload(encoded, QR_SECRET);
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return { valid: false, reason: 'Invalid QR cryptographic signature' };
    }
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    const row = db.prepare('SELECT * FROM qr_tokens WHERE nonce = ?').get(payload.n) as any;
    if (!row) return { valid: false, reason: 'QR token expired or unknown' };
    if (row.used_at_ms) return { valid: false, reason: 'QR token already used (single-use replay blocked)' };
    if (Date.now() > row.expires_at_ms + 40000) {
      // Allow grace for selfie camera capture after scanning a 20s rotating QR
      return { valid: false, reason: 'QR code expired. Please scan the latest QR on the kiosk.' };
    }
    return { valid: true, kioskId: row.kiosk_id, branchId: row.branch_id, nonce: row.nonce, scanTimestampMs: Date.now() };
  }

  function runInTransaction<T>(fn: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  function formatUtcTimeShort(isoTs: string, timeZone = 'Asia/Manila'): string {
    return formatCompanyTimeShort(isoTs, timeZone);
  }

  function computePunchLateMinutes(
    companyId: string,
    assignedSchedule: any | null,
    punchType: string,
    workDate: string,
    serverTs: string
  ): number {
    if (punchType !== 'time_in' && punchType !== 'break_end') return 0;
    const isHoliday = Boolean(
      db.prepare('SELECT id FROM holidays WHERE company_id = ? AND holiday_date = ? LIMIT 1').get(companyId, workDate)
    );
    if (isHoliday) return 0;

    const policy = db.prepare('SELECT default_grace_minutes, rounding_rule_minutes FROM payroll_policies WHERE company_id = ? LIMIT 1').get(companyId) as any;
    const allSchedules = db.prepare('SELECT * FROM work_schedules WHERE company_id = ?').all(companyId) as any[];
    const eff = resolveEffectiveScheduleForDate(
      assignedSchedule,
      allSchedules,
      workDate,
      policy?.default_grace_minutes ?? 15,
      policy?.rounding_rule_minutes ?? 0
    );

    if (eff.shiftType === 'flexi' || eff.isRestDay) return 0;

    const companyTz = getCompanyTimezone(companyId);
    const rawCurMin = getCompanyMinutesOfDay(serverTs, companyTz);
    const curMin = eff.roundingMinutes > 1 ? Math.round(rawCurMin / eff.roundingMinutes) * eff.roundingMinutes : rawCurMin;

    if (punchType === 'time_in') {
      const schedAmIn = parseHHMM(eff.amIn);
      return curMin > schedAmIn + eff.graceMinutes ? curMin - schedAmIn : 0;
    }

    if (punchType === 'break_end' && eff.pmIn) {
      let schedPmIn = parseHHMM(eff.pmIn);
      const schedAmIn = parseHHMM(eff.amIn);
      let adjCurMin = curMin;
      if (eff.shiftType === 'night' && adjCurMin < schedAmIn) adjCurMin += 1440;
      if (eff.shiftType === 'night' && schedPmIn < schedAmIn) schedPmIn += 1440;
      return adjCurMin > schedPmIn + eff.graceMinutes ? adjCurMin - schedPmIn : 0;
    }

    return 0;
  }

  function recalculateStoredLateMinutes() {
    const rows = db
      .prepare(`
        SELECT ar.id, ar.punch_type, ar.work_date, ar.server_timestamp, ar.late_minutes,
               e.company_id, sa.schedule_id as assigned_schedule_id
        FROM attendance_records ar
        JOIN employees e ON e.id = ar.employee_id
        LEFT JOIN schedule_assignments sa ON sa.employee_id = e.id
        WHERE ar.punch_type IN ('time_in', 'break_end')
      `)
      .all() as any[];

    let updated = 0;
    const updStmt = db.prepare('UPDATE attendance_records SET late_minutes = ? WHERE id = ?');
    for (const r of rows) {
      const sched = r.assigned_schedule_id
        ? db.prepare('SELECT * FROM work_schedules WHERE id = ?').get(r.assigned_schedule_id)
        : null;
      const computed = computePunchLateMinutes(r.company_id, sched, r.punch_type, r.work_date, r.server_timestamp);
      // Only backfill previously-zero late_minutes so manual admin overrides stay untouched
      if ((r.late_minutes || 0) === 0 && computed > 0) {
        updStmt.run(computed, r.id);
        updated += 1;
      }
    }
    if (updated > 0) {
      console.log(`[DTR] Recalculated timezone-accurate late_minutes for ${updated} attendance record(s).`);
      scheduleSupabaseSync();
    }
  }
  recalculateStoredLateMinutes();

  function validatePunchSequenceAndDuplicates(
    emp: { id: string; company_id?: string | null; shift_type?: string | null },
    punchType: string,
    effectiveMs: number
  ): { ok: true; workDate: string; serverTs: string } | { ok: false; status: number; code: string; error: string } {
    const empCompanyId =
      emp.company_id ||
      ((db.prepare('SELECT company_id FROM employees WHERE id = ?').get(emp.id) as { company_id?: string } | undefined)?.company_id ?? null);
    const companyTz = getCompanyTimezone(empCompanyId);
    const serverTs = new Date(effectiveMs).toISOString();
    let targetWorkDate = getCompanyDateString(effectiveMs, companyTz);

    // Night shift overnight support: if clocking OUT and there is no time_in today,
    // check if yesterday has an unclosed night-shift time_in.
    if (punchType === 'time_out' && emp.shift_type === 'night') {
      const todayRecs = db
        .prepare(`SELECT punch_type FROM attendance_records WHERE employee_id = ? AND work_date = ? AND verification_status != 'rejected'`)
        .all(emp.id, targetWorkDate) as any[];
      const hasInToday = todayRecs.some((r) => r.punch_type === 'time_in');
      if (!hasInToday) {
        const prevDate = getCompanyDateString(effectiveMs - 24 * 60 * 60 * 1000, companyTz);
        const prevRecs = db
          .prepare(`SELECT punch_type FROM attendance_records WHERE employee_id = ? AND work_date = ? AND verification_status != 'rejected'`)
          .all(emp.id, prevDate) as any[];
        const prevHasIn = prevRecs.some((r) => r.punch_type === 'time_in');
        const prevHasOut = prevRecs.some((r) => r.punch_type === 'time_out');
        if (prevHasIn && !prevHasOut) {
          targetWorkDate = prevDate;
        }
      }
    }

    const activeRecs = db
      .prepare(`
        SELECT id, punch_type, server_timestamp
        FROM attendance_records
        WHERE employee_id = ? AND work_date = ? AND verification_status != 'rejected'
        ORDER BY server_timestamp ASC
      `)
      .all(emp.id, targetWorkDate) as any[];

    const existingIn = activeRecs.find((r) => r.punch_type === 'time_in');
    const existingBreakStart = activeRecs.find((r) => r.punch_type === 'break_start');
    const existingBreakEnd = activeRecs.find((r) => r.punch_type === 'break_end');
    const existingOut = [...activeRecs].reverse().find((r) => r.punch_type === 'time_out');
    const lastPunch = activeRecs[activeRecs.length - 1];

    if (punchType === 'time_in') {
      if (existingIn) {
        return {
          ok: false,
          status: 409,
          code: 'DUPLICATE_TIME_IN',
          error: `Duplicate Time In blocked: You already clocked IN on ${targetWorkDate} (${formatUtcTimeShort(existingIn.server_timestamp, companyTz)}). You cannot Time In twice on the same date.`,
        };
      }
      if (existingOut) {
        return {
          ok: false,
          status: 409,
          code: 'SHIFT_ALREADY_COMPLETED',
          error: `Shift already completed on ${targetWorkDate}. Cannot record AM Time In after Final Time Out.`,
        };
      }
    } else if (punchType === 'break_start') {
      if (existingOut) {
        return {
          ok: false,
          status: 409,
          code: 'SHIFT_ALREADY_COMPLETED',
          error: `Shift already completed on ${targetWorkDate}. Cannot record Morning Time Out after Final Time Out.`,
        };
      }
      if (existingBreakStart) {
        return {
          ok: false,
          status: 409,
          code: 'DUPLICATE_AM_OUT',
          error: `Duplicate Morning Time Out blocked: You already clocked out for lunch on ${targetWorkDate} (${formatUtcTimeShort(existingBreakStart.server_timestamp, companyTz)}).`,
        };
      }
      if (existingIn) {
        const inMs = new Date(existingIn.server_timestamp).getTime();
        if (!Number.isNaN(inMs) && effectiveMs < inMs) {
          return {
            ok: false,
            status: 400,
            code: 'INVALID_TIME_ORDER',
            error: 'Morning Time Out cannot be earlier than your Morning Time In.',
          };
        }
      }
    } else if (punchType === 'break_end') {
      // Allow PM Time In even if employee forgot AM Time In or AM Time Out (forgotten slots stay blank)
      if (existingOut) {
        return {
          ok: false,
          status: 409,
          code: 'SHIFT_ALREADY_COMPLETED',
          error: `Shift already completed on ${targetWorkDate}. Cannot record Afternoon Time In after Final Time Out.`,
        };
      }
      if (existingBreakEnd) {
        return {
          ok: false,
          status: 409,
          code: 'DUPLICATE_PM_IN',
          error: `Duplicate Afternoon Time In blocked: You already clocked back IN on ${targetWorkDate} (${formatUtcTimeShort(existingBreakEnd.server_timestamp, companyTz)}).`,
        };
      }
      const refPunch = existingBreakStart || existingIn;
      if (refPunch) {
        const refMs = new Date(refPunch.server_timestamp).getTime();
        if (!Number.isNaN(refMs) && effectiveMs < refMs) {
          return {
            ok: false,
            status: 400,
            code: 'INVALID_TIME_ORDER',
            error: 'Afternoon Time In cannot be earlier than your previous punch.',
          };
        }
      }
    } else if (punchType === 'time_out') {
      // Allow PM Time Out even if employee forgot earlier punches (forgotten slots stay blank)
      if (existingOut) {
        return {
          ok: false,
          status: 409,
          code: 'DUPLICATE_TIME_OUT',
          error: `Duplicate Time Out blocked: You already clocked OUT on ${targetWorkDate} (${formatUtcTimeShort(existingOut.server_timestamp, companyTz)}). Your shift for this date is already complete.`,
        };
      }
      const lastMs = lastPunch ? new Date(lastPunch.server_timestamp).getTime() : NaN;
      if (!Number.isNaN(lastMs) && effectiveMs < lastMs) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_TIME_ORDER',
          error: `Time Out cannot be earlier than your previous punch (${formatUtcTimeShort(lastPunch.server_timestamp, companyTz)}).`,
        };
      }
    }

    return { ok: true, workDate: targetWorkDate, serverTs };
  }

  function resolveOrCreateDevice(
    empId: string,
    companyId: string,
    deviceFingerprint: string,
    deviceLabel: string,
    platform: string,
    allowReRequest = false
  ): { device: any; created: boolean } {
    const fp = String(deviceFingerprint).trim();
    const label = String(deviceLabel || 'Web Browser').trim();
    const plat = String(platform || 'Mobile Web').trim();
    const now = new Date().toISOString();

    const existing = db
      .prepare('SELECT * FROM registered_devices WHERE employee_id = ? AND device_fingerprint = ?')
      .get(empId, fp) as any;

    if (existing) {
      if (existing.status === 'revoked' && allowReRequest) {
        db.prepare(`
          UPDATE registered_devices
          SET status = 'pending', approved_by = NULL, approved_at = NULL, device_label = ?, platform = ?, last_seen_at = ?
          WHERE id = ?
        `).run(label, plat, now, existing.id);
        broadcastEvent('device:pending', { employeeId: empId, deviceLabel: label }, companyId);
      } else {
        db.prepare('UPDATE registered_devices SET last_seen_at = ?, device_label = ? WHERE id = ?').run(now, label, existing.id);
      }
      return { device: db.prepare('SELECT * FROM registered_devices WHERE id = ?').get(existing.id), created: false };
    }

    // Deduplicate same-OS/same-browser pending entries (e.g., if viewport or screen orientation shifted)
    const pendingSameType = db
      .prepare(`
        SELECT * FROM registered_devices
        WHERE employee_id = ? AND status = 'pending' AND LOWER(device_label) = LOWER(?) AND LOWER(platform) = LOWER(?)
        ORDER BY created_at DESC LIMIT 1
      `)
      .get(empId, label, plat) as any;

    if (pendingSameType) {
      try {
        db.prepare('UPDATE registered_devices SET device_fingerprint = ?, last_seen_at = ? WHERE id = ?').run(
          fp,
          now,
          pendingSameType.id
        );
      } catch {
        db.prepare('UPDATE registered_devices SET last_seen_at = ? WHERE id = ?').run(now, pendingSameType.id);
      }
      return { device: db.prepare('SELECT * FROM registered_devices WHERE id = ?').get(pendingSameType.id), created: false };
    }

    const id = `dev-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    try {
      db.prepare(`
        INSERT INTO registered_devices (id, employee_id, device_fingerprint, device_label, platform, status, last_seen_at)
        VALUES (?, ?, ?, ?, ?, 'pending', ?)
      `).run(id, empId, fp, label, plat, now);
      broadcastEvent('device:pending', { employeeId: empId, deviceLabel: label }, companyId);
      return { device: db.prepare('SELECT * FROM registered_devices WHERE id = ?').get(id), created: true };
    } catch {
      const fallback = db
        .prepare('SELECT * FROM registered_devices WHERE employee_id = ? AND device_fingerprint = ?')
        .get(empId, fp);
      return { device: fallback, created: false };
    }
  }

  // Pre-check whether an employee can punch before opening camera/pose flow
  app.get('/api/attendance/validate-punch', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (!user.employeeId) {
      res.status(400).json({ error: 'No employee profile linked to this account' });
      return;
    }
    const punchType = String(req.query.punchType || 'time_in');
    if (!['time_in', 'time_out', 'break_start', 'break_end'].includes(punchType)) {
      res.status(400).json({ error: 'Invalid punch type' });
      return;
    }
    const emp = db
      .prepare(`
        SELECT e.id, e.employment_status, ws.shift_type
        FROM employees e
        LEFT JOIN schedule_assignments sa ON sa.employee_id = e.id
        LEFT JOIN work_schedules ws ON ws.id = sa.schedule_id
        WHERE e.id = ?
      `)
      .get(user.employeeId) as any;

    if (!emp || emp.employment_status === 'resigned') {
      res.status(403).json({ error: 'Employee account is inactive or resigned' });
      return;
    }

    const check = validatePunchSequenceAndDuplicates(emp, punchType, Date.now());
    if (!check.ok) {
      res.status(check.status).json({ error: check.error, code: check.code });
      return;
    }
    res.json({ ok: true, workDate: check.workDate });
  });

  app.post('/api/attendance/punch', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (!user.employeeId) {
      res.status(400).json({ error: 'No employee profile linked to this account' });
      return;
    }

    const {
      qrToken,
      punchType,
      latitude,
      longitude,
      deviceFingerprint,
      deviceLabel,
      platform,
      posePrompt,
      frameNeutralUrl,
      framePoseUrl,
      livenessMotionScore,
      scanCapturedAtMs,
      faceDescriptor,
      faceDetected,
    } = req.body || {};

    if (!['time_in', 'time_out', 'break_start', 'break_end'].includes(punchType)) {
      res.status(400).json({ error: 'Invalid punch type' });
      return;
    }

    const emp = db
      .prepare(`
        SELECT e.*, b.name as branch_name, b.latitude as branch_lat, b.longitude as branch_lng, b.geofence_radius_meters,
               sa.schedule_id as assigned_schedule_id,
               ws.shift_type
        FROM employees e
        JOIN branches b ON b.id = e.branch_id
        LEFT JOIN schedule_assignments sa ON sa.employee_id = e.id
        LEFT JOIN work_schedules ws ON ws.id = sa.schedule_id
        WHERE e.id = ?
      `)
      .get(user.employeeId) as any;

    if (!emp || emp.employment_status === 'resigned') {
      res.status(403).json({ error: 'Employee account is inactive or resigned.' });
      return;
    }

    const policy = db.prepare('SELECT * FROM payroll_policies WHERE company_id = ? LIMIT 1').get(user.companyId) as any;

    // 1. Validate rotating QR token
    const qrCheck = verifyAndConsumeQrToken(String(qrToken || ''));
    if (!qrCheck.valid) {
      res.status(400).json({ error: qrCheck.reason || 'QR verification failed', code: 'QR_INVALID' });
      return;
    }

    // 2. Geofencing & company isolation check
    const targetBranch = db.prepare('SELECT * FROM branches WHERE id = ?').get(qrCheck.branchId ?? null) as any;
    if (!targetBranch || targetBranch.company_id !== user.companyId) {
      res.status(403).json({
        error: 'This QR kiosk belongs to a different company workspace.',
        code: 'COMPANY_MISMATCH',
      });
      return;
    }
    let distanceMeters: number | null = null;
    const flagsToCreate: { type: string; severity: 'low' | 'medium' | 'high'; reason: string }[] = [];

    if (typeof latitude === 'number' && typeof longitude === 'number' && targetBranch) {
      distanceMeters = haversineMeters(latitude, longitude, targetBranch.latitude, targetBranch.longitude);
      if (distanceMeters > targetBranch.geofence_radius_meters) {
        if (policy?.geofence_strict_mode && !emp.allow_field_exception) {
          res.status(403).json({
            error: `You're about ${(distanceMeters / 1000).toFixed(1)} km from ${targetBranch.name}. Clock in at the office, or ask HR for a field exception.`,
            code: 'OUTSIDE_GEOFENCE',
            distanceMeters,
            branchName: targetBranch.name,
          });
          return;
        }
        flagsToCreate.push({
          type: 'outside_geofence',
          severity: 'high',
          reason: `Clocked in ${(distanceMeters / 1000).toFixed(2)} km outside ${targetBranch.name} (field exception / soft geofence).`,
        });
      }
    }

    // Compute authoritative timestamp before duplicate & sequence validation
    const nowMs = Date.now();
    const effectiveMs =
      typeof scanCapturedAtMs === 'number' && scanCapturedAtMs <= nowMs && nowMs - scanCapturedAtMs <= 45000
        ? scanCapturedAtMs
        : nowMs;

    // 3. Same-date duplicate Time In / Time Out & sequence validation (before consuming QR or creating flags)
    const seqCheck = validatePunchSequenceAndDuplicates(emp, punchType, effectiveMs);
    if (!seqCheck.ok) {
      res.status(seqCheck.status).json({ error: seqCheck.error, code: seqCheck.code });
      return;
    }

    // 4. Impossible jump check against previous punch
    const lastPunch = db
      .prepare(`
        SELECT ar.server_timestamp, ae.latitude, ae.longitude
        FROM attendance_records ar
        JOIN attendance_evidence ae ON ae.attendance_id = ar.id
        WHERE ar.employee_id = ? AND ae.latitude IS NOT NULL
        ORDER BY ar.server_timestamp DESC LIMIT 1
      `)
      .get(emp.id) as any;

    if (lastPunch && typeof latitude === 'number' && typeof longitude === 'number') {
      const jumpMeters = haversineMeters(latitude, longitude, lastPunch.latitude, lastPunch.longitude);
      const elapsedHours = Math.max(0.01, (Date.now() - new Date(lastPunch.server_timestamp).getTime()) / 3600000);
      const speedKmh = (jumpMeters / 1000) / elapsedHours;
      if (jumpMeters > 3000 && speedKmh > 180) {
        flagsToCreate.push({
          type: 'impossible_jump',
          severity: 'high',
          reason: `Impossible jump from last punch: ${(jumpMeters / 1000).toFixed(2)} km away in ${Math.round(elapsedHours * 60)} min.`,
        });
      }
    }

    // 5. Registered device check (deduplicated)
    let deviceId: string | null = null;
    if (deviceFingerprint) {
      const resolved = resolveOrCreateDevice(
        emp.id,
        user.companyId,
        String(deviceFingerprint),
        String(deviceLabel || 'Web Browser'),
        String(platform || 'Mobile Web'),
        false
      );
      const dev = resolved.device;
      if (dev) {
        deviceId = dev.id;
        if (dev.status === 'revoked') {
          res.status(403).json({ error: 'This device has been revoked by HR. Please contact your administrator.', code: 'DEVICE_REVOKED' });
          return;
        }
        if (resolved.created) {
          flagsToCreate.push({
            type: 'unregistered_device',
            severity: 'medium',
            reason: `New unrecognized device "${dev.device_label}" awaiting HR approval.`,
          });
        } else if (dev.status === 'pending' && policy?.require_registered_device) {
          flagsToCreate.push({
            type: 'unregistered_device',
            severity: 'medium',
            reason: `Device "${dev.device_label}" is still pending HR approval.`,
          });
        }
      }
    }

    // 6. Selfie liveness motion check
    const motionScore = typeof livenessMotionScore === 'number' ? livenessMotionScore : 0;
    const minScore = policy?.min_liveness_motion_score ?? 1.5;
    if (policy?.require_selfie_pose && motionScore < minScore) {
      flagsToCreate.push({
        type: 'low_liveness_motion',
        severity: 'high',
        reason: `Selfie didn't move (photo of a photo?): Motion score ${motionScore.toFixed(1)} is below ${minScore.toFixed(1)}.`,
      });
    }

    // 7. Server-side Face ID matching (never trusts client boolean match claims)
    const faceResult = verifyEmployeeFace(policy, emp, faceDescriptor, faceDetected);
    if (faceResult.flag) {
      flagsToCreate.push(faceResult.flag);
    }

    // Atomically re-verify duplicate/QR state and persist attendance + evidence + flags
    const attId = `att-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const serverTs = seqCheck.serverTs;
    const workDate = seqCheck.workDate;

    const assignedSched = emp.assigned_schedule_id
      ? db.prepare('SELECT * FROM work_schedules WHERE id = ?').get(emp.assigned_schedule_id)
      : null;
    const lateMinutes = computePunchLateMinutes(user.companyId, assignedSched, punchType, workDate, serverTs);

    const verificationStatus = flagsToCreate.length > 0 ? 'flagged' : 'verified';
    const safeNeutralUrl = isSafeEvidenceImage(frameNeutralUrl, emp.profile_photo_url);
    const safePoseUrl = isSafeEvidenceImage(framePoseUrl, emp.profile_photo_url);

    const txResult = runInTransaction(() => {
      const recheck = validatePunchSequenceAndDuplicates(emp, punchType, effectiveMs);
      if (!recheck.ok) {
        return recheck;
      }

      const consumeRes = db
        .prepare('UPDATE qr_tokens SET used_at_ms = ?, used_by_employee_id = ? WHERE nonce = ? AND used_at_ms IS NULL')
        .run(Date.now(), emp.id, qrCheck.nonce ?? null);
      if (consumeRes.changes === 0) {
        return { ok: false as const, status: 400, code: 'QR_INVALID', error: 'QR token already used (single-use replay blocked)' };
      }

      db.prepare(`
        INSERT INTO attendance_records (
          id, employee_id, branch_id, kiosk_id, work_date, punch_type, punch_method,
          server_timestamp, verification_status, late_minutes
        ) VALUES (?, ?, ?, ?, ?, ?, 'kiosk_qr', ?, ?, ?)
      `).run(attId, emp.id, qrCheck.branchId ?? emp.branch_id, qrCheck.kioskId ?? null, workDate, punchType, serverTs, verificationStatus, lateMinutes);

      db.prepare(`
        INSERT INTO attendance_evidence (
          id, attendance_id, device_id, qr_nonce, pose_prompt, frame_neutral_url, frame_pose_url,
          liveness_motion_score, latitude, longitude, geofence_distance_meters,
          face_match_status, face_match_score, face_distance
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `ev-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        attId,
        deviceId,
        qrCheck.nonce ?? null,
        String(posePrompt || 'Look at camera'),
        safeNeutralUrl,
        safePoseUrl,
        motionScore,
        typeof latitude === 'number' ? latitude : null,
        typeof longitude === 'number' ? longitude : null,
        distanceMeters,
        faceResult.status,
        faceResult.score,
        faceResult.distance
      );

      for (const fl of flagsToCreate) {
        db.prepare(`
          INSERT INTO attendance_flags (id, attendance_id, employee_id, flag_type, severity, reason)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(`flg-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, attId, emp.id, fl.type, fl.severity, fl.reason);
      }

      return { ok: true as const };
    });

    if (!txResult.ok) {
      res.status(txResult.status).json({ error: txResult.error, code: txResult.code });
      return;
    }

    scheduleSupabaseSync();

    const createdRecord = db
      .prepare(`
        SELECT ar.*, e.first_name || ' ' || e.last_name as employee_name, e.employee_number, e.profile_photo_url,
               b.name as branch_name, k.name as kiosk_name,
               ae.face_match_status, ae.face_match_score, ae.face_distance
        FROM attendance_records ar
        JOIN employees e ON e.id = ar.employee_id
        JOIN branches b ON b.id = ar.branch_id
        LEFT JOIN kiosks k ON k.id = ar.kiosk_id
        LEFT JOIN attendance_evidence ae ON ae.attendance_id = ar.id
        WHERE ar.id = ?
      `)
      .get(attId);

    broadcastEvent('attendance:punch', createdRecord, user.companyId);

    res.status(201).json({
      record: createdRecord,
      flagged: flagsToCreate.length > 0,
      flags: flagsToCreate,
      faceMatch: {
        status: faceResult.status,
        score: faceResult.score,
        distance: faceResult.distance,
      },
    });
  });

  // Pre-validate Kiosk PIN credentials + duplicate/sequence check before selfie pose
  app.post('/api/kiosk/pin-validate', (req, res) => {
    const { employeeNumber, pin, kioskId, punchType } = req.body || {};
    if (!employeeNumber || !pin || !kioskId || !punchType) {
      res.status(400).json({ error: 'Employee number, PIN, kioskId, and punchType are required' });
      return;
    }
    if (!['time_in', 'time_out', 'break_start', 'break_end'].includes(punchType)) {
      res.status(400).json({ error: 'Invalid punch type' });
      return;
    }
    const kiosk = db.prepare('SELECT * FROM kiosks WHERE id = ? AND is_active = 1').get(String(kioskId)) as any;
    if (!kiosk) {
      res.status(404).json({ error: 'Kiosk not found' });
      return;
    }
    const emp = db
      .prepare(`
        SELECT e.*, ws.shift_type
        FROM employees e
        LEFT JOIN schedule_assignments sa ON sa.employee_id = e.id
        LEFT JOIN work_schedules ws ON ws.id = sa.schedule_id
        WHERE e.company_id = ? AND e.employee_number = ? AND e.employment_status != 'resigned'
      `)
      .get(kiosk.company_id, String(employeeNumber).trim()) as any;
    if (!emp || emp.pin_hash !== hashPin(String(pin).trim())) {
      res.status(401).json({ error: 'Invalid employee number or PIN' });
      return;
    }
    const seqCheck = validatePunchSequenceAndDuplicates(emp, punchType, Date.now());
    if (!seqCheck.ok) {
      res.status(seqCheck.status).json({ error: seqCheck.error, code: seqCheck.code });
      return;
    }
    res.json({ ok: true, employeeName: `${emp.first_name} ${emp.last_name}`, workDate: seqCheck.workDate });
  });

  // Kiosk PIN Punch (supports online and offline PIN sync!)
  app.post('/api/kiosk/pin-punch', (req, res) => {
    const {
      employeeNumber,
      pin,
      kioskId,
      punchType,
      posePrompt,
      frameNeutralUrl,
      framePoseUrl,
      livenessMotionScore,
      offlineCapturedAt,
      faceDescriptor,
      faceDetected,
    } = req.body || {};
    if (!employeeNumber || !pin || !kioskId || !punchType) {
      res.status(400).json({ error: 'Employee number, PIN, kioskId, and punchType are required' });
      return;
    }
    if (!['time_in', 'time_out', 'break_start', 'break_end'].includes(punchType)) {
      res.status(400).json({ error: 'Invalid punch type' });
      return;
    }

    const kiosk = db.prepare('SELECT * FROM kiosks WHERE id = ? AND is_active = 1').get(String(kioskId)) as any;
    if (!kiosk) {
      res.status(404).json({ error: 'Kiosk not found' });
      return;
    }

    const emp = db
      .prepare(`
        SELECT e.*, sa.schedule_id as assigned_schedule_id, ws.shift_type
        FROM employees e
        LEFT JOIN schedule_assignments sa ON sa.employee_id = e.id
        LEFT JOIN work_schedules ws ON ws.id = sa.schedule_id
        WHERE e.company_id = ? AND e.employee_number = ? AND e.employment_status != 'resigned'
      `)
      .get(kiosk.company_id, String(employeeNumber).trim()) as any;
    if (!emp || emp.pin_hash !== hashPin(String(pin).trim())) {
      res.status(401).json({ error: 'Invalid employee number or PIN' });
      return;
    }

    const isOfflineSync = Boolean(offlineCapturedAt);
    let effectiveMs = Date.now();
    if (isOfflineSync) {
      const parsedMs = new Date(offlineCapturedAt).getTime();
      if (Number.isNaN(parsedMs) || parsedMs > Date.now() + 300000) {
        res.status(400).json({ error: 'Invalid offline capture timestamp' });
        return;
      }
      effectiveMs = parsedMs;
    }

    const policy = db.prepare('SELECT * FROM payroll_policies WHERE company_id = ? LIMIT 1').get(kiosk.company_id) as any;
    const faceResult = verifyEmployeeFace(policy, emp, faceDescriptor, faceDetected);
    const flagsToCreate: { type: string; severity: 'low' | 'medium' | 'high'; reason: string }[] = [];
    if (faceResult.flag) {
      flagsToCreate.push(faceResult.flag);
    }

    const attId = `att-pin-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const motionScore = typeof livenessMotionScore === 'number' ? livenessMotionScore : 4.2;
    const safeNeutralUrl = isSafeEvidenceImage(frameNeutralUrl, emp.profile_photo_url);
    const safePoseUrl = isSafeEvidenceImage(framePoseUrl, emp.profile_photo_url);
    const assignedSched = emp.assigned_schedule_id
      ? db.prepare('SELECT * FROM work_schedules WHERE id = ?').get(emp.assigned_schedule_id)
      : null;

    const txResult = runInTransaction(() => {
      const seqCheck = validatePunchSequenceAndDuplicates(emp, punchType, effectiveMs);
      if (!seqCheck.ok) {
        return seqCheck;
      }

      const { workDate, serverTs } = seqCheck;
      const lateMinutes = computePunchLateMinutes(kiosk.company_id, assignedSched, punchType, workDate, serverTs);

      if (isOfflineSync) {
        flagsToCreate.push({
          type: 'offline_sync_review',
          severity: 'low',
          reason: `Offline PIN punch captured at ${serverTs} and synced upon reconnect.`,
        });
      }

      const verificationStatus = flagsToCreate.length > 0 ? 'flagged' : 'verified';

      db.prepare(`
        INSERT INTO attendance_records (
          id, employee_id, branch_id, kiosk_id, work_date, punch_type, punch_method,
          server_timestamp, verification_status, late_minutes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        attId, emp.id, kiosk.branch_id, kiosk.id, workDate, punchType,
        isOfflineSync ? 'offline_pin_sync' : 'kiosk_pin', serverTs, verificationStatus, lateMinutes
      );

      db.prepare(`
        INSERT INTO attendance_evidence (
          id, attendance_id, pose_prompt, frame_neutral_url, frame_pose_url, liveness_motion_score,
          face_match_status, face_match_score, face_distance
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `ev-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        attId,
        String(posePrompt || 'PIN Kiosk Selfie'),
        safeNeutralUrl,
        safePoseUrl,
        motionScore,
        faceResult.status,
        faceResult.score,
        faceResult.distance
      );

      for (const fl of flagsToCreate) {
        db.prepare(`
          INSERT INTO attendance_flags (id, attendance_id, employee_id, flag_type, severity, reason)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(`flg-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, attId, emp.id, fl.type, fl.severity, fl.reason);
      }

      return { ok: true as const };
    });

    if (!txResult.ok) {
      res.status(txResult.status).json({ error: txResult.error, code: txResult.code });
      return;
    }

    scheduleSupabaseSync();

    const record = db
      .prepare(`
        SELECT ar.*, e.first_name || ' ' || e.last_name as employee_name, e.employee_number, e.profile_photo_url,
               b.name as branch_name, k.name as kiosk_name,
               ae.face_match_status, ae.face_match_score, ae.face_distance
        FROM attendance_records ar
        JOIN employees e ON e.id = ar.employee_id
        JOIN branches b ON b.id = ar.branch_id
        LEFT JOIN kiosks k ON k.id = ar.kiosk_id
        LEFT JOIN attendance_evidence ae ON ae.attendance_id = ar.id
        WHERE ar.id = ?
      `)
      .get(attId);

    broadcastEvent('attendance:punch', record, kiosk.company_id);
    res.status(201).json({
      record,
      flagged: flagsToCreate.length > 0,
      flags: flagsToCreate,
      faceMatch: {
        status: faceResult.status,
        score: faceResult.score,
        distance: faceResult.distance,
      },
    });
  });

  app.post('/api/attendance/:id/undo', requireAuth, (req: AuthedRequest, res) => {
    const rec = db.prepare('SELECT * FROM attendance_records WHERE id = ?').get(req.params.id) as any;
    if (!rec || rec.employee_id !== req.authUser!.employeeId) {
      res.status(404).json({ error: 'Record not found' });
      return;
    }
    const elapsed = Date.now() - new Date(rec.created_at + 'Z').getTime();
    if (elapsed > 60000) {
      res.status(400).json({ error: 'Undo window (30s) has expired. Submit a correction request instead.' });
      return;
    }
    db.prepare('DELETE FROM attendance_records WHERE id = ?').run(rec.id);
    recordAudit(req.authUser!, 'UNDO_RECENT_PUNCH', 'attendance_record', rec.id, rec, null);
    broadcastEvent('attendance:undo', { id: rec.id }, req.authUser!.companyId);
    res.json({ undone: true });
  });

  // ---------------- EMPLOYEE PORTAL DATA ----------------
  app.get('/api/employee/me/summary', requireAuth, (req: AuthedRequest, res) => {
    let empId = req.authUser!.employeeId;
    if (!empId) {
      const recovered = ensureEmployeeRecordForProfile(req.authUser!.id, req.authUser!.companyId);
      if (recovered?.id) {
        empId = recovered.id;
      }
    }
    if (!empId) {
      res.status(404).json({
        error: 'No attendance profile is linked to this account yet. Enable "Create attendance & DTR profile" for this user in Users & Role-Based Access.',
      });
      return;
    }
    const employee = db
      .prepare(`
        SELECT e.*, d.name as department_name, b.name as branch_name, b.address as branch_address,
               b.latitude as branch_lat, b.longitude as branch_lng, b.geofence_radius_meters,
               sa.schedule_id as assigned_schedule_id,
               ws.name as schedule_name, ws.shift_type, ws.start_time, ws.end_time,
               ws.am_in, ws.am_out, ws.pm_in, ws.pm_out, ws.working_days,
               ws.is_compressed, ws.friday_follows_normal, ws.break_minutes, ws.grace_period_minutes
        FROM employees e
        LEFT JOIN departments d ON d.id = e.department_id
        LEFT JOIN branches b ON b.id = e.branch_id
        LEFT JOIN schedule_assignments sa ON sa.employee_id = e.id
        LEFT JOIN work_schedules ws ON ws.id = sa.schedule_id
        WHERE e.id = ? AND e.company_id = ?
      `)
      .get(empId, req.authUser!.companyId) as any;

    if (!employee) {
      res.status(404).json({
        error: 'No attendance profile is linked to this account yet. Enable "Create attendance & DTR profile" for this user in Users & Role-Based Access.',
      });
      return;
    }

    const companyTz = getCompanyTimezone(req.authUser!.companyId);
    const today = getCompanyDateString(Date.now(), companyTz);
    const allSchedules = db.prepare('SELECT * FROM work_schedules WHERE company_id = ?').all(req.authUser!.companyId) as any[];
    const assignedSched = employee?.assigned_schedule_id
      ? allSchedules.find((s) => s.id === employee.assigned_schedule_id)
      : null;
    const effectiveSchedule = resolveEffectiveScheduleForDate(assignedSched, allSchedules, today);

    const todayPunches = db
      .prepare(`
        SELECT ar.*, ae.frame_pose_url, ae.liveness_motion_score, ae.geofence_distance_meters,
               ae.face_match_status, ae.face_match_score, ae.face_distance
        FROM attendance_records ar
        LEFT JOIN attendance_evidence ae ON ae.attendance_id = ar.id
        WHERE ar.employee_id = ? AND ar.work_date = ?
        ORDER BY ar.server_timestamp ASC
      `)
      .all(empId, today);

    const recentPunches = db
      .prepare(`
        SELECT ar.*, b.name as branch_name, k.name as kiosk_name, ae.frame_pose_url,
               ae.face_match_status, ae.face_match_score
        FROM attendance_records ar
        JOIN branches b ON b.id = ar.branch_id
        LEFT JOIN kiosks k ON k.id = ar.kiosk_id
        LEFT JOIN attendance_evidence ae ON ae.attendance_id = ar.id
        WHERE ar.employee_id = ?
        ORDER BY ar.server_timestamp DESC LIMIT 30
      `)
      .all(empId);

    const devices = db
      .prepare('SELECT * FROM registered_devices WHERE employee_id = ? ORDER BY created_at DESC')
      .all(empId);

    const notifications = db
      .prepare('SELECT * FROM notifications WHERE employee_id = ? ORDER BY created_at DESC LIMIT 20')
      .all(empId);

    const safeEmployee = { ...employee };
    safeEmployee.face_enrolled = Boolean(employee.face_descriptor);
    delete safeEmployee.face_descriptor;
    delete safeEmployee.pin_hash;

    res.json({ employee: safeEmployee, effectiveSchedule, companyTimezone: companyTz, todayPunches, recentPunches, devices, notifications });
  });

  app.post('/api/employee/me/face-enroll', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    let empId = actor.employeeId;
    if (!empId) {
      empId = ensureEmployeeRecordForProfile(actor.id, actor.companyId)?.id || null;
    }
    if (!empId) {
      res.status(400).json({ error: 'No employee profile is linked to this account yet.' });
      return;
    }
    const { descriptor, photoUrl } = req.body || {};
    const parsedDescriptor = parseFaceDescriptor(descriptor);
    if (!parsedDescriptor) {
      res.status(400).json({ error: 'A valid 128-point Face ID scan is required. Please try scanning again.' });
      return;
    }
    const safePhoto = photoUrl !== undefined && photoUrl !== null ? isSafeImageDataUrl(photoUrl) : null;
    if (photoUrl && !safePhoto) {
      res.status(400).json({ error: 'Invalid reference photo format. Use a JPEG, PNG, or WebP selfie under 500 KB.' });
      return;
    }
    const emp = db.prepare('SELECT id, face_photo_url FROM employees WHERE id = ? AND company_id = ?').get(empId, actor.companyId) as any;
    if (!emp) {
      res.status(404).json({ error: 'Employee profile not found' });
      return;
    }
    const nowIso = new Date().toISOString();
    const nextPhoto = safePhoto || emp.face_photo_url || null;
    db.prepare(`
      UPDATE employees
      SET face_descriptor = ?, face_photo_url = ?, face_enrolled_at = ?,
          profile_photo_url = COALESCE(?, profile_photo_url)
      WHERE id = ? AND company_id = ?
    `).run(JSON.stringify(parsedDescriptor), nextPhoto, nowIso, safePhoto, empId, actor.companyId);

    if (safePhoto) {
      db.prepare('UPDATE profiles SET avatar_url = ?, updated_at = datetime(\'now\') WHERE id = ? AND company_id = ?').run(
        safePhoto,
        actor.id,
        actor.companyId
      );
    }

    recordAudit(actor, 'FACE_ID_ENROLLED', 'employee', empId, null, {
      face_enrolled_at: nowIso,
      has_photo: Boolean(nextPhoto),
    });
    scheduleSupabaseSync();
    res.json({
      ok: true,
      face_enrolled: true,
      face_enrolled_at: nowIso,
      face_photo_url: nextPhoto,
    });
  });

  app.post('/api/devices/register', requireAuth, (req: AuthedRequest, res) => {
    let empId = req.authUser!.employeeId;
    if (!empId) {
      empId = ensureEmployeeRecordForProfile(req.authUser!.id, req.authUser!.companyId)?.id || null;
    }
    const { deviceFingerprint, deviceLabel, platform, allowReRequest } = req.body || {};
    if (!empId) {
      res.status(400).json({ error: 'No attendance profile is linked to this account yet. Contact your admin to enable it.' });
      return;
    }
    if (!deviceFingerprint || !deviceLabel) {
      res.status(400).json({ error: 'Device fingerprint and label are required' });
      return;
    }
    const { device, created } = resolveOrCreateDevice(
      empId,
      req.authUser!.companyId,
      String(deviceFingerprint),
      String(deviceLabel),
      String(platform || 'Mobile Web'),
      Boolean(allowReRequest)
    );
    res.status(created ? 201 : 200).json({ device });
  });

  app.post('/api/notifications/mark-read', requireAuth, (req: AuthedRequest, res) => {
    if (req.authUser!.employeeId) {
      db.prepare('UPDATE notifications SET is_read = 1 WHERE employee_id = ?').run(req.authUser!.employeeId);
    }
    res.json({ ok: true });
  });

  // ---------------- HR DASHBOARD & LIVE BOARD ----------------
  app.get('/api/hr/dashboard', requireAuth, requireAdminStaff, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const branchId = actor.role === 'manager' ? String(actor.branchId) : String(req.query.branchId || 'all');
    const companyTz = getCompanyTimezone(actor.companyId);
    const today = getCompanyDateString(Date.now(), companyTz);

    let empWhere = `WHERE company_id = ? AND employment_status != 'resigned'`;
    const empParams: any[] = [actor.companyId];
    if (branchId !== 'all') {
      empWhere += ' AND branch_id = ?';
      empParams.push(branchId);
    }
    const allEmps = db.prepare(`SELECT * FROM employees ${empWhere}`).all(...empParams) as any[];
    const todayRecs = db
      .prepare(`
        SELECT ar.*, e.first_name || ' ' || e.last_name as employee_name, e.employee_number, e.profile_photo_url,
               b.name as branch_name, k.name as kiosk_name, ae.device_id, ae.frame_pose_url,
               ae.face_match_status, ae.face_match_score, rd.device_label
        FROM attendance_records ar
        JOIN employees e ON e.id = ar.employee_id
        JOIN branches b ON b.id = ar.branch_id
        LEFT JOIN kiosks k ON k.id = ar.kiosk_id
        LEFT JOIN attendance_evidence ae ON ae.attendance_id = ar.id
        LEFT JOIN registered_devices rd ON rd.id = ae.device_id
        WHERE e.company_id = ? AND ar.work_date = ? ${branchId !== 'all' ? 'AND ar.branch_id = ?' : ''}
        ORDER BY ar.server_timestamp DESC
      `)
      .all(...(branchId !== 'all' ? [actor.companyId, today, branchId] : [actor.companyId, today])) as any[];

    const approvedLeavesToday = db
      .prepare(`
        SELECT lr.employee_id
        FROM leave_requests lr
        JOIN employees e ON e.id = lr.employee_id
        WHERE e.company_id = ? AND lr.status = 'approved' AND ? BETWEEN lr.date_from AND lr.date_to
      `)
      .all(actor.companyId, today) as any[];
    const leaveSet = new Set(approvedLeavesToday.map((l) => l.employee_id));

    const clockedInEmpIds = new Set(todayRecs.filter((r) => r.punch_type === 'time_in').map((r) => r.employee_id));
    const lateEmpIds = new Set(todayRecs.filter((r) => (r.punch_type === 'time_in' || r.punch_type === 'break_end') && r.late_minutes > 0).map((r) => r.employee_id));

    const onLeaveCount = allEmps.filter((e) => e.employment_status === 'on_leave' || leaveSet.has(e.id)).length;
    const presentCount = clockedInEmpIds.size;
    const lateCount = lateEmpIds.size;
    const notYetInCount = Math.max(0, allEmps.length - presentCount - onLeaveCount);
    const absentCount = 0;

    const branchSql = branchId !== 'all' ? ' AND e.branch_id = ?' : '';
    const scopeArgs = branchId !== 'all' ? [actor.companyId, branchId] : [actor.companyId];

    const openFlagsCount = (
      db
        .prepare(`SELECT COUNT(*) as c FROM attendance_flags af JOIN attendance_records ar ON ar.id = af.attendance_id JOIN employees e ON e.id = af.employee_id WHERE e.company_id = ? AND af.status = 'open'${branchId !== 'all' ? ' AND ar.branch_id = ?' : ''}`)
        .get(...scopeArgs) as any
    ).c;
    const pendingLeaves = (
      db
        .prepare(`SELECT COUNT(*) as c FROM leave_requests r JOIN employees e ON e.id = r.employee_id WHERE e.company_id = ? AND r.status IN ('pending', 'info_requested')${branchSql}`)
        .get(...scopeArgs) as any
    ).c;
    const pendingOts = (
      db
        .prepare(`SELECT COUNT(*) as c FROM overtime_requests r JOIN employees e ON e.id = r.employee_id WHERE e.company_id = ? AND r.status IN ('pending', 'info_requested')${branchSql}`)
        .get(...scopeArgs) as any
    ).c;
    const pendingCorrs = (
      db
        .prepare(`SELECT COUNT(*) as c FROM correction_requests r JOIN employees e ON e.id = r.employee_id WHERE e.company_id = ? AND r.status IN ('pending', 'info_requested')${branchSql}`)
        .get(...scopeArgs) as any
    ).c;
    const pendingDevices = (
      db
        .prepare(`SELECT COUNT(*) as c FROM registered_devices rd JOIN employees e ON e.id = rd.employee_id WHERE e.company_id = ? AND rd.status = 'pending'${branchSql}`)
        .get(...scopeArgs) as any
    ).c;

    res.json({
      stats: {
        totalEmployees: allEmps.length,
        present: presentCount,
        late: lateCount,
        notYetIn: notYetInCount,
        absent: absentCount,
        onLeave: onLeaveCount,
        openFlags: openFlagsCount,
        pendingRequests: pendingLeaves + pendingOts + pendingCorrs,
        pendingDevices,
      },
      liveLog: todayRecs.slice(0, 30),
    });
  });

  // ---------------- FLAGGED PUNCHES ----------------
  app.get('/api/hr/flags', requireAuth, requireAdminStaff, (req: AuthedRequest, res) => {
    const status = String(req.query.status || 'open');
    const actor = req.authUser!;
    const managerBranch = actor.role === 'manager' ? actor.branchId : null;
    const rows = db
      .prepare(`
        SELECT af.*, e.first_name || ' ' || e.last_name as employee_name, e.employee_number, e.position_title,
               e.profile_photo_url, e.face_photo_url, b.name as branch_name, ar.punch_type, ar.server_timestamp, ar.late_minutes,
               ae.pose_prompt, ae.frame_neutral_url, ae.frame_pose_url, ae.liveness_motion_score, ae.geofence_distance_meters,
               ae.face_match_status, ae.face_match_score, ae.face_distance,
               rd.device_label
        FROM attendance_flags af
        JOIN employees e ON e.id = af.employee_id
        JOIN attendance_records ar ON ar.id = af.attendance_id
        JOIN branches b ON b.id = ar.branch_id
        LEFT JOIN attendance_evidence ae ON ae.attendance_id = ar.id
        LEFT JOIN registered_devices rd ON rd.id = ae.device_id
        WHERE e.company_id = ? AND (? = 'all' OR af.status = ?) ${managerBranch ? 'AND ar.branch_id = ?' : ''}
        ORDER BY af.created_at DESC
      `)
      .all(...(managerBranch ? [actor.companyId, status, status, managerBranch] : [actor.companyId, status, status]));
    res.json({ flags: rows });
  });

  app.post('/api/hr/flags/:id/review', requireAuth, requireAdminStaff, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const { decision, notes, markLate, lateMinutes } = req.body || {};
    if (!['verified', 'rejected'].includes(decision)) {
      res.status(400).json({ error: 'Decision must be verified or rejected' });
      return;
    }
    const flag = db
      .prepare(`
        SELECT af.*, ar.branch_id, ar.punch_type, ar.work_date, ar.server_timestamp, ar.late_minutes,
               e.company_id, sa.schedule_id as assigned_schedule_id
        FROM attendance_flags af
        JOIN attendance_records ar ON ar.id = af.attendance_id
        JOIN employees e ON e.id = af.employee_id
        LEFT JOIN schedule_assignments sa ON sa.employee_id = e.id
        WHERE af.id = ? AND e.company_id = ?
      `)
      .get(req.params.id, actor.companyId) as any;
    if (!flag) {
      res.status(404).json({ error: 'Flag not found' });
      return;
    }
    if (actor.role === 'manager' && flag.branch_id !== actor.branchId) {
      res.status(403).json({ error: 'Managers can only review attendance flags within their assigned branch' });
      return;
    }
    const now = new Date().toISOString();
    let nextLateMinutes = Number(flag.late_minutes || 0);
    if (typeof markLate === 'boolean') {
      if (markLate) {
        if (typeof lateMinutes === 'number' && Number.isFinite(lateMinutes) && lateMinutes >= 0) {
          nextLateMinutes = Math.round(lateMinutes);
        } else {
          const sched = flag.assigned_schedule_id
            ? db.prepare('SELECT * FROM work_schedules WHERE id = ?').get(flag.assigned_schedule_id)
            : null;
          const computed = computePunchLateMinutes(actor.companyId, sched, flag.punch_type, flag.work_date, flag.server_timestamp);
          nextLateMinutes = computed > 0 ? computed : Math.max(1, nextLateMinutes);
        }
      } else {
        nextLateMinutes = 0;
      }
    }

    db.prepare('UPDATE attendance_flags SET status = ?, reviewed_by = ?, reviewed_at = ?, review_notes = ? WHERE id = ?').run(
      decision, actor.id, now, notes || null, flag.id
    );
    db.prepare('UPDATE attendance_records SET verification_status = ?, late_minutes = ? WHERE id = ?').run(
      decision,
      nextLateMinutes,
      flag.attendance_id
    );

    const lateNote = typeof markLate === 'boolean' ? (nextLateMinutes > 0 ? ` · Marked Late (+${nextLateMinutes}m)` : ' · Marked On time') : '';
    db.prepare(`
      INSERT INTO notifications (id, employee_id, title, message, category)
      VALUES (?, ?, ?, ?, 'security')
    `).run(
      `notif-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      flag.employee_id,
      `Attendance Punch ${decision === 'verified' ? 'Verified' : 'Rejected'}`,
      `Reviewer note: ${notes || flag.reason}${lateNote}`,
    );

    recordAudit(
      actor,
      `FLAG_${decision.toUpperCase()}`,
      'attendance_flag',
      flag.id,
      { status: flag.status, late_minutes: flag.late_minutes },
      { status: decision, notes, late_minutes: nextLateMinutes }
    );
    scheduleSupabaseSync();
    broadcastEvent('flag:reviewed', { flagId: flag.id, decision, lateMinutes: nextLateMinutes }, actor.companyId);
    res.json({ ok: true, lateMinutes: nextLateMinutes });
  });

  app.post('/api/hr/attendance/:id/status', requireAuth, requireAdminStaff, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const { isLate, lateMinutes } = req.body || {};
    if (typeof isLate !== 'boolean') {
      res.status(400).json({ error: 'isLate boolean is required' });
      return;
    }
    const rec = db
      .prepare(`
        SELECT ar.*, e.company_id, sa.schedule_id as assigned_schedule_id
        FROM attendance_records ar
        JOIN employees e ON e.id = ar.employee_id
        LEFT JOIN schedule_assignments sa ON sa.employee_id = e.id
        WHERE ar.id = ? AND e.company_id = ?
      `)
      .get(req.params.id, actor.companyId) as any;
    if (!rec) {
      res.status(404).json({ error: 'Attendance record not found' });
      return;
    }
    if (actor.role === 'manager' && rec.branch_id !== actor.branchId) {
      res.status(403).json({ error: 'Managers can only update attendance within their assigned branch' });
      return;
    }

    let nextLateMinutes = 0;
    if (isLate) {
      if (typeof lateMinutes === 'number' && Number.isFinite(lateMinutes) && lateMinutes > 0) {
        nextLateMinutes = Math.round(lateMinutes);
      } else {
        const sched = rec.assigned_schedule_id
          ? db.prepare('SELECT * FROM work_schedules WHERE id = ?').get(rec.assigned_schedule_id)
          : null;
        const computed = computePunchLateMinutes(actor.companyId, sched, rec.punch_type, rec.work_date, rec.server_timestamp);
        nextLateMinutes = computed > 0 ? computed : Math.max(1, Number(rec.late_minutes || 0));
      }
    }

    db.prepare('UPDATE attendance_records SET late_minutes = ? WHERE id = ?').run(nextLateMinutes, rec.id);
    recordAudit(
      actor,
      isLate ? 'ATTENDANCE_MARKED_LATE' : 'ATTENDANCE_MARKED_ON_TIME',
      'attendance_record',
      rec.id,
      { late_minutes: rec.late_minutes },
      { late_minutes: nextLateMinutes }
    );
    scheduleSupabaseSync();
    broadcastEvent('flag:reviewed', { attendanceId: rec.id, lateMinutes: nextLateMinutes }, actor.companyId);
    res.json({ ok: true, lateMinutes: nextLateMinutes });
  });

  // ---------------- DEVICES ----------------
  app.get('/api/devices', requireAuth, requireAdminStaff, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const managerBranch = actor.role === 'manager' ? actor.branchId : null;
    const devices = db
      .prepare(`
        SELECT rd.*, e.first_name || ' ' || e.last_name as employee_name, e.employee_number
        FROM registered_devices rd
        JOIN employees e ON e.id = rd.employee_id
        WHERE e.company_id = ? ${managerBranch ? 'AND e.branch_id = ?' : ''}
        ORDER BY CASE rd.status WHEN 'pending' THEN 1 WHEN 'approved' THEN 2 ELSE 3 END, rd.created_at DESC
      `)
      .all(...(managerBranch ? [actor.companyId, managerBranch] : [actor.companyId]));
    res.json({ devices });
  });

  app.post('/api/devices/:id/review', requireAuth, requireAdminStaff, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const { decision, replaceExisting } = req.body || {};
    if (!['approved', 'revoked'].includes(decision)) {
      res.status(400).json({ error: 'Decision must be approved or revoked' });
      return;
    }
    const dev = db
      .prepare(`
        SELECT rd.*, e.branch_id, e.company_id
        FROM registered_devices rd
        JOIN employees e ON e.id = rd.employee_id
        WHERE rd.id = ? AND e.company_id = ?
      `)
      .get(req.params.id, actor.companyId) as any;
    if (!dev) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    if (actor.role === 'manager' && dev.branch_id !== actor.branchId) {
      res.status(403).json({ error: 'Managers can only review devices for employees in their assigned branch' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE registered_devices SET status = ?, approved_by = ?, approved_at = ? WHERE id = ?').run(
      decision, actor.fullName, now, dev.id
    );
    if (decision === 'approved' && replaceExisting) {
      db.prepare(`
        UPDATE registered_devices
        SET status = 'revoked', approved_by = ?, approved_at = ?
        WHERE employee_id = ? AND id != ? AND status != 'revoked'
      `).run(actor.fullName, now, dev.employee_id, dev.id);
    }
    db.prepare(`
      INSERT INTO notifications (id, employee_id, title, message, category)
      VALUES (?, ?, ?, ?, 'device')
    `).run(
      `notif-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      dev.employee_id,
      `Device ${decision === 'approved' ? 'Approved' : 'Revoked'}`,
      `Your device "${dev.device_label}" has been ${decision}.`,
    );
    recordAudit(actor, `DEVICE_${decision.toUpperCase()}`, 'registered_device', dev.id, { status: dev.status }, { status: decision, replaceExisting: Boolean(replaceExisting) });
    broadcastEvent('device:reviewed', { deviceId: dev.id, decision }, actor.companyId);
    res.json({ ok: true });
  });

  app.delete('/api/devices/:id', requireAuth, requireAdminStaff, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const dev = db
      .prepare(`
        SELECT rd.*, e.branch_id, e.company_id
        FROM registered_devices rd
        JOIN employees e ON e.id = rd.employee_id
        WHERE rd.id = ? AND e.company_id = ?
      `)
      .get(req.params.id, actor.companyId) as any;
    if (!dev) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    if (actor.role === 'manager' && dev.branch_id !== actor.branchId) {
      res.status(403).json({ error: 'Managers can only remove devices for employees in their assigned branch' });
      return;
    }
    db.prepare('DELETE FROM registered_devices WHERE id = ?').run(dev.id);
    recordAudit(actor, 'DEVICE_DELETED', 'registered_device', dev.id, dev, null);
    broadcastEvent('device:reviewed', { deviceId: dev.id, decision: 'deleted' }, actor.companyId);
    res.json({ ok: true });
  });

  // ---------------- REQUESTS (LEAVE / OT / CORRECTION) ----------------
  app.get('/api/requests', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const isAdminStaff = ['hr_admin', 'super_admin', 'manager'].includes(actor.role);
    const mineOnly = req.query.scope === 'mine' || !isAdminStaff;

    let where = 'WHERE e.company_id = ?';
    let args: any[] = [actor.companyId];
    if (mineOnly) {
      if (!actor.employeeId) {
        res.json({ leaves: [], overtimes: [], corrections: [] });
        return;
      }
      where += ' AND r.employee_id = ?';
      args.push(actor.employeeId);
    } else if (actor.role === 'manager') {
      where += ' AND e.branch_id = ?';
      args.push(actor.branchId);
    }

    const leaves = db
      .prepare(`
        SELECT r.*, e.first_name || ' ' || e.last_name as employee_name, e.employee_number, b.name as branch_name
        FROM leave_requests r
        JOIN employees e ON e.id = r.employee_id
        JOIN branches b ON b.id = e.branch_id
        ${where}
        ORDER BY r.created_at DESC
      `)
      .all(...args);

    const overtimes = db
      .prepare(`
        SELECT r.*, e.first_name || ' ' || e.last_name as employee_name, e.employee_number, b.name as branch_name
        FROM overtime_requests r
        JOIN employees e ON e.id = r.employee_id
        JOIN branches b ON b.id = e.branch_id
        ${where}
        ORDER BY r.created_at DESC
      `)
      .all(...args);

    const corrections = db
      .prepare(`
        SELECT r.*, e.first_name || ' ' || e.last_name as employee_name, e.employee_number, b.name as branch_name,
               ar.server_timestamp as original_timestamp
        FROM correction_requests r
        JOIN employees e ON e.id = r.employee_id
        JOIN branches b ON b.id = e.branch_id
        LEFT JOIN attendance_records ar ON ar.id = r.target_attendance_id
        ${where}
        ORDER BY r.created_at DESC
      `)
      .all(...args);

    res.json({ leaves, overtimes, corrections });
  });

  app.post('/api/requests/leave', requireAuth, (req: AuthedRequest, res) => {
    let empId = req.authUser!.employeeId;
    if (!empId) empId = ensureEmployeeRecordForProfile(req.authUser!.id, req.authUser!.companyId)?.id || null;
    const { leaveType, dateFrom, dateTo, dayPortion, reason } = req.body || {};
    if (!empId || !leaveType || !dateFrom || !dateTo || !reason) {
      res.status(400).json({ error: 'All leave fields are required' });
      return;
    }
    const start = new Date(`${dateFrom}T00:00:00Z`);
    const end = new Date(`${dateTo}T00:00:00Z`);
    let workingDays = 0;
    const cur = new Date(start);
    while (cur <= end) {
      const dow = cur.getUTCDay();
      if (dow !== 0 && dow !== 6) workingDays++;
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    if (dayPortion !== 'whole' && workingDays === 1) workingDays = 0.5;
    if (workingDays <= 0) workingDays = 1;

    const id = `lr-${Date.now()}`;
    db.prepare(`
      INSERT INTO leave_requests (id, employee_id, leave_type, date_from, date_to, day_portion, working_days_count, reason)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, empId, leaveType, dateFrom, dateTo, dayPortion || 'whole', workingDays, reason);
    broadcastEvent('request:created', { type: 'leave', id }, req.authUser!.companyId);
    res.status(201).json({ id });
  });

  app.post('/api/requests/overtime', requireAuth, (req: AuthedRequest, res) => {
    let empId = req.authUser!.employeeId;
    if (!empId) empId = ensureEmployeeRecordForProfile(req.authUser!.id, req.authUser!.companyId)?.id || null;
    const { workDate, minutesRequested, reason } = req.body || {};
    if (!empId || !workDate || !minutesRequested || !reason) {
      res.status(400).json({ error: 'Work date, duration, and reason are required' });
      return;
    }
    const id = `ot-${Date.now()}`;
    db.prepare(`
      INSERT INTO overtime_requests (id, employee_id, work_date, minutes_requested, reason)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, empId, workDate, Number(minutesRequested), reason);
    broadcastEvent('request:created', { type: 'overtime', id }, req.authUser!.companyId);
    res.status(201).json({ id });
  });

  app.post('/api/requests/correction', requireAuth, (req: AuthedRequest, res) => {
    let empId = req.authUser!.employeeId;
    if (!empId) empId = ensureEmployeeRecordForProfile(req.authUser!.id, req.authUser!.companyId)?.id || null;
    const { workDate, punchType, timeHHMM, isNextDayNightShift, targetAttendanceId, reason } = req.body || {};
    if (!empId || !workDate || !punchType || !timeHHMM || !reason) {
      res.status(400).json({ error: 'Work date, punch type, time, and reason are required' });
      return;
    }
    if (!['time_in', 'time_out'].includes(punchType)) {
      res.status(400).json({ error: 'Correction punch type must be time_in or time_out' });
      return;
    }
    let resolvedTargetId = targetAttendanceId || null;
    if (!resolvedTargetId) {
      const existingPunch = db
        .prepare(`
          SELECT id FROM attendance_records
          WHERE employee_id = ? AND work_date = ? AND punch_type = ? AND verification_status != 'rejected'
          ORDER BY server_timestamp DESC LIMIT 1
        `)
        .get(empId, workDate, punchType) as any;
      if (existingPunch) resolvedTargetId = existingPunch.id;
    }
    const reqTs = `${workDate}T${timeHHMM}:00.000Z`;
    const id = `cr-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    db.prepare(`
      INSERT INTO correction_requests (id, employee_id, work_date, punch_type, requested_timestamp, is_next_day_night_shift, target_attendance_id, reason)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, empId, workDate, punchType, reqTs, isNextDayNightShift ? 1 : 0, resolvedTargetId, reason);
    broadcastEvent('request:created', { type: 'correction', id }, req.authUser!.companyId);
    res.status(201).json({ id });
  });

  app.post('/api/requests/:type/:id/review', requireAuth, requireAdminStaff, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const { type, id } = req.params;
    const { decision, notes } = req.body || {};
    if (!['approved', 'rejected', 'info_requested'].includes(decision)) {
      res.status(400).json({ error: 'Invalid decision' });
      return;
    }
    const tableMap: Record<string, string> = {
      leave: 'leave_requests',
      overtime: 'overtime_requests',
      correction: 'correction_requests',
    };
    const table = tableMap[type];
    if (!table) {
      res.status(400).json({ error: 'Unknown request type' });
      return;
    }
    const item = db
      .prepare(`SELECT r.*, e.branch_id, e.company_id FROM ${table} r JOIN employees e ON e.id = r.employee_id WHERE r.id = ? AND e.company_id = ?`)
      .get(id, actor.companyId) as any;
    if (!item) {
      res.status(404).json({ error: 'Request not found' });
      return;
    }
    if (actor.role === 'manager' && item.branch_id !== actor.branchId) {
      res.status(403).json({ error: 'Managers can only review requests for employees in their assigned branch' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(`UPDATE ${table} SET status = ?, reviewer_notes = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?`).run(
      decision, notes || null, actor.id, now, id
    );

    if (type === 'leave' && decision === 'approved') {
      db.prepare('UPDATE employees SET leave_balance_days = MAX(0, leave_balance_days - ?) WHERE id = ?').run(
        item.working_days_count, item.employee_id
      );
    }

    if (type === 'correction' && decision === 'approved') {
      const emp = db.prepare('SELECT branch_id FROM employees WHERE id = ?').get(item.employee_id) as any;
      const existingSameDate = item.target_attendance_id
        ? (db.prepare('SELECT id, server_timestamp FROM attendance_records WHERE id = ?').get(item.target_attendance_id) as any)
        : (db
            .prepare(`
              SELECT id, server_timestamp FROM attendance_records
              WHERE employee_id = ? AND work_date = ? AND punch_type = ? AND verification_status != 'rejected'
              ORDER BY server_timestamp DESC LIMIT 1
            `)
            .get(item.employee_id, item.work_date, item.punch_type) as any);

      if (existingSameDate) {
        db.prepare(`
          UPDATE attendance_records
          SET original_timestamp = COALESCE(original_timestamp, ?), server_timestamp = ?, is_corrected = 1, verification_status = 'verified'
          WHERE id = ?
        `).run(existingSameDate.server_timestamp || null, item.requested_timestamp, existingSameDate.id);
      } else {
        db.prepare(`
          INSERT INTO attendance_records (id, employee_id, branch_id, work_date, punch_type, punch_method, server_timestamp, is_corrected, verification_status)
          VALUES (?, ?, ?, ?, ?, 'hr_correction', ?, 1, 'verified')
        `).run(`att-corr-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, item.employee_id, emp.branch_id, item.work_date, item.punch_type, item.requested_timestamp);
      }
    }

    db.prepare(`
      INSERT INTO notifications (id, employee_id, title, message, category)
      VALUES (?, ?, ?, ?, 'request')
    `).run(
      `notif-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      item.employee_id,
      `${type.charAt(0).toUpperCase() + type.slice(1)} Request ${decision.replace('_', ' ')}`,
      notes ? `HR note: ${notes}` : `Your ${type} request was marked as ${decision}.`
    );

    recordAudit(actor, `REVIEW_${type.toUpperCase()}`, table, id, { status: item.status }, { status: decision, notes });
    broadcastEvent('request:reviewed', { type, id, decision }, actor.companyId);
    res.json({ ok: true });
  });

  app.post('/api/requests/:type/:id/cancel', requireAuth, (req: AuthedRequest, res) => {
    const { type, id } = req.params;
    const tableMap: Record<string, string> = { leave: 'leave_requests', overtime: 'overtime_requests', correction: 'correction_requests' };
    const table = tableMap[type];
    if (!table) {
      res.status(400).json({ error: 'Unknown type' });
      return;
    }
    const item = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as any;
    if (!item || item.employee_id !== req.authUser!.employeeId) {
      res.status(404).json({ error: 'Request not found' });
      return;
    }
    db.prepare(`UPDATE ${table} SET status = 'cancelled' WHERE id = ?`).run(id);
    res.json({ ok: true });
  });

  // ---------------- DTR & TIMESHEET ----------------
  app.get('/api/dtr/timesheet', requireAuth, (req: AuthedRequest, res) => {
    const today = new Date();
    const defaultStart = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`;
    const defaultEnd = today.toISOString().slice(0, 10);

    const startDate = String(req.query.startDate || defaultStart);
    const endDate = String(req.query.endDate || defaultEnd);
    const actor = req.authUser!;
    const isAdminStaff = ['hr_admin', 'super_admin', 'manager'].includes(actor.role);

    if (!isAdminStaff && !actor.employeeId) {
      res.json({ startDate, endDate, timesheets: [] });
      return;
    }

    const rows = calculateTimesheets({
      companyId: actor.companyId,
      startDate,
      endDate,
      branchId:
        actor.role === 'manager'
          ? actor.branchId || 'none'
          : isAdminStaff
            ? String(req.query.branchId || 'all')
            : undefined,
      departmentId: isAdminStaff ? String(req.query.departmentId || 'all') : undefined,
      employeeId: !isAdminStaff ? actor.employeeId! : req.query.employeeId ? String(req.query.employeeId) : undefined,
      search: isAdminStaff && req.query.search ? String(req.query.search) : undefined,
    });

    res.json({ startDate, endDate, timesheets: rows });
  });

  // ---------------- USER & ROLE MANAGEMENT (SYSTEM ADMIN & HR) ----------------
  app.get('/api/users', requireAuth, requireHrOrAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const users = db
      .prepare(`
        SELECT p.id, p.email, p.full_name, p.role, COALESCE(e.branch_id, p.branch_id) as branch_id,
               COALESCE(eb.name, pb.name) as branch_name, p.is_active, p.created_at,
               e.id as employee_id, e.employee_number, e.position_title, e.department_id, d.name as department_name,
               ws.id as schedule_id, ws.name as schedule_name, e.employment_status, e.allow_field_exception
        FROM profiles p
        LEFT JOIN employees e ON e.profile_id = p.id
        LEFT JOIN branches eb ON eb.id = e.branch_id
        LEFT JOIN branches pb ON pb.id = p.branch_id
        LEFT JOIN departments d ON d.id = e.department_id
        LEFT JOIN schedule_assignments sa ON sa.employee_id = e.id
        LEFT JOIN work_schedules ws ON ws.id = sa.schedule_id
        WHERE p.company_id = ?
        ORDER BY CASE p.role WHEN 'super_admin' THEN 1 WHEN 'hr_admin' THEN 2 WHEN 'manager' THEN 3 ELSE 4 END, p.full_name ASC
      `)
      .all(actor.companyId);
    res.json({ users });
  });

  app.post('/api/users', requireAuth, requireHrOrAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const {
      fullName,
      email,
      password,
      role,
      branchId,
      departmentId,
      scheduleId,
      employeeNumber,
      positionTitle,
      pin,
      allowFieldException,
      createEmployeeProfile,
      faceDescriptor,
      facePhotoUrl,
    } = req.body || {};

    const validRoles: UserRole[] = ['employee', 'manager', 'hr_admin', 'super_admin'];
    const targetRole = String(role || 'employee') as UserRole;
    if (!validRoles.includes(targetRole)) {
      res.status(400).json({ error: 'Invalid role specified' });
      return;
    }
    if (actor.role !== 'super_admin' && ['super_admin', 'hr_admin'].includes(targetRole)) {
      res.status(403).json({ error: 'Only a System Admin can create System Admin or HR accounts' });
      return;
    }

    const trimmedName = String(fullName || '').trim();
    const trimmedEmail = String(email || '').trim().toLowerCase();
    const rawPass = String(password || '');
    if (!trimmedName || !trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      res.status(400).json({ error: 'Full name and valid work email are required' });
      return;
    }
    if (rawPass.length < 8) {
      res.status(400).json({ error: 'Initial password must be at least 8 characters' });
      return;
    }
    if (targetRole === 'manager' && !branchId) {
      res.status(400).json({ error: 'Branch assignment is required for Manager accounts' });
      return;
    }

    const shouldCreateEmp = targetRole === 'employee' || Boolean(createEmployeeProfile);
    const cleanEmpNum = String(employeeNumber || '').trim();
    const cleanPin = String(pin || '').trim();
    if (shouldCreateEmp && (!branchId || !departmentId || !cleanEmpNum)) {
      res.status(400).json({ error: 'Employee number, branch, and department are required when linking an attendance profile' });
      return;
    }
    if (shouldCreateEmp && !isNumericEmployeeNumber(cleanEmpNum)) {
      res.status(400).json({ error: 'Employee ID / number must contain digits only (e.g. 0001)' });
      return;
    }
    if (shouldCreateEmp && cleanPin && !isValidNumericPin(cleanPin)) {
      res.status(400).json({ error: 'Kiosk PIN must be 4 to 6 digits only' });
      return;
    }

    if (branchId && !db.prepare('SELECT id FROM branches WHERE id = ? AND company_id = ?').get(String(branchId), actor.companyId)) {
      res.status(400).json({ error: 'Selected branch does not belong to your company' });
      return;
    }
    if (shouldCreateEmp && !db.prepare('SELECT id FROM departments WHERE id = ? AND company_id = ?').get(String(departmentId), actor.companyId)) {
      res.status(400).json({ error: 'Selected department does not belong to your company' });
      return;
    }
    if (shouldCreateEmp && scheduleId && !db.prepare('SELECT id FROM work_schedules WHERE id = ? AND company_id = ?').get(String(scheduleId), actor.companyId)) {
      res.status(400).json({ error: 'Selected schedule does not belong to your company' });
      return;
    }

    const dupEmail = db
      .prepare('SELECT id FROM profiles WHERE company_id = ? AND LOWER(email) = LOWER(?)')
      .get(actor.companyId, trimmedEmail);
    if (dupEmail) {
      res.status(409).json({ error: 'A user with this email already exists in your company' });
      return;
    }
    if (shouldCreateEmp) {
      const dupEmp = db
        .prepare('SELECT id FROM employees WHERE company_id = ? AND employee_number = ?')
        .get(actor.companyId, cleanEmpNum);
      if (dupEmp) {
        res.status(409).json({ error: 'This employee number is already in use in your company' });
        return;
      }
    }

    const pid = `prof-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const eid = shouldCreateEmp ? `emp-${Date.now()}-${crypto.randomBytes(2).toString('hex')}` : null;
    const parsedFaceDescriptor = faceDescriptor !== undefined && faceDescriptor !== null ? parseFaceDescriptor(faceDescriptor) : null;
    if (faceDescriptor && !parsedFaceDescriptor) {
      res.status(400).json({ error: 'Invalid Face ID scan data. Please re-scan the employee face.' });
      return;
    }
    const safeFacePhoto = facePhotoUrl !== undefined && facePhotoUrl !== null ? isSafeImageDataUrl(facePhotoUrl) : null;
    if (facePhotoUrl && !safeFacePhoto) {
      res.status(400).json({ error: 'Invalid Face ID photo format. Use a JPEG, PNG, or WebP photo under 500 KB.' });
      return;
    }
    const enrolledAtIso = parsedFaceDescriptor ? new Date().toISOString() : null;
    const avatar = safeFacePhoto || createUserAvatarSvg(trimmedName, targetRole);
    const nameParts = trimmedName.split(/\s+/);
    const firstName = nameParts[0] || trimmedName;
    const lastName = nameParts.slice(1).join(' ') || '-';
    const initialPin = cleanPin || String(crypto.randomInt(1000, 9999));

    try {
      db.exec('BEGIN IMMEDIATE');
      db.prepare(`
        INSERT INTO profiles (id, company_id, email, password_hash, full_name, role, branch_id, avatar_url, is_active)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
      `).run(pid, actor.companyId, trimmedEmail, hashPassword(rawPass), trimmedName, targetRole, branchId || null, avatar);

      if (eid) {
        db.prepare(`
          INSERT INTO employees (
            id, company_id, profile_id, employee_number, first_name, last_name, email, position_title,
            department_id, branch_id, pin_hash, profile_photo_url, face_descriptor, face_photo_url,
            face_enrolled_at, allow_field_exception, hired_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          eid,
          actor.companyId,
          pid,
          String(employeeNumber).trim(),
          firstName,
          lastName,
          trimmedEmail,
          String(positionTitle || targetRole.replace('_', ' ')).trim(),
          String(departmentId),
          String(branchId),
          hashPin(initialPin),
          avatar,
          parsedFaceDescriptor ? JSON.stringify(parsedFaceDescriptor) : null,
          safeFacePhoto,
          enrolledAtIso,
          allowFieldException ? 1 : 0,
          new Date().toISOString().slice(0, 10)
        );
        if (scheduleId) {
          db.prepare('INSERT INTO schedule_assignments (id, employee_id, schedule_id, effective_from) VALUES (?, ?, ?, ?)').run(
            `sa-${eid}`,
            eid,
            String(scheduleId),
            new Date().toISOString().slice(0, 10)
          );
        }
      }
      db.exec('COMMIT');
    } catch (err: any) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      res.status(400).json({ error: err.message || 'Failed to create user' });
      return;
    }

    recordAudit(actor, 'CREATE_USER', 'profile', pid, null, {
      email: trimmedEmail,
      role: targetRole,
      branchId: branchId || null,
      employeeId: eid,
      faceEnrolled: Boolean(parsedFaceDescriptor),
    });
    scheduleSupabaseSync();
    res.status(201).json({ id: pid, employeeId: eid, face_enrolled: Boolean(parsedFaceDescriptor) });
  });

  app.patch('/api/users/:id', requireAuth, requireHrOrAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const target = db.prepare('SELECT * FROM profiles WHERE id = ? AND company_id = ?').get(req.params.id, actor.companyId) as any;
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const {
      fullName,
      email,
      role,
      branchId,
      isActive,
      newPassword,
      createEmployeeProfile,
      employeeNumber,
      departmentId,
      positionTitle,
      scheduleId,
      allowFieldException,
      employmentStatus,
      pin,
    } = req.body || {};

    if (actor.role !== 'super_admin') {
      if (['super_admin', 'hr_admin'].includes(target.role)) {
        res.status(403).json({ error: 'Only a System Admin can modify System Admin or HR accounts' });
        return;
      }
      if (role && ['super_admin', 'hr_admin'].includes(role)) {
        res.status(403).json({ error: 'Only a System Admin can promote a user to HR or System Admin' });
        return;
      }
    }

    if (newPassword !== undefined && String(newPassword).length > 0 && String(newPassword).length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters' });
      return;
    }

    const nextFullName = fullName !== undefined ? String(fullName).trim() : target.full_name;
    if (!nextFullName) {
      res.status(400).json({ error: 'Full name cannot be empty' });
      return;
    }

    const nextEmail = email !== undefined ? String(email).trim().toLowerCase() : String(target.email).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      res.status(400).json({ error: 'Please enter a valid work email address' });
      return;
    }
    if (nextEmail !== String(target.email).toLowerCase()) {
      const dupEmail = db
        .prepare('SELECT id FROM profiles WHERE company_id = ? AND LOWER(email) = LOWER(?) AND id != ?')
        .get(actor.companyId, nextEmail, target.id);
      if (dupEmail) {
        res.status(409).json({ error: 'Another user with this email already exists in your company' });
        return;
      }
    }

    const nextRole = (role || target.role) as UserRole;
    const validRoles: UserRole[] = ['employee', 'manager', 'hr_admin', 'super_admin'];
    if (!validRoles.includes(nextRole)) {
      res.status(400).json({ error: 'Invalid role specified' });
      return;
    }

    const nextActive = isActive !== undefined ? (isActive ? 1 : 0) : target.is_active;
    if (target.role === 'super_admin' && (nextRole !== 'super_admin' || nextActive === 0)) {
      const activeAdmins = (
        db.prepare(`SELECT COUNT(*) as c FROM profiles WHERE company_id = ? AND role = 'super_admin' AND is_active = 1`).get(actor.companyId) as { c: number }
      ).c;
      if (activeAdmins <= 1) {
        res.status(400).json({ error: 'Cannot deactivate or demote the last active System Admin' });
        return;
      }
    }

    const nextBranch = branchId !== undefined ? (branchId || null) : target.branch_id;
    if (nextBranch && !db.prepare('SELECT id FROM branches WHERE id = ? AND company_id = ?').get(String(nextBranch), actor.companyId)) {
      res.status(400).json({ error: 'Selected branch does not belong to your company' });
      return;
    }
    if (nextRole === 'manager' && !nextBranch) {
      res.status(400).json({ error: 'Manager role requires a branch assignment' });
      return;
    }

    let cleanPin: string | null = null;
    if (pin !== undefined && String(pin).trim().length > 0) {
      cleanPin = String(pin).trim();
      if (!isValidNumericPin(cleanPin)) {
        res.status(400).json({ error: 'Kiosk PIN must be 4 to 6 digits only' });
        return;
      }
    }

    let linkedEmp = db.prepare('SELECT * FROM employees WHERE profile_id = ? AND company_id = ?').get(target.id, actor.companyId) as any;
    const cleanEmpNum = employeeNumber !== undefined ? String(employeeNumber).trim() : '';
    if (employeeNumber !== undefined && cleanEmpNum.length > 0) {
      if (!isNumericEmployeeNumber(cleanEmpNum)) {
        res.status(400).json({ error: 'Employee ID / number must contain digits only (e.g. 0001)' });
        return;
      }
      const dupEmp = db
        .prepare('SELECT id FROM employees WHERE company_id = ? AND employee_number = ? AND id != ?')
        .get(actor.companyId, cleanEmpNum, linkedEmp?.id || '');
      if (dupEmp) {
        res.status(409).json({ error: `Employee ID #${cleanEmpNum} is already in use in your company` });
        return;
      }
    }

    if (departmentId && !db.prepare('SELECT id FROM departments WHERE id = ? AND company_id = ?').get(String(departmentId), actor.companyId)) {
      res.status(400).json({ error: 'Selected department does not belong to your company' });
      return;
    }
    if (scheduleId && !db.prepare('SELECT id FROM work_schedules WHERE id = ? AND company_id = ?').get(String(scheduleId), actor.companyId)) {
      res.status(400).json({ error: 'Selected schedule does not belong to your company' });
      return;
    }

    const validStatuses = ['active', 'on_leave', 'suspended', 'resigned'];
    if (employmentStatus !== undefined && !validStatuses.includes(String(employmentStatus))) {
      res.status(400).json({ error: 'Invalid employment status' });
      return;
    }

    db.prepare(`
      UPDATE profiles
      SET full_name = ?, email = ?, role = ?, branch_id = ?, is_active = ?, updated_at = datetime('now')
      WHERE id = ? AND company_id = ?
    `).run(nextFullName, nextEmail, nextRole, nextBranch, nextActive, target.id, actor.companyId);

    if (newPassword && String(newPassword).length >= 8) {
      db.prepare('UPDATE profiles SET password_hash = ?, reset_token = NULL, reset_expires_at = NULL WHERE id = ? AND company_id = ?').run(
        hashPassword(String(newPassword)),
        target.id,
        actor.companyId
      );
    }

    // Link existing orphan or create attendance profile when role is employee or explicitly requested
    if (!linkedEmp && (nextRole === 'employee' || Boolean(createEmployeeProfile))) {
      linkedEmp = ensureEmployeeRecordForProfile(target.id, actor.companyId, {
        forceCreate: true,
        employeeNumber: cleanEmpNum || undefined,
        positionTitle: positionTitle ? String(positionTitle).trim() : undefined,
        departmentId: departmentId ? String(departmentId) : undefined,
        branchId: nextBranch ? String(nextBranch) : undefined,
        scheduleId: scheduleId ? String(scheduleId) : undefined,
        pin: cleanPin || undefined,
        allowFieldException: Boolean(allowFieldException),
      });
    } else if (linkedEmp) {
      const nameParts = fullName !== undefined ? nextFullName.split(/\s+/) : null;
      const nextFirst = nameParts ? nameParts[0] || linkedEmp.first_name : linkedEmp.first_name;
      const nextLast = nameParts ? nameParts.slice(1).join(' ') || '-' : linkedEmp.last_name;
      const nextEmpNum = cleanEmpNum || linkedEmp.employee_number;
      db.prepare(`
        UPDATE employees
        SET employee_number = ?, first_name = ?, last_name = ?, email = ?, position_title = ?, department_id = ?, branch_id = ?, employment_status = ?, allow_field_exception = ?
        WHERE id = ? AND company_id = ?
      `).run(
        nextEmpNum,
        nextFirst,
        nextLast,
        nextEmail,
        positionTitle !== undefined ? (String(positionTitle).trim() || linkedEmp.position_title) : linkedEmp.position_title,
        departmentId ?? linkedEmp.department_id,
        nextBranch ?? linkedEmp.branch_id,
        employmentStatus ?? linkedEmp.employment_status,
        allowFieldException !== undefined ? (allowFieldException ? 1 : 0) : linkedEmp.allow_field_exception,
        linkedEmp.id,
        actor.companyId
      );
      if (cleanPin) {
        db.prepare('UPDATE employees SET pin_hash = ? WHERE id = ? AND company_id = ?').run(hashPin(cleanPin), linkedEmp.id, actor.companyId);
      }
      if (scheduleId) {
        db.prepare('DELETE FROM schedule_assignments WHERE employee_id = ?').run(linkedEmp.id);
        db.prepare('INSERT INTO schedule_assignments (id, employee_id, schedule_id, effective_from) VALUES (?, ?, ?, ?)').run(
          `sa-${linkedEmp.id}-${Date.now()}`,
          linkedEmp.id,
          scheduleId,
          new Date().toISOString().slice(0, 10)
        );
      }
    }

    recordAudit(actor, 'UPDATE_USER', 'profile', target.id, { role: target.role, isActive: target.is_active }, {
      fullName: nextFullName,
      email: nextEmail,
      role: nextRole,
      branchId: nextBranch,
      employeeNumber: cleanEmpNum || linkedEmp?.employee_number || null,
      isActive: nextActive,
      passwordReset: Boolean(newPassword),
    });
    scheduleSupabaseSync();
    res.json({ ok: true, employeeId: linkedEmp?.id || null });
  });

  app.delete('/api/users/:id', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const target = db
      .prepare('SELECT id, company_id, email, full_name, role, is_active FROM profiles WHERE id = ? AND company_id = ?')
      .get(req.params.id, actor.companyId) as any;
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (target.id === actor.id) {
      res.status(400).json({ error: 'You cannot delete your own currently signed-in account.' });
      return;
    }
    if (target.role === 'super_admin' && target.is_active) {
      const activeAdmins = (
        db
          .prepare(`SELECT COUNT(*) as c FROM profiles WHERE company_id = ? AND role = 'super_admin' AND is_active = 1`)
          .get(actor.companyId) as { c: number }
      ).c;
      if (activeAdmins <= 1) {
        res.status(400).json({ error: 'Cannot delete the last active System Admin account.' });
        return;
      }
    }

    const linkedEmp = db
      .prepare('SELECT id, employee_number, first_name, last_name FROM employees WHERE profile_id = ? AND company_id = ?')
      .get(target.id, actor.companyId) as any;

    let deletedCounts = { attendanceRecords: 0, flags: 0, requests: 0, devices: 0, notifications: 0 };
    try {
      deletedCounts = runInTransaction(() =>
        cascadeDeleteUserAndEmployee(actor.companyId, target.id, linkedEmp?.id || null)
      );
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to delete user and related records' });
      return;
    }

    recordAudit(
      actor,
      'DELETE_USER',
      'profile',
      target.id,
      {
        email: target.email,
        full_name: target.full_name,
        role: target.role,
        employee_id: linkedEmp?.id || null,
        employee_number: linkedEmp?.employee_number || null,
      },
      { deleted: true, relatedRecordsRemoved: deletedCounts }
    );
    scheduleSupabaseSync();
    broadcastEvent('user:deleted', { userId: target.id, employeeId: linkedEmp?.id || null }, actor.companyId);
    res.json({ ok: true, deletedEmployeeId: linkedEmp?.id || null, deletedCounts });
  });

  // ---------------- ORGANIZATION CRUD ----------------
  app.get('/api/org/metadata', requireAuth, (req: AuthedRequest, res) => {
    const cid = req.authUser!.companyId;
    const branches = db.prepare('SELECT * FROM branches WHERE company_id = ? ORDER BY name ASC').all(cid);
    const departments = db
      .prepare('SELECT d.*, b.name as branch_name FROM departments d LEFT JOIN branches b ON b.id = d.branch_id WHERE d.company_id = ? ORDER BY d.name ASC')
      .all(cid);
    const schedules = db.prepare('SELECT * FROM work_schedules WHERE company_id = ? ORDER BY name ASC').all(cid);
    const kiosks = db
      .prepare('SELECT k.*, b.name as branch_name FROM kiosks k JOIN branches b ON b.id = k.branch_id WHERE k.company_id = ? ORDER BY k.name ASC')
      .all(cid);
    const holidays = db.prepare('SELECT * FROM holidays WHERE company_id = ? ORDER BY holiday_date ASC').all(cid);
    const payrollPeriods = db.prepare('SELECT * FROM payroll_periods WHERE company_id = ? ORDER BY start_date DESC').all(cid);
    const policy = db.prepare('SELECT * FROM payroll_policies WHERE company_id = ? LIMIT 1').get(cid);
    res.json({ branches, departments, schedules, kiosks, holidays, payrollPeriods, policy });
  });

  app.get('/api/employees', requireAuth, requireAdminStaff, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const managerBranch = actor.role === 'manager' ? actor.branchId : null;
    const employees = db
      .prepare(`
        SELECT e.id, e.company_id, e.profile_id, e.employee_number, e.first_name, e.last_name, e.email,
               e.position_title, e.department_id, e.branch_id, e.profile_photo_url, e.allow_field_exception,
               e.employment_status, e.leave_balance_days, e.hired_at,
               CASE WHEN e.face_descriptor IS NOT NULL THEN 1 ELSE 0 END as face_enrolled,
               e.face_enrolled_at, e.face_photo_url,
               p.role, d.name as department_name, b.name as branch_name, ws.id as schedule_id, ws.name as schedule_name
        FROM employees e
        LEFT JOIN profiles p ON p.id = e.profile_id
        JOIN departments d ON d.id = e.department_id
        JOIN branches b ON b.id = e.branch_id
        LEFT JOIN schedule_assignments sa ON sa.employee_id = e.id
        LEFT JOIN work_schedules ws ON ws.id = sa.schedule_id
        WHERE e.company_id = ? ${managerBranch ? 'AND e.branch_id = ?' : ''}
        ORDER BY e.employee_number ASC
      `)
      .all(...(managerBranch ? [actor.companyId, managerBranch] : [actor.companyId]));
    res.json({ employees });
  });

  app.post('/api/employees', requireAuth, requireHrOrAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const {
      employeeNumber,
      firstName,
      lastName,
      email,
      positionTitle,
      role,
      departmentId,
      branchId,
      scheduleId,
      pin,
      password,
      allowFieldException,
      faceDescriptor,
      facePhotoUrl,
    } = req.body || {};
    if (!employeeNumber || !firstName || !lastName || !email || !departmentId || !branchId) {
      res.status(400).json({ error: 'Employee number, name, email, department, and branch are required' });
      return;
    }
    const targetRole = (role || 'employee') as UserRole;
    if (actor.role !== 'super_admin' && ['super_admin', 'hr_admin'].includes(targetRole)) {
      res.status(403).json({ error: 'Only a System Admin can assign HR or System Admin roles' });
      return;
    }
    if (!password || String(password).length < 8) {
      res.status(400).json({ error: 'An initial password of at least 8 characters is required' });
      return;
    }
    const cleanEmail = String(email).trim().toLowerCase();
    const cleanEmpNum = String(employeeNumber).trim();
    const cleanPin = pin !== undefined ? String(pin).trim() : '';
    if (!isNumericEmployeeNumber(cleanEmpNum)) {
      res.status(400).json({ error: 'Employee ID / number must contain digits only (e.g. 0001)' });
      return;
    }
    if (cleanPin && !isValidNumericPin(cleanPin)) {
      res.status(400).json({ error: 'Kiosk PIN must be 4 to 6 digits only' });
      return;
    }
    const parsedFaceDescriptor = faceDescriptor !== undefined && faceDescriptor !== null ? parseFaceDescriptor(faceDescriptor) : null;
    if (faceDescriptor && !parsedFaceDescriptor) {
      res.status(400).json({ error: 'Invalid Face ID scan data. Please re-scan the employee face.' });
      return;
    }
    const safeFacePhoto = facePhotoUrl !== undefined && facePhotoUrl !== null ? isSafeImageDataUrl(facePhotoUrl) : null;
    if (facePhotoUrl && !safeFacePhoto) {
      res.status(400).json({ error: 'Invalid Face ID photo format. Use a JPEG, PNG, or WebP photo under 500 KB.' });
      return;
    }
    if (!db.prepare('SELECT id FROM branches WHERE id = ? AND company_id = ?').get(String(branchId), actor.companyId)) {
      res.status(400).json({ error: 'Selected branch does not belong to your company' });
      return;
    }
    if (!db.prepare('SELECT id FROM departments WHERE id = ? AND company_id = ?').get(String(departmentId), actor.companyId)) {
      res.status(400).json({ error: 'Selected department does not belong to your company' });
      return;
    }
    if (db.prepare('SELECT id FROM profiles WHERE company_id = ? AND LOWER(email) = LOWER(?)').get(actor.companyId, cleanEmail)) {
      res.status(409).json({ error: 'An account with this email already exists in your company' });
      return;
    }
    if (db.prepare('SELECT id FROM employees WHERE company_id = ? AND employee_number = ?').get(actor.companyId, cleanEmpNum)) {
      res.status(409).json({ error: 'This employee number is already in use in your company' });
      return;
    }

    const pid = `prof-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const eid = `emp-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const initialPin = cleanPin || String(crypto.randomInt(1000, 9999));
    const fullName = `${firstName} ${lastName}`;
    const avatar = safeFacePhoto || createUserAvatarSvg(fullName, targetRole);
    const enrolledAtIso = parsedFaceDescriptor ? new Date().toISOString() : null;

    try {
      db.exec('BEGIN IMMEDIATE');
      db.prepare('INSERT INTO profiles (id, company_id, email, password_hash, full_name, role, branch_id, avatar_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        pid, actor.companyId, cleanEmail, hashPassword(String(password)), fullName, targetRole, branchId, avatar
      );
      db.prepare(`
        INSERT INTO employees (
          id, company_id, profile_id, employee_number, first_name, last_name, email, position_title,
          department_id, branch_id, pin_hash, profile_photo_url, face_descriptor, face_photo_url,
          face_enrolled_at, allow_field_exception, hired_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        eid, actor.companyId, pid, cleanEmpNum, firstName, lastName, cleanEmail, positionTitle || 'Staff',
        departmentId, branchId, hashPin(initialPin), avatar,
        parsedFaceDescriptor ? JSON.stringify(parsedFaceDescriptor) : null,
        safeFacePhoto,
        enrolledAtIso,
        allowFieldException ? 1 : 0,
        new Date().toISOString().slice(0, 10)
      );
      if (scheduleId) {
        db.prepare('INSERT INTO schedule_assignments (id, employee_id, schedule_id, effective_from) VALUES (?, ?, ?, ?)').run(
          `sa-${eid}`, eid, scheduleId, new Date().toISOString().slice(0, 10)
        );
      }
      db.exec('COMMIT');
    } catch (err: any) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      res.status(400).json({ error: err?.message || 'Failed to create employee' });
      return;
    }
    recordAudit(actor, 'CREATE_EMPLOYEE', 'employee', eid, null, {
      employeeNumber: cleanEmpNum,
      firstName,
      lastName,
      branchId,
      role: targetRole,
      faceEnrolled: Boolean(parsedFaceDescriptor),
    });
    scheduleSupabaseSync();
    res.status(201).json({ id: eid, profileId: pid, face_enrolled: Boolean(parsedFaceDescriptor) });
  });

  app.delete('/api/employees/:id', requireAuth, requireHrOrAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const emp = db
      .prepare(`
        SELECT e.id, e.company_id, e.profile_id, e.employee_number, e.first_name, e.last_name, e.email,
               p.role, p.is_active
        FROM employees e
        LEFT JOIN profiles p ON p.id = e.profile_id
        WHERE e.id = ? AND e.company_id = ?
      `)
      .get(req.params.id, actor.companyId) as any;
    if (!emp) {
      res.status(404).json({ error: 'Employee not found' });
      return;
    }
    if (emp.profile_id && emp.profile_id === actor.id) {
      res.status(400).json({ error: 'You cannot delete your own currently signed-in account.' });
      return;
    }
    if (actor.role !== 'super_admin' && ['super_admin', 'hr_admin'].includes(String(emp.role || ''))) {
      res.status(403).json({ error: 'Only a System Admin can delete HR or System Admin accounts.' });
      return;
    }
    if (emp.role === 'super_admin' && emp.is_active) {
      const activeAdmins = (
        db
          .prepare(`SELECT COUNT(*) as c FROM profiles WHERE company_id = ? AND role = 'super_admin' AND is_active = 1`)
          .get(actor.companyId) as { c: number }
      ).c;
      if (activeAdmins <= 1) {
        res.status(400).json({ error: 'Cannot delete the last active System Admin account.' });
        return;
      }
    }

    let deletedCounts = { attendanceRecords: 0, flags: 0, requests: 0, devices: 0, notifications: 0 };
    try {
      deletedCounts = runInTransaction(() =>
        cascadeDeleteUserAndEmployee(actor.companyId, emp.profile_id || null, emp.id)
      );
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to delete employee and related records' });
      return;
    }

    recordAudit(
      actor,
      'DELETE_EMPLOYEE',
      'employee',
      emp.id,
      {
        employee_number: emp.employee_number,
        name: `${emp.first_name} ${emp.last_name}`,
        email: emp.email,
        profile_id: emp.profile_id || null,
      },
      { deleted: true, relatedRecordsRemoved: deletedCounts }
    );
    scheduleSupabaseSync();
    broadcastEvent('user:deleted', { userId: emp.profile_id || null, employeeId: emp.id }, actor.companyId);
    res.json({ ok: true, deletedProfileId: emp.profile_id || null, deletedCounts });
  });

  app.patch('/api/employees/:id', requireAuth, requireHrOrAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const {
      employeeNumber,
      firstName,
      lastName,
      email,
      positionTitle,
      departmentId,
      branchId,
      scheduleId,
      employmentStatus,
      allowFieldException,
      role,
      pin,
      newPassword,
    } = req.body || {};
    const emp = db
      .prepare('SELECT e.*, p.role as profile_role FROM employees e LEFT JOIN profiles p ON p.id = e.profile_id WHERE e.id = ? AND e.company_id = ?')
      .get(req.params.id, actor.companyId) as any;
    if (!emp) {
      res.status(404).json({ error: 'Employee not found' });
      return;
    }
    if (actor.role !== 'super_admin') {
      if (['super_admin', 'hr_admin'].includes(emp.profile_role)) {
        res.status(403).json({ error: 'Only a System Admin can modify System Admin or HR accounts' });
        return;
      }
      if (role && ['super_admin', 'hr_admin'].includes(role)) {
        res.status(403).json({ error: 'Only a System Admin can assign HR or System Admin roles' });
        return;
      }
    }

    const nextEmpNum = employeeNumber !== undefined ? String(employeeNumber).trim() : emp.employee_number;
    if (employeeNumber !== undefined) {
      if (!isNumericEmployeeNumber(nextEmpNum)) {
        res.status(400).json({ error: 'Employee ID / number must contain digits only (e.g. 0001)' });
        return;
      }
      const dupEmp = db
        .prepare('SELECT id FROM employees WHERE company_id = ? AND employee_number = ? AND id != ?')
        .get(actor.companyId, nextEmpNum, emp.id);
      if (dupEmp) {
        res.status(409).json({ error: `Employee ID #${nextEmpNum} is already in use in your company` });
        return;
      }
    }

    const nextFirstName = firstName !== undefined ? String(firstName).trim() : emp.first_name;
    const nextLastName = lastName !== undefined ? String(lastName).trim() : emp.last_name;
    if (!nextFirstName) {
      res.status(400).json({ error: 'First name is required' });
      return;
    }

    const nextEmail = email !== undefined ? String(email).trim().toLowerCase() : String(emp.email).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      res.status(400).json({ error: 'Please enter a valid work email address' });
      return;
    }
    if (nextEmail !== String(emp.email).toLowerCase()) {
      const dupEmpEmail = db
        .prepare('SELECT id FROM employees WHERE company_id = ? AND LOWER(email) = LOWER(?) AND id != ?')
        .get(actor.companyId, nextEmail, emp.id);
      const dupProfEmail = db
        .prepare('SELECT id FROM profiles WHERE company_id = ? AND LOWER(email) = LOWER(?) AND id != ?')
        .get(actor.companyId, nextEmail, emp.profile_id || '');
      if (dupEmpEmail || dupProfEmail) {
        res.status(409).json({ error: 'Another account with this email already exists in your company' });
        return;
      }
    }

    if (departmentId && !db.prepare('SELECT id FROM departments WHERE id = ? AND company_id = ?').get(String(departmentId), actor.companyId)) {
      res.status(400).json({ error: 'Selected department does not belong to your company' });
      return;
    }
    if (branchId && !db.prepare('SELECT id FROM branches WHERE id = ? AND company_id = ?').get(String(branchId), actor.companyId)) {
      res.status(400).json({ error: 'Selected branch does not belong to your company' });
      return;
    }
    if (scheduleId && !db.prepare('SELECT id FROM work_schedules WHERE id = ? AND company_id = ?').get(String(scheduleId), actor.companyId)) {
      res.status(400).json({ error: 'Selected schedule does not belong to your company' });
      return;
    }

    const validStatuses = ['active', 'on_leave', 'suspended', 'resigned'];
    if (employmentStatus !== undefined && !validStatuses.includes(String(employmentStatus))) {
      res.status(400).json({ error: 'Invalid employment status' });
      return;
    }

    let cleanPin: string | null = null;
    if (pin !== undefined && String(pin).trim().length > 0) {
      cleanPin = String(pin).trim();
      if (!isValidNumericPin(cleanPin)) {
        res.status(400).json({ error: 'Kiosk PIN must be 4 to 6 digits only' });
        return;
      }
    }

    if (newPassword !== undefined && String(newPassword).length > 0 && String(newPassword).length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters' });
      return;
    }

    db.prepare(`
      UPDATE employees
      SET employee_number = ?, first_name = ?, last_name = ?, email = ?, position_title = ?, department_id = ?, branch_id = ?, employment_status = ?, allow_field_exception = ?
      WHERE id = ? AND company_id = ?
    `).run(
      nextEmpNum,
      nextFirstName,
      nextLastName || '-',
      nextEmail,
      positionTitle !== undefined ? (String(positionTitle).trim() || emp.position_title) : emp.position_title,
      departmentId ?? emp.department_id,
      branchId ?? emp.branch_id,
      employmentStatus ?? emp.employment_status,
      allowFieldException !== undefined ? (allowFieldException ? 1 : 0) : emp.allow_field_exception,
      emp.id,
      actor.companyId
    );
    if (cleanPin) {
      db.prepare('UPDATE employees SET pin_hash = ? WHERE id = ? AND company_id = ?').run(hashPin(cleanPin), emp.id, actor.companyId);
    }
    if (emp.profile_id) {
      const nextFullName = `${nextFirstName}${nextLastName && nextLastName !== '-' ? ` ${nextLastName}` : ''}`.trim();
      db.prepare(`
        UPDATE profiles
        SET full_name = ?, email = ?, role = COALESCE(?, role), branch_id = COALESCE(?, branch_id), updated_at = datetime('now')
        WHERE id = ? AND company_id = ?
      `).run(nextFullName, nextEmail, role ?? null, branchId ?? null, emp.profile_id, actor.companyId);
      if (newPassword && String(newPassword).length >= 8) {
        db.prepare('UPDATE profiles SET password_hash = ?, reset_token = NULL, reset_expires_at = NULL WHERE id = ? AND company_id = ?').run(
          hashPassword(String(newPassword)),
          emp.profile_id,
          actor.companyId
        );
      }
    }
    if (scheduleId) {
      db.prepare('DELETE FROM schedule_assignments WHERE employee_id = ?').run(emp.id);
      db.prepare('INSERT INTO schedule_assignments (id, employee_id, schedule_id, effective_from) VALUES (?, ?, ?, ?)').run(
        `sa-${emp.id}-${Date.now()}`, emp.id, scheduleId, new Date().toISOString().slice(0, 10)
      );
    }
    const safeBeforeEmp = { ...emp };
    delete safeBeforeEmp.pin_hash;
    delete safeBeforeEmp.face_descriptor;
    recordAudit(actor, 'UPDATE_EMPLOYEE', 'employee', emp.id, safeBeforeEmp, {
      employeeNumber: nextEmpNum,
      firstName: nextFirstName,
      lastName: nextLastName,
      email: nextEmail,
      positionTitle: positionTitle ?? emp.position_title,
      departmentId: departmentId ?? emp.department_id,
      branchId: branchId ?? emp.branch_id,
      scheduleId: scheduleId ?? null,
    });
    res.json({ ok: true });
  });

  app.post('/api/employees/:id/face-enroll', requireAuth, requireHrOrAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const emp = db
      .prepare(`
        SELECT e.id, e.company_id, e.profile_id, e.face_photo_url, p.role
        FROM employees e
        LEFT JOIN profiles p ON p.id = e.profile_id
        WHERE e.id = ? AND e.company_id = ?
      `)
      .get(req.params.id, actor.companyId) as any;
    if (!emp) {
      res.status(404).json({ error: 'Employee not found' });
      return;
    }
    if (actor.role !== 'super_admin' && ['super_admin', 'hr_admin'].includes(String(emp.role || ''))) {
      res.status(403).json({ error: 'Only a System Admin can update Face ID for HR or System Admin accounts' });
      return;
    }
    const { descriptor, photoUrl } = req.body || {};
    const parsedDescriptor = parseFaceDescriptor(descriptor);
    if (!parsedDescriptor) {
      res.status(400).json({ error: 'A valid 128-point Face ID scan is required.' });
      return;
    }
    const safePhoto = photoUrl !== undefined && photoUrl !== null ? isSafeImageDataUrl(photoUrl) : null;
    if (photoUrl && !safePhoto) {
      res.status(400).json({ error: 'Invalid reference photo format. Use a JPEG, PNG, or WebP selfie under 500 KB.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const nextPhoto = safePhoto || emp.face_photo_url || null;
    db.prepare(`
      UPDATE employees
      SET face_descriptor = ?, face_photo_url = ?, face_enrolled_at = ?,
          profile_photo_url = COALESCE(?, profile_photo_url)
      WHERE id = ? AND company_id = ?
    `).run(JSON.stringify(parsedDescriptor), nextPhoto, nowIso, safePhoto, emp.id, actor.companyId);

    if (safePhoto && emp.profile_id) {
      db.prepare('UPDATE profiles SET avatar_url = ?, updated_at = datetime(\'now\') WHERE id = ? AND company_id = ?').run(
        safePhoto,
        emp.profile_id,
        actor.companyId
      );
    }

    recordAudit(actor, 'FACE_ID_ENROLLED_BY_ADMIN', 'employee', emp.id, null, {
      face_enrolled_at: nowIso,
      has_photo: Boolean(nextPhoto),
    });
    scheduleSupabaseSync();
    res.json({
      ok: true,
      face_enrolled: true,
      face_enrolled_at: nowIso,
      face_photo_url: nextPhoto,
    });
  });

  app.delete('/api/employees/:id/face-id', requireAuth, requireHrOrAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const emp = db
      .prepare(`
        SELECT e.id, e.company_id, e.face_enrolled_at, p.role
        FROM employees e
        LEFT JOIN profiles p ON p.id = e.profile_id
        WHERE e.id = ? AND e.company_id = ?
      `)
      .get(req.params.id, actor.companyId) as any;
    if (!emp) {
      res.status(404).json({ error: 'Employee not found' });
      return;
    }
    if (actor.role !== 'super_admin' && ['super_admin', 'hr_admin'].includes(String(emp.role || ''))) {
      res.status(403).json({ error: 'Only a System Admin can reset Face ID for HR or System Admin accounts' });
      return;
    }
    db.prepare(`
      UPDATE employees
      SET face_descriptor = NULL, face_photo_url = NULL, face_enrolled_at = NULL
      WHERE id = ? AND company_id = ?
    `).run(emp.id, actor.companyId);
    recordAudit(actor, 'FACE_ID_RESET', 'employee', emp.id, { face_enrolled_at: emp.face_enrolled_at }, { face_enrolled: false });
    scheduleSupabaseSync();
    res.json({ ok: true, face_enrolled: false });
  });

  app.post('/api/branches', requireAuth, requireHrOrAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const { code, name, address, latitude, longitude, geofenceRadiusMeters } = req.body || {};
    const cleanCode = String(code || '').trim();
    const cleanName = String(name || '').trim();
    const lat = Number(latitude);
    const lng = Number(longitude);
    const radius = Number(geofenceRadiusMeters || 150);
    if (!cleanCode || !cleanName || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Code, name, latitude, and longitude are required' });
      return;
    }
    const id = `br-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    try {
      db.prepare('INSERT INTO branches (id, company_id, code, name, address, latitude, longitude, geofence_radius_meters) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        id, actor.companyId, cleanCode, cleanName, String(address || '').trim(), lat, lng, Number.isFinite(radius) && radius > 0 ? Math.round(radius) : 150
      );
    } catch (err: any) {
      if (String(err?.message || '').includes('UNIQUE')) {
        res.status(409).json({ error: `A branch with code "${cleanCode}" already exists` });
        return;
      }
      res.status(400).json({ error: err?.message || 'Failed to add branch' });
      return;
    }
    recordAudit(actor, 'CREATE_BRANCH', 'branch', id, null, req.body);
    res.status(201).json({ id });
  });

  app.patch('/api/branches/:id', requireAuth, requireHrOrAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const branch = db.prepare('SELECT * FROM branches WHERE id = ? AND company_id = ?').get(req.params.id, actor.companyId) as any;
    if (!branch) {
      res.status(404).json({ error: 'Branch not found' });
      return;
    }
    const { code, name, address, latitude, longitude, geofenceRadiusMeters } = req.body || {};
    const nextCode = code !== undefined ? String(code).trim() : branch.code;
    const nextName = name !== undefined ? String(name).trim() : branch.name;
    const nextAddr = address !== undefined ? String(address).trim() : branch.address;
    const nextLat = latitude !== undefined ? Number(latitude) : branch.latitude;
    const nextLng = longitude !== undefined ? Number(longitude) : branch.longitude;
    const nextRad = geofenceRadiusMeters !== undefined ? Number(geofenceRadiusMeters) : branch.geofence_radius_meters;
    if (!nextCode || !nextName || !Number.isFinite(nextLat) || !Number.isFinite(nextLng)) {
      res.status(400).json({ error: 'Valid code, name, latitude, and longitude are required' });
      return;
    }
    try {
      db.prepare(`
        UPDATE branches SET code = ?, name = ?, address = ?, latitude = ?, longitude = ?, geofence_radius_meters = ?
        WHERE id = ? AND company_id = ?
      `).run(
        nextCode,
        nextName,
        nextAddr,
        nextLat,
        nextLng,
        Number.isFinite(nextRad) && nextRad >= 20 ? Math.round(nextRad) : branch.geofence_radius_meters,
        branch.id,
        actor.companyId
      );
    } catch (err: any) {
      if (String(err?.message || '').includes('UNIQUE')) {
        res.status(409).json({ error: `A branch with code "${nextCode}" already exists` });
        return;
      }
      res.status(400).json({ error: err?.message || 'Failed to update branch' });
      return;
    }
    recordAudit(actor, 'UPDATE_BRANCH', 'branch', branch.id, branch, {
      code: nextCode,
      name: nextName,
      address: nextAddr,
      latitude: nextLat,
      longitude: nextLng,
      geofenceRadiusMeters: nextRad,
    });
    res.json({ ok: true });
  });

  app.post('/api/departments', requireAuth, requireHrOrAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const { code, name, branchId } = req.body || {};
    const cleanCode = String(code || '').trim();
    const cleanName = String(name || '').trim();
    if (!cleanCode || !cleanName) {
      res.status(400).json({ error: 'Code and name are required' });
      return;
    }
    const id = `dept-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    try {
      db.prepare('INSERT INTO departments (id, company_id, code, name, branch_id) VALUES (?, ?, ?, ?, ?)').run(
        id, actor.companyId, cleanCode, cleanName, branchId || null
      );
    } catch (err: any) {
      if (String(err?.message || '').includes('UNIQUE')) {
        res.status(409).json({ error: `A department with code "${cleanCode}" already exists` });
        return;
      }
      res.status(400).json({ error: err?.message || 'Failed to create department' });
      return;
    }
    recordAudit(actor, 'CREATE_DEPARTMENT', 'department', id, null, req.body);
    res.status(201).json({ id });
  });

  app.post('/api/schedules', requireAuth, requireHrOrAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const {
      name,
      shiftType,
      amIn,
      amOut,
      pmIn,
      pmOut,
      startTime,
      endTime,
      breakMinutes,
      gracePeriodMinutes,
      roundingRuleMinutes,
      coreHoursRequired,
      workingDays,
      isCompressed,
      fridayFollowsNormal,
      fridayScheduleId,
    } = req.body || {};
    const cleanName = String(name || '').trim();
    const effAmIn = String(amIn || startTime || '').trim();
    const effPmOut = String(pmOut || endTime || '').trim();
    const effAmOut = amOut !== undefined ? (amOut ? String(amOut).trim() : null) : '12:00';
    const effPmIn = pmIn !== undefined ? (pmIn ? String(pmIn).trim() : null) : '13:00';

    if (!cleanName || !shiftType || !effAmIn || !effPmOut) {
      res.status(400).json({ error: 'Schedule name, shift type, morning time in, and final time out are required' });
      return;
    }

    const parsedWorkDays = parseDayArray(workingDays, isCompressed ? [1, 2, 3, 4] : [1, 2, 3, 4, 5]);
    if (parsedWorkDays.length === 0) {
      res.status(400).json({ error: 'Select at least one working day for the schedule' });
      return;
    }
    const restDays = [0, 1, 2, 3, 4, 5, 6].filter((d) => !parsedWorkDays.includes(d));
    const computedBreak =
      breakMinutes !== undefined
        ? Number(breakMinutes)
        : effAmOut && effPmIn && parseHHMM(effPmIn) > parseHHMM(effAmOut)
          ? parseHHMM(effPmIn) - parseHHMM(effAmOut)
          : 60;
    const expectedHrs =
      coreHoursRequired !== undefined
        ? Number(coreHoursRequired)
        : Number(
            (
              computeExpectedDailyMinutes({
                shift_type: shiftType,
                am_in: effAmIn,
                am_out: effAmOut,
                pm_in: effPmIn,
                pm_out: effPmOut,
                core_hours_required: 8,
              }) / 60
            ).toFixed(2)
          );

    const id = `sch-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    try {
      db.prepare(`
        INSERT INTO work_schedules (
          id, company_id, name, shift_type, start_time, end_time,
          am_in, am_out, pm_in, pm_out, break_minutes, grace_period_minutes,
          rounding_rule_minutes, core_hours_required, working_days, rest_days,
          is_compressed, friday_follows_normal, friday_schedule_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        actor.companyId,
        cleanName,
        shiftType,
        effAmIn,
        effPmOut,
        effAmIn,
        effAmOut,
        effPmIn,
        effPmOut,
        Number.isFinite(computedBreak) ? computedBreak : 60,
        gracePeriodMinutes ?? 15,
        roundingRuleMinutes ?? 0,
        expectedHrs,
        JSON.stringify(parsedWorkDays),
        JSON.stringify(restDays),
        isCompressed ? 1 : 0,
        fridayFollowsNormal !== undefined ? (fridayFollowsNormal ? 1 : 0) : isCompressed ? 1 : 0,
        fridayScheduleId || null
      );
    } catch (err: any) {
      if (String(err?.message || '').includes('UNIQUE')) {
        res.status(409).json({ error: `A schedule named "${cleanName}" already exists` });
        return;
      }
      res.status(400).json({ error: err?.message || 'Failed to create work schedule' });
      return;
    }
    recordAudit(actor, 'CREATE_SCHEDULE', 'work_schedule', id, null, req.body);
    broadcastEvent('schedule:updated', { id }, actor.companyId);
    res.status(201).json({ id });
  });

  app.patch('/api/schedules/:id', requireAuth, requireHrOrAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const existing = db
      .prepare('SELECT * FROM work_schedules WHERE id = ? AND company_id = ?')
      .get(req.params.id, actor.companyId) as any;
    if (!existing) {
      res.status(404).json({ error: 'Work schedule not found' });
      return;
    }

    const {
      name,
      shiftType,
      amIn,
      amOut,
      pmIn,
      pmOut,
      startTime,
      endTime,
      breakMinutes,
      gracePeriodMinutes,
      roundingRuleMinutes,
      coreHoursRequired,
      workingDays,
      isCompressed,
      fridayFollowsNormal,
      fridayScheduleId,
    } = req.body || {};

    const nextName = name !== undefined ? String(name).trim() : existing.name;
    const nextShiftType = shiftType ?? existing.shift_type;
    const nextAmIn = String(amIn ?? startTime ?? existing.am_in ?? existing.start_time).trim();
    const nextAmOut = amOut !== undefined ? (amOut ? String(amOut).trim() : null) : existing.am_out;
    const nextPmIn = pmIn !== undefined ? (pmIn ? String(pmIn).trim() : null) : existing.pm_in;
    const nextPmOut = String(pmOut ?? endTime ?? existing.pm_out ?? existing.end_time).trim();

    if (!nextName || !nextAmIn || !nextPmOut) {
      res.status(400).json({ error: 'Schedule name, Morning Time In, and Afternoon Time Out are required' });
      return;
    }

    const currentWorking = parseDayArray(existing.working_days, [1, 2, 3, 4, 5]);
    const nextWorkingDays = workingDays !== undefined ? parseDayArray(workingDays, currentWorking) : currentWorking;
    if (nextWorkingDays.length === 0) {
      res.status(400).json({ error: 'Select at least one working day' });
      return;
    }
    const nextRestDays = [0, 1, 2, 3, 4, 5, 6].filter((d) => !nextWorkingDays.includes(d));
    const nextIsCompressed = isCompressed !== undefined ? (isCompressed ? 1 : 0) : existing.is_compressed;
    const nextFridayNormal =
      fridayFollowsNormal !== undefined ? (fridayFollowsNormal ? 1 : 0) : existing.friday_follows_normal;
    const nextFridaySchedId =
      fridayScheduleId !== undefined ? (fridayScheduleId || null) : existing.friday_schedule_id;
    const nextGrace = gracePeriodMinutes !== undefined ? Math.max(0, Number(gracePeriodMinutes)) : existing.grace_period_minutes;
    const nextRounding =
      roundingRuleMinutes !== undefined ? Math.max(0, Number(roundingRuleMinutes)) : existing.rounding_rule_minutes;
    const nextBreak =
      breakMinutes !== undefined
        ? Math.max(0, Number(breakMinutes))
        : nextAmOut && nextPmIn && parseHHMM(nextPmIn) > parseHHMM(nextAmOut)
          ? parseHHMM(nextPmIn) - parseHHMM(nextAmOut)
          : existing.break_minutes;
    const nextCore =
      coreHoursRequired !== undefined
        ? Number(coreHoursRequired)
        : Number(
            (
              computeExpectedDailyMinutes({
                shift_type: nextShiftType,
                am_in: nextAmIn,
                am_out: nextAmOut,
                pm_in: nextPmIn,
                pm_out: nextPmOut,
                core_hours_required: existing.core_hours_required,
              }) / 60
            ).toFixed(2)
          );

    try {
      db.prepare(`
        UPDATE work_schedules SET
          name = ?, shift_type = ?, start_time = ?, end_time = ?,
          am_in = ?, am_out = ?, pm_in = ?, pm_out = ?,
          break_minutes = ?, grace_period_minutes = ?, rounding_rule_minutes = ?,
          core_hours_required = ?, working_days = ?, rest_days = ?,
          is_compressed = ?, friday_follows_normal = ?, friday_schedule_id = ?
        WHERE id = ? AND company_id = ?
      `).run(
        nextName,
        nextShiftType,
        nextAmIn,
        nextPmOut,
        nextAmIn,
        nextAmOut,
        nextPmIn,
        nextPmOut,
        nextBreak,
        nextGrace,
        nextRounding,
        nextCore,
        JSON.stringify(nextWorkingDays),
        JSON.stringify(nextRestDays),
        nextIsCompressed,
        nextFridayNormal,
        nextFridaySchedId,
        existing.id,
        actor.companyId
      );
    } catch (err: any) {
      if (String(err?.message || '').includes('UNIQUE')) {
        res.status(409).json({ error: `A schedule named "${nextName}" already exists` });
        return;
      }
      res.status(400).json({ error: err?.message || 'Failed to update schedule' });
      return;
    }

    recordAudit(actor, 'UPDATE_SCHEDULE', 'work_schedule', existing.id, existing, req.body);
    broadcastEvent('schedule:updated', { id: existing.id }, actor.companyId);
    res.json({ ok: true });
  });

  app.delete('/api/schedules/:id', requireAuth, requireHrOrAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const existing = db
      .prepare('SELECT * FROM work_schedules WHERE id = ? AND company_id = ?')
      .get(req.params.id, actor.companyId) as any;
    if (!existing) {
      res.status(404).json({ error: 'Work schedule not found' });
      return;
    }
    const assignedCount = (
      db
        .prepare(`
          SELECT COUNT(*) as c FROM schedule_assignments sa
          JOIN employees e ON e.id = sa.employee_id
          WHERE sa.schedule_id = ? AND e.employment_status != 'resigned'
        `)
        .get(existing.id) as { c: number }
    ).c;
    if (assignedCount > 0) {
      res.status(409).json({
        error: `Cannot delete "${existing.name}" because ${assignedCount} employee(s) are currently assigned to it. Reassign them first.`,
      });
      return;
    }
    db.prepare('DELETE FROM work_schedules WHERE id = ? AND company_id = ?').run(existing.id, actor.companyId);
    recordAudit(actor, 'DELETE_SCHEDULE', 'work_schedule', existing.id, existing, null);
    broadcastEvent('schedule:updated', { id: existing.id, deleted: true }, actor.companyId);
    res.json({ ok: true });
  });

  app.post('/api/holidays', requireAuth, requireHrOrAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const { holidayDate, name, holidayType, payMultiplier } = req.body || {};
    const cleanName = String(name || '').trim();
    if (!holidayDate || !cleanName || !holidayType) {
      res.status(400).json({ error: 'Date, name, and type required' });
      return;
    }
    const id = `hol-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    try {
      db.prepare('INSERT INTO holidays (id, company_id, holiday_date, name, holiday_type, pay_multiplier) VALUES (?, ?, ?, ?, ?, ?)').run(
        id, actor.companyId, holidayDate, cleanName, holidayType, payMultiplier ?? (holidayType === 'regular' ? 2.0 : 1.3)
      );
    } catch (err: any) {
      if (String(err?.message || '').includes('UNIQUE')) {
        res.status(409).json({ error: `A holiday on ${holidayDate} is already registered` });
        return;
      }
      res.status(400).json({ error: err?.message || 'Failed to add holiday' });
      return;
    }
    res.status(201).json({ id });
  });

  app.delete('/api/holidays/:id', requireAuth, requireHrOrAdmin, (req: AuthedRequest, res) => {
    db.prepare('DELETE FROM holidays WHERE id = ? AND company_id = ?').run(req.params.id, req.authUser!.companyId);
    res.json({ ok: true });
  });

  app.patch('/api/policies', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const p = req.body || {};
    const clampedFaceThreshold =
      p.face_match_threshold !== undefined && Number.isFinite(Number(p.face_match_threshold))
        ? Math.min(0.75, Math.max(0.35, Number(Number(p.face_match_threshold).toFixed(2))))
        : null;
    db.prepare(`
      UPDATE payroll_policies SET
        company_name = COALESCE(?, company_name),
        default_grace_minutes = COALESCE(?, default_grace_minutes),
        rounding_rule_minutes = COALESCE(?, rounding_rule_minutes),
        require_selfie_pose = COALESCE(?, require_selfie_pose),
        require_registered_device = COALESCE(?, require_registered_device),
        geofence_strict_mode = COALESCE(?, geofence_strict_mode),
        min_liveness_motion_score = COALESCE(?, min_liveness_motion_score),
        require_face_match = COALESCE(?, require_face_match),
        face_match_threshold = COALESCE(?, face_match_threshold),
        night_diff_rate_percent = COALESCE(?, night_diff_rate_percent),
        overtime_rate_percent = COALESCE(?, overtime_rate_percent)
      WHERE company_id = ?
    `).run(
      p.company_name ?? null,
      p.default_grace_minutes ?? null,
      p.rounding_rule_minutes ?? null,
      p.require_selfie_pose !== undefined ? (p.require_selfie_pose ? 1 : 0) : null,
      p.require_registered_device !== undefined ? (p.require_registered_device ? 1 : 0) : null,
      p.geofence_strict_mode !== undefined ? (p.geofence_strict_mode ? 1 : 0) : null,
      p.min_liveness_motion_score ?? null,
      p.require_face_match !== undefined ? (p.require_face_match ? 1 : 0) : null,
      clampedFaceThreshold,
      p.night_diff_rate_percent ?? null,
      p.overtime_rate_percent ?? null,
      actor.companyId
    );
    if (p.company_name) {
      db.prepare('UPDATE companies SET name = ? WHERE id = ?').run(String(p.company_name).trim(), actor.companyId);
    }
    recordAudit(actor, 'UPDATE_POLICY', 'payroll_policy', actor.companyId, null, p);
    scheduleSupabaseSync();
    res.json({ ok: true });
  });

  // ---------------- AUDIT LOGS ----------------
  app.get('/api/audit-logs', requireAuth, requireHrOrAdmin, (req: AuthedRequest, res) => {
    const logs = db
      .prepare('SELECT * FROM audit_logs WHERE company_id = ? ORDER BY created_at DESC LIMIT 100')
      .all(req.authUser!.companyId);
    res.json({ logs });
  });

  // ---------------- BACKUP & RECOVERY (SYSTEM ADMIN ONLY) ----------------
  app.get('/api/backups', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    res.json({ backups: listBackups(req.authUser!.companyId) });
  });

  app.post('/api/backups', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const backup = createDatabaseBackup('manual', actor.fullName, actor.companyId);
    recordAudit(actor, 'CREATE_BACKUP', 'db_backup', backup.id, null, { filename: backup.filename, recordCount: backup.recordCount });
    res.status(201).json({ backup });
  });

  app.post('/api/backups/:id/validate', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    try {
      const result = validateBackup(req.params.id, req.authUser!.companyId);
      res.json(result);
    } catch (err: any) {
      res.status(404).json({ error: err.message });
    }
  });

  app.post('/api/backups/:id/restore', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    try {
      const result = restoreBackup(req.params.id, actor.fullName, actor.companyId);
      broadcastEvent('system:restored', result, actor.companyId);
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/backups/:id/download', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    const row = db
      .prepare('SELECT * FROM db_backups WHERE id = ? AND company_id = ?')
      .get(req.params.id, req.authUser!.companyId) as any;
    if (!row) {
      res.status(404).json({ error: 'Backup not found' });
      return;
    }
    const filePath = resolveBackupFile(row.filename);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Backup file missing' });
      return;
    }
    res.download(filePath, row.filename);
  });

  // ---------------- API JSON 404 & ERROR HANDLERS ----------------
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api')) {
      const status = Number(err?.status || err?.statusCode || 500);
      res.status(status).json({ error: err?.message || 'Unexpected server error' });
      return;
    }
    next(err);
  });

  // ---------------- VITE OR STATIC SERVE ----------------
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(3000, '0.0.0.0', () => {
    console.log('CAPT.DTR server listening on http://0.0.0.0:3000');
  });
}

startServer().catch((err) => {
  console.error('Failed to start CAPT.DTR server:', err);
  process.exit(1);
});
