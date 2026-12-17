-- Run this in Supabase → SQL Editor, in the SAME shared project as
-- madegood-budget-tracker / moonjuice-budget-tracker / tacgrowth-budget-tracker
-- / drsquatch-budget-tracker (rieakopaagjwbueghsju) — reusing the shared
-- free-tier project rather than setting up a new one.
--
-- Built for Loulou Viemeister's mailer projects (Slack, 2026-09-30/10-01):
-- "i need to be able to separate client and then mailer project, so
-- madegood - bts, madegood - evergreen etc." One tracker spans every client's
-- mailer projects, rather than one tracker per client like the other
-- budget trackers — client + project are just columns on each entry here.
-- No Lumanu/DocuSign/invoice flow and no per-project dollar budget (Emmett's
-- call, 2026-10-01: "No, just log spend") — this is a straightforward
-- expense log with a client ↔ project categorization and a per-client total.

CREATE TABLE mailer_budget_entries (
  id          uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  client      text NOT NULL,   -- e.g. "MadeGood" — must match a key in app.js's CLIENT_PROJECTS
  project     text NOT NULL,   -- e.g. "BTS" — must match one of that client's projects in CLIENT_PROJECTS
  date        date NOT NULL,
  amount      numeric(12, 2) NOT NULL,
  description text,
  created_at  timestamptz DEFAULT now()
);

-- Allow public read/write (no login required — internal tool, same as every other tracker)
ALTER TABLE mailer_budget_entries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public read"   ON mailer_budget_entries FOR SELECT USING (true);
CREATE POLICY "Public insert" ON mailer_budget_entries FOR INSERT WITH CHECK (true);
CREATE POLICY "Public update" ON mailer_budget_entries FOR UPDATE USING (true);
CREATE POLICY "Public delete" ON mailer_budget_entries FOR DELETE USING (true);

-- Only needed if this shared project enforces the newer Data API grants
-- (see moonjuice-budget-tracker/supabase_setup.sql) — skip unless the Data
-- API can't reach the table:
--   grant select on public.mailer_budget_entries to anon;
--   grant select, insert, update, delete on public.mailer_budget_entries to authenticated;
--   grant select, insert, update, delete on public.mailer_budget_entries to service_role;

-- Added 2026-12-07 — Loulou Viemeister (Slack): "i need a place to mark the
-- pass through percentage cost we charge". % markup charged to the client on
-- top of the logged cost; nullable since most entries won't have one.
-- RUN THIS IN THE SUPABASE SQL EDITOR (the anon/publishable key the app uses
-- can't run schema changes — only this one ALTER statement is needed):
ALTER TABLE mailer_budget_entries ADD COLUMN IF NOT EXISTS pass_through_pct numeric(5, 2);

-- Added 2026-12-07 — Emmett: a fixed pass-through % per client, set once in
-- the "Client Pass-Through %" tab, that auto-applies to any entry which
-- doesn't have its own per-entry override (mailer_budget_entries.pass_through_pct
-- stays null for those). RUN THIS IN THE SUPABASE SQL EDITOR too:
CREATE TABLE IF NOT EXISTS mailer_client_settings (
  client            text PRIMARY KEY,
  pass_through_pct  numeric(5, 2),
  updated_at        timestamptz DEFAULT now()
);

ALTER TABLE mailer_client_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public read"   ON mailer_client_settings FOR SELECT USING (true);
CREATE POLICY "Public insert" ON mailer_client_settings FOR INSERT WITH CHECK (true);
CREATE POLICY "Public update" ON mailer_client_settings FOR UPDATE USING (true);
CREATE POLICY "Public delete" ON mailer_client_settings FOR DELETE USING (true);

-- Added 2026-12-10 — Loulou Viemeister (call): "I need a tracking system for
-- all the mailer projects... task management, project management, budget...
-- I need some sort of visualization of like timeline." She said a stages
-- board OR a plain to-do list both work ("if it's just like looks like
-- Asana, like a to-do list is fine"), so this is the simple to-do version,
-- not a full kanban board — one task row per mailer deliverable, by
-- client/project, with a status and optional start/due dates that drive a
-- simple timeline view in the app.
CREATE TABLE mailer_tasks (
  id          uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  client      text NOT NULL,   -- same free-text client as mailer_budget_entries
  project     text NOT NULL,   -- same free-text project as mailer_budget_entries
  task        text NOT NULL,
  status      text NOT NULL DEFAULT 'To Do',  -- 'To Do' | 'In Progress' | 'Done'
  start_date  date,
  due_date    date,
  notes       text,
  created_at  timestamptz DEFAULT now()
);

ALTER TABLE mailer_tasks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public read"   ON mailer_tasks FOR SELECT USING (true);
CREATE POLICY "Public insert" ON mailer_tasks FOR INSERT WITH CHECK (true);
CREATE POLICY "Public update" ON mailer_tasks FOR UPDATE USING (true);
CREATE POLICY "Public delete" ON mailer_tasks FOR DELETE USING (true);

-- Added 2026-12-17 — Suzanne Raouf (Slack): "can you add a check box for if
-- its been invoiced and a field where i can add the invoice number?" RUN
-- THIS IN THE SUPABASE SQL EDITOR too (the anon key can't run schema changes):
ALTER TABLE mailer_budget_entries ADD COLUMN IF NOT EXISTS invoiced boolean NOT NULL DEFAULT false;
ALTER TABLE mailer_budget_entries ADD COLUMN IF NOT EXISTS invoice_number text;

-- Added 2026-12-17 — Loulou Viemeister (Slack): "can you also add like a
-- check mark or something that is billable to client" — distinct from
-- "Invoiced" (whether an invoice has gone out yet): this marks whether an
-- entry should be billed to the client at all, vs. an agency-absorbed cost
-- that never gets passed through. Defaults true so every existing entry
-- (and every new one, unless unchecked) keeps counting toward "Billed to
-- Client" exactly as it did before this column existed. RUN THIS IN THE
-- SUPABASE SQL EDITOR too:
ALTER TABLE mailer_budget_entries ADD COLUMN IF NOT EXISTS billable_to_client boolean NOT NULL DEFAULT true;
