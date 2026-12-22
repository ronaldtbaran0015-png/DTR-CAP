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

let cachedClientKey = '';
let cachedClient: SupabaseClient | null = null;

export type StorageMode = 'hybrid' | 'local' | 'cloud';

export function getStorageMode(): StorageMode {
  const raw = (process.env.STORAGE_MODE || 'hybrid').trim().toLowerCase();
  if (raw === 'local' || raw === 'sqlite') return 'local';
  if (raw === 'cloud' || raw === 'supabase') return 'cloud';
  return 'hybrid';
}

function readSupabaseConfig() {
  const mode = getStorageMode();
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || '').trim();
  const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim();

  const missingVars: string[] = [];
  if (!url || !/^https?:\/\//i.test(url)) missingVars.push('SUPABASE_URL');
  if (!serviceRoleKey || serviceRoleKey.length < 20) missingVars.push('SUPABASE_SERVICE_ROLE_KEY');

  let isAnonKeyMistake = false;
  if (serviceRoleKey) {
    if (anonKey && serviceRoleKey === anonKey) {
      isAnonKeyMistake = true;
    } else if (serviceRoleKey.split('.').length === 3) {
      try {
        const payload = JSON.parse(Buffer.from(serviceRoleKey.split('.')[1], 'base64url').toString('utf8'));
        if (payload?.role === 'anon') {
          isAnonKeyMistake = true;
        }
      } catch {
        // ignore non-JWT keys (e.g. sb_secret_...)
      }
    }
  }

  return { mode, url, serviceRoleKey, missingVars, isAnonKeyMistake };
}

function getClient(): SupabaseClient | null {
  const { mode, url, serviceRoleKey, missingVars } = readSupabaseConfig();
  if (mode === 'local' || missingVars.length > 0) return null;
  const key = `${url}::${serviceRoleKey.slice(-10)}::${serviceRoleKey.length}`;
  if (cachedClient && cachedClientKey === key) return cachedClient;
  cachedClientKey = key;
  cachedClient = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cachedClient;
}

let lastSyncedHashes: Map<string, Map<string, string>> = new Map();
let tableColumnsCache: Map<string, string[]> = new Map();
let syncInFlight = false;
let needsResync = false;
let lastPullAtMs = 0;
let schemaMissingWarned = false;
let hydratedOnce = false;

export interface SyncPushResult {
  ok: boolean;
  skipped?: boolean;
  error?: string;
}

export function isSupabaseSyncEnabled(): boolean {
  return getClient() !== null;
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

function describeSyncError(error: any, httpStatus?: number): string {
  const { isAnonKeyMistake } = readSupabaseConfig();
  const code = String(error?.code || '');
  const rawMsg =
    (typeof error?.message === 'string' && error.message) ||
    (typeof error?.error_description === 'string' && error.error_description) ||
    (typeof error?.details === 'string' && error.details) ||
    (typeof error?.hint === 'string' && error.hint) ||
    '';
  const status = Number(httpStatus || error?.status || 0);

  if (code === '42501') {
    if (/permission denied for (table|relation|schema)/i.test(rawMsg)) {
      return `Supabase permission denied (42501): ${rawMsg}. Run: GRANT USAGE ON SCHEMA public TO service_role; GRANT ALL ON TABLE public.capt_dtr_sync TO service_role; in Supabase SQL Editor.`;
    }
    return `Supabase rejected access (42501)${rawMsg ? `: ${rawMsg}` : ''}. Make sure SUPABASE_SERVICE_ROLE_KEY is your secret/service_role key and run GRANT ALL ON TABLE public.capt_dtr_sync TO service_role; in Supabase SQL Editor.`;
  }
  if (isAnonKeyMistake) {
    return 'Supabase rejected access because SUPABASE_SERVICE_ROLE_KEY appears to be an anon/publishable key. Paste your service_role / secret key from Project Settings -> API.';
  }
  if (isMissingTableError({ code, message: rawMsg }) || status === 404) {
    return `Supabase table "public.capt_dtr_sync" does not exist yet (or SUPABASE_URL is wrong)${rawMsg ? `: ${rawMsg}` : ''}. Run supabase/migrations/003_supabase_persistence.sql in your Supabase SQL Editor.`;
  }
  if (status === 401 || /invalid api key|jwt|unauthorized/i.test(rawMsg)) {
    return `Supabase rejected the API key (HTTP 401)${rawMsg ? `: ${rawMsg}` : ''}. Double-check that SUPABASE_URL is your Project URL and SUPABASE_SERVICE_ROLE_KEY is your service_role secret key, then click Apply changes.`;
  }
  if (status === 403) {
    return `Supabase denied permission (HTTP 403)${rawMsg ? `: ${rawMsg}` : ''}. Make sure SUPABASE_SERVICE_ROLE_KEY is your service_role / secret key and service_role has table privileges.`;
  }
  if (rawMsg) {
    return `Supabase sync failed${code ? ` (${code})` : ''}${status ? ` [HTTP ${status}]` : ''}: ${rawMsg}`;
  }
  let fallback = '';
  try {
    fallback = JSON.stringify(error);
  } catch {
    fallback = String(error);
  }
  return `Supabase sync failed${status ? ` [HTTP ${status}]` : ''}: ${fallback || 'Unknown error'}`;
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
  console.warn(`[Supabase Sync] ${action} failed:`, describeSyncError(error));
}

async function fetchAllRemoteRows(): Promise<Array<{ table_name: string; row_id: string; company_id: string | null; data: Record<string, any> }> | null> {
  const client = getClient();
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

export async function checkSupabaseConnection(): Promise<{
  storageMode: StorageMode;
  localActive: boolean;
  configured: boolean;
  missingVars: string[];
  wrongKeyRole: boolean;
  tableReady: boolean;
  remoteRows: number;
  companiesInCloud: number;
  companiesInLocal: number;
  errorCode?: string;
  httpStatus?: number;
  keyFormat?: string;
  message: string;
}> {
  const { mode, url, serviceRoleKey, missingVars, isAnonKeyMistake } = readSupabaseConfig();
  const companiesInLocal = (db.prepare('SELECT COUNT(*) as c FROM companies').get() as { c: number }).c;
  const keyFormat = !serviceRoleKey
    ? 'none'
    : serviceRoleKey.startsWith('sb_secret_')
      ? 'sb_secret'
      : serviceRoleKey.startsWith('sb_publishable_')
        ? 'sb_publishable_WRONG'
        : serviceRoleKey.split('.').length === 3
          ? 'jwt'
          : 'unknown';

  if (mode === 'local') {
    return {
      storageMode: mode,
      localActive: true,
      configured: false,
      missingVars: [],
      wrongKeyRole: false,
      tableReady: false,
      remoteRows: 0,
      companiesInCloud: 0,
      companiesInLocal,
      keyFormat: 'disabled_local_mode',
      message: 'Running in Local SQLite-only mode (STORAGE_MODE=local). All data is saved locally in data/capt_dtr.db.',
    };
  }

  if (missingVars.length > 0) {
    return {
      storageMode: mode,
      localActive: true,
      configured: false,
      missingVars,
      wrongKeyRole: false,
      tableReady: false,
      remoteRows: 0,
      companiesInCloud: 0,
      companiesInLocal,
      keyFormat,
      message:
        mode === 'cloud'
          ? `Cloud mode requires Secrets: ${missingVars.join(', ')}. Using local SQLite until configured.`
          : `Running on Local SQLite only. Add ${missingVars.join(', ')} in Secrets to also sync with Supabase Cloud.`,
    };
  }

  if (isAnonKeyMistake || keyFormat === 'sb_publishable_WRONG') {
    return {
      storageMode: mode,
      localActive: true,
      configured: true,
      missingVars: [],
      wrongKeyRole: true,
      tableReady: false,
      remoteRows: 0,
      companiesInCloud: 0,
      companiesInLocal,
      keyFormat,
      message: 'SUPABASE_SERVICE_ROLE_KEY is set to the anon/publishable key. Replace it with your service_role / secret key from Supabase Project Settings -> API.',
    };
  }

  // Probe the exact PostgREST endpoint cleanly so we get real HTTP status + body
  const client = getClient()!;
  const res = await client
    .from(SYNC_TABLE)
    .select('row_id', { count: 'exact' })
    .limit(1);

  if (res.error) {
    return {
      storageMode: mode,
      localActive: true,
      configured: true,
      missingVars: [],
      wrongKeyRole: String(res.error?.code || '') === '42501' || res.status === 403,
      tableReady: false,
      remoteRows: 0,
      companiesInCloud: 0,
      companiesInLocal,
      errorCode: String(res.error?.code || ''),
      httpStatus: res.status,
      keyFormat,
      message: describeSyncError(res.error, res.status),
    };
  }

  const compRes = await client
    .from(SYNC_TABLE)
    .select('row_id', { count: 'exact' })
    .eq('table_name', 'companies')
    .limit(1);

  const urlHostMatchesSupabase = /\.supabase\.co$/i.test(new URL(url).hostname);

  return {
    storageMode: mode,
    localActive: true,
    configured: true,
    missingVars: [],
    wrongKeyRole: false,
    tableReady: true,
    remoteRows: res.count || 0,
    companiesInCloud: compRes.count || 0,
    companiesInLocal,
    httpStatus: res.status,
    keyFormat,
    message: urlHostMatchesSupabase
      ? 'Hybrid mode active: Local SQLite and Supabase Cloud are connected and syncing.'
      : 'Supabase responded OK (non-.supabase.co custom domain).',
  };
}

export async function hydrateFromSupabase(): Promise<boolean> {
  const { mode, missingVars, isAnonKeyMistake } = readSupabaseConfig();
  if (mode === 'local') {
    console.log('[Storage] Running in Local SQLite-only mode (STORAGE_MODE=local).');
    return false;
  }
  if (missingVars.length > 0) {
    console.log(`[Supabase Sync] Not active (missing: ${missingVars.join(', ')}). Running on Local SQLite.`);
    return false;
  }
  if (isAnonKeyMistake) {
    console.warn('[Supabase Sync] SUPABASE_SERVICE_ROLE_KEY appears to be an anon key. Use the service_role secret key.');
    return false;
  }

  const remoteRows = await fetchAllRemoteRows();
  if (remoteRows === null) {
    return false;
  }

  lastPullAtMs = Date.now();

  if (remoteRows.length === 0) {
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
  const client = getClient();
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

export async function pushChangesToSupabase(): Promise<SyncPushResult> {
  const { mode, missingVars, isAnonKeyMistake } = readSupabaseConfig();
  if (mode === 'local' || missingVars.length > 0) {
    return { ok: false, skipped: true };
  }
  if (isAnonKeyMistake) {
    return {
      ok: false,
      error: 'SUPABASE_SERVICE_ROLE_KEY is set to the anon public key. Replace it with your service_role secret key from Supabase Project Settings -> API.',
    };
  }
  const client = getClient()!;
  if (syncInFlight) {
    needsResync = true;
    return { ok: true };
  }

  syncInFlight = true;
  try {
    let lastError: string | undefined;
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
          lastError = describeSyncError(error);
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
              lastError = describeSyncError(error);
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
      } else {
        break;
      }
    } while (needsResync);

    if (lastError) {
      return { ok: false, error: lastError };
    }
    return { ok: true };
  } catch (err) {
    logSyncError('push', err);
    return { ok: false, error: describeSyncError(err) };
  } finally {
    syncInFlight = false;
  }
}

export function scheduleSupabaseSync(): void {
  if (!getClient()) return;
  queueMicrotask(() => {
    void pushChangesToSupabase();
  });
}
