-- Persist 6-zone vehicle paint entitlements and default blue starter colors
alter table if exists public.vehicles
  add column if not exists overlay_unlocked boolean not null default false,
  add column if not exists unlocked_paint_slots integer not null default 0,
  add column if not exists hood_color_1 text not null default '#3b82f6',
  add column if not exists hood_color_2 text not null default '#2563eb',
  add column if not exists hood_color_3 text not null default '#1d4ed8',
  add column if not exists roof_color_1 text not null default '#3b82f6',
  add column if not exists roof_color_2 text not null default '#2563eb',
  add column if not exists roof_color_3 text not null default '#1d4ed8';

alter table if exists public.vehicles
  drop constraint if exists vehicles_unlocked_paint_slots_range;

alter table if exists public.vehicles
  add constraint vehicles_unlocked_paint_slots_range
  check (unlocked_paint_slots >= 0 and unlocked_paint_slots <= 6);

-- Backfill existing rows so stock/free vehicles retain the blue starter pack
update public.vehicles
set
  hood_color_1 = coalesce(nullif(hood_color_1, ''), '#3b82f6'),
  hood_color_2 = coalesce(nullif(hood_color_2, ''), '#2563eb'),
  hood_color_3 = coalesce(nullif(hood_color_3, ''), '#1d4ed8'),
  roof_color_1 = coalesce(nullif(roof_color_1, ''), '#3b82f6'),
  roof_color_2 = coalesce(nullif(roof_color_2, ''), '#2563eb'),
  roof_color_3 = coalesce(nullif(roof_color_3, ''), '#1d4ed8'),
  unlocked_paint_slots = greatest(0, least(6, coalesce(unlocked_paint_slots, 0))),
  overlay_unlocked = (coalesce(unlocked_paint_slots, 0) > 0) or coalesce(overlay_unlocked, false);