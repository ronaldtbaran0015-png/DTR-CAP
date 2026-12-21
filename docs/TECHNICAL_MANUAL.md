# CAPT.DTR — Technical & Operations Manual

This manual documents the architecture, security controls, database/cloud persistence, dynamic attendance engine, API surface, integrations, and operational procedures for **CAPT.DTR**.

---

## 1. System Architecture Overview

```
┌─────────────────────────────────────────────────────────────────────┐
│  Clients (React 19 + Vite + Tailwind CSS v4 + PWA Service Worker)  │
│  ├─ AuthGate (Sign In, Password Recovery, Share QR, About, Manuals) │
│  ├─ EmployeeMobileView (QR Scanner, Pose Liveness, GPS, DTR)        │
│  ├─ KioskView (Rotating HMAC QR, Live Feed, Offline PIN Queue)      │
│  └─ HrDashboardView (Live Board, Maps, Inbox, Timesheet, Org/Admin) │
└───────────────────────────────┬─────────────────────────────────────┘
                                │ HTTPS REST (/api/*) + WebSocket (/ws)
┌───────────────────────────────▼─────────────────────────────────────┐
│  Express + WebSocket Server (server.ts, port 3000)                  │
│  ├─ Auth & RBAC Middleware (scrypt passwords, HMAC session tokens)  │
│  ├─ Single-Company Registration Lock + Provisioning Key Gate        │
│  ├─ Punch Validator (QR nonce replay block, duplicates, sequence)   │
│  ├─ Schedule Resolver & DTR Calculator (src/server/*.ts)            │
│  ├─ Local SQLite Cache (node:sqlite) + Automatic Backups            │
│  └─ Cloud Sync Engine (src/server/supabaseSync.ts)                  │
└───────────────────────────────┬─────────────────────────────────────┘
                                │ Service-Role Key (Server-Side Only)
┌───────────────────────────────▼─────────────────────────────────────┐
│  Supabase PostgreSQL (`public.capt_dtr_sync`, RLS enabled)          │
│  Stores row-level JSONB records scoped by table_name/row_id/company │
└─────────────────────────────────────────────────────────────────────┘
```

![CAPT.DTR end-to-end system architecture across React/PWA clients, Express/WebSocket server, SQLite cache, and Supabase PostgreSQL](images/06-system-architecture.png)

### Key Stack Components
- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, `lucide-react`, `qrcode`, `jsqr`, `jspdf` / `jspdf-autotable`, `xlsx`, `@vis.gl/react-google-maps`, `vite-plugin-pwa`.
- **Backend:** Node.js, Express 4, `ws` WebSocket server, `node:sqlite` (local runtime cache), `tsx`.
- **Cloud Persistence:** `@supabase/supabase-js` syncing to `public.capt_dtr_sync` using server-only `SUPABASE_SERVICE_ROLE_KEY`.
- **Maps:** Google Maps JavaScript API via `@vis.gl/react-google-maps` (`AdvancedMarker`, `InfoWindow`, `google.maps.Circle`).

---

## 2. Security Architecture & Access Controls

### Company Registration Lockdown
Once at least one active company exists in SQLite or Supabase:
- `GET /api/companies/registration-status` returns `{ allowSelfRegistration: false, setupRequired: false }` (without leaking company codes, names, or counts).
- `AuthGate.tsx` automatically hides the **Create New Company** tab and shows only the **Connect to Your Company** login form.
- `POST /api/companies/register` performs an atomic check inside a `BEGIN IMMEDIATE` transaction and returns **`403 Forbidden`** when an active company already exists.
- **Intentional Multi-Company Provisioning (Operators Only):** Set the server-side secret `COMPANY_PROVISIONING_KEY` and send it in the `x-provisioning-key` HTTP header. Comparison uses `crypto.timingSafeEqual` to prevent timing attacks.

### Authentication & Sessions
- **Password Hashing:** Server-side `scrypt` hashing with random salt.
- **PIN Hashing:** Numeric 4–6 digit kiosk PINs stored as hashes (`pin_hash`), never plaintext.
- **Session Tokens:** HMAC-SHA256 signed tokens containing profile ID, company ID, and role; verified on every protected endpoint via `Authorization: Bearer <token>`.
- **Role-Based Access Control (RBAC):**
  - `super_admin` — Full company access including policies, backups/restore, user provisioning, and org config.
  - `hr_admin` — Staff, schedules, branches, kiosks, holidays, inbox reviews, audit logs, and DTR exports.
  - `manager` — Live board, inbox reviews, and DTR scoped strictly to `user.branchId`.
  - `employee` — Personal punch, DTR, requests, notifications, and registered device requests.
- **Company Isolation:** Every query and mutation scopes records by `company_id` extracted from the verified server session token.

### Anti-Fraud Attendance Verification
1. **20-Second Rotating Signed QR:** `POST /api/kiosk/:kioskId/qr-token` issues HMAC-SHA256 signed payloads with a short expiry and single-use `nonce`. Consumption uses an atomic `UPDATE qr_tokens SET used_at_ms = ? WHERE nonce = ? AND used_at_ms IS NULL` guard inside a transaction to block replay attacks.
2. **Duplicate & Sequence Validation:** `validatePunchSequenceAndDuplicates` enforces valid 4-punch progression (`time_in` → `break_start` → `break_end` → `time_out`) and blocks duplicate punches for the same `work_date` and slot.
3. **Registered Devices:** Client generates a per-device fingerprint; new devices require admin/HR/manager approval before trusted punches.
4. **Geofencing:** Computes Haversine distance in meters between submitted GPS coordinates and branch coordinates; compares against `geofence_radius_meters` (respects `allow_field_exception` and `geofence_strict_mode`).
5. **Liveness Selfie Challenge:** Issues a random pose prompt (`GET /api/attendance/challenge`), records neutral + pose frames, and checks `liveness_motion_score` against `min_liveness_motion_score`.
6. **Input Validation & Parameterized Queries:** All SQL queries use prepared statements with bound parameters; Employee IDs enforce `/^\d+$/` (preserving leading zeros) and Kiosk PINs enforce `/^\d{4,6}$/`.
7. **JSON Error Handling:** `/api/*` catch-all returns JSON `404` and a global Express error handler returns structured JSON instead of HTML error pages.

![Attendance verification and anti-replay punch pipeline from rotating HMAC QR to atomic nonce consumption, geofence, and liveness check](images/07-security-punch-pipeline.png)

---

## 3. Supabase Persistence (`src/server/supabaseSync.ts`)

### Database Table
Run `/supabase/migrations/003_supabase_persistence.sql` in **Supabase Dashboard → SQL Editor**:
- Creates `public.capt_dtr_sync` (`table_name`, `row_id`, `company_id`, `data JSONB`, `updated_at`).
- Enables **Row Level Security (RLS)** with `REVOKE ALL ON TABLE public.capt_dtr_sync FROM anon, authenticated`.
- Grants schema usage and table privileges exclusively to `service_role`.

### Sync Lifecycle
1. **Startup Hydration:** Before generating fallback secrets, `server.ts` calls `hydrateFromSupabase()` to load persisted tables into local SQLite.
2. **Write-Through Push:** Mutating `/api/*` requests schedule/execute `pushChangesToSupabase()`. `POST /api/companies/register` awaits the push synchronously and rolls back local SQLite insertion (returning `502`) if cloud persistence fails.
3. **On-Miss Pull:** Company lookup, login, and auth checks call `pullUpdatesFromSupabase(true)` on local cache misses to support multi-instance or restarted environments.
4. **Health Check:** `GET /api/system/storage-check` returns non-sensitive booleans and error status (`ok`, `enabled`, `keyFormat`, table accessibility) without exposing keys or URLs.

![Supabase persistence sync lifecycle and single-company registration lock flow](images/08-dtr-sync-lifecycle.png)

---

## 4. Dynamic Schedule Resolver & DTR Engine

Located in `/src/server/scheduleResolver.ts` and `/src/server/dtrCalculator.ts`:
- **No Hardcoded Hours:** Both punch-time late checks (`computePunchLateMinutes`) and report-time DTR computation (`calculateTimesheets`) dynamically resolve the employee's assigned schedule for each specific date.
- **Compressed Schedule & Friday Fallback:** When `is_compressed` and `friday_follows_normal` are enabled, Friday (`dow === 5`) automatically resolves to `friday_schedule_id` or the company's Normal Schedule.
- **Late Detection Formula:**
  - `amLateMinutes = (inMin > schedAmInMin + graceMinutes) ? (inMin - schedAmInMin) : 0`
  - `pmLateMinutes = (pmInMin > effPmSchedIn + graceMinutes) ? (pmInMin - effPmSchedIn) : 0`
  - Default `grace_period_minutes` / `default_grace_minutes` is `15`. Set to **`0`** for strict on-time enforcement (`8:01 AM` / `1:01 PM` marked late immediately).
  - Flexi shifts, rest days, and holidays are excluded from late penalties.
- **Undertime, Overtime, Night Differential & Missing Logs:** Automatically computes expected daily minutes from schedule spans, AM/PM undertime, approved overtime totals, night differential overlap, and missing AM departure / PM arrival / PM departure indicators.
- **Timezone Note:** Company timezone defaults to `Asia/Manila`; ensure server timestamp comparisons match your operational clock configuration when deploying outside UTC.

---

## 5. Google Maps Platform Integration

- Implemented in `/src/components/BranchGeofenceMap.tsx` using `@vis.gl/react-google-maps`.
- Reads key exclusively from `import.meta.env.VITE_GOOGLE_MAPS_API_KEY`.
- Uses modern `AdvancedMarker` (`mapId="DEMO_MAP_ID"`), anchored `InfoWindow`, and imperative `google.maps.Circle` stored in `useRef` to prevent effect loops.
- Uses `internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}` on `<Map>`.
- Supports Live Board branch filtering, Satellite/Map toggle, bounds fitting via `circle.getBounds()`, live draft previews during branch edit/add, and click-to-pick coordinates.
- Includes Tier 1 `gm_authFailure` / `OverQuotaMapError` listener in `src/main.tsx` wired to a non-blocking sticky banner in `src/App.tsx`.

---

## 6. PWA & Offline Behavior

- Configured with `vite-plugin-pwa` in `vite.config.ts`, registered in `src/main.tsx` via `registerSW({ immediate: true })`.
- Provides standalone display mode, icons, manifest, and offline shell caching.
- **API & Auth Exclusion:** Runtime API requests use `cache: 'no-store'` and safe content-type JSON parsing in `src/lib/api.ts`.
- **Offline Kiosk Queue:** Offline PIN punches queue in browser storage on the kiosk and sync sequentially to `POST /api/kiosk/pin-punch` with `offlineCapturedAt` once connectivity resumes (automatically flagged `offline_sync_review`).

---

## 7. Environment Variables & Secrets

Define in AI Studio Secrets (or `.env` in self-hosted environments). Never commit real secret values or prefix server secrets with `VITE_`:

| Variable | Scope | Purpose |
| :--- | :--- | :--- |
| `SUPABASE_URL` | Server | Supabase Project URL (`https://xxxx.supabase.co`). |
| `SUPABASE_SERVICE_ROLE_KEY` | Server | Supabase service-role secret key (bypasses RLS strictly server-side). |
| `VITE_SUPABASE_URL` | Client (optional) | Public Supabase project URL if used client-side. |
| `VITE_SUPABASE_ANON_KEY` | Client (optional) | Public Supabase anon key. |
| `VITE_GOOGLE_MAPS_API_KEY` | Client | Restricted Google Maps JavaScript API key (HTTP referrer restricted). |
| `QR_SIGNING_SECRET` | Server (optional) | HMAC secret for rotating QR tokens (auto-generated/persisted if omitted). |
| `SESSION_SECRET` | Server (optional) | HMAC secret for bearer session tokens (auto-generated/persisted if omitted). |
| `COMPANY_PROVISIONING_KEY` | Server (optional) | Operator secret allowing extra company creation via `x-provisioning-key` header after public registration is locked. |
| `APP_URL` | Server (optional) | Canonical deployed URL. |

---

## 8. REST API & WebSocket Reference

### System & Multi-Company
- `GET /api/time` — Authoritative server timestamp.
- `GET /api/system/storage-check` — Safe read-only Supabase sync health check.
- `GET /api/companies/lookup?code=CODE` — Verify active Company Code (returns `{ found, companyCode, name }`).
- `GET /api/companies/registration-status` — Returns `{ allowSelfRegistration, setupRequired }`.
- `POST /api/companies/register` — Initial setup only; locked (`403`) once an active company exists unless valid `x-provisioning-key` is supplied.

### Authentication
- `POST /api/auth/login` — Authenticate with `{ companyCode, email, password }`; returns `{ token, user }`.
- `POST /api/auth/request-reset` — Generate password recovery code.
- `POST /api/auth/reset-password` — Complete password reset with 6-digit code.
- `GET /api/auth/me` *(Auth)* — Validate session token and return current user profile.

### Kiosk & Attendance Punches
- `GET /api/kiosks` / `POST /api/kiosks` *(HR/Admin)*
- `POST /api/kiosk/:kioskId/qr-token` — Issue 20s rotating signed QR token.
- `GET /api/kiosk/:kioskId/recent` — Recent kiosk punches feed.
- `GET /api/attendance/challenge` — Random selfie pose liveness prompt.
- `GET /api/attendance/validate-punch` *(Auth)* — Pre-validate sequence/duplicate rule.
- `POST /api/attendance/punch` *(Auth)* — Record mobile QR + GPS + selfie pose punch.
- `POST /api/kiosk/pin-validate` — Pre-validate kiosk employee ID, PIN, and sequence.
- `POST /api/kiosk/pin-punch` — Record online or offline-synced kiosk PIN punch.
- `POST /api/attendance/:id/undo` *(Auth)* — Undo recent accidental punch where permitted.

### Employee Self-Service
- `GET /api/employee/me/summary` *(Auth)* — Today's punches, device status, schedule, notifications, and recent summary.
- `POST /api/devices/register` *(Auth)* — Submit new device fingerprint for approval.
- `POST /api/notifications/mark-read` *(Auth)* — Mark notifications read.

### HR, Manager & Review Workflows
- `GET /api/hr/dashboard` *(Admin/HR/Manager)* — Live KPIs and today's attendance log.
- `GET /api/hr/flags` / `POST /api/hr/flags/:id/review` *(Admin/HR/Manager)*
- `GET /api/devices` / `POST /api/devices/:id/review` / `DELETE /api/devices/:id` *(Admin/HR/Manager)*
- `GET /api/requests` *(Auth)*
- `POST /api/requests/leave` | `overtime` | `correction` *(Auth)*
- `POST /api/requests/:type/:id/review` *(Admin/HR/Manager)*
- `POST /api/requests/:type/:id/cancel` *(Auth)*
- `GET /api/dtr/timesheet` *(Auth)* — Dynamic timesheet & daily DTR calculations.

### Organization, Policies, Audit & Backups
- `GET /api/org/metadata` *(Auth)* — Branches, departments, schedules, kiosks, holidays, payroll periods, policy.
- `GET /api/users` / `POST /api/users` / `PATCH /api/users/:id` *(HR/Admin)*
- `GET /api/employees` *(Admin/HR/Manager)* / `POST /api/employees` / `PATCH /api/employees/:id` *(HR/Admin)*
- `POST /api/branches` / `PATCH /api/branches/:id` *(HR/Admin)*
- `POST /api/departments` *(HR/Admin)*
- `POST /api/schedules` / `PATCH /api/schedules/:id` / `DELETE /api/schedules/:id` *(HR/Admin)*
- `POST /api/holidays` / `DELETE /api/holidays/:id` *(HR/Admin)*
- `PATCH /api/policies` *(System Admin)*
- `GET /api/audit-logs` *(HR/Admin)*
- `GET /api/backups` / `POST /api/backups` / `POST /api/backups/:id/validate` / `POST /api/backups/:id/restore` / `GET /api/backups/:id/download` *(System Admin)*

### Realtime WebSocket Events
Broadcast scoped by `companyId`: `attendance:punch`, `attendance:undo`, `flag:reviewed`, `request:created`, `request:reviewed`, `device:pending`, `device:reviewed`, `schedule:updated`.

---

## 9. Deployment, Maintenance & Troubleshooting

### Build & Run
```bash
npm install
npm run lint     # tsc --noEmit
npm run build    # Vite production bundle
npm start        # Runs server.ts serving API, WebSocket, and dist/
```

### Troubleshooting Checklist
1. **Company code not found after restart:** Verify `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in Secrets and confirm `003_supabase_persistence.sql` grants are applied to `service_role`. Check `GET /api/system/storage-check`.
2. **Permission denied (`42501`) in Supabase:** Re-run `GRANT USAGE ON SCHEMA public TO service_role; GRANT ALL ON TABLE public.capt_dtr_sync TO service_role;`.
3. **Map not loading / quota notice:** Confirm `VITE_GOOGLE_MAPS_API_KEY` is set, Maps JavaScript API is enabled, and HTTP referrer restrictions include your app domain.
4. **Provisioning a second company intentionally:** Set `COMPANY_PROVISIONING_KEY` in Secrets and send `POST /api/companies/register` with header `x-provisioning-key: <secret>`.
5. **Unexpected HTML error on login:** Ensure the backend server is running cleanly (`server.ts` serves JSON for all `/api/*` errors and 404s).
