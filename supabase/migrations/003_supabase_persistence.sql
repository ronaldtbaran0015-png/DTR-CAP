-- CAPT.DTR — Persistent Cloud Sync Table for Supabase PostgreSQL
-- Run this SQL snippet in your Supabase Dashboard -> SQL Editor.
-- Safe to run on both brand-new projects and projects that already ran 001/002.

CREATE TABLE IF NOT EXISTS public.capt_dtr_sync (
  table_name TEXT NOT NULL,
  row_id TEXT NOT NULL,
  company_id TEXT,
  data JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (table_name, row_id)
);

CREATE INDEX IF NOT EXISTS idx_capt_dtr_sync_company
  ON public.capt_dtr_sync(company_id);

CREATE INDEX IF NOT EXISTS idx_capt_dtr_sync_updated_at
  ON public.capt_dtr_sync(updated_at DESC);

-- Enable Row Level Security with NO public/anon policies so only
-- your backend server (using SUPABASE_SERVICE_ROLE_KEY) can read/write data.
ALTER TABLE public.capt_dtr_sync ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.capt_dtr_sync FROM anon, authenticated;
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL ON TABLE public.capt_dtr_sync TO service_role;

