-- ============================================================================
-- 003_driver_names_and_vehicles.sql
-- Unique Persistent Driver Names (24h Cooldown), Grants Fix & 1 Free Vehicle
-- ============================================================================

-- 1. Fix schema & table privileges (grant service_role DML; revoke TRUNCATE from clients)
grant usage on schema public to anon, authenticated, service_role;

revoke all on all tables in schema public from anon, authenticated;
grant select on public.players to authenticated;
grant select on public.vehicles to authenticated;
grant select on public.maps to authenticated;
grant select on public.matches to authenticated;
grant select on public.match_participants to authenticated;

grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;

-- Remove direct client write RLS policies on players/vehicles (all writes go via server/RPC)
drop policy if exists "Players can update own profile" on public.players;
drop policy if exists "Users can insert own vehicles" on public.vehicles;
drop policy if exists "Users can update own vehicles" on public.vehicles;

-- Allow future match_participants history without blocking DELETE /api/account cascades
alter table public.match_participants
  alter column vehicle_id drop not null;
alter table public.match_participants
  drop constraint if exists match_participants_vehicle_id_fkey;
alter table public.match_participants
  add constraint match_participants_vehicle_id_fkey
  foreign key (vehicle_id) references public.vehicles(id) on delete set null;

-- 2. Update public.vehicles defaults & add customization columns for board visuals + Garage Store
alter table public.vehicles
  alter column move_range set default 3,
  alter column attack_power set default 30,
  alter column armor set default 8,
  alter column weapon_slot set default 'mg',
  alter column special_slot set default 'none';

alter table public.vehicles
  add column if not exists weapon_slot_2 text default null,
  add column if not exists primary_color text not null default '#3fb950',
  add column if not exists trim_color text not null default '#1f2937',
  add column if not exists hood_graphic text not null default 'none',
  add column if not exists bonus_front_armor integer not null default 0,
  add column if not exists bonus_back_armor integer not null default 0,
  add column if not exists bonus_right_armor integer not null default 0,
  add column if not exists bonus_left_armor integer not null default 0,
  add column if not exists updated_at timestamptz not null default now();

alter table public.vehicles drop constraint if exists vehicles_bonus_armor_check;
alter table public.vehicles
  add constraint vehicles_bonus_armor_check
  check (
    bonus_front_armor >= 0
    and bonus_back_armor >= 0
    and bonus_right_armor >= 0
    and bonus_left_armor >= 0
  );

-- Align existing free starter Rust Interceptors to the baseline MG starter loadout
update public.vehicles
set
  weapon_slot = 'mg',
  special_slot = 'none',
  move_range = 3,
  attack_power = 30,
  armor = 8,
  is_selected = true,
  updated_at = now()
where purchase_cost = 0
  and chassis_code = 'interceptor';

-- 3. Update public.players (keep credits default at 1000) & add 24h cooldown timestamp
alter table public.players
  alter column credits set default 1000;

alter table public.players
  add column if not exists preferred_vehicle_id uuid references public.vehicles(id) on delete set null,
  add column if not exists driver_name_customized boolean not null default false,
  add column if not exists driver_name_changed_at timestamptz default null;

alter table public.players drop constraint if exists players_username_key;
alter table public.players drop constraint if exists players_username_check;

-- Scrub old auto-generated <email_prefix>_<5hex> defaults to privacy-safe Driver_<6hex>
update public.players
set
  username = 'Driver_' || substr(replace(id::text, '-', ''), 1, 6),
  driver_name_customized = false,
  driver_name_changed_at = null,
  updated_at = now()
where username like '%\_' || substr(replace(id::text, '-', ''), 1, 5) escape '\';

-- Trim any remaining manually set usernames to 1..16 chars and mark customized
update public.players
set
  username = coalesce(
    nullif(left(btrim(username), 16), ''),
    'Driver_' || substr(replace(id::text, '-', ''), 1, 6)
  ),
  driver_name_customized = case
    when username like 'Driver\_%' escape '\' then driver_name_customized
    else true
  end
where char_length(username) > 16
   or btrim(username) = ''
   or username <> btrim(username);

-- Resolve any case-insensitive duplicates among existing rows before creating unique index
with ranked as (
  select
    id,
    row_number() over (
      partition by lower(btrim(username))
      order by driver_name_customized desc, updated_at desc, created_at asc
    ) as rn
  from public.players
)
update public.players p
set
  username = left(btrim(p.username), 11) || '_' || substr(replace(p.id::text, '-', ''), 1, 4),
  updated_at = now()
from ranked r
where p.id = r.id
  and r.rn > 1;

alter table public.players
  add constraint players_username_check
  check (
    char_length(btrim(username)) >= 1
    and char_length(username) <= 16
  );

create unique index if not exists idx_players_username_lower_unique
  on public.players (lower(btrim(username)));

-- 4. Idempotent free starter vehicle provisioning (1 free Rust Interceptor per player)
create or replace function public.ensure_starter_vehicle(target_player_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  fallback_name text;
  pref_id uuid;
  existing_id uuid;
  new_vehicle_id uuid;
begin
  if auth.uid() is not null and auth.uid() <> target_player_id then
    raise exception 'Not authorized to provision vehicles for another player.'
      using errcode = '42501';
  end if;

  -- Transaction-scoped lock prevents duplicate starter cars on concurrent requests
  perform pg_advisory_xact_lock(hashtext(target_player_id::text));

  -- Ensure player profile row exists
  if not exists (select 1 from public.players where id = target_player_id) then
    fallback_name := 'Driver_' || substr(replace(target_player_id::text, '-', ''), 1, 6);
    if exists (select 1 from public.players where lower(btrim(username)) = lower(fallback_name)) then
      fallback_name := 'Drv_' || substr(replace(target_player_id::text, '-', ''), 1, 12);
    end if;

    insert into public.players (id, username, credits, driver_name_customized)
    values (target_player_id, fallback_name, 1000, false)
    on conflict (id) do nothing;
  end if;

  -- Return preferred_vehicle_id if already valid
  select p.preferred_vehicle_id into pref_id
  from public.players p
  join public.vehicles v on v.id = p.preferred_vehicle_id and v.owner_id = target_player_id
  where p.id = target_player_id;

  if pref_id is not null then
    return pref_id;
  end if;

  -- Otherwise link first existing owned vehicle if present
  select v.id into existing_id
  from public.vehicles v
  where v.owner_id = target_player_id
  order by v.is_selected desc, v.created_at asc
  limit 1;

  if existing_id is not null then
    update public.vehicles
    set is_selected = (id = existing_id)
    where owner_id = target_player_id;

    update public.players
    set preferred_vehicle_id = existing_id, updated_at = now()
    where id = target_player_id;

    return existing_id;
  end if;

  -- Create the player's 1 free starter vehicle
  insert into public.vehicles (
    owner_id,
    name,
    chassis_code,
    max_hp,
    move_range,
    attack_power,
    armor,
    weapon_slot,
    weapon_slot_2,
    special_slot,
    primary_color,
    trim_color,
    hood_graphic,
    bonus_front_armor,
    bonus_back_armor,
    bonus_right_armor,
    bonus_left_armor,
    purchase_cost,
    is_selected
  )
  values (
    target_player_id,
    'Rust Interceptor',
    'interceptor',
    100,
    3,
    30,
    8,
    'mg',
    null,
    'none',
    '#3fb950',
    '#1f2937',
    'none',
    0,
    0,
    0,
    0,
    0,
    true
  )
  returning id into new_vehicle_id;

  update public.players
  set preferred_vehicle_id = new_vehicle_id, updated_at = now()
  where id = target_player_id;

  return new_vehicle_id;
end;
$$;

-- 5. Atomic case-insensitive unique Driver Name verification + 24-hour rename cooldown
drop function if exists public.save_driver_name(uuid, text);

create or replace function public.save_driver_name(
  target_player_id uuid,
  desired_name text
)
returns table (
  id uuid,
  username text,
  credits bigint,
  wins integer,
  preferred_vehicle_id uuid,
  driver_name_customized boolean,
  driver_name_changed_at timestamptz,
  next_name_change_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  cleaned text;
  cur_username text;
  cur_customized boolean;
  cur_changed_at timestamptz;
  cooldown_interval constant interval := interval '24 hours';
  unlock_at timestamptz;
  remaining_secs bigint;
  rem_hours bigint;
  rem_mins bigint;
begin
  if auth.uid() is not null and auth.uid() <> target_player_id then
    raise exception 'Not authorized to update another player profile.'
      using errcode = '42501';
  end if;

  cleaned := btrim(coalesce(desired_name, ''));
  if char_length(cleaned) < 1 or char_length(cleaned) > 16 then
    raise exception 'Driver Name must be between 1 and 16 characters.'
      using errcode = '22023';
  end if;

  perform public.ensure_starter_vehicle(target_player_id);

  -- Lock the player's profile row for atomic verification
  select p.username, p.driver_name_customized, p.driver_name_changed_at
  into cur_username, cur_customized, cur_changed_at
  from public.players p
  where p.id = target_player_id
  for update;

  -- Exact match with current saved name is a no-op (allows joining matches freely during cooldown)
  if cur_customized and cur_username = cleaned then
    return query
    select
      p.id,
      p.username,
      p.credits,
      p.wins,
      p.preferred_vehicle_id,
      p.driver_name_customized,
      p.driver_name_changed_at,
      case
        when p.driver_name_changed_at is not null
        then p.driver_name_changed_at + cooldown_interval
        else null
      end as next_name_change_at
    from public.players p
    where p.id = target_player_id;
    return;
  end if;

  -- Enforce 24-hour cooldown on any subsequent name change
  if cur_customized
     and cur_changed_at is not null
     and (cur_changed_at + cooldown_interval) > now() then
    unlock_at := cur_changed_at + cooldown_interval;
    remaining_secs := greatest(60, ceil(extract(epoch from (unlock_at - now())))::bigint);
    rem_hours := remaining_secs / 3600;
    rem_mins := ceil((remaining_secs % 3600) / 60.0)::bigint;
    if rem_mins = 60 then
      rem_hours := rem_hours + 1;
      rem_mins := 0;
    end if;

    raise exception 'Driver Name can only be changed once every 24 hours. Next change available in %h %m.', rem_hours, rem_mins
      using errcode = 'P0001';
  end if;

  -- Enforce case-insensitive uniqueness across all other players
  if exists (
    select 1
    from public.players p
    where p.id <> target_player_id
      and lower(btrim(p.username)) = lower(cleaned)
  ) then
    raise exception 'That Driver Name is already taken. Please choose another.'
      using errcode = '23505';
  end if;

  update public.players p
  set
    username = cleaned,
    driver_name_customized = true,
    driver_name_changed_at = now(),
    updated_at = now()
  where p.id = target_player_id;

  return query
  select
    p.id,
    p.username,
    p.credits,
    p.wins,
    p.preferred_vehicle_id,
    p.driver_name_customized,
    p.driver_name_changed_at,
    p.driver_name_changed_at + cooldown_interval as next_name_change_at
  from public.players p
  where p.id = target_player_id;
end;
$$;

-- 6. Signup trigger: privacy-safe default callsign + 1000 credits + 1 free starter vehicle
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  fallback_name text;
begin
  fallback_name := 'Driver_' || substr(replace(new.id::text, '-', ''), 1, 6);
  if exists (select 1 from public.players where lower(btrim(username)) = lower(fallback_name)) then
    fallback_name := 'Drv_' || substr(replace(new.id::text, '-', ''), 1, 12);
  end if;

  insert into public.players (id, username, credits, driver_name_customized)
  values (new.id, fallback_name, 1000, false)
  on conflict (id) do nothing;

  perform public.ensure_starter_vehicle(new.id);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 7. Backfill starter vehicle & preferred_vehicle_id for all existing players
do $$
declare
  r record;
begin
  for r in select id from public.players loop
    perform public.ensure_starter_vehicle(r.id);
  end loop;
end;
$$;

revoke all on function public.ensure_starter_vehicle(uuid) from public, anon;
grant execute on function public.ensure_starter_vehicle(uuid) to authenticated, service_role;

revoke all on function public.save_driver_name(uuid, text) from public, anon;
grant execute on function public.save_driver_name(uuid, text) to authenticated, service_role;