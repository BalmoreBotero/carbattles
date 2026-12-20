-- ============================================================================
-- 004_match_settlement.sql
-- Idempotent Match Settlement, Anti-Farming (>5 actions) & Rage-Quit Tiers
-- ============================================================================

create table if not exists public.match_settlements (
  room_id text primary key,
  scenario text not null default 'ffa',
  outcome_type text not null check (outcome_type in ('defeat_win', 'rage_quit_tier', 'no_payout')),
  winner_player_id uuid references public.players(id) on delete set null,
  turns_played integer not null default 0 check (turns_played >= 0),
  settled_at timestamptz not null default now()
);

create table if not exists public.match_settlement_payouts (
  room_id text not null references public.match_settlements(room_id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  credits_awarded bigint not null default 0 check (credits_awarded >= 0),
  is_winner boolean not null default false,
  defeated_count integer not null default 0 check (defeated_count >= 0),
  reason text not null default '',
  primary key (room_id, player_id)
);

create index if not exists idx_match_settlement_payouts_player
  on public.match_settlement_payouts (player_id);

grant select on public.match_settlements to authenticated;
grant select on public.match_settlement_payouts to authenticated;
grant all privileges on public.match_settlements to service_role;
grant all privileges on public.match_settlement_payouts to service_role;

alter table public.match_settlements enable row level security;
alter table public.match_settlement_payouts enable row level security;

drop policy if exists "Settlements viewable by authenticated users" on public.match_settlements;
create policy "Settlements viewable by authenticated users"
  on public.match_settlements for select
  to authenticated
  using (true);

drop policy if exists "Settlement payouts viewable by authenticated users" on public.match_settlement_payouts;
create policy "Settlement payouts viewable by authenticated users"
  on public.match_settlement_payouts for select
  to authenticated
  using (true);

create or replace function public.settle_match_rewards(
  p_room_id text,
  p_scenario text,
  p_outcome_type text,
  p_winner_player_id uuid,
  p_turns_played integer,
  p_payouts jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  item jsonb;
  v_player_id uuid;
  v_credits bigint;
  v_is_winner boolean;
  v_defeated integer;
  v_reason text;
  v_inserted_room text;
begin
  if p_room_id is null or btrim(p_room_id) = '' then
    raise exception 'room_id is required';
  end if;

  if p_outcome_type not in ('defeat_win', 'rage_quit_tier', 'no_payout') then
    raise exception 'invalid outcome_type: %', p_outcome_type;
  end if;

  insert into public.match_settlements (
    room_id, scenario, outcome_type, winner_player_id, turns_played
  )
  values (
    p_room_id,
    coalesce(p_scenario, 'ffa'),
    p_outcome_type,
    p_winner_player_id,
    greatest(0, coalesce(p_turns_played, 0))
  )
  on conflict (room_id) do nothing
  returning room_id into v_inserted_room;

  if v_inserted_room is null then
    return jsonb_build_object('already_settled', true, 'room_id', p_room_id);
  end if;

  if p_payouts is not null and jsonb_typeof(p_payouts) = 'array' then
    for item in select * from jsonb_array_elements(p_payouts)
    loop
      v_player_id := (item->>'playerId')::uuid;
      v_credits := greatest(0, coalesce((item->>'creditsAwarded')::bigint, 0));
      v_is_winner := coalesce((item->>'isWinner')::boolean, false);
      v_defeated := greatest(0, coalesce((item->>'defeatedCount')::integer, 0));
      v_reason := coalesce(item->>'reason', '');

      if v_player_id is null then
        continue;
      end if;

      insert into public.match_settlement_payouts (
        room_id, player_id, credits_awarded, is_winner, defeated_count, reason
      )
      values (
        p_room_id, v_player_id, v_credits, v_is_winner, v_defeated, v_reason
      )
      on conflict (room_id, player_id) do nothing;

      update public.players
      set
        credits = credits + v_credits,
        wins = wins + case when v_is_winner then 1 else 0 end,
        losses = losses + case when not v_is_winner and p_outcome_type = 'defeat_win' then 1 else 0 end,
        matches_played = matches_played + 1,
        updated_at = now()
      where id = v_player_id;
    end loop;
  end if;

  return jsonb_build_object('already_settled', false, 'room_id', p_room_id);
end;
$$;

revoke all on function public.settle_match_rewards(text, text, text, uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.settle_match_rewards(text, text, text, uuid, integer, jsonb) to service_role;