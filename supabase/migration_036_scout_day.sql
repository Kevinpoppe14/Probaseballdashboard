-- Pro Scout Day: the events, the players' applications and the scouts (scout_day.js, scoutday.html, api/scout-day.js).
--   scout_events        one row per scout day series: data { name, location, address, feePerDate, dates: [{ date,
--                       start, end, slotMinutes, capacity }], open, intro }
--   scout_applications  one row per player application: data { the form's answers, dates: [...], dst: bool,
--                       fee, stripe: { customer, paymentMethod, paymentIntent, checkoutUrl }, slots: { date: "10:15" } },
--                       status: card_pending | pending | accepted | payment_due | declined | withdrawn
--   scouts              the scout list: data { name, organization, email, status, note }
-- Only signed-in DST staff (a dynamicsportstraining.com account) can read or change these. The public application
-- page never touches them directly: it goes through api/scout-day.js, which uses the service key.
-- Run once in the SQL Editor. Safe to run more than once.

create table if not exists scout_events (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists scout_applications (
  id text primary key,
  event_id text not null,
  status text not null default 'pending',
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists scout_applications_event on scout_applications (event_id, created_at);

create table if not exists scouts (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['scout_events', 'scout_applications', 'scouts'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "dst staff all %s" on %I', t, t);
    execute format($p$create policy "dst staff all %s" on %I for all
      using (auth.role() = 'authenticated' and lower(auth.jwt() ->> 'email') like '%%@dynamicsportstraining.com')
      with check (auth.role() = 'authenticated' and lower(auth.jwt() ->> 'email') like '%%@dynamicsportstraining.com')$p$, t, t);
  end loop;
end $$;
