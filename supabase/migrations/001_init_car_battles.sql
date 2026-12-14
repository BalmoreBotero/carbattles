-- Enable UUID generation if not already active
create extension if not exists "pgcrypto";

-- 1. PLAYERS (1:1 with Supabase Auth users)
create table if not exists public.players (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (char_length(username) between 3 and 20),
  credits bigint not null default 1000 check (credits >= 0),
  elo_rating integer not null default 1000,
  wins integer not null default 0 check (wins >= 0),
  losses integer not null default 0 check (losses >= 0),
  matches_played integer not null default 0 check (matches_played >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Automatically provision a player row on signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  base_name text;
begin
  base_name := coalesce(
    nullif(regexp_replace(split_part(new.email, '@', 1), '[^a-zA-Z0-9_]', '', 'g'), ''),
    'driver'
  );
  insert into public.players (id, username)
  values (
    new.id,
    left(base_name, 14) || '_' || substr(replace(new.id::text, '-', ''), 1, 5)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 2. CUSTOM & STARTER MAPS
create table if not exists public.maps (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid references public.players(id) on delete set null,
  name text not null check (char_length(name) between 2 and 50),
  grid_width integer not null default 16 check (grid_width between 8 and 40),
  grid_height integer not null default 16 check (grid_height between 8 and 40),
  layout jsonb not null default '{}'::jsonb,
  is_public boolean not null default true,
  created_at timestamptz not null default now()
);

-- 3. VEHICLES (Persistent player garage & loadouts)
create table if not exists public.vehicles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.players(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 30),
  chassis_code text not null,
  max_hp integer not null default 100 check (max_hp > 0),
  move_range integer not null default 4 check (move_range > 0),
  attack_power integer not null default 25 check (attack_power >= 0),
  armor integer not null default 5 check (armor >= 0),
  weapon_slot text not null default 'autocannon',
  special_slot text not null default 'nitro_ram',
  purchase_cost bigint not null default 0 check (purchase_cost >= 0),
  is_selected boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_vehicles_owner_id on public.vehicles(owner_id);

-- 4. MATCHES (2 to 4 human PvP players)
create table if not exists public.matches (
  id uuid primary key default gen_random_uuid(),
  room_code text unique,
  map_id uuid references public.maps(id) on delete set null,
  status text not null default 'waiting' check (status in ('waiting', 'in_progress', 'completed', 'cancelled')),
  max_players smallint not null default 4 check (max_players between 2 and 4),
  entry_fee bigint not null default 0 check (entry_fee >= 0),
  reward_pool bigint not null default 0 check (reward_pool >= 0),
  turn_number integer not null default 1 check (turn_number >= 1),
  active_player_id uuid references public.players(id) on delete set null,
  winner_player_id uuid references public.players(id) on delete set null,
  started_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now()
);

-- 5. MATCH PARTICIPANTS (Seats 1..4 for human players)
create table if not exists public.match_participants (
  match_id uuid not null references public.matches(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  vehicle_id uuid not null references public.vehicles(id) on delete restrict,
  seat_order smallint not null check (seat_order between 1 and 4),
  current_hp integer not null check (current_hp >= 0),
  pos_x integer not null default 0,
  pos_y integer not null default 0,
  is_eliminated boolean not null default false,
  credits_delta bigint not null default 0,
  elo_delta integer not null default 0,
  joined_at timestamptz not null default now(),
  primary key (match_id, player_id),
  unique (match_id, seat_order)
);

create index if not exists idx_match_participants_player on public.match_participants(player_id);

-- ROW LEVEL SECURITY (RLS)
alter table public.players enable row level security;
alter table public.maps enable row level security;
alter table public.vehicles enable row level security;
alter table public.matches enable row level security;
alter table public.match_participants enable row level security;

create policy "Players are viewable by authenticated users"
  on public.players for select
  to authenticated
  using (true);

create policy "Players can update own profile"
  on public.players for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

create policy "Public or owned maps are viewable"
  on public.maps for select
  to authenticated
  using (is_public = true or creator_id = auth.uid());

create policy "Users can create own maps"
  on public.maps for insert
  to authenticated
  with check (creator_id = auth.uid());

create policy "Users can update own maps"
  on public.maps for update
  to authenticated
  using (creator_id = auth.uid())
  with check (creator_id = auth.uid());

create policy "Users can view own vehicles"
  on public.vehicles for select
  to authenticated
  using (owner_id = auth.uid());

create policy "Users can insert own vehicles"
  on public.vehicles for insert
  to authenticated
  with check (owner_id = auth.uid());

create policy "Users can update own vehicles"
  on public.vehicles for update
  to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

create policy "Matches are viewable by authenticated users"
  on public.matches for select
  to authenticated
  using (true);

create policy "Match participants are viewable by authenticated users"
  on public.match_participants for select
  to authenticated
  using (true);