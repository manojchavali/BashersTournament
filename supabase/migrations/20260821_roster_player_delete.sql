-- Roster "Remove" could never delete anybody.
--
-- private.guard_live_core_delete() runs BEFORE DELETE on players and raised
-- 42501 for any player attached to the active season. Every one of the 33
-- players is in the active season, so every Remove failed, and the raw
-- "Live-data protection blocked this deletion" text was surfaced in a toast.
-- Reproduced on a scratch player before changing anything.
--
-- Behind it sat a second blocker that the first one hid:
-- player_waiver_signatures, player_contacts and player_profiles reference
-- players ON DELETE RESTRICT, so the 9 players who have signed a waiver would
-- have failed even with the guard lifted.
--
-- The guard is worth keeping for admin_codes, seasons, teams and matches, and
-- for players it was simply too blunt: it protected the whole roster in order
-- to protect the records that actually matter. Narrow the players branch to
-- exactly those records, which is the schema's own declaration --- RESTRICT
-- means the row must survive, while match_events (SET NULL) and
-- lineups/status/votes (CASCADE) are dependants the schema already marks as
-- safe to clean up. Every other branch is byte-for-byte unchanged.
--
-- "Remove" and the "Active member" checkbox are different things and both are
-- kept: Remove takes a player off the roster, Active member keeps them on it
-- while marking them unavailable. That is why a waiver-signed player is
-- refused with a message naming the checkbox rather than being silently
-- deactivated --- deactivating on their behalf would have destroyed the
-- distinction and, with a load() filter, hidden them beyond recovery.

create or replace function private.guard_live_core_delete()
returns trigger
language plpgsql
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_protected boolean := false;
begin
  if current_setting('bashers.allow_protected_delete', true) = 'on' then
    return old;
  end if;

  if tg_table_name = 'admin_codes' then
    v_protected := true;
  elsif tg_table_name = 'seasons' then
    v_protected := coalesce(old.active, false);
  elsif tg_table_name = 'teams' then
    select exists(select 1 from public.seasons s where s.id = old.season_id and s.active)
      into v_protected;
  elsif tg_table_name = 'players' then
    -- Protected only when a record that must be retained points at them.
    if exists(select 1 from public.player_waiver_signatures where player_id = old.id)
       or exists(select 1 from public.player_contacts       where player_id = old.id)
       or exists(select 1 from public.player_profiles       where player_id = old.id) then
      raise exception using
        errcode = '42501',
        message = coalesce(old.name, 'That player')
               || ' has signed a waiver, so their record has to be kept. '
               || 'Uncheck "Active member" to take them off the roster instead.';
    end if;
    v_protected := false;
  elsif tg_table_name = 'matches' then
    select exists(select 1 from public.seasons s where s.id = old.season_id and s.active)
      into v_protected;
  end if;

  if v_protected then
    raise exception using
      errcode = '42501',
      message = 'Live-data protection blocked this deletion. Archive or deactivate the record instead.';
  end if;
  return old;
end;
$function$;

-- Superseded by the branch above. It was applied earlier in this same piece of
-- work as a service_role-only door through the old blanket guard; with the
-- guard itself now correct, tournament-admin's existing delete works unchanged
-- and this would only be a second, redundant way to delete a player.
drop function if exists public.delete_roster_player(uuid);
