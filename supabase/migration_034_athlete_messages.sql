-- Athlete messages: a remote athlete writes to their coach from the Messages tab of their phone app (athlete.html).
-- api/athlete-message.js checks their private link token, saves the message here and emails the coach; the coach
-- sees it as a pop-up in the dashboard, Coach Mode and their own phone app (athlete_inbox.js) and can reply there
-- (the reply is a coach_messages row, migration_029, so it shows on the athlete's app as before).
--   athlete_messages   one row per message: who sent it, who it's for (to_email), the text, when, and when it was read
--                      and by whom. Read on one screen, it's read everywhere: every pop-up checks read_at.
-- Written by api/athlete-message.js (service role); signed-in staff read it and mark it read.
-- Run once in the SQL Editor. Safe to run more than once.

create table if not exists athlete_messages (
  id text primary key,
  athlete_id text not null,
  athlete_name text not null default '',
  to_email text not null default '',
  body text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  read_by text not null default ''
);
create index if not exists athlete_messages_athlete on athlete_messages (athlete_id, created_at desc);
create index if not exists athlete_messages_unread on athlete_messages (to_email, created_at) where read_at is null;

alter table athlete_messages enable row level security;
drop policy if exists "authenticated read athlete_messages" on athlete_messages;
drop policy if exists "authenticated update athlete_messages" on athlete_messages;
drop policy if exists "authenticated delete athlete_messages" on athlete_messages;
create policy "authenticated read athlete_messages" on athlete_messages for select using (auth.role() = 'authenticated');
create policy "authenticated update athlete_messages" on athlete_messages for update using (auth.role() = 'authenticated');
create policy "authenticated delete athlete_messages" on athlete_messages for delete using (auth.role() = 'authenticated');
