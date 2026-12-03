-- force_tests as the dashboard loads it at sign-in: every test, but its `raw` Hawkin record (~70 fields, ~85% of the
-- table's size) cut down to the fields the app actually reads (cmj_norms.js, the Performance Metrics force fields,
-- sprint_assessment.js). By December 2026 the full table was ~20 MB on the wire and growing with every Hawkin sync,
-- which made the dashboard slow to open (25 s for this table alone). The table itself is unchanged and still holds
-- the full record; only this view is slim. store.js (fetchSlim) reads it page after page from the last id: the view
-- builds each row, so paging by offset would build every skipped row again.
-- If a new screen needs another Hawkin field, add it to the list below.
-- security_invoker: the view runs as the signed-in user, so force_tests' own row level security still applies.
-- Run once in the SQL Editor. Safe to run more than once.

create or replace view force_tests_slim with (security_invoker = true) as
select
  id,
  athlete_id,
  updated_at,
  case when data ? 'raw' and jsonb_typeof(data->'raw') = 'object' then
    (data - 'raw') || jsonb_build_object('raw', jsonb_strip_nulls(jsonb_build_object(
      'System Weight(N)', data->'raw'->'System Weight(N)',
      'Jump Height(m)', data->'raw'->'Jump Height(m)',
      'Jump Momentum(kg.m/s)', data->'raw'->'Jump Momentum(kg.m/s)',
      'Propulsive Net Impulse(N.s)', data->'raw'->'Propulsive Net Impulse(N.s)',
      'Peak Relative Propulsive Power(W/kg)', data->'raw'->'Peak Relative Propulsive Power(W/kg)',
      'Braking Net Impulse(N.s)', data->'raw'->'Braking Net Impulse(N.s)',
      'mRSI', data->'raw'->'mRSI',
      'Countermovement Depth(m)', data->'raw'->'Countermovement Depth(m)',
      'Time To Takeoff(s)', data->'raw'->'Time To Takeoff(s)',
      'Peak Propulsive Force(N)', data->'raw'->'Peak Propulsive Force(N)',
      'Peak Braking Force(N)', data->'raw'->'Peak Braking Force(N)',
      'Braking RFD(N/s)', data->'raw'->'Braking RFD(N/s)',
      'Peak Landing Force(N)', data->'raw'->'Peak Landing Force(N)',
      'Avg. Propulsive Force(N)', data->'raw'->'Avg. Propulsive Force(N)',
      'Avg. Braking Force(N)', data->'raw'->'Avg. Braking Force(N)',
      'Braking Phase(s)', data->'raw'->'Braking Phase(s)',
      'Stiffness(N/m)', data->'raw'->'Stiffness(N/m)',
      'L|R Avg. Braking RFD(%)', data->'raw'->'L|R Avg. Braking RFD(%)'
    )))
  else data end as data
from force_tests;

grant select on force_tests_slim to authenticated;
