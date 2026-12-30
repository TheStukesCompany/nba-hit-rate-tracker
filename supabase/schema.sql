-- Ball Up Top — Supabase Postgres Schema & RLS Policies
-- Run this in Supabase SQL Editor to initialize the shared database.

create extension if not exists "pgcrypto";

-- 1. Player game logs (auditable source for all player hit rates)
create table if not exists public.player_games (
  id uuid primary key default gen_random_uuid(),
  player text not null,
  team text not null,
  date date not null,
  opponent text not null default '',
  ha text check (ha in ('H', 'A', '')) default '',
  minutes numeric,
  pts integer,
  fg3m integer,
  fg3a integer,
  reb integer,
  ast integer,
  stl integer,
  blk integer,
  tov integer,
  dnp boolean not null default false,
  notes text not null default '',
  verified boolean not null default true,
  source text not null default 'BALLDONTLIE',
  season text not null default '2026-27',
  sport text not null default 'nba',
  updated_at timestamptz not null default now(),
  unique (player, date)
);

alter table public.player_games add column if not exists season text not null default '2026-27';
alter table public.player_games add column if not exists sport text not null default 'nba';
alter table public.player_games add column if not exists stl integer;
alter table public.player_games add column if not exists blk integer;
alter table public.player_games add column if not exists tov integer;
create index if not exists idx_player_games_player_date on public.player_games (player, date desc);
create index if not exists idx_player_games_date on public.player_games (date desc);
create index if not exists idx_player_games_season on public.player_games (season);

-- 2. Team game logs (auditable source for team scoring & defensive ranks)
create table if not exists public.team_games (
  id uuid primary key default gen_random_uuid(),
  team text not null,
  date date not null,
  opponent text not null default '',
  ha text check (ha in ('H', 'A', '')) default '',
  pts integer not null,
  opp_pts integer not null,
  verified boolean not null default true,
  source text not null default 'BALLDONTLIE',
  season text not null default '2026-27',
  sport text not null default 'nba',
  updated_at timestamptz not null default now(),
  unique (team, date)
);

alter table public.team_games add column if not exists season text not null default '2026-27';
alter table public.team_games add column if not exists sport text not null default 'nba';
create index if not exists idx_team_games_team_date on public.team_games (team, date desc);
create index if not exists idx_team_games_season on public.team_games (season);

-- 3. Tonight's slate & sportsbook prop lines
create table if not exists public.slate_props (
  id uuid primary key default gen_random_uuid(),
  game_date date not null default current_date,
  game text not null,
  tip_off text not null default '',
  player text not null,
  team text not null,
  opponent text not null default '',
  ha text check (ha in ('H', 'A', '')) default '',
  market text not null default 'pts',
  line numeric,
  bookmaker text not null default '',
  over_odds integer,
  under_odds integer,
  status text not null default 'available',
  notes text not null default '',
  source text not null default 'The Odds API',
  sport text not null default 'nba',
  updated_at timestamptz not null default now(),
  unique (game_date, player, market, bookmaker)
);

alter table public.slate_props add column if not exists sport text not null default 'nba';

create index if not exists idx_slate_props_date on public.slate_props (game_date desc);

-- 4. Automated sync run log
create table if not exists public.sync_runs (
  id uuid primary key default gen_random_uuid(),
  ran_at timestamptz not null default now(),
  provider text not null,
  player_games_upserted integer not null default 0,
  team_games_upserted integer not null default 0,
  slate_props_upserted integer not null default 0,
  status text not null default 'success',
  error_message text
);

-- 5. User profiles & subscription tier
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  plan text not null default 'free' check (plan in ('free', 'pro', 'sharp')),
  stripe_customer_id text,
  stripe_subscription_id text,
  subscription_status text not null default 'inactive',
  updated_at timestamptz not null default now()
);

-- Canonical players identity table (prevents cross-provider name collisions)
create table if not exists public.players (
  id uuid primary key default gen_random_uuid(),
  canonical_name text not null,
  display_name text not null,
  sport text not null default 'nba',
  team text not null default '',
  position text not null default '',
  external_ids jsonb not null default '{}'::jsonb,
  aliases text[] not null default '{}',
  updated_at timestamptz not null default now(),
  unique (canonical_name, sport)
);

-- Historical odds snapshots (opening vs current line movement)
create table if not exists public.odds_snapshots (
  id uuid primary key default gen_random_uuid(),
  game_date date not null default current_date,
  sport text not null default 'nba',
  player text not null,
  market text not null,
  bookmaker text not null,
  line numeric,
  over_odds integer,
  under_odds integer,
  captured_at timestamptz not null default now()
);
create index if not exists idx_odds_snapshots_lookup on public.odds_snapshots (game_date, player, market, captured_at desc);

-- Server-side hit-rate aggregation RPC (scales beyond 2,000-row client limit)
create or replace function public.get_player_hit_rates(
  p_season text default 'all',
  p_sport text default 'nba',
  p_limit integer default 200
)
returns table (
  player text,
  team text,
  gp bigint,
  pts_avg numeric,
  reb_avg numeric,
  ast_avg numeric,
  fg3m_avg numeric
)
language sql
stable
as $$
  select
    pg.player,
    max(pg.team) as team,
    count(*) filter (where not pg.dnp) as gp,
    round(avg(pg.pts) filter (where not pg.dnp), 1) as pts_avg,
    round(avg(pg.reb) filter (where not pg.dnp), 1) as reb_avg,
    round(avg(pg.ast) filter (where not pg.dnp), 1) as ast_avg,
    round(avg(pg.fg3m) filter (where not pg.dnp), 1) as fg3m_avg
  from public.player_games pg
  where pg.sport = p_sport
    and (p_season = 'all' or pg.season = p_season)
  group by pg.player
  order by gp desc, pts_avg desc nulls last
  limit p_limit;
$$;

-- Auto-create profile on user signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email)
  values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 6. User saved favorites / watchlists
create table if not exists public.favorites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  player text not null,
  created_at timestamptz not null default now(),
  unique (user_id, player)
);

-- Row Level Security
alter table public.player_games enable row level security;
alter table public.team_games enable row level security;
alter table public.slate_props enable row level security;
alter table public.sync_runs enable row level security;
alter table public.profiles enable row level security;
alter table public.favorites enable row level security;

-- Public read access for sports research tables
create policy "Public read player_games" on public.player_games for select using (true);
create policy "Public read team_games" on public.team_games for select using (true);
create policy "Public read slate_props" on public.slate_props for select using (true);
create policy "Public read sync_runs" on public.sync_runs for select using (true);

-- User-scoped access for profiles and favorites
create policy "Users read own profile" on public.profiles for select using (auth.uid() = id);
create policy "Users read own favorites" on public.favorites for select using (auth.uid() = user_id);
create policy "Users insert own favorites" on public.favorites for insert with check (auth.uid() = user_id);
create policy "Users delete own favorites" on public.favorites for delete using (auth.uid() = user_id);

-- 7. SaaS funnel & KPI events (analytics & buyer due-diligence metrics)
create table if not exists public.kpi_events (
  id uuid primary key default gen_random_uuid(),
  event_name text not null,
  user_id uuid references auth.users(id) on delete set null,
  session_id text,
  properties jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_kpi_events_name_created on public.kpi_events (event_name, created_at desc);
create index if not exists idx_kpi_events_created on public.kpi_events (created_at desc);

alter table public.kpi_events enable row level security;
create policy "Public insert kpi_events" on public.kpi_events for insert with check (true);
