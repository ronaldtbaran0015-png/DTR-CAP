import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import QRCode from 'qrcode';

const OUT_DIRS = ['docs/images', 'public/docs/images'];
for (const d of OUT_DIRS) fs.mkdirSync(d, { recursive: true });

const APP_URL = 'https://ais-pre-c654qzcc7oi3b6zildzzhs-156754432074.asia-east1.run.app/';

function writePngFromSvg(filename: string, svg: string) {
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: 1600 },
    background: 'white',
    font: {
      loadSystemFonts: true,
      defaultFontFamily: 'Liberation Sans',
    },
  });
  const pngBuffer = resvg.render().asPng();
  for (const dir of OUT_DIRS) {
    fs.writeFileSync(path.join(dir, filename), pngBuffer);
  }
  console.log(`Generated ${filename} (${pngBuffer.byteLength} bytes)`);
}

function escapeBareAmp(s: string): string {
  return s.replace(/&(?!amp;|lt;|gt;|quot;|apos;|#)/g, '&amp;');
}

function svgWrap(w: number, h: number, title: string, subtitle: string, body: string): string {
  const safeTitle = escapeBareAmp(title);
  const safeSub = escapeBareAmp(subtitle);
  const safeBody = escapeBareAmp(body);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <style>
      .sans { font-family: 'Liberation Sans', 'DejaVu Sans', sans-serif; }
      .mono { font-family: 'JetBrains Mono', 'DejaVu Sans Mono', monospace; }
    </style>
  </defs>
  <rect x="0" y="0" width="${w}" height="${h}" rx="18" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="2"/>
  <rect x="0" y="0" width="${w}" height="74" rx="18" fill="#0B1220"/>
  <rect x="0" y="54" width="${w}" height="20" fill="#0B1220"/>
  <rect x="0" y="70" width="${w}" height="4" fill="#10B981"/>
  <text x="30" y="34" class="sans" font-size="21" font-weight="bold" fill="#FFFFFF">${safeTitle}</text>
  <text x="30" y="57" class="sans" font-size="13" fill="#CBD5E1">${safeSub}</text>
  <text x="${w - 30}" y="38" text-anchor="end" class="mono" font-size="13" font-weight="bold" fill="#6EE7B7">CAPT.DTR</text>
  ${safeBody}
</svg>`;
}

// 1. Daily 4-Punch Attendance Flow
const dailyFlowSvg = svgWrap(
  980,
  360,
  'Daily 4-Punch Attendance Flow',
  'Ordered sequence enforced per workday — duplicate punches for the same date and slot are blocked automatically',
  `
  <!-- Step cards -->
  ${[
    { x: 30, num: '1', label: 'AM TIME IN', time: '8:00 AM', desc1: 'Morning arrival', desc2: 'Scan Kiosk QR', color: '#064E3B', bg: '#ECFDF5', border: '#6EE7B7' },
    { x: 268, num: '2', label: 'AM TIME OUT', time: '12:00 PM', desc1: 'Start lunch break', desc2: 'Logs AM hours', color: '#0F766E', bg: '#F0FDFA', border: '#5EEAD4' },
    { x: 506, num: '3', label: 'PM TIME IN', time: '1:00 PM', desc1: 'Back from lunch', desc2: 'Checked for late', color: '#064E3B', bg: '#ECFDF5', border: '#6EE7B7' },
    { x: 744, num: '4', label: 'PM TIME OUT', time: '5:00 PM', desc1: 'End of shift', desc2: 'Totals DTR hours', color: '#1E293B', bg: '#F8FAFC', border: '#CBD5E1' },
  ]
    .map(
      (s, i) => `
    <rect x="${s.x}" y="102" width="206" height="148" rx="14" fill="${s.bg}" stroke="${s.border}" stroke-width="2"/>
    <circle cx="${s.x + 28}" cy="130" r="15" fill="${s.color}"/>
    <text x="${s.x + 28}" y="135" text-anchor="middle" class="sans" font-size="14" font-weight="bold" fill="#FFFFFF">${s.num}</text>
    <text x="${s.x + 54}" y="135" class="sans" font-size="14" font-weight="bold" fill="#0B1220">${s.label}</text>
    <rect x="${s.x + 18}" y="156" width="170" height="34" rx="8" fill="#FFFFFF" stroke="${s.border}" stroke-width="1.5"/>
    <text x="${s.x + 103}" y="179" text-anchor="middle" class="mono" font-size="15" font-weight="bold" fill="${s.color}">${s.time}</text>
    <text x="${s.x + 103}" y="212" text-anchor="middle" class="sans" font-size="12" fill="#334155">${s.desc1}</text>
    <text x="${s.x + 103}" y="232" text-anchor="middle" class="sans" font-size="11" fill="#64748B">${s.desc2}</text>
    ${
      i < 3
        ? `<line x1="${s.x + 206}" y1="176" x2="${s.x + 234}" y2="176" stroke="#059669" stroke-width="3"/>
           <polygon points="${s.x + 238},176 ${s.x + 228},169 ${s.x + 228},183" fill="#059669"/>`
        : ''
    }
  `
    )
    .join('')}

  <!-- Bottom Verification Strip -->
  <rect x="30" y="274" width="920" height="62" rx="12" fill="#F8FAFC" stroke="#E2E8F0" stroke-width="1.5"/>
  <text x="52" y="299" class="sans" font-size="12" font-weight="bold" fill="#064E3B">Every Punch Verifies:</text>
  <rect x="210" y="284" width="160" height="36" rx="8" fill="#FFFFFF" stroke="#CBD5E1"/>
  <text x="290" y="307" text-anchor="middle" class="sans" font-size="12" font-weight="bold" fill="#0B1220">20s Rotating QR</text>
  <rect x="384" y="284" width="165" height="36" rx="8" fill="#FFFFFF" stroke="#CBD5E1"/>
  <text x="466" y="307" text-anchor="middle" class="sans" font-size="12" font-weight="bold" fill="#0B1220">GPS Geofence Check</text>
  <rect x="563" y="284" width="175" height="36" rx="8" fill="#FFFFFF" stroke="#CBD5E1"/>
  <text x="650" y="307" text-anchor="middle" class="sans" font-size="12" font-weight="bold" fill="#0B1220">Selfie Pose Liveness</text>
  <rect x="752" y="284" width="180" height="36" rx="8" fill="#FEF2F2" stroke="#FCA5A5"/>
  <text x="842" y="307" text-anchor="middle" class="sans" font-size="12" font-weight="bold" fill="#B91C1C">No Duplicates Allowed</text>
`
);

// 2. Work Schedules & Late-Time Flagging Guide
const scheduleLateSvg = svgWrap(
  980,
  400,
  'Work Schedules & Late Time-In Rules',
  'All schedules are editable in Organization -> Schedules and apply dynamically to Live Board & DTR calculations',
  `
  <!-- Normal Schedule Bar -->
  <text x="34" y="112" class="sans" font-size="14" font-weight="bold" fill="#0B1220">Normal Schedule (Monday - Friday)  ·  8.0 hrs/day</text>
  <rect x="34" y="124" width="912" height="44" rx="10" fill="#F1F5F9" stroke="#CBD5E1"/>
  <rect x="130" y="124" width="320" height="44" rx="8" fill="#064E3B"/>
  <text x="290" y="151" text-anchor="middle" class="sans" font-size="13" font-weight="bold" fill="#FFFFFF">AM: 8:00 AM - 12:00 PM</text>
  <rect x="456" y="124" width="76" height="44" rx="6" fill="#E2E8F0"/>
  <text x="494" y="151" text-anchor="middle" class="sans" font-size="11" font-weight="bold" fill="#475569">LUNCH</text>
  <rect x="538" y="124" width="320" height="44" rx="8" fill="#047857"/>
  <text x="698" y="151" text-anchor="middle" class="sans" font-size="13" font-weight="bold" fill="#FFFFFF">PM: 1:00 PM - 5:00 PM</text>

  <!-- Compressed Schedule Bar -->
  <text x="34" y="204" class="sans" font-size="14" font-weight="bold" fill="#0B1220">Compressed Schedule (Monday - Thursday)  ·  10.0 hrs/day  (Friday follows Normal)</text>
  <rect x="34" y="216" width="912" height="44" rx="10" fill="#F1F5F9" stroke="#CBD5E1"/>
  <rect x="64" y="216" width="386" height="44" rx="8" fill="#0F766E"/>
  <text x="257" y="243" text-anchor="middle" class="sans" font-size="13" font-weight="bold" fill="#FFFFFF">AM: 7:00 AM - 12:00 PM</text>
  <rect x="456" y="216" width="76" height="44" rx="6" fill="#E2E8F0"/>
  <text x="494" y="243" text-anchor="middle" class="sans" font-size="11" font-weight="bold" fill="#475569">LUNCH</text>
  <rect x="538" y="216" width="386" height="44" rx="8" fill="#0D9488"/>
  <text x="731" y="243" text-anchor="middle" class="sans" font-size="13" font-weight="bold" fill="#FFFFFF">PM: 1:00 PM - 6:00 PM</text>

  <!-- Late Flagging Timeline -->
  <rect x="34" y="284" width="912" height="92" rx="12" fill="#F8FAFC" stroke="#E2E8F0" stroke-width="1.5"/>
  <text x="54" y="308" class="sans" font-size="13" font-weight="bold" fill="#0B1220">How Late Time-In Highlighting Works (Example: 8:00 AM Start)</text>

  <rect x="54" y="320" width="276" height="40" rx="8" fill="#ECFDF5" stroke="#10B981" stroke-width="1.5"/>
  <text x="192" y="338" text-anchor="middle" class="sans" font-size="12" font-weight="bold" fill="#065F46">ON TIME  (7:00 - 8:00 AM)</text>
  <text x="192" y="353" text-anchor="middle" class="sans" font-size="10" fill="#047857">Normal color · 0m late</text>

  <rect x="346" y="320" width="288" height="40" rx="8" fill="#FFFBEB" stroke="#F59E0B" stroke-width="1.5"/>
  <text x="490" y="338" text-anchor="middle" class="sans" font-size="12" font-weight="bold" fill="#92400E">GRACE PERIOD  (8:01 - 8:15 AM)</text>
  <text x="490" y="353" text-anchor="middle" class="sans" font-size="10" fill="#B45309">Default 15m · Set to 0 for strict cutoff</text>

  <rect x="650" y="320" width="276" height="40" rx="8" fill="#FEF2F2" stroke="#EF4444" stroke-width="1.5"/>
  <text x="788" y="338" text-anchor="middle" class="sans" font-size="12" font-weight="bold" fill="#991B1B">MARKED LATE IN RED  (&gt; Cutoff)</text>
  <text x="788" y="353" text-anchor="middle" class="sans" font-size="10" fill="#B91C1C">DTR shows red cell + late minutes</text>
`
);

// 3. Role-Based Access Overview
const rolesSvg = svgWrap(
  980,
  360,
  'User Roles & Permissions Matrix',
  'Every account connects with the Company Code and sees only the tools permitted for its assigned role',
  `
  ${[
    {
      x: 30,
      role: 'System Admin',
      badge: 'FULL ACCESS',
      badgeBg: '#064E3B',
      items: ['Manage all users & roles', 'Edit policies & grace rules', 'Edit branches & geofences', 'Create / restore backups', 'View audit logs & DTR'],
    },
    {
      x: 268,
      role: 'HR Staff',
      badge: 'OPERATIONS',
      badgeBg: '#047857',
      items: ['Add / edit staff & Emp ID', 'Edit work schedules', 'Manage branches & kiosks', 'Review flags & requests', 'Export Excel / PDF / F48'],
    },
    {
      x: 506,
      role: 'Manager',
      badge: 'BRANCH ONLY',
      badgeBg: '#0F766E',
      items: ['Monitor branch Live Board', 'Verify flagged selfies', 'Approve leave / OT / edits', 'Approve employee devices', 'View branch DTR reports'],
    },
    {
      x: 744,
      role: 'Employee',
      badge: 'SELF-SERVICE',
      badgeBg: '#334155',
      items: ['Register own phone / PC', 'Clock in via QR + selfie', 'View personal DTR logs', 'See red late indicators', 'File leave / OT requests'],
    },
  ]
    .map(
      (c) => `
    <rect x="${c.x}" y="100" width="206" height="232" rx="14" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5"/>
    <rect x="${c.x}" y="100" width="206" height="58" rx="14" fill="${c.badgeBg}"/>
    <rect x="${c.x}" y="136" width="206" height="22" fill="${c.badgeBg}"/>
    <text x="${c.x + 18}" y="127" class="sans" font-size="16" font-weight="bold" fill="#FFFFFF">${c.role}</text>
    <text x="${c.x + 18}" y="147" class="mono" font-size="10" fill="#D1FAE5">${c.badge}</text>
    ${c.items
      .map(
        (it, idx) => `
      <circle cx="${c.x + 22}" cy="${184 + idx * 29}" r="4" fill="${c.badgeBg}"/>
      <text x="${c.x + 34}" y="${188 + idx * 29}" class="sans" font-size="12" fill="#1E293B">${it}</text>
    `
      )
      .join('')}
  `
    )
    .join('')}
`
);

// 4. HQ Geofence Map Visual Guide
const geofenceSvg = svgWrap(
  980,
  380,
  'HQ Location & Geofencing Map Guide',
  'Visible on Live Board and editable on Organization -> Branches & Geofences (Map / Satellite toggle)',
  `
  <!-- Map Grid Panel -->
  <rect x="30" y="96" width="560" height="256" rx="14" fill="#ECFDF5" stroke="#94A3B8" stroke-width="1.5"/>
  <!-- subtle road grid -->
  <line x1="30" y1="160" x2="590" y2="160" stroke="#FFFFFF" stroke-width="8"/>
  <line x1="30" y1="264" x2="590" y2="264" stroke="#FFFFFF" stroke-width="10"/>
  <line x1="150" y1="96" x2="150" y2="352" stroke="#FFFFFF" stroke-width="8"/>
  <line x1="390" y1="96" x2="390" y2="352" stroke="#FFFFFF" stroke-width="10"/>
  <!-- Geofence Circle -->
  <circle cx="310" cy="224" r="98" fill="#10B981" fill-opacity="0.2" stroke="#064E3B" stroke-width="3" stroke-dasharray="8,5"/>
  <!-- Radius line -->
  <line x1="310" y1="224" x2="408" y2="224" stroke="#064E3B" stroke-width="2"/>
  <rect x="328" y="202" width="66" height="19" rx="4" fill="#064E3B"/>
  <text x="361" y="216" text-anchor="middle" class="mono" font-size="10" font-weight="bold" fill="#FFFFFF">r = 180m</text>
  <!-- HQ Pin -->
  <circle cx="310" cy="224" r="14" fill="#064E3B" stroke="#FFFFFF" stroke-width="3"/>
  <text x="310" y="229" text-anchor="middle" class="sans" font-size="10" font-weight="bold" fill="#FFFFFF">HQ</text>
  <!-- Inside employee dot -->
  <circle cx="255" cy="196" r="10" fill="#059669" stroke="#FFFFFF" stroke-width="2.5"/>
  <rect x="172" y="168" width="122" height="22" rx="6" fill="#065F46"/>
  <text x="233" y="183" text-anchor="middle" class="sans" font-size="11" font-weight="bold" fill="#FFFFFF">Inside = Verified</text>
  <!-- Outside employee dot -->
  <circle cx="496" cy="166" r="10" fill="#DC2626" stroke="#FFFFFF" stroke-width="2.5"/>
  <rect x="424" y="135" width="144" height="22" rx="6" fill="#991B1B"/>
  <text x="496" y="150" text-anchor="middle" class="sans" font-size="11" font-weight="bold" fill="#FFFFFF">Outside = Flagged</text>
  <!-- Coordinate chip -->
  <rect x="44" y="314" width="218" height="26" rx="6" fill="#0B1220"/>
  <text x="153" y="331" text-anchor="middle" class="mono" font-size="11" fill="#6EE7B7">14.587300, 121.061500</text>

  <!-- Right Side Instructions -->
  <rect x="614" y="96" width="336" height="256" rx="14" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5"/>
  <text x="638" y="130" class="sans" font-size="15" font-weight="bold" fill="#0B1220">How to Set Your HQ Geofence</text>
  ${[
    ['1', 'Open Organization -> Branches & Geofences'],
    ['2', 'Click "Edit GPS / Radius" on your branch'],
    ['3', 'Switch to Satellite view to see roof edges'],
    ['4', 'Click the map OR tap "Use My Current GPS"'],
    ['5', 'Set Radius (100m - 250m for indoor GPS)'],
    ['6', 'Click "Save Location" to apply immediately'],
  ]
    .map(
      ([n, txt], i) => `
    <circle cx="648" cy="${164 + i * 30}" r="11" fill="#064E3B"/>
    <text x="648" y="${168 + i * 30}" text-anchor="middle" class="sans" font-size="11" font-weight="bold" fill="#FFFFFF">${n}</text>
    <text x="668" y="${168 + i * 30}" class="sans" font-size="12" fill="#1E293B">${txt}</text>
  `
    )
    .join('')}
`
);

// 6. Technical Architecture Diagram
const archSvg = svgWrap(
  980,
  400,
  'System Architecture & Data Flow',
  'Single Node.js/Express runtime serving the PWA client, REST API, WebSocket feed, SQLite cache, and Supabase sync',
  `
  <!-- Layer 1: Clients -->
  <rect x="30" y="96" width="920" height="72" rx="12" fill="#F0FDF4" stroke="#6EE7B7" stroke-width="1.5"/>
  <text x="48" y="118" class="sans" font-size="11" font-weight="bold" fill="#065F46">CLIENTS (REACT 19 + VITE + TAILWIND v4 + PWA SERVICE WORKER)</text>
  ${[
    { x: 48, w: 206, label: 'Start Page / AuthGate', sub: 'Login · Share QR · Lock' },
    { x: 270, w: 210, label: 'Employee Mobile App', sub: 'QR · Pose · GPS · DTR' },
    { x: 496, w: 210, label: 'Lobby Kiosk Station', sub: '20s QR · Offline PIN' },
    { x: 722, w: 210, label: 'Admin / HR / Manager', sub: 'Live Board · Maps · F48' },
  ]
    .map(
      (b) => `
    <rect x="${b.x}" y="126" width="${b.w}" height="32" rx="7" fill="#FFFFFF" stroke="#059669" stroke-width="1.2"/>
    <text x="${b.x + b.w / 2}" y="142" text-anchor="middle" class="sans" font-size="11" font-weight="bold" fill="#0B1220">${b.label}</text>
    <text x="${b.x + b.w / 2}" y="154" text-anchor="middle" class="sans" font-size="9.5" fill="#475569">${b.sub}</text>
  `
    )
    .join('')}

  <!-- Arrows down -->
  <line x1="490" y1="168" x2="490" y2="196" stroke="#064E3B" stroke-width="2.5"/>
  <polygon points="490,200 483,190 497,190" fill="#064E3B"/>
  <text x="504" y="188" class="mono" font-size="10.5" fill="#064E3B">HTTPS REST (/api/*)  +  WebSocket (/ws)</text>

  <!-- Layer 2: Server -->
  <rect x="30" y="200" width="920" height="82" rx="12" fill="#F8FAFC" stroke="#0B1220" stroke-width="1.5"/>
  <text x="48" y="222" class="sans" font-size="11" font-weight="bold" fill="#0B1220">EXPRESS + WEBSOCKET SERVER  (server.ts  ·  Port 3000)</text>
  ${[
    { x: 48, w: 170, label: 'Auth &amp; RBAC', sub: 'scrypt · HMAC Bearer' },
    { x: 228, w: 174, label: 'Company Lock', sub: 'Prov. Key Override' },
    { x: 412, w: 174, label: 'Punch Validator', sub: 'Nonce · Seq · GPS' },
    { x: 596, w: 170, label: 'DTR Calculator', sub: 'Dynamic Schedules' },
    { x: 776, w: 156, label: 'SQLite Cache', sub: 'node:sqlite + Backup' },
  ]
    .map(
      (b) => `
    <rect x="${b.x}" y="232" width="${b.w}" height="38" rx="7" fill="#0B1220"/>
    <text x="${b.x + b.w / 2}" y="249" text-anchor="middle" class="sans" font-size="11" font-weight="bold" fill="#FFFFFF">${b.label}</text>
    <text x="${b.x + b.w / 2}" y="263" text-anchor="middle" class="sans" font-size="9.5" fill="#6EE7B7">${b.sub}</text>
  `
    )
    .join('')}

  <!-- Arrows to Cloud -->
  <line x1="330" y1="282" x2="330" y2="308" stroke="#059669" stroke-width="2.5"/>
  <polygon points="330,312 323,302 337,302" fill="#059669"/>
  <line x1="720" y1="282" x2="720" y2="308" stroke="#2563EB" stroke-width="2.5"/>
  <polygon points="720,312 713,302 727,302" fill="#2563EB"/>

  <!-- Layer 3: External Services -->
  <rect x="30" y="312" width="590" height="66" rx="12" fill="#ECFDF5" stroke="#059669" stroke-width="1.5"/>
  <text x="52" y="338" class="sans" font-size="13" font-weight="bold" fill="#064E3B">Supabase PostgreSQL  (public.capt_dtr_sync)</text>
  <text x="52" y="359" class="sans" font-size="11" fill="#047857">RLS Enabled · Server-only service_role key · Write-through push &amp; startup hydration</text>

  <rect x="640" y="312" width="310" height="66" rx="12" fill="#EFF6FF" stroke="#3B82F6" stroke-width="1.5"/>
  <text x="662" y="338" class="sans" font-size="13" font-weight="bold" fill="#1E3A8A">Google Maps Platform</text>
  <text x="662" y="359" class="sans" font-size="11" fill="#1D4ED8">Maps JS API · AdvancedMarker · Circle</text>
`
);

// 7. Security & Anti-Replay Punch Pipeline
const securityPipeSvg = svgWrap(
  980,
  330,
  'Attendance Verification & Anti-Replay Pipeline',
  'Server-side validation checks executed atomically before accepting any mobile QR attendance record',
  `
  ${[
    { x: 28, title: '1. Signed QR', line1: '20s expiry', line2: 'HMAC-SHA256', color: '#0B1220' },
    { x: 186, title: '2. Replay Guard', line1: 'Single-use nonce', line2: 'Atomic UPDATE', color: '#064E3B' },
    { x: 344, title: '3. Device Check', line1: 'Approved device', line2: 'fingerprint', color: '#047857' },
    { x: 502, title: '4. Sequence', line1: 'No duplicate', line2: 'same-day punch', color: '#0F766E' },
    { x: 660, title: '5. GPS + Pose', line1: 'Haversine dist.', line2: 'Liveness score', color: '#B45309' },
    { x: 818, title: '6. Result', line1: 'VERIFIED or', line2: 'FLAGGED review', color: '#1E3A8A' },
  ]
    .map(
      (st, i) => `
    <rect x="${st.x}" y="114" width="134" height="120" rx="12" fill="#F8FAFC" stroke="${st.color}" stroke-width="2"/>
    <rect x="${st.x}" y="114" width="134" height="36" rx="10" fill="${st.color}"/>
    <rect x="${st.x}" y="138" width="134" height="12" fill="${st.color}"/>
    <text x="${st.x + 67}" y="137" text-anchor="middle" class="sans" font-size="12" font-weight="bold" fill="#FFFFFF">${st.title}</text>
    <text x="${st.x + 67}" y="182" text-anchor="middle" class="sans" font-size="12" font-weight="bold" fill="#0B1220">${st.line1}</text>
    <text x="${st.x + 67}" y="202" text-anchor="middle" class="sans" font-size="11" fill="#475569">${st.line2}</text>
    ${
      i < 5
        ? `<line x1="${st.x + 134}" y1="174" x2="${st.x + 154}" y2="174" stroke="#64748B" stroke-width="2.5"/>
           <polygon points="${st.x + 158},174 ${st.x + 149},168 ${st.x + 149},180" fill="#64748B"/>`
        : ''
    }
  `
    )
    .join('')}
  <rect x="28" y="256" width="924" height="50" rx="10" fill="#FEF2F2" stroke="#FCA5A5"/>
  <text x="490" y="286" text-anchor="middle" class="sans" font-size="12" font-weight="bold" fill="#991B1B">Failed QR / Replay / Duplicate = Blocked (HTTP 400 / 409)   |   Outside Geofence / Low Liveness = Saved &amp; Flagged for HR Review</text>
`
);

// 8. Supabase Sync & Single-Company Lock Lifecycle
const lockSyncSvg = svgWrap(
  980,
  340,
  'Supabase Sync & Company Registration Lock',
  'Persistent cloud storage keeps the registered company active across restarts and enforces the public lock',
  `
  <!-- Left Panel: Supabase Sync -->
  <rect x="30" y="96" width="446" height="218" rx="14" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5"/>
  <text x="52" y="126" class="sans" font-size="15" font-weight="bold" fill="#064E3B">Supabase Persistence Lifecycle</text>
  ${[
    ['Boot', 'hydrateFromSupabase() loads cloud rows into SQLite'],
    ['Write', 'Mutations push changes through to capt_dtr_sync'],
    ['Miss', 'Login / lookup pulls fresh rows on cache miss'],
    ['Check', 'GET /api/system/storage-check verifies health'],
  ]
    .map(
      ([k, v], i) => `
    <rect x="52" y="${142 + i * 40}" width="64" height="28" rx="6" fill="#064E3B"/>
    <text x="84" y="${160 + i * 40}" text-anchor="middle" class="mono" font-size="11" font-weight="bold" fill="#FFFFFF">${k}</text>
    <text x="128" y="${160 + i * 40}" class="sans" font-size="12" fill="#1E293B">${v}</text>
  `
    )
    .join('')}

  <!-- Right Panel: Company Lock -->
  <rect x="504" y="96" width="446" height="218" rx="14" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5"/>
  <text x="526" y="126" class="sans" font-size="15" font-weight="bold" fill="#0B1220">Company Registration Lock Gate</text>
  <rect x="526" y="144" width="402" height="50" rx="10" fill="#ECFDF5" stroke="#10B981" stroke-width="1.5"/>
  <text x="544" y="166" class="sans" font-size="12" font-weight="bold" fill="#065F46">0 Active Companies (Brand-New Setup)</text>
  <text x="544" y="184" class="sans" font-size="11" fill="#047857">Allows one-time Initial Setup to register first System Admin</text>

  <rect x="526" y="204" width="402" height="50" rx="10" fill="#FEF2F2" stroke="#EF4444" stroke-width="1.5"/>
  <text x="544" y="226" class="sans" font-size="12" font-weight="bold" fill="#991B1B">1+ Active Companies (Locked State)</text>
  <text x="544" y="244" class="sans" font-size="11" fill="#B91C1C">Hides Create tab &amp; blocks POST /api/companies/register (403)</text>

  <rect x="526" y="264" width="402" height="36" rx="8" fill="#FFFBEB" stroke="#F59E0B"/>
  <text x="727" y="286" text-anchor="middle" class="mono" font-size="10.5" fill="#92400E">Override: x-provisioning-key == COMPANY_PROVISIONING_KEY</text>
`
);

async function buildShareQrPng() {
  const qrDataUrl = await QRCode.toDataURL(APP_URL, {
    errorCorrectionLevel: 'H',
    margin: 1,
    width: 220,
    color: { dark: '#0B1220', light: '#FFFFFF' },
  });
  const qrCardSvg = svgWrap(
    980,
    330,
    'Share & Install CAPT.DTR (QR Code)',
    'Print or display this card so employees can open and install the app in seconds',
    `
    <rect x="44" y="100" width="204" height="204" rx="16" fill="#FFFFFF" stroke="#064E3B" stroke-width="3"/>
    <image href="${qrDataUrl}" x="56" y="112" width="180" height="180"/>
    <text x="282" y="132" class="sans" font-size="18" font-weight="bold" fill="#0B1220">Scan with Any Phone Camera</text>
    <text x="282" y="158" class="sans" font-size="13" fill="#475569">No app store download needed — works on Android, iPhone, tablets, and desktops.</text>
    <rect x="282" y="176" width="664" height="38" rx="8" fill="#F1F5F9" stroke="#CBD5E1"/>
    <text x="298" y="200" class="mono" font-size="12" fill="#064E3B">${APP_URL}</text>
    <rect x="282" y="232" width="210" height="62" rx="10" fill="#ECFDF5" stroke="#6EE7B7"/>
    <text x="387" y="256" text-anchor="middle" class="sans" font-size="12" font-weight="bold" fill="#065F46">Android (Chrome)</text>
    <text x="387" y="276" text-anchor="middle" class="sans" font-size="11" fill="#047857">Tap "Install App" in menu</text>
    <rect x="508" y="232" width="210" height="62" rx="10" fill="#EFF6FF" stroke="#93C5FD"/>
    <text x="613" y="256" text-anchor="middle" class="sans" font-size="12" font-weight="bold" fill="#1E3A8A">iPhone / iPad (Safari)</text>
    <text x="613" y="276" text-anchor="middle" class="sans" font-size="11" fill="#1D4ED8">Share -&gt; Add to Home Screen</text>
    <rect x="734" y="232" width="212" height="62" rx="10" fill="#F8FAFC" stroke="#CBD5E1"/>
    <text x="840" y="256" text-anchor="middle" class="sans" font-size="12" font-weight="bold" fill="#0B1220">Desktop (Chrome/Edge)</text>
    <text x="840" y="276" text-anchor="middle" class="sans" font-size="11" fill="#475569">Click install icon in bar</text>
  `
  );
  writePngFromSvg('05-share-app-qr.png', qrCardSvg);
}

async function main() {
  writePngFromSvg('01-daily-attendance-flow.png', dailyFlowSvg);
  writePngFromSvg('02-schedule-late-rules.png', scheduleLateSvg);
  writePngFromSvg('03-roles-overview.png', rolesSvg);
  writePngFromSvg('04-geofence-map-guide.png', geofenceSvg);
  await buildShareQrPng();
  writePngFromSvg('06-system-architecture.png', archSvg);
  writePngFromSvg('07-security-punch-pipeline.png', securityPipeSvg);
  writePngFromSvg('08-dtr-sync-lifecycle.png', lockSyncSvg);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
