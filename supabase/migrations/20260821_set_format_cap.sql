-- Tournament set format: best of 3, sets to 15, hard cap at 17.
--
-- Volleyball sets are normally win-by-two with no ceiling, which is what the
-- existing logic implements. A capped set instead ends the moment either side
-- reaches the cap, so 17-16 is a win even though the lead is only one point.
-- Without a cap column, 16-16 becomes unplayable: every further point leaves
-- the set both unfinishable (lead < 2) and unscorable (leading >= target).

begin;

alter table public.matches
  add column if not exists points_cap smallint;

comment on column public.matches.points_cap is
  'Hard ceiling for a set. Reaching it wins the set even without a two-point lead. Null means win-by-two with no ceiling.';

-- The whole event runs the same format.
update public.matches
set best_of = 3,
    points_to_win = 15,
    deciding_points = 15,
    points_cap = 17,
    win_by_two = true,
    updated_at = now();

-- Set-completion rule, shared by finish_match_set below and scorer-live's
-- setRequirement(): a set is over when a side reaches the target with a
-- two-point lead, or reaches the cap.
create or replace function public.set_is_complete(
  p_points_a integer,
  p_points_b integer,
  p_target integer,
  p_win_by_two boolean,
  p_cap integer
) returns boolean
language sql
immutable
as $$
  select case
    when p_cap is not null and greatest(p_points_a, p_points_b) >= p_cap then true
    when greatest(p_points_a, p_points_b) < p_target then false
    when not coalesce(p_win_by_two, true) then true
    else greatest(p_points_a, p_points_b) - least(p_points_a, p_points_b) >= 2
  end;
$$;

create or replace function public.finish_match_set(p_match_id uuid)
 returns matches
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  r public.matches;
  new_sets_a integer;
  new_sets_b integer;
  winning_team uuid;
  target_points integer;
  wins_needed integer;
begin
  select * into r from public.matches where id = p_match_id for update;
  if r.id is null then raise exception 'match not found'; end if;
  if r.status <> 'live' then raise exception 'only a live match can finish a set'; end if;

  wins_needed := (r.best_of / 2) + 1;
  target_points := case when r.current_set >= r.best_of then r.deciding_points else r.points_to_win end;

  if not public.set_is_complete(r.points_a, r.points_b, target_points, r.win_by_two, r.points_cap) then
    raise exception 'Set % requires at least % points%s%s (current score: %-%).',
      r.current_set,
      target_points,
      case when r.win_by_two then ' and a 2-point lead' else '' end,
      case when r.points_cap is not null then ', or ' || r.points_cap || ' to win on the cap' else '' end,
      r.points_a, r.points_b;
  end if;

  -- A tie cannot win a set; the cap guarantees one side is ahead by this point.
  if r.points_a = r.points_b then
    raise exception 'Set % cannot end level at %-%.', r.current_set, r.points_a, r.points_b;
  end if;

  insert into public.match_sets(match_id, set_no, points_a, points_b)
  values(r.id, r.current_set, r.points_a, r.points_b)
  on conflict(match_id, set_no) do update
    set points_a = excluded.points_a, points_b = excluded.points_b;

  new_sets_a := r.sets_a + case when r.points_a > r.points_b then 1 else 0 end;
  new_sets_b := r.sets_b + case when r.points_b > r.points_a then 1 else 0 end;

  if new_sets_a >= wins_needed or new_sets_b >= wins_needed then
    winning_team := case when new_sets_a > new_sets_b then r.team_a else r.team_b end;
    update public.matches set sets_a=new_sets_a, sets_b=new_sets_b, points_a=0, points_b=0,
      status='complete', winner=winning_team, lineups_locked=true, updated_at=now()
    where id=r.id returning * into r;
  else
    update public.matches set sets_a=new_sets_a, sets_b=new_sets_b, points_a=0, points_b=0,
      current_set=current_set+1, status='live', serving_side=null,
      timeouts_a=0, timeouts_b=0, updated_at=now()
    where id=r.id returning * into r;
  end if;
  return r;
end;
$function$;

commit;
