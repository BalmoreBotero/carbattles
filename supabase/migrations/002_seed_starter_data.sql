-- Seed a public 10x10 starter arena with 4 player spawn tiles and 6 obstacle tiles
insert into public.maps (
  id,
  creator_id,
  name,
  grid_width,
  grid_height,
  layout,
  is_public
)
values (
  '11111111-1111-1111-1111-111111111111',
  null,
  'Scrapyard Grid',
  10,
  10,
  '{
    "spawns": [
      { "seat": 1, "x": 1, "y": 1 },
      { "seat": 2, "x": 8, "y": 8 },
      { "seat": 3, "x": 8, "y": 1 },
      { "seat": 4, "x": 1, "y": 8 }
    ],
    "obstacles": [
      { "x": 4, "y": 4 },
      { "x": 5, "y": 4 },
      { "x": 4, "y": 5 },
      { "x": 5, "y": 5 },
      { "x": 2, "y": 6 },
      { "x": 7, "y": 3 }
    ]
  }'::jsonb,
  true
)
on conflict (id) do nothing;

-- Helper function to give any player a starter vehicle if they have none
create or replace function public.ensure_starter_vehicle(target_player_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  existing_id uuid;
  new_vehicle_id uuid;
begin
  select id into existing_id
  from public.vehicles
  where owner_id = target_player_id
  order by created_at asc
  limit 1;

  if existing_id is not null then
    return existing_id;
  end if;

  insert into public.vehicles (
    owner_id,
    name,
    chassis_code,
    max_hp,
    move_range,
    attack_power,
    armor,
    weapon_slot,
    special_slot,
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
    5,
    'autocannon',
    'nitro_ram',
    0,
    true
  )
  returning id into new_vehicle_id;

  return new_vehicle_id;
end;
$$;