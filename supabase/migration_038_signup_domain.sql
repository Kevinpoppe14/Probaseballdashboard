-- Only @dynamicsportstraining.com accounts (and coaches already on the Coaches roster) can have a login made.
-- Sign in with Google lets anyone with a DST Google account in; Supabase makes their login the first time they sign in.
-- Until now, sign-ups were open: anyone could make an email and password account through Supabase's API and, once
-- they confirmed their email, read whatever a signed-in coach can. This hook refuses any new account whose email is
-- not @dynamicsportstraining.com, unless that email is a coach's on the Coaches roster (a coach record's coachEmail),
-- so an outside coach is added to the roster first. Existing accounts are untouched.
--
-- Run once in the SQL Editor, then turn it on: Authentication > Hooks > Before User Created > Postgres function >
-- public.hook_signup_domain. Safe to run more than once.

create or replace function public.hook_signup_domain(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(coalesce(event->'user'->>'email', '')));
begin
  if v_email like '%@dynamicsportstraining.com' then
    return '{}'::jsonb;
  end if;
  if v_email <> '' and exists (
    select 1 from athletes where data->>'rosterGroup' = 'coaches' and lower(trim(data->>'coachEmail')) = v_email
  ) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'Only @dynamicsportstraining.com accounts can sign in to the DST dashboard.'));
end $$;

revoke all on function public.hook_signup_domain(jsonb) from public, anon, authenticated;
grant execute on function public.hook_signup_domain(jsonb) to supabase_auth_admin;
