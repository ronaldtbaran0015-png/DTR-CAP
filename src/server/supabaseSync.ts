import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';
import { db } from '../db/database.ts';

const SYNC_TABLE = 'capt_dtr_sync';
const PAGE_SIZE = 1000;
const UPSERT_BATCH_SIZE = 50;
const PULL_THROTTLE_MS = 3000;

interface TableConfig {
  name: string;
  pk: string;
  companyIdColumn?: string;
}

// Ordered parent -> child for safe hydration
const SYNC_TABLES: TableConfig[] = [
  { name: 'companies', pk: 'id', companyIdColumn: 'id' },
  { name: 'branches', pk: 'id', companyIdColumn: 'company_id' },
  { name: 'departments', pk: 'id', companyIdColumn: 'company_id' },
  { name: 'work_schedules', pk: 'id', companyIdColumn: 'company_id' },
  { name: 'profiles', pk: 'id', companyIdColumn: 'company_id' },
  { name: 'employees', pk: 'id', companyIdColumn: 'company_id' },
  { name: 'schedule_assignments', pk: 'id' },
  { name: 'kiosks', pk: 'id', companyIdColumn: 'company_id' },
  { name: 'registered_devices', pk: 'id' },
  { name: 'attendance_records', pk: 'id' },
  { name: 'attendance_evidence', pk: 'id' },
  { name: 'attendance_flags', pk: 'id' },
  { name: 'leave_requests', pk: 'id' },
  { name: 'overtime_requests', pk: 'id' },
  { name: 'correction_requests', pk: 'id' },
  { name: 'holidays', pk: 'id', companyIdColumn: 'company_id' },
  { name: 'payroll_periods', pk: 'id', companyIdColumn: 'company_id' },
  { name: 'payroll_policies', pk: 'id', companyIdColumn: 'company_id' },
  { name: 'audit_logs', pk: 'id', companyIdColumn: 'company_id' },
  { name: 'notifications', pk: 'id' },
  { name: 'db_backups', pk: 'id', companyIdColumn: 'company_id' },
  { name: 'app_settings', pk: 'key' },
];

const SYNC_TABLE_MAP = new Map(SYNC_TABLES.map((t) => [t.name, t]));

const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

const client: SupabaseClient | null =
  supabaseUrl && /^https?:\/\//i.test(supabaseUrl) && serviceRoleKey.length > 20
    ? createClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : null;

let lastSyncedHashes: Map<string, Map<string, string>> = new Map();
let tableColumnsCache: Map<string, string[]> = new Map();
let syncInFlight = false;
let needsResync = false;
let lastPullAtMs = 0;
let schemaMissingWarned = false;
let hydratedOnce = false;

export function isSupabaseSyncEnabled(): boolean {
  return client !== null;
}

function getTableColumns(tableName: string): string[] {
  const cached = tableColumnsCache.get(tableName);
  if (cached) return cached;
  const cols = (db.prepare(`PRAGMA table_info(${tableName})`).all() as { name: string }[]).map((c) => c.name);
  tableColumnsCache.set(tableName, cols);
  return cols;
}

function hashRow(row: Record<string, any>): string {
  const ordered: Record<string, any> = {};
  for (const key of Object.keys(row).sort()) {
    ordered[key] = row[key];
  }
  return crypto.createHash('sha256').update(JSON.stringify(ordered)).digest('hex');
}

function snapshotLocalTable(cfg: TableConfig): Map<string, { row: Record<string, any>; hash: string }> {
  const rows = db.prepare(`SELECT * FROM ${cfg.name}`).all() as Record<string, any>[];
  const map = new Map<string, { row: Record<string, any>; hash: string }>();
  for (const row of rows) {
    const id = String(row[cfg.pk] ?? '');
    if (!id) continue;
    map.set(id, { row, hash: hashRow(row) });
  }
  return map;
}

function isMissingTableError(error: any): boolean {
  const code = String(error?.code || '');
  const msg = String(error?.message || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    /relation .*capt_dtr_sync.* does not exist/i.test(msg) ||
    /could not find the table .*capt_dtr_sync/i.test(msg)
  );
}

function logSyncError(action: string, error: any) {
  if (isMissingTableError(error)) {
    if (!schemaMissingWarned) {
      schemaMissingWarned = true;
      console.warn(
        '[Supabase Sync] Table "public.capt_dtr_sync" does not exist yet. Run supabase/migrations/003_supabase_persistence.sql in your Supabase SQL Editor.'
      );
    }
    return;
  }
  console.warn(`[Supabase Sync] ${action} failed:`, error?.message || error);
}

async function fetchAllRemoteRows(): Promise<Array<{ table_name: string; row_id: string; company_id: string | null; data: Record<string, any> }> | null> {
  if (!client) return null;
  const allRows: Array<{ table_name: string; row_id: string; company_id: string | null; data: Record<string, any> }> = [];
  let from = 0;

  while (true) {
    const { data, error } = await client
      .from(SYNC_TABLE)
      .select('table_name, row_id, company_id, data')
      .order('table_name', { ascending: true })
      .order('row_id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (error) {
      logSyncError('fetch', error);
      return null;
    }

    if (!data || data.length === 0) break;
    allRows.push(...(data as any[]));
    if (data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return allRows;
}

function applyRemoteRowsToSqlite(
  remoteRows: Array<{ table_name: string; row_id: string; data: Record<string, any> }>,
  replaceAll: boolean
): void {
  const byTable = new Map<string, Array<{ row_id: string; data: Record<string, any> }>>();
  for (const cfg of SYNC_TABLES) {
    byTable.set(cfg.name, []);
  }
  for (const row of remoteRows) {
    if (!SYNC_TABLE_MAP.has(row.table_name)) continue;
    byTable.get(row.table_name)!.push({ row_id: row.row_id, data: row.data || {} });
  }

  const nextHashes: Map<string, Map<string, string>> = new Map();

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    if (replaceAll) {
      for (let i = SYNC_TABLES.length - 1; i >= 0; i--) {
        db.exec(`DELETE FROM ${SYNC_TABLES[i].name};`);
      }
    }

    for (const cfg of SYNC_TABLES) {
      const validCols = new Set(getTableColumns(cfg.name));
      const rows = byTable.get(cfg.name) || [];
      const tableHashMap = new Map<string, string>();

      for (const item of rows) {
        const keys = Object.keys(item.data).filter((k) => validCols.has(k));
        if (keys.length === 0) continue;
        const placeholders = keys.map(() => '?').join(', ');
        const values = keys.map((k) => item.data[k]);
        db.prepare(`INSERT OR REPLACE INTO ${cfg.name} (${keys.join(', ')}) VALUES (${placeholders})`).run(...values);
      }

      // Compute hashes from what actually landed in SQLite
      const localSnap = snapshotLocalTable(cfg);
      for (const [id, entry] of localSnap.entries()) {
        tableHashMap.set(id, entry.hash);
      }
      nextHashes.set(cfg.name, tableHashMap);
    }

    db.exec('COMMIT;');
    lastSyncedHashes = nextHashes;
    schemaMissingWarned = false;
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

export async function hydrateFromSupabase(): Promise<boolean> {
  if (!client) {
    console.log('[Supabase Sync] Not active (set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to enable cloud persistence).');
    return false;
  }

  const remoteRows = await fetchAllRemoteRows();
  if (remoteRows === null) {
    return false;
  }

  lastPullAtMs = Date.now();

  if (remoteRows.length === 0) {
    // Check if local SQLite already has company data; if so, seed Supabase upward
    const localCompanies = (db.prepare('SELECT COUNT(*) as c FROM companies').get() as { c: number }).c;
    if (localCompanies > 0) {
      console.log('[Supabase Sync] Remote store is empty; uploading existing local database to Supabase...');
      hydratedOnce = true;
      await pushChangesToSupabase();
      return true;
    }
    for (const cfg of SYNC_TABLES) {
      lastSyncedHashes.set(cfg.name, new Map());
    }
    hydratedOnce = true;
    console.log('[Supabase Sync] Connected to Supabase (workspace ready).');
    return true;
  }

  applyRemoteRowsToSqlite(remoteRows, true);
  hydratedOnce = true;
  console.log(`[Supabase Sync] Hydrated ${remoteRows.length} rows from Supabase PostgreSQL.`);
  return true;
}

export async function pullUpdatesFromSupabase(force = false): Promise<void> {
  if (!client || syncInFlight || needsResync) return;
  const now = Date.now();
  if (!force && hydratedOnce && now - lastPullAtMs < PULL_THROTTLE_MS) return;

  syncInFlight = true;
  try {
    const remoteRows = await fetchAllRemoteRows();
    if (remoteRows === null) return;
    lastPullAtMs = Date.now();

    if (remoteRows.length === 0 && !hydratedOnce) {
      hydratedOnce = true;
      return;
    }

    // Only replace if remote has rows and differs from local snapshot
    if (remoteRows.length > 0) {
      let hasDiff = false;
      const seenKeys = new Set<string>();
      for (const r of remoteRows) {
        if (!SYNC_TABLE_MAP.has(r.table_name)) continue;
        seenKeys.add(`${r.table_name}::${r.row_id}`);
        const prevHash = lastSyncedHashes.get(r.table_name)?.get(r.row_id);
        if (!prevHash || prevHash !== hashRow(r.data || {})) {
          hasDiff = true;
          break;
        }
      }
      if (!hasDiff) {
        let totalLocal = 0;
        for (const map of lastSyncedHashes.values()) totalLocal += map.size;
        if (totalLocal !== seenKeys.size) hasDiff = true;
      }

      if (hasDiff) {
        applyRemoteRowsToSqlite(remoteRows, true);
      }
      hydratedOnce = true;
    }
  } catch (err) {
    logSyncError('pull', err);
  } finally {
    syncInFlight = false;
  }
}

export async function pushChangesToSupabase(): Promise<void> {
  if (!client) return;
  if (syncInFlight) {
    needsResync = true;
    return;
  }

  syncInFlight = true;
  try {
    do {
      needsResync = false;
      const upserts: Array<{
        table_name: string;
        row_id: string;
        company_id: string | null;
        data: Record<string, any>;
        updated_at: string;
      }> = [];
      const deletes: Array<{ table_name: string; row_id: string }> = [];
      const stagedHashes = new Map<string, Map<string, string>>();
      const nowIso = new Date().toISOString();

      for (const cfg of SYNC_TABLES) {
        const localSnap = snapshotLocalTable(cfg);
        const prevMap = lastSyncedHashes.get(cfg.name) || new Map<string, string>();
        const nextMap = new Map<string, string>();

        for (const [id, entry] of localSnap.entries()) {
          nextMap.set(id, entry.hash);
          if (prevMap.get(id) !== entry.hash) {
            upserts.push({
              table_name: cfg.name,
              row_id: id,
              company_id: cfg.companyIdColumn ? (entry.row[cfg.companyIdColumn] ? String(entry.row[cfg.companyIdColumn]) : null) : null,
              data: entry.row,
              updated_at: nowIso,
            });
          }
        }

        for (const prevId of prevMap.keys()) {
          if (!localSnap.has(prevId)) {
            deletes.push({ table_name: cfg.name, row_id: prevId });
          }
        }

        stagedHashes.set(cfg.name, nextMap);
      }

      if (upserts.length === 0 && deletes.length === 0) {
        continue;
      }

      let failed = false;

      for (let i = 0; i < upserts.length; i += UPSERT_BATCH_SIZE) {
        const batch = upserts.slice(i, i + UPSERT_BATCH_SIZE);
        const { error } = await client.from(SYNC_TABLE).upsert(batch, { onConflict: 'table_name,row_id' });
        if (error) {
          logSyncError('upsert', error);
          failed = true;
          break;
        }
      }

      if (!failed && deletes.length > 0) {
        const deletesByTable = new Map<string, string[]>();
        for (const del of deletes) {
          if (!deletesByTable.has(del.table_name)) deletesByTable.set(del.table_name, []);
          deletesByTable.get(del.table_name)!.push(del.row_id);
        }
        for (const [tableName, ids] of deletesByTable.entries()) {
          for (let i = 0; i < ids.length; i += 100) {
            const batchIds = ids.slice(i, i + 100);
            const { error } = await client
              .from(SYNC_TABLE)
              .delete()
              .eq('table_name', tableName)
              .in('row_id', batchIds);
            if (error) {
              logSyncError('delete', error);
              failed = true;
              break;
            }
          }
          if (failed) break;
        }
      }

      if (!failed) {
        lastSyncedHashes = stagedHashes;
        hydratedOnce = true;
        schemaMissingWarned = false;
      }
    } while (needsResync);
  } catch (err) {
    logSyncError('push', err);
  } finally {
    syncInFlight = false;
  }
}

export function scheduleSupabaseSync(): void {
  if (!client) return;
  queueMicrotask(() => {
    void pushChangesToSupabase();
  });
}
