-- Admin "super access": let an admin delete teams, matches, seasons and access
-- codes, not just players.
--
-- private.guard_live_core_delete() blanket-blocked every core row belonging to
-- the active season, so all the Remove buttons in the admin console failed the
-- same way the roster one did. The edge functions already gate these actions on
-- role='admin' and already carry the sensible application checks (deleteTeam
-- refuses a team used in a match; deleteSeason refuses the active season or one
-- with a live match), so the database layer was refusing operations the app had
-- already authorised.
--
-- Hand the decision back to the schema and the app, and keep only the
-- interlocks that prevent an irreversible mid-event mistake. These are not
-- limits on admin power in normal use; each one blocks a single action that
-- cannot be undone during a tournament:
--
--   seasons     the ACTIVE season cascades to every team and player in it.
--               Deleting it mid-event destroys the tournament. Activate another
--               season first --- which is exactly what the app already says.
--   matches     a LIVE match cascades to its events, sets and audit log, so
--               deleting one mid-game throws away the running score. Set it
--               back to scheduled first.
--   admin_codes the last active admin login. Deleting it locks everybody out of
--               the console permanently, with no way back in through the UI.
--
-- Everything else is allowed, and the schema's own ON DELETE RESTRICT rules
-- still protect signed waivers, contacts and player cards, so an admin cannot
-- destroy signed evidence by deleting a team or season either.
--
-- To put the blanket protection back for the day of the event:
--   update the seasons/teams/matches branches below to `v_protected := true`,
-- or re-run the 20260821_roster_player_delete.sql version of this function,
-- which keeps only the roster fix.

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
    if coalesce(old.role, '') = 'admin' and coalesce(old.active, false)
       and (select count(*) from public.admin_codes
            where role = 'admin' and active) <= 1 then
      raise exception using
        errcode = '42501',
        message = 'This is the only admin login left. Add another admin before removing '
               || coalesce(old.display_name, 'this one') || '.';
    end if;
    v_protected := false;

  elsif tg_table_name = 'seasons' then
    if coalesce(old.active, false) then
      raise exception using
        errcode = '42501',
        message = coalesce(old.name, 'This season')
               || ' is the active season, and removing it would take every team and '
               || 'player in it. Make another season active first.';
    end if;
    v_protected := false;

  elsif tg_table_name = 'teams' then
    v_protected := false;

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
    if coalesce(old.status, '') = 'live' then
      raise exception using
        errcode = '42501',
        message = 'Match ' || coalesce(old.match_no::text, '')
               || ' is LIVE and deleting it would throw away the running score. '
               || 'Set it back to scheduled first.';
    end if;
    v_protected := false;
  end if;

  if v_protected then
    raise exception using
      errcode = '42501',
      message = 'Live-data protection blocked this deletion. Archive or deactivate the record instead.';
  end if;
  return old;
end;
$function$;
