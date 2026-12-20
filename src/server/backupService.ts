import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, getBackupDirectory } from '../db/database.ts';
import type { BackupRecord } from '../types/dtr.ts';

const COMPANY_DIRECT_TABLES = [
  'branches',
  'departments',
  'work_schedules',
  'payroll_policies',
  'employees',
  'kiosks',
  'holidays',
  'payroll_periods',
  'audit_logs',
] as const;

const EMPLOYEE_CHILD_TABLES = [
  'schedule_assignments',
  'registered_devices',
  'attendance_records',
  'attendance_flags',
  'leave_requests',
  'overtime_requests',
  'correction_requests',
  'notifications',
] as const;

const ALL_BACKUP_TABLES = [
  'branches',
  'departments',
  'work_schedules',
  'payroll_policies',
  'employees',
  'schedule_assignments',
  'kiosks',
  'registered_devices',
  'attendance_records',
  'attendance_evidence',
  'attendance_flags',
  'leave_requests',
  'overtime_requests',
  'correction_requests',
  'holidays',
  'payroll_periods',
  'audit_logs',
  'notifications',
] as const;

export function createDatabaseBackup(
  backupType: 'automatic' | 'manual',
  createdBy: string,
  companyId?: string
): BackupRecord {
  const backupDir = getBackupDirectory();
  const id = `bkp-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `capt_dtr_backup_${timestamp}.json`;
  const filePath = path.join(backupDir, filename);

  const tables: Record<string, any[]> = {};
  let recordCount = 0;

  if (companyId) {
    for (const tbl of COMPANY_DIRECT_TABLES) {
      const rows = db.prepare(`SELECT * FROM ${tbl} WHERE company_id = ?`).all(companyId);
      tables[tbl] = rows;
      recordCount += rows.length;
    }
    for (const tbl of EMPLOYEE_CHILD_TABLES) {
      const rows = db
        .prepare(`SELECT * FROM ${tbl} WHERE employee_id IN (SELECT id FROM employees WHERE company_id = ?)`)
        .all(companyId);
      tables[tbl] = rows;
      recordCount += rows.length;
    }
    const evRows = db
      .prepare(
        `SELECT * FROM attendance_evidence WHERE attendance_id IN (
          SELECT ar.id FROM attendance_records ar JOIN employees e ON e.id = ar.employee_id WHERE e.company_id = ?
        )`
      )
      .all(companyId);
    tables.attendance_evidence = evRows;
    recordCount += evRows.length;
  } else {
    for (const tableName of ALL_BACKUP_TABLES) {
      const rows = db.prepare(`SELECT * FROM ${tableName}`).all();
      tables[tableName] = rows;
      recordCount += rows.length;
    }
  }

  const payload = {
    version: '2.0',
    companyId: companyId || null,
    createdAt: new Date().toISOString(),
    createdBy,
    backupType,
    recordCount,
    tables,
  };

  const jsonContent = JSON.stringify(payload, null, 2);
  const checksum = crypto.createHash('sha256').update(jsonContent).digest('hex');
  fs.writeFileSync(filePath, jsonContent, 'utf8');
  const sizeBytes = Buffer.byteLength(jsonContent, 'utf8');

  db.prepare(`
    INSERT INTO db_backups (id, company_id, filename, backup_type, size_bytes, record_count, checksum, status, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'valid', ?)
  `).run(id, companyId || null, filename, backupType, sizeBytes, recordCount, checksum, createdBy);

  return {
    id,
    filename,
    backupType,
    sizeBytes,
    recordCount,
    checksum,
    status: 'valid',
    createdBy,
    createdAt: new Date().toISOString(),
  };
}

export function listBackups(companyId?: string): BackupRecord[] {
  const rows = (
    companyId
      ? db.prepare('SELECT * FROM db_backups WHERE company_id = ? ORDER BY created_at DESC LIMIT 50').all(companyId)
      : db.prepare('SELECT * FROM db_backups ORDER BY created_at DESC LIMIT 50').all()
  ) as any[];
  return rows.map((r) => ({
    id: r.id,
    filename: r.filename,
    backupType: r.backup_type,
    sizeBytes: r.size_bytes,
    recordCount: r.record_count,
    checksum: r.checksum,
    status: r.status,
    createdBy: r.created_by,
    createdAt: r.created_at,
  }));
}

export function resolveBackupFile(filename: string): string {
  const backupDir = path.resolve(getBackupDirectory());
  const resolved = path.resolve(backupDir, filename);
  if (!resolved.startsWith(backupDir + path.sep)) {
    throw new Error('Invalid backup file path');
  }
  return resolved;
}

export function validateBackup(
  backupId: string,
  companyId?: string
): { valid: boolean; recordCount: number; message: string } {
  const row = (
    companyId
      ? db.prepare('SELECT * FROM db_backups WHERE id = ? AND company_id = ?').get(backupId, companyId)
      : db.prepare('SELECT * FROM db_backups WHERE id = ?').get(backupId)
  ) as any;
  if (!row) throw new Error('Backup record not found');

  const filePath = resolveBackupFile(row.filename);
  if (!fs.existsSync(filePath)) {
    db.prepare('UPDATE db_backups SET status = ? WHERE id = ?').run('corrupted', backupId);
    return { valid: false, recordCount: 0, message: 'Backup archive file missing from storage.' };
  }

  const content = fs.readFileSync(filePath, 'utf8');
  const computedChecksum = crypto.createHash('sha256').update(content).digest('hex');
  if (computedChecksum !== row.checksum) {
    db.prepare('UPDATE db_backups SET status = ? WHERE id = ?').run('corrupted', backupId);
    return { valid: false, recordCount: 0, message: 'SHA-256 checksum mismatch detected.' };
  }

  const parsed = JSON.parse(content);
  if (!parsed?.tables || typeof parsed.tables !== 'object') {
    return { valid: false, recordCount: 0, message: 'Malformed backup structure.' };
  }

  db.prepare('UPDATE db_backups SET status = ? WHERE id = ?').run('valid', backupId);
  return { valid: true, recordCount: parsed.recordCount || 0, message: 'Checksum and schema structure verified.' };
}

export function restoreBackup(
  backupId: string,
  actorName: string,
  companyId: string
): { restoredRecords: number } {
  const validation = validateBackup(backupId, companyId);
  if (!validation.valid) {
    throw new Error(`Cannot restore invalid backup: ${validation.message}`);
  }
  const row = db
    .prepare('SELECT * FROM db_backups WHERE id = ? AND company_id = ?')
    .get(backupId, companyId) as any;
  const filePath = resolveBackupFile(row.filename);
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));

  let restoredRecords = 0;
  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN TRANSACTION;');
  try {
    db.prepare(
      `DELETE FROM attendance_evidence WHERE attendance_id IN (
        SELECT ar.id FROM attendance_records ar JOIN employees e ON e.id = ar.employee_id WHERE e.company_id = ?
      )`
    ).run(companyId);
    for (const tbl of [...EMPLOYEE_CHILD_TABLES].reverse()) {
      db.prepare(`DELETE FROM ${tbl} WHERE employee_id IN (SELECT id FROM employees WHERE company_id = ?)`).run(companyId);
    }
    for (const tbl of [...COMPANY_DIRECT_TABLES].reverse()) {
      db.prepare(`DELETE FROM ${tbl} WHERE company_id = ?`).run(companyId);
    }

    for (const tableName of ALL_BACKUP_TABLES) {
      const items = parsed.tables[tableName] || [];
      if (items.length === 0) continue;
      const cols = Object.keys(items[0]);
      const placeholders = cols.map(() => '?').join(', ');
      const stmt = db.prepare(`INSERT INTO ${tableName} (${cols.join(', ')}) VALUES (${placeholders})`);
      for (const item of items) {
        stmt.run(...cols.map((c) => item[c]));
        restoredRecords++;
      }
    }
    db.prepare(`
      INSERT INTO audit_logs (id, company_id, actor_name, action, entity_type, entity_id, after_state)
      VALUES (?, ?, ?, 'RESTORE_BACKUP', 'db_backup', ?, ?)
    `).run(`aud-rest-${Date.now()}`, companyId, actorName, backupId, JSON.stringify({ filename: row.filename, restoredRecords }));
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }

  return { restoredRecords };
}
