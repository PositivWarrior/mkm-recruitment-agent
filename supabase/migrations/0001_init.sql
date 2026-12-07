-- MKM recruitment agent: tokens, rate limits, concurrency slots, cost budget, interaction log.
-- All tables are reachable only with the server-side secret key (service_role).
-- RLS is enabled with no policies, and anon/authenticated have no grants.

create table if not exists public.access_tokens (
  id          uuid primary key default gen_random_uuid(),
  label       text not null unique,
  token_hash  text not null unique,            -- sha256 hex of the token; the token itself is never stored
  scopes      text[] not null check (scopes <@ array['chat','api']::text[] and cardinality(scopes) > 0),
  expires_at  timestamptz not null,
  revoked_at  timestamptz,
  created_at  timestamptz not null default now()
);

create table if not exists public.rate_counters (
  key           text primary key,
  window_start  timestamptz not null,
  count         integer not null
);

create table if not exists public.inflight_slots (
  id          uuid primary key default gen_random_uuid(),
  key         text not null,
  expires_at  timestamptz not null
);
create index if not exists inflight_slots_key_idx on public.inflight_slots (key);

create table if not exists public.spend (
  day  date primary key,
  usd  numeric(12, 6) not null default 0
);

create table if not exists public.interactions (
  id           bigint generated always as identity primary key,
  created_at   timestamptz not null default now(),
  token_label  text not null,
  channel      text not null,
  question     text not null,
  answer       text not null,
  kind         text not null,
  sources      text[] not null default '{}',
  cost_usd     numeric(12, 6) not null default 0,
  flags        text[] not null default '{}',
  ip_hash      text not null,
  latency_ms   integer not null
);
create index if not exists interactions_created_at_idx on public.interactions (created_at);

alter table public.access_tokens  enable row level security;
alter table public.rate_counters  enable row level security;
alter table public.inflight_slots enable row level security;
alter table public.spend          enable row level security;
alter table public.interactions   enable row level security;

revoke all on public.access_tokens, public.rate_counters, public.inflight_slots, public.spend, public.interactions
  from anon, authenticated;
grant select, insert, update, delete on public.access_tokens, public.rate_counters, public.inflight_slots, public.spend, public.interactions
  to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Fixed-window rate limit. p_cost > 0 increments only if the result stays within p_limit;
-- p_cost = 0 only checks. The upsert locks the row, so concurrent calls are serialised.
create or replace function public.rl_hit(p_key text, p_window_seconds integer, p_limit integer, p_cost integer)
returns table (allowed boolean, current_count integer, reset_at timestamptz)
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_now    timestamptz := clock_timestamp();
  v_window interval := make_interval(secs => p_window_seconds);
  v_row    public.rate_counters;
begin
  insert into public.rate_counters as rc (key, window_start, count)
  values (p_key, v_now, 0)
  on conflict (key) do update
    set window_start = case when rc.window_start + v_window <= v_now then v_now else rc.window_start end,
        count        = case when rc.window_start + v_window <= v_now then 0 else rc.count end
  returning * into v_row;

  if p_cost = 0 then
    return query select v_row.count < p_limit, v_row.count, v_row.window_start + v_window;
    return;
  end if;

  if v_row.count + p_cost > p_limit then
    return query select false, v_row.count, v_row.window_start + v_window;
    return;
  end if;

  update public.rate_counters set count = count + p_cost where key = p_key returning * into v_row;
  return query select true, v_row.count, v_row.window_start + v_window;
end;
$$;

-- Concurrency slots with a TTL, serialised per key with an advisory lock.
create or replace function public.slot_acquire(p_key text, p_max integer, p_ttl_seconds integer)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_taken integer;
  v_id    uuid;
begin
  perform pg_advisory_xact_lock(hashtext('slot:' || p_key));
  delete from public.inflight_slots where key = p_key and expires_at <= clock_timestamp();
  select count(*) into v_taken from public.inflight_slots where key = p_key;
  if v_taken >= p_max then
    return null;
  end if;
  insert into public.inflight_slots (key, expires_at)
  values (p_key, clock_timestamp() + make_interval(secs => p_ttl_seconds))
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.spend_add(p_usd numeric)
returns void
language sql
security invoker
set search_path = public
as $$
  insert into public.spend (day, usd) values ((now() at time zone 'utc')::date, p_usd)
  on conflict (day) do update set usd = public.spend.usd + excluded.usd;
$$;

create or replace function public.spend_status()
returns table (today_usd numeric, total_usd numeric)
language sql
stable
security invoker
set search_path = public
as $$
  select
    coalesce(sum(usd) filter (where day = (now() at time zone 'utc')::date), 0),
    coalesce(sum(usd), 0)
  from public.spend;
$$;

revoke execute on function public.rl_hit(text, integer, integer, integer) from public, anon, authenticated;
revoke execute on function public.slot_acquire(text, integer, integer) from public, anon, authenticated;
revoke execute on function public.spend_add(numeric) from public, anon, authenticated;
revoke execute on function public.spend_status() from public, anon, authenticated;
grant execute on function public.rl_hit(text, integer, integer, integer) to service_role;
grant execute on function public.slot_acquire(text, integer, integer) to service_role;
grant execute on function public.spend_add(numeric) to service_role;
grant execute on function public.spend_status() to service_role;
