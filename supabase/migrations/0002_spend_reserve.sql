-- Atomic budget reservation (books the worst-case cost of a call before it is made),
-- plus stricter default privileges for anon/authenticated.

create or replace function public.spend_reserve(p_usd numeric, p_daily numeric, p_total numeric)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'utc')::date;
  v_today_usd numeric;
  v_total_usd numeric;
begin
  -- One global lock: concurrent reservations are serialised, so the limits cannot be overshot.
  perform pg_advisory_xact_lock(hashtext('spend_reserve'));
  select
    coalesce(sum(usd) filter (where day = v_today), 0),
    coalesce(sum(usd), 0)
  into v_today_usd, v_total_usd
  from public.spend;

  if v_today_usd + p_usd > p_daily or v_total_usd + p_usd > p_total then
    return false;
  end if;

  insert into public.spend (day, usd) values (v_today, p_usd)
  on conflict (day) do update set usd = public.spend.usd + excluded.usd;
  return true;
end;
$$;

revoke execute on function public.spend_reserve(numeric, numeric, numeric) from public, anon, authenticated;
grant execute on function public.spend_reserve(numeric, numeric, numeric) to service_role;

revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public;
