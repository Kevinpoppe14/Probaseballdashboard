-- Saved reports: a report from the Reports tab kept as it was the day it was made (the page itself, plus what it was
-- built from), to open, print or email again later without it changing as new data comes in. Report templates are
-- small and live in app_meta ("reportTemplates"); a saved report carries its whole page, so it gets a table of its own
-- rather than app_meta, which the dashboard loads in full on every visit.
--   saved_reports   one row per saved report: data { name, kind, target, weeks, template, title, createdBy }, html
-- Signed-in staff read and write it. Run once in the SQL Editor. Safe to run more than once.

create table if not exists saved_reports (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  html text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists saved_reports_created on saved_reports (created_at desc);

alter table saved_reports enable row level security;
drop policy if exists "authenticated read saved_reports" on saved_reports;
drop policy if exists "authenticated write saved_reports" on saved_reports;
drop policy if exists "authenticated update saved_reports" on saved_reports;
drop policy if exists "authenticated delete saved_reports" on saved_reports;
create policy "authenticated read saved_reports" on saved_reports for select using (auth.role() = 'authenticated');
create policy "authenticated write saved_reports" on saved_reports for insert with check (auth.role() = 'authenticated');
create policy "authenticated update saved_reports" on saved_reports for update using (auth.role() = 'authenticated');
create policy "authenticated delete saved_reports" on saved_reports for delete using (auth.role() = 'authenticated');
