# CAPT.DTR — Deployment & Supabase Configuration Guide

## 1. Architecture Overview
CAPT.DTR provides three unified interfaces:
1. **Employee Mobile App** (Responsive touch-first web UI with camera QR scanner, GPS geofencing, random-pose liveness verification, personal DTR with strikethrough audit trails, Leave/OT/Correction requests, and registered device management).
2. **Browser-Based QR Attendance Kiosk** (20-second rotating HMAC-SHA256 signed single-use QR codes, live server clock, WebSocket recently-clocked feed, and offline-capable PIN attendance with automatic background sync).
3. **HR / Admin Dashboard** (Live attendance board, flagged punch side-by-side selfie & geofence review, request approvals, configurable DTR/Timesheet engine, Civil Service Form No. 48 printable DTR, Excel/CSV/PDF exports, organization CRUD, audit logs, and automated database backup/restore).

## 2. Database & Supabase Setup
- **Local Cache + Cloud Persistence**: The server runs on `node:sqlite` locally and automatically hydrates from / writes through to your **Supabase PostgreSQL** project whenever `SUPABASE_URL` (or `VITE_SUPABASE_URL`) and `SUPABASE_SERVICE_ROLE_KEY` are configured in Secrets.
- **Supabase Table Setup**: Run `/supabase/migrations/003_supabase_persistence.sql` in your **Supabase Dashboard → SQL Editor**. It creates `public.capt_dtr_sync` with Row Level Security enabled (no public/anon access) and works alongside or without `001_initial_schema.sql` / `002_multi_tenant_companies.sql`.
- **Environment Secrets**: Configure the following variables in AI Studio Secrets (never expose `SUPABASE_SERVICE_ROLE_KEY` in client code):
  - `SUPABASE_URL` (your Project URL, e.g. `https://xxxx.supabase.co`)
  - `SUPABASE_SERVICE_ROLE_KEY` (your `service_role` secret key from Project Settings → API)
  - `VITE_SUPABASE_URL` *(optional client URL)*
  - `VITE_SUPABASE_ANON_KEY` *(optional client anon key)*
  - `QR_SIGNING_SECRET` *(optional; auto-persisted if omitted)*
  - `SESSION_SECRET` *(optional; auto-persisted if omitted)*

## 3. Running & Building
- Development: `npm run dev` (Express + WebSockets + Vite on port `3000`)
- Production Build: `npm run build` followed by `npm start`
