-- supabase/migrations/006_vehicle_paint_slots_verify.sql
-- Read-only audit for 006_vehicle_paint_slots.sql (columns, 0..6 constraint, backfill, grants)

select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name = 'vehicles'
  and column_name in (
    'overlay_unlocked',
    'unlocked_paint_slots',
    'hood_color_1',
    'hood_color_2',
    'hood_color_3',
    'roof_color_1',
    'roof_color_2',
    'roof_color_3'
  )
order by column_name;

select conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid = 'public.vehicles'::regclass
  and conname = 'vehicles_unlocked_paint_slots_range';

select
  count(*) as total_vehicles,
  count(*) filter (where unlocked_paint_slots between 0 and 6) as valid_slot_rows,
  count(*) filter (where hood_color_1 = '#3b82f6' and roof_color_1 = '#3b82f6') as blue_starter_rows
from public.vehicles;

select grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name = 'vehicles'
  and grantee in ('authenticated', 'service_role')
order by grantee, privilege_type;