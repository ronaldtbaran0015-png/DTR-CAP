import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Code2,
  Download,
  Printer,
  Search,
  ShieldCheck,
  Users,
} from 'lucide-react';

interface ManualImage {
  src: string;
  alt: string;
  caption: string;
}

interface ManualSection {
  id: string;
  title: string;
  summary: string;
  bullets?: string[];
  steps?: string[];
  table?: { headers: string[]; rows: string[][] };
  images?: ManualImage[];
  note?: string;
  codeBlock?: string;
}

const USER_MANUAL_SECTIONS: ManualSection[] = [
  {
    id: 'user-getting-started',
    title: '1. Getting Started, Sharing & Installing',
    summary: 'Open CAPT.DTR from any phone, tablet, or computer, share it with staff via QR code, and install it like a native app.',
    steps: [
      'Open https://ais-pre-c654qzcc7oi3b6zildzzhs-156754432074.asia-east1.run.app/ in your browser.',
      'Click "Share" on the start page to display a scannable QR code of the app link. Click "Copy Link" or "Download QR" to post it in your lobby.',
      'Android (Chrome): Tap "Install App" in the menu (or browser menu → Install app / Add to Home screen).',
      'iPhone / iPad (Safari): Tap the Share icon → Add to Home Screen → Add.',
      'Desktop (Chrome / Edge): Click "Install App" in the top bar (or the install icon in the address bar).',
    ],
    images: [
      {
        src: '/docs/images/05-share-app-qr.png',
        alt: 'CAPT.DTR scannable share QR code and app installation guide',
        caption: 'Figure: Scan to open CAPT.DTR and install it as an app on Android, iPhone/iPad, or Desktop.',
      },
    ],
    note: 'Once a company workspace is registered, public "Create New Company" registration is automatically hidden and locked so outsiders cannot create unauthorized companies.',
  },
  {
    id: 'user-signing-in',
    title: '2. Signing In & Password Recovery',
    summary: 'Connect to your company workspace from any device using your Company Code, work email, and password.',
    steps: [
      'Enter your Company Code (provided by your System Admin or HR).',
      'Enter your Work Email and Password, then tap "Connect & Sign In".',
      'Forgot password: Click "Forgot password?", enter your Company Code and Work Email, request a 6-digit recovery code, then enter the code with a new password (minimum 8 characters).',
    ],
  },
  {
    id: 'user-employee',
    title: '3. Employee Guide (Mobile App)',
    summary: 'Register your device, clock in and out using QR + selfie pose verification, inspect your DTR, and submit requests.',
    bullets: [
      'Device Approval (one-time per device): Each phone or computer browser has its own security fingerprint. Tap "Register This Device" and wait for HR, Admin, or your Branch Manager to approve it.',
      'Daily 4-Punch Flow (duplicates blocked automatically): 1) AM Time In → 2) AM Time Out (Lunch) → 3) PM Time In → 4) PM Time Out.',
      'Clocking In: Tap the active punch button, allow Camera & GPS permissions, scan the Kiosk QR code, follow the random selfie pose prompt, and confirm.',
      'My DTR: View your daily logs, hours worked, undertime, overtime, and missing entries. Late AM or PM arrivals appear highlighted in RED based on your assigned schedule.',
      'Requests: Submit Leave (whole or half day), Overtime, or Correction requests and track approval status or cancel pending requests.',
    ],
    images: [
      {
        src: '/docs/images/01-daily-attendance-flow.png',
        alt: 'Daily 4-punch attendance flow diagram',
        caption: 'Figure: Daily 4-punch attendance flow with rotating QR, GPS, and selfie pose verification.',
      },
    ],
  },
  {
    id: 'user-kiosk',
    title: '4. Lobby Kiosk Guide (Shared Tablet / Laptop)',
    summary: 'Run an attendance station in your lobby displaying rotating security QR codes and an offline PIN backup.',
    steps: [
      'Click "Launch Lobby Kiosk" from the start page or top bar.',
      'Select your Company Code (if prompted) and active kiosk station.',
      'Employees scan the live QR code, which refreshes automatically every 20 seconds to prevent photo replay.',
      'Offline PIN Backup: If internet drops or an employee lacks a phone, tap "PIN Backup", enter the numeric Employee ID (e.g., 0001) and 4–6 digit PIN, select the punch type, and capture a selfie. Entries sync automatically when internet returns.',
    ],
  },
  {
    id: 'user-manager',
    title: '5. Manager Guide (Branch-Scoped)',
    summary: 'Branch managers monitor attendance, approve requests and devices, and review flagged punches strictly for their assigned branch.',
    bullets: [
      'Live Board: Track present, late, not-yet-in, absent, and on-leave staff in real time, plus view your branch pin and geofence circle on the interactive map.',
      'Review Inbox → Flagged Punches: Compare neutral and pose selfies side by side, check GPS distance from the office, and Verify or Reject with notes.',
      'Review Inbox → Requests & Devices: Approve, reject, or request info on leave, OT, and correction requests; approve or revoke employee devices.',
      'DTR & Timesheet: Inspect, print (Civil Service Form No. 48), and export branch DTR summaries.',
    ],
    images: [
      {
        src: '/docs/images/03-roles-overview.png',
        alt: 'Role-based access matrix across Employee, Manager, HR Admin, and System Admin',
        caption: 'Figure: Role-based access matrix for Employee, Branch Manager, HR Admin, and System Admin.',
      },
    ],
  },
  {
    id: 'user-admin',
    title: '6. HR Staff & System Admin Guide',
    summary: 'Manage users, numeric Employee IDs, editable schedules, branch geofence maps, policies, audit logs, backups, and payroll exports.',
    table: {
      headers: ['Area', 'Where to Find It', 'Key Actions'],
      rows: [
        ['Live Board & HQ Map', 'Live Board', 'Monitor KPIs, live punch feed, HQ coordinates, and circular geofence range (Map / Satellite toggle).'],
        ['Users & Staff', 'Users & Roles / Organization → Employees', 'Add or edit System Admin, HR, Manager, and Employee accounts. Employee IDs are numeric (e.g. 0001); PINs are 4–6 digits.'],
        ['Schedules & Grace Period', 'Organization → Schedules', 'Edit Normal (Mon–Fri 8 AM–5 PM) and Compressed (Mon–Thu 7 AM–6 PM + Friday Normal) schedules, working days, and grace period.'],
        ['Branch GPS & Geofences', 'Organization → Branches & Geofences', 'Click the map directly (or Use My Current GPS) to place your HQ/branch pin and resize the allowed clock-in radius live.'],
        ['DTR & Exports', 'DTR & Timesheet', 'Filter by payroll period, branch, or department; inspect RED late indicators; export Excel, CSV, PDF, or Form 48 print layout.'],
        ['Holidays & Policies', 'Organization → Holidays / Policies', 'Add holidays; configure strict geofence mode, selfie pose, registered device rules, rounding, and overtime/holiday multipliers.'],
        ['Audit Logs & Backups', 'Audit Logs / Backups', 'Inspect timestamped change history, create/validate/download JSON backups, or restore a snapshot (System Admin).'],
      ],
    },
    images: [
      {
        src: '/docs/images/02-schedule-late-rules.png',
        alt: 'Normal vs compressed work schedules and late time-in rules diagram',
        caption: 'Figure: Normal vs. Compressed work schedules, Friday Normal fallback, and late time-in rules.',
      },
      {
        src: '/docs/images/04-geofence-map-guide.png',
        alt: 'Headquarter and geofence map guide showing coordinates and allowed radius',
        caption: 'Figure: Headquarter & Geofence Map guide showing HQ coordinates, shaded radius circle, and review zones.',
      },
    ],
    note: 'Late Time-In Tip: Default Grace Period is 15 minutes. To mark 8:01 AM or 1:01 PM and later immediately as late in RED, set Grace Period to 0 in Organization → Schedules and Policies.',
  },
  {
    id: 'user-faq',
    title: '7. Frequently Asked Questions',
    summary: 'Quick answers to the most common questions from staff and administrators.',
    bullets: [
      'Why must I register my device again on my phone after approving my PC? Each device/browser is fingerprinted separately for security. Approve both devices once in Review Inbox.',
      'Why is an 8:05 AM punch not marked late? Your schedule or policy still has a 15-minute grace period. Change it to 0 minutes for strict 8:00 AM / 1:00 PM cutoff.',
      'Why is "Create New Company" no longer visible? Once your company is registered, public company creation is locked automatically to prevent unauthorized workspaces.',
      'Camera or GPS not working on mobile? Ensure the app is opened via HTTPS and Camera + Location permissions are allowed in browser site settings.',
    ],
  },
];

const TECH_MANUAL_SECTIONS: ManualSection[] = [
  {
    id: 'tech-architecture',
    title: '1. System Architecture & Stack',
    summary: 'Full-stack TypeScript application pairing a responsive PWA frontend with an Express/WebSocket server, local SQLite cache, and Supabase cloud persistence.',
    codeBlock: `Clients (React 19 + Vite + Tailwind v4 + PWA Service Worker)
  ├─ AuthGate (Sign In, Recovery, Share QR, About, Manuals)
  ├─ EmployeeMobileView (QR Scanner, Liveness Pose, GPS, DTR)
  ├─ KioskView (20s Rotating HMAC QR, Live Feed, Offline PIN Queue)
  └─ HrDashboardView (Live Board, Maps, Inbox, Timesheet, Org/Admin)
          │ HTTPS REST (/api/*) + WebSocket (/ws)
Express + WebSocket Server (server.ts, port 3000)
  ├─ Auth & RBAC (scrypt passwords, HMAC Bearer session tokens)
  ├─ Single-Company Lock + optional COMPANY_PROVISIONING_KEY
  ├─ Punch Validator (replay block, sequence & duplicate guard)
  ├─ Schedule Resolver & DTR Calculator (src/server/*.ts)
  ├─ Local SQLite (node:sqlite) + Automatic JSON Backups
  └─ Supabase Cloud Sync (src/server/supabaseSync.ts)
          │ Service-Role Key (Server-Side Only)
Supabase PostgreSQL (public.capt_dtr_sync, RLS enabled)`,
    images: [
      {
        src: '/docs/images/06-system-architecture.png',
        alt: 'CAPT.DTR system architecture diagram',
        caption: 'Figure: End-to-end architecture across React/PWA clients, Express/WebSocket server, SQLite cache, and Supabase PostgreSQL.',
      },
    ],
  },
  {
    id: 'tech-security',
    title: '2. Security Controls & Company Registration Lock',
    summary: 'Server-enforced boundaries protect accounts, prevent unauthorized company creation, and guard attendance records against tampering.',
    bullets: [
      'Company Registration Lock: GET /api/companies/registration-status checks active companies (pulling from Supabase if local cache is empty) and returns { allowSelfRegistration, setupRequired } without leaking tenant metadata. POST /api/companies/register atomically enforces the lock inside BEGIN IMMEDIATE and returns 403 Forbidden once ≥1 active company exists.',
      'Operator Override: If an additional company is intentionally needed later, configure COMPANY_PROVISIONING_KEY in server secrets and pass it via the x-provisioning-key header (verified via crypto.timingSafeEqual).',
      'Passwords & PINs: Passwords are hashed server-side with scrypt + random salt; kiosk PINs are stored as hashes. Numeric Employee IDs enforce /^\\d+$/ (preserving leading zeros); PINs enforce /^\\d{4,6}$/.',
      'Sessions & RBAC: HMAC-SHA256 signed Bearer tokens verified on every protected endpoint. All queries scope by company_id from the verified session; managers are additionally scoped by branch_id.',
      'Anti-Replay & Integrity: Kiosk QR tokens expire every 20 seconds and use single-use nonces consumed atomically (UPDATE qr_tokens SET used_at_ms = ? WHERE nonce = ? AND used_at_ms IS NULL).',
      'SQL & JSON Safety: Prepared statements with bound parameters across all queries; /api/* catch-all and global Express error handler always return structured JSON (never HTML).',
    ],
    images: [
      {
        src: '/docs/images/07-security-punch-pipeline.png',
        alt: 'Attendance verification and anti-replay punch pipeline diagram',
        caption: 'Figure: Attendance verification and anti-replay punch pipeline from rotating HMAC QR to atomic nonce consumption.',
      },
    ],
  },
  {
    id: 'tech-supabase',
    title: '3. Supabase Persistence & Sync Lifecycle',
    summary: 'Hybrid local SQLite runtime cache synchronized transparently with Supabase PostgreSQL.',
    bullets: [
      'Migration SQL: Run /supabase/migrations/003_supabase_persistence.sql in Supabase SQL Editor. Creates public.capt_dtr_sync (table_name, row_id, company_id, data JSONB, updated_at) with RLS enabled, revokes anon/authenticated access, and grants privileges solely to service_role.',
      'Startup Hydration: server.ts calls hydrateFromSupabase() before generating fallback signing secrets so data persists across container restarts.',
      'Write-Through Push: Mutating /api/* routes sync to Supabase. POST /api/companies/register awaits sync completion and rolls back local insertion (HTTP 502) if cloud persistence fails.',
      'On-Miss Pull: Lookup, login, and auth validation call pullUpdatesFromSupabase(true) on local cache misses.',
      'Diagnostics: GET /api/system/storage-check returns safe booleans and error status without exposing secret keys or URLs.',
    ],
    images: [
      {
        src: '/docs/images/08-dtr-sync-lifecycle.png',
        alt: 'Supabase sync lifecycle and company registration lock diagram',
        caption: 'Figure: Supabase persistence sync lifecycle and single-company registration lock flow.',
      },
    ],
  },
  {
    id: 'tech-dtr',
    title: '4. Dynamic Schedule Resolver & DTR Engine',
    summary: 'Implemented in src/server/scheduleResolver.ts and src/server/dtrCalculator.ts with zero hardcoded working hours.',
    bullets: [
      'Compressed Friday Fallback: When is_compressed and friday_follows_normal are enabled, Friday (dow === 5) resolves dynamically to friday_schedule_id or the company Normal Schedule.',
      'Late Calculation: amLateMinutes = (inMin > schedAmInMin + graceMinutes) ? (inMin - schedAmInMin) : 0. Same logic applies to pmInMin (break_end). Default grace period is 15 min; set to 0 for strict 8:00 AM / 1:00 PM enforcement.',
      'Excluded Cases: Flexi shifts, rest days, and holidays do not incur late penalties.',
      'Computed Metrics: Expected daily minutes from shift spans, AM/PM undertime, approved overtime, night differential overlap, absences, leave days, and missing AM departure / PM arrival / PM departure logs.',
    ],
  },
  {
    id: 'tech-maps-pwa',
    title: '5. Google Maps & PWA Integration',
    summary: 'Interactive HQ/geofence mapping via @vis.gl/react-google-maps and installable offline-capable PWA shell.',
    bullets: [
      'Maps Component (src/components/BranchGeofenceMap.tsx): Uses APIProvider, Map (mapId="DEMO_MAP_ID", internalUsageAttributionIds=["gmp_mcp_codeassist_v1_aistudio"]), AdvancedMarker, anchored InfoWindow, and imperative google.maps.Circle stored in useRef.',
      'API Key Handling: Loaded exclusively from import.meta.env.VITE_GOOGLE_MAPS_API_KEY (HTTP-referrer restricted in Cloud Console). Includes Tier 1 gm_authFailure / OverQuotaMapError listener in src/main.tsx.',
      'PWA (vite-plugin-pwa): Standalone display mode, service worker registered via registerSW({ immediate: true }), offline kiosk PIN queue with automatic sync, and cache: "no-store" on API fetches.',
    ],
  },
  {
    id: 'tech-env',
    title: '6. Environment Variables & Secrets',
    summary: 'Configure secrets in AI Studio Secrets (never commit real values or expose server secrets with VITE_).',
    table: {
      headers: ['Variable', 'Scope', 'Description'],
      rows: [
        ['SUPABASE_URL', 'Server', 'Supabase Project URL (https://xxxx.supabase.co).'],
        ['SUPABASE_SERVICE_ROLE_KEY', 'Server', 'Supabase service-role secret key (server-side only).'],
        ['VITE_GOOGLE_MAPS_API_KEY', 'Client', 'Restricted Google Maps JavaScript API key.'],
        ['QR_SIGNING_SECRET', 'Server (opt.)', 'HMAC key for rotating QR tokens (auto-persisted if unset).'],
        ['SESSION_SECRET', 'Server (opt.)', 'HMAC key for bearer session tokens (auto-persisted if unset).'],
        ['COMPANY_PROVISIONING_KEY', 'Server (opt.)', 'Required in x-provisioning-key header to add extra companies after initial lock.'],
        ['APP_URL', 'Server (opt.)', 'Canonical deployed application URL.'],
      ],
    },
  },
  {
    id: 'tech-api',
    title: '7. REST API & WebSocket Endpoints',
    summary: 'Core server routes exposed by server.ts (authenticated routes require Authorization: Bearer <token>).',
    table: {
      headers: ['Group', 'Endpoints'],
      rows: [
        ['System & Tenant', 'GET /api/time, GET /api/system/storage-check, GET /api/companies/lookup, GET /api/companies/registration-status, POST /api/companies/register (locked)'],
        ['Auth', 'POST /api/auth/login, POST /api/auth/request-reset, POST /api/auth/reset-password, GET /api/auth/me'],
        ['Kiosk & Punches', 'GET|POST /api/kiosks, POST /api/kiosk/:id/qr-token, GET /api/kiosk/:id/recent, GET /api/attendance/challenge, GET /api/attendance/validate-punch, POST /api/attendance/punch, POST /api/kiosk/pin-validate, POST /api/kiosk/pin-punch, POST /api/attendance/:id/undo'],
        ['Employee', 'GET /api/employee/me/summary, POST /api/devices/register, POST /api/notifications/mark-read'],
        ['HR & Review', 'GET /api/hr/dashboard, GET /api/hr/flags, POST /api/hr/flags/:id/review, GET /api/devices, POST /api/devices/:id/review, DELETE /api/devices/:id, GET /api/requests, POST /api/requests/{leave,overtime,correction}, POST /api/requests/:type/:id/{review,cancel}, GET /api/dtr/timesheet'],
        ['Org & System', 'GET /api/org/metadata, GET|POST|PATCH /api/users, GET|POST|PATCH /api/employees, POST|PATCH /api/branches, POST /api/departments, POST|PATCH|DELETE /api/schedules, POST|DELETE /api/holidays, PATCH /api/policies, GET /api/audit-logs, GET|POST /api/backups, POST /api/backups/:id/{validate,restore}, GET /api/backups/:id/download'],
      ],
    },
    note: 'WebSocket events scoped by companyId: attendance:punch, attendance:undo, flag:reviewed, request:created, request:reviewed, device:pending, device:reviewed, schedule:updated.',
  },
  {
    id: 'tech-ops',
    title: '8. Build, Deployment & Troubleshooting',
    summary: 'Standard operational commands and common issue resolution steps.',
    codeBlock: `npm install
npm run lint    # TypeScript check (tsc --noEmit)
npm run build   # Production Vite build
npm start       # Starts Express + WebSocket server serving dist/`,
    bullets: [
      'Company code missing after restart: Check SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and GET /api/system/storage-check.',
      'Supabase error 42501: Re-run GRANT USAGE ON SCHEMA public TO service_role; GRANT ALL ON TABLE public.capt_dtr_sync TO service_role;.',
      'Maps not rendering: Confirm VITE_GOOGLE_MAPS_API_KEY is enabled for Maps JavaScript API and referrer-restricted properly.',
      'Add a second company intentionally: Set COMPANY_PROVISIONING_KEY in Secrets and send x-provisioning-key header to POST /api/companies/register.',
    ],
  },
];

interface ManualsViewProps {
  onBack?: () => void;
  variant?: 'dark' | 'light';
}

export const ManualsView: React.FC<ManualsViewProps> = ({ onBack, variant = 'light' }) => {
  const [activeTab, setActiveTab] = useState<'user' | 'technical'>('user');
  const [query, setQuery] = useState('');

  const sections = activeTab === 'user' ? USER_MANUAL_SECTIONS : TECH_MANUAL_SECTIONS;
  const filteredSections = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sections;
    return sections.filter((s) => {
      const hay = [
        s.title,
        s.summary,
        ...(s.bullets || []),
        ...(s.steps || []),
        s.note || '',
        s.codeBlock || '',
        ...(s.table?.rows.flat() || []),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [sections, query]);

  const isDark = variant === 'dark';

  return (
    <div className={`w-full min-w-0 max-w-5xl mx-auto space-y-5 sm:space-y-6 ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
      {/* Top Action Bar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className={`inline-flex items-center gap-1.5 text-sm font-medium cursor-pointer transition-colors ${
                isDark ? 'text-emerald-400 hover:text-emerald-300' : 'text-emerald-700 hover:text-emerald-900'
              }`}
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              Back
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={
              activeTab === 'user'
                ? '/docs/CAPT_DTR_User_Manual.docx'
                : '/docs/CAPT_DTR_Technical_Manual.docx'
            }
            download
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#064E3B] hover:bg-[#047857] text-white transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Download {activeTab === 'user' ? 'User' : 'Technical'} Manual (.docx)
          </a>
          <button
            type="button"
            onClick={() => window.print()}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
              isDark
                ? 'border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-100'
                : 'border-slate-300 bg-white hover:bg-slate-50 text-slate-800'
            }`}
          >
            <Printer className="w-3.5 h-3.5" />
            Print / Save PDF
          </button>
        </div>
      </div>

      {/* Header */}
      <div className="space-y-2">
        <div className={`inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>
          <BookOpen className="w-4 h-4" />
          CAPT.DTR Documentation &amp; Manuals
        </div>
        <h1 className={`text-2xl sm:text-3xl font-bold tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
          {activeTab === 'user' ? 'User Manual (Non-Technical Guide)' : 'Technical & Operations Manual'}
        </h1>
        <p className={`text-sm max-w-2xl ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
          {activeTab === 'user'
            ? 'Step-by-step plain-language instructions for Employees, Lobby Kiosks, Managers, HR, and System Admins.'
            : 'Complete architecture, security lock, Supabase sync, DTR calculation engine, API reference, and deployment guide.'}
        </p>
      </div>

      {/* Switcher + Search */}
      <div className="no-print flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
        <div className={`inline-flex p-1 rounded-xl border ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-slate-100 border-slate-200'}`}>
          <button
            type="button"
            onClick={() => {
              setActiveTab('user');
              setQuery('');
            }}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
              activeTab === 'user'
                ? isDark
                  ? 'bg-emerald-700 text-white'
                  : 'bg-white text-slate-900 shadow-xs'
                : isDark
                  ? 'text-slate-300 hover:text-white'
                  : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-4 h-4" />
            User Manual
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('technical');
              setQuery('');
            }}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
              activeTab === 'technical'
                ? isDark
                  ? 'bg-emerald-700 text-white'
                  : 'bg-white text-slate-900 shadow-xs'
                : isDark
                  ? 'text-slate-300 hover:text-white'
                  : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Code2 className="w-4 h-4" />
            Technical Manual
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 ${isDark ? 'text-slate-400' : 'text-slate-400'}`} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search manual…"
            className={`w-full pl-9 pr-3 py-2 rounded-lg border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600 ${
              isDark
                ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-400'
                : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400'
            }`}
          />
        </div>
      </div>

      {/* Quick TOC + Content */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <aside
          className={`no-print lg:col-span-3 rounded-2xl border p-4 space-y-2 lg:sticky lg:top-20 ${
            isDark ? 'bg-slate-900/80 border-slate-800' : 'bg-white border-slate-200'
          }`}
        >
          <div className={`text-[11px] font-bold uppercase tracking-wider ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            Contents
          </div>
          <nav className="flex flex-col gap-1">
            {filteredSections.map((s) => (
              <a
                key={s.id}
                href={`#${s.id}`}
                className={`text-xs py-1.5 px-2 rounded-lg transition-colors break-words ${
                  isDark
                    ? 'text-slate-300 hover:bg-slate-800 hover:text-emerald-300'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-emerald-800'
                }`}
              >
                {s.title}
              </a>
            ))}
          </nav>
          <div className={`pt-2 border-t text-[11px] flex flex-col gap-2 ${isDark ? 'border-slate-800 text-slate-400' : 'border-slate-100 text-slate-500'}`}>
            <div className="flex items-start gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
              <span>Word (.docx) copies saved in <span className="font-mono">/docs/</span>.</span>
            </div>
            <a
              href="/docs/CAPT_DTR_User_Manual.docx"
              download
              className="inline-flex items-center gap-1.5 font-medium text-emerald-700 hover:underline"
            >
              <Download className="w-3 h-3" /> User Manual (.docx)
            </a>
            <a
              href="/docs/CAPT_DTR_Technical_Manual.docx"
              download
              className="inline-flex items-center gap-1.5 font-medium text-emerald-700 hover:underline"
            >
              <Download className="w-3 h-3" /> Technical Manual (.docx)
            </a>
          </div>
        </aside>

        <div className="lg:col-span-9 space-y-4 min-w-0">
          {filteredSections.length === 0 ? (
            <div
              className={`rounded-2xl border p-8 text-center text-sm ${
                isDark ? 'bg-slate-900/70 border-slate-800 text-slate-400' : 'bg-white border-slate-200 text-slate-500'
              }`}
            >
              No sections match “{query}”. Try another keyword.
            </div>
          ) : (
            filteredSections.map((sec) => (
              <section
                key={sec.id}
                id={sec.id}
                className={`rounded-2xl border p-5 sm:p-6 space-y-3.5 min-w-0 scroll-mt-24 ${
                  isDark ? 'bg-slate-900/80 border-slate-800' : 'bg-white border-slate-200'
                }`}
              >
                <div>
                  <h2 className={`text-base sm:text-lg font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
                    {sec.title}
                  </h2>
                  <p className={`text-xs sm:text-sm mt-1 leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                    {sec.summary}
                  </p>
                </div>

                {sec.steps && (
                  <ol className={`list-decimal pl-5 space-y-1.5 text-xs sm:text-sm leading-relaxed ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                    {sec.steps.map((step, idx) => (
                      <li key={idx} className="break-words">{step}</li>
                    ))}
                  </ol>
                )}

                {sec.bullets && (
                  <ul className={`list-disc pl-5 space-y-1.5 text-xs sm:text-sm leading-relaxed ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                    {sec.bullets.map((item, idx) => (
                      <li key={idx} className="break-words">{item}</li>
                    ))}
                  </ul>
                )}

                {sec.table && (
                  <div className="w-full overflow-x-auto rounded-xl border border-slate-200/80">
                    <table className={`w-full min-w-[500px] text-left text-xs ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                      <thead className={isDark ? 'bg-slate-950/70 text-slate-300' : 'bg-slate-50 text-slate-600'}>
                        <tr>
                          {sec.table.headers.map((h) => (
                            <th key={h} className="py-2.5 px-3 font-semibold border-b border-slate-200/50">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className={isDark ? 'divide-y divide-slate-800' : 'divide-y divide-slate-100'}>
                        {sec.table.rows.map((row, ri) => (
                          <tr key={ri}>
                            {row.map((cell, ci) => (
                              <td key={ci} className={`py-2.5 px-3 align-top break-words ${ci === 0 ? 'font-semibold whitespace-nowrap' : ''}`}>
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {sec.codeBlock && (
                  <pre className="w-full overflow-x-auto rounded-xl bg-slate-950 text-emerald-200 border border-slate-800 p-4 text-[11px] sm:text-xs font-mono leading-relaxed">
                    {sec.codeBlock}
                  </pre>
                )}

                {sec.images && sec.images.length > 0 && (
                  <div className="space-y-3 pt-1">
                    {sec.images.map((img) => (
                      <figure
                        key={img.src}
                        className={`overflow-hidden rounded-xl border ${
                          isDark ? 'border-slate-700/80 bg-slate-950/60' : 'border-slate-200 bg-slate-50'
                        }`}
                      >
                        <img
                          src={img.src}
                          alt={img.alt}
                          loading="lazy"
                          className="block w-full h-auto"
                        />
                        <figcaption
                          className={`px-3.5 py-2 text-[11px] sm:text-xs italic border-t ${
                            isDark
                              ? 'border-slate-800 text-slate-400'
                              : 'border-slate-200/80 text-slate-600'
                          }`}
                        >
                          {img.caption}
                        </figcaption>
                      </figure>
                    ))}
                  </div>
                )}

                {sec.note && (
                  <div
                    className={`rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
                      isDark
                        ? 'bg-emerald-950/50 border-emerald-800/70 text-emerald-200'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    }`}
                  >
                    {sec.note}
                  </div>
                )}
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
