-- Barnburners Draft Room: server logic. Every write goes through these functions.

-- ---------- helpers (internal) ----------
create or replace function public._rand_code() returns text language plpgsql as $$
declare chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; c text := ''; i int;
begin
  for i in 1..6 loop c := c || substr(chars, 1 + floor(random() * length(chars))::int, 1); end loop;
  return c;
end $$;

create or replace function public._me(p_token text) returns public.participants
language plpgsql stable security definer set search_path = public as $$
declare r public.participants;
begin
  select p.* into r from participants p join participant_tokens t on t.participant_id = p.id where t.token = p_token;
  if r.id is null then raise exception 'BAD_TOKEN'; end if;
  return r;
end $$;

create or replace function public._require_admin(p_token text) returns public.participants
language plpgsql stable security definer set search_path = public as $$
declare r public.participants;
begin
  r := _me(p_token);
  if not r.is_admin then raise exception 'NOT_ADMIN'; end if;
  return r;
end $$;

create or replace function public._sys(p_draft uuid, p_body text) returns void
language sql security definer set search_path = public as $$
  insert into messages(draft_id, body, kind) values (p_draft, left(p_body, 500), 'system');
$$;

-- seconds allowed for the current slot
create or replace function public._slot_seconds(d public.drafts, p_abbr text) returns int
language plpgsql stable security definer set search_path = public as $$
declare owner uuid; ad boolean;
begin
  select t.participant_id into owner from draft_teams t where t.draft_id = d.id and t.abbr = p_abbr;
  if owner is null then
    if d.cpu_mode = 'auto' then return 3; end if;
    return d.pick_seconds;
  end if;
  select autodraft into ad from participants where id = owner;
  if ad then return 3; end if;
  return d.pick_seconds;
end $$;

-- choose a player for a team: owner's queue first, then best available that fits roster needs
create or replace function public._autopick_pid(d public.drafts, p_abbr text) returns int
language plpgsql stable security definer set search_path = public as $$
declare q int[]; res int; nf int; nd int; ng int; remaining int; need_f int; need_d int; need_g int;
begin
  select qu.pids into q from draft_teams t join queues qu on qu.participant_id = t.participant_id
   where t.draft_id = d.id and t.abbr = p_abbr;
  if q is not null and array_length(q, 1) > 0 then
    select x.pid into res from unnest(q) with ordinality as x(pid, ord)
     where exists (select 1 from players pl where pl.draft_id = d.id and pl.pid = x.pid)
       and not exists (select 1 from picks pk where pk.draft_id = d.id and pk.player_pid = x.pid)
     order by x.ord limit 1;
    if res is not null then return res; end if;
  end if;

  select count(*) filter (where pl.grp = 'F'), count(*) filter (where pl.grp = 'D'), count(*) filter (where pl.grp = 'G')
    into nf, nd, ng
    from picks pk join players pl on pl.draft_id = pk.draft_id and pl.pid = pk.player_pid
   where pk.draft_id = d.id and pk.team_abbr = p_abbr;
  select count(*) into remaining from picks where draft_id = d.id and team_abbr = p_abbr and player_pid is null;
  need_f := greatest(0, 14 - nf); need_d := greatest(0, 7 - nd); need_g := greatest(0, 2 - ng);

  if remaining <= need_f + need_d + need_g then
    select pl.pid into res from players pl
     where pl.draft_id = d.id
       and not exists (select 1 from picks pk where pk.draft_id = d.id and pk.player_pid = pl.pid)
       and ((pl.grp = 'F' and need_f > 0) or (pl.grp = 'D' and need_d > 0) or (pl.grp = 'G' and need_g > 0))
     order by pl.ovr desc, pl.age asc, pl.pid limit 1;
    if res is not null then return res; end if;
  end if;

  select pl.pid into res from players pl
   where pl.draft_id = d.id
     and not exists (select 1 from picks pk where pk.draft_id = d.id and pk.player_pid = pl.pid)
     and ((pl.grp = 'F' and nf < 16) or (pl.grp = 'D' and nd < 9) or (pl.grp = 'G' and ng < 3))
   order by pl.ovr desc, pl.age asc, pl.pid limit 1;
  if res is null then
    select pl.pid into res from players pl
     where pl.draft_id = d.id
       and not exists (select 1 from picks pk where pk.draft_id = d.id and pk.player_pid = pl.pid)
     order by pl.ovr desc, pl.pid limit 1;
  end if;
  return res;
end $$;

-- move the clock to the next open slot, or finish
create or replace function public._advance(p_draft uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d drafts; nxt int; abbr text; left_players int;
begin
  select * into d from drafts where id = p_draft;
  select min(overall) into nxt from picks where draft_id = p_draft and player_pid is null;
  select count(*) into left_players from players pl where pl.draft_id = p_draft
     and not exists (select 1 from picks pk where pk.draft_id = p_draft and pk.player_pid = pl.pid);
  if nxt is null or left_players = 0 then
    update drafts set status = 'complete', current_pick = coalesce(nxt, current_pick), pick_deadline = null,
           completed_at = now(), updated_at = now() where id = p_draft;
    perform _sys(p_draft, 'The draft is complete.');
    return;
  end if;
  select team_abbr into abbr from picks where draft_id = p_draft and overall = nxt;
  update drafts set current_pick = nxt,
         pick_deadline = case when status = 'live' then now() + make_interval(secs => _slot_seconds(d, abbr)) else null end,
         paused_remaining_ms = case when status = 'paused' then _slot_seconds(d, abbr) * 1000 else null end,
         updated_at = now()
   where id = p_draft;
end $$;

create or replace function public._do_pick(p_draft uuid, p_pid int, p_by uuid, p_auto boolean) returns void
language plpgsql security definer set search_path = public as $$
declare d drafts; slot picks;
begin
  select * into d from drafts where id = p_draft;
  if d.status not in ('live','paused') then raise exception 'NOT_LIVE'; end if;
  if not exists (select 1 from players where draft_id = p_draft and pid = p_pid) then raise exception 'NO_PLAYER'; end if;
  if exists (select 1 from picks where draft_id = p_draft and player_pid = p_pid) then raise exception 'ALREADY_TAKEN'; end if;
  update picks set player_pid = p_pid, picked_by = p_by, auto = p_auto, made_at = now()
   where draft_id = p_draft and overall = d.current_pick and player_pid is null
   returning * into slot;
  if slot.overall is null then raise exception 'SLOT_FILLED'; end if;
  -- drop drafted player from every queue in the room
  update queues set pids = array_remove(pids, p_pid) where draft_id = p_draft and p_pid = any(pids);
  perform _advance(p_draft);
end $$;

create or replace function public._start(p_draft uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d drafts; teams text[]; n int; r int; i int; ov int := 0; ordr text[];
begin
  select * into d from drafts where id = p_draft for update;
  if d.status <> 'lobby' then return; end if;
  select array_agg(abbr order by order_pos) into teams from draft_teams where draft_id = p_draft;
  n := array_length(teams, 1);
  if n is null or n < 2 then raise exception 'NEED_TEAMS'; end if;
  delete from picks where draft_id = p_draft;
  for r in 1..d.rounds loop
    for i in 1..n loop
      ov := ov + 1;
      insert into picks(draft_id, overall, round, pick_in_round, team_abbr)
      values (p_draft, ov, r, i,
        case when d.order_type = 'snake' and r % 2 = 0 then teams[n - i + 1] else teams[i] end);
    end loop;
  end loop;
  update drafts set status = 'live', started_at = now(), current_pick = 0, updated_at = now() where id = p_draft;
  perform _sys(p_draft, 'The draft is under way. Good luck!');
  perform _advance(p_draft);
end $$;

-- ---------- public RPCs ----------
create or replace function public.server_time() returns timestamptz language sql stable as $$ select now() $$;

create or replace function public.create_draft(
  p_id uuid, p_name text, p_settings jsonb, p_teams jsonb, p_players jsonb,
  p_admin_name text, p_admin_team text, p_asset_base text
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_code text; v_pid uuid; v_token text; tries int := 0; nplayers int; nteams int;
begin
  nplayers := jsonb_array_length(p_players); nteams := jsonb_array_length(p_teams);
  if nteams < 2 or nteams > 40 then raise exception 'TEAM_COUNT'; end if;
  if nplayers < 1 or nplayers > 3000 then raise exception 'PLAYER_COUNT'; end if;
  if char_length(coalesce(trim(p_name), '')) = 0 then raise exception 'NAME_REQUIRED'; end if;
  loop
    v_code := _rand_code();
    exit when not exists (select 1 from drafts where code = v_code);
    tries := tries + 1; if tries > 20 then raise exception 'CODE_FAIL'; end if;
  end loop;

  insert into drafts(id, code, name, scheduled_at, pick_seconds, rounds, order_type, cpu_mode, roster_name, asset_base, player_count)
  values (p_id, v_code, left(trim(p_name), 60),
          nullif(p_settings->>'scheduled_at', '')::timestamptz,
          coalesce((p_settings->>'pick_seconds')::int, 90),
          coalesce((p_settings->>'rounds')::int, 13),
          coalesce(p_settings->>'order_type', 'snake'),
          coalesce(p_settings->>'cpu_mode', 'auto'),
          left(p_settings->>'roster_name', 80), p_asset_base, nplayers);

  insert into draft_teams(draft_id, abbr, city, nick, conference, division, primary_color, secondary_color, tertiary_color, logo, order_pos)
  select p_id, t->>'abbr', t->>'city', t->>'nick', t->>'conference', t->>'division',
         t->>'primary', t->>'secondary', t->>'tertiary', t->>'logo', (t->>'order_pos')::int
    from jsonb_array_elements(p_teams) t;

  insert into players(draft_id, pid, first, last, pos, age, ovr, orig_abbr, data)
  select p_id, (x->>'pid')::int, x->>'first', x->>'last', x->>'pos', nullif(x->>'age','')::int,
         coalesce((x->>'ovr')::int, 50), x->>'orig_abbr', coalesce(x->'data', '{}'::jsonb)
    from jsonb_array_elements(p_players) x;

  insert into participants(draft_id, name, is_admin) values (p_id, left(trim(p_admin_name), 40), true) returning id into v_pid;
  v_token := encode(gen_random_bytes(24), 'hex');
  insert into participant_tokens values (v_pid, v_token);
  insert into queues(participant_id, draft_id) values (v_pid, p_id);
  if p_admin_team is not null and p_admin_team <> '' then
    update draft_teams set participant_id = v_pid where draft_id = p_id and abbr = p_admin_team;
  end if;
  perform _sys(p_id, 'Draft room created by ' || left(trim(p_admin_name), 40) || '.');
  return jsonb_build_object('code', v_code, 'participant_id', v_pid, 'token', v_token, 'draft_id', p_id);
end $$;

create or replace function public.join_draft(p_code text, p_name text, p_team text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d drafts; v_pid uuid; v_token text; ok text;
begin
  select * into d from drafts where code = upper(trim(p_code));
  if d.id is null then raise exception 'NO_DRAFT'; end if;
  if char_length(coalesce(trim(p_name), '')) = 0 then raise exception 'NAME_REQUIRED'; end if;
  if (select count(*) from participants where draft_id = d.id) >= 80 then raise exception 'ROOM_FULL'; end if;
  insert into participants(draft_id, name) values (d.id, left(trim(p_name), 40)) returning id into v_pid;
  if p_team is not null and p_team <> '' then
    update draft_teams set participant_id = v_pid
     where draft_id = d.id and abbr = p_team and participant_id is null returning abbr into ok;
    if ok is null then raise exception 'TEAM_TAKEN'; end if;
  end if;
  v_token := encode(gen_random_bytes(24), 'hex');
  insert into participant_tokens values (v_pid, v_token);
  insert into queues(participant_id, draft_id) values (v_pid, d.id);
  perform _sys(d.id, left(trim(p_name), 40) || ' joined' || coalesce(' as ' || nullif(p_team, ''), ' as a spectator') || '.');
  return jsonb_build_object('draft_id', d.id, 'participant_id', v_pid, 'token', v_token, 'code', d.code);
end $$;

create or replace function public.whoami(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me participants;
begin
  me := _me(p_token);
  update participants set last_seen = now() where id = me.id;
  return jsonb_build_object('participant_id', me.id, 'draft_id', me.draft_id, 'name', me.name, 'is_admin', me.is_admin,
    'autodraft', me.autodraft, 'queue', (select pids from queues where participant_id = me.id), 'now', now());
end $$;

create or replace function public.heartbeat(p_token text) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare me participants;
begin
  me := _me(p_token);
  update participants set last_seen = now() where id = me.id and last_seen < now() - interval '20 seconds';
  return now();
end $$;

create or replace function public.claim_team(p_token text, p_team text) returns void
language plpgsql security definer set search_path = public as $$
declare me participants; ok text;
begin
  me := _me(p_token);
  if exists (select 1 from draft_teams where draft_id = me.draft_id and participant_id = me.id) and not me.is_admin then
    raise exception 'ALREADY_HAVE_TEAM';
  end if;
  update draft_teams set participant_id = me.id
   where draft_id = me.draft_id and abbr = p_team and participant_id is null returning abbr into ok;
  if ok is null then raise exception 'TEAM_TAKEN'; end if;
  perform _sys(me.draft_id, me.name || ' took ' || p_team || '.');
end $$;

create or replace function public.set_queue(p_token text, p_pids int[]) returns void
language plpgsql security definer set search_path = public as $$
declare me participants;
begin
  me := _me(p_token);
  if array_length(p_pids, 1) > 400 then raise exception 'QUEUE_TOO_LONG'; end if;
  insert into queues(participant_id, draft_id, pids) values (me.id, me.draft_id, coalesce(p_pids, '{}'))
  on conflict (participant_id) do update set pids = excluded.pids;
end $$;

create or replace function public.set_autodraft(p_token text, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me participants; d drafts; cur text;
begin
  me := _me(p_token);
  update participants set autodraft = p_on where id = me.id;
  -- if I'm on the clock and switching to auto, shorten my clock
  select * into d from drafts where id = me.draft_id for update;
  if d.status = 'live' and p_on then
    select team_abbr into cur from picks where draft_id = d.id and overall = d.current_pick;
    if exists (select 1 from draft_teams where draft_id = d.id and abbr = cur and participant_id = me.id) then
      update drafts set pick_deadline = least(pick_deadline, now() + interval '3 seconds') where id = d.id;
    end if;
  end if;
end $$;

create or replace function public.make_pick(p_token text, p_pid int) returns void
language plpgsql security definer set search_path = public as $$
declare me participants; d drafts; cur text; owner uuid;
begin
  me := _me(p_token);
  select * into d from drafts where id = me.draft_id for update;
  if d.status <> 'live' and not (d.status = 'paused' and me.is_admin) then raise exception 'NOT_LIVE'; end if;
  select team_abbr into cur from picks where draft_id = d.id and overall = d.current_pick;
  select participant_id into owner from draft_teams where draft_id = d.id and abbr = cur;
  if owner is distinct from me.id and not me.is_admin then raise exception 'NOT_YOUR_PICK'; end if;
  perform _do_pick(d.id, p_pid, me.id, false);
end $$;

create or replace function public.send_message(p_token text, p_body text) returns void
language plpgsql security definer set search_path = public as $$
declare me participants;
begin
  me := _me(p_token);
  if char_length(trim(coalesce(p_body, ''))) = 0 then return; end if;
  if (select count(*) from messages where participant_id = me.id and created_at > now() - interval '10 seconds') >= 6 then
    raise exception 'SLOW_DOWN';
  end if;
  insert into messages(draft_id, participant_id, name, body) values (me.draft_id, me.id, me.name, left(trim(p_body), 500));
end $$;

-- anyone in the room (or cron) can nudge the clock; the server decides what's due
create or replace function public.tick(p_draft uuid) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare d drafts; cur text; pid int;
begin
  select * into d from drafts where id = p_draft for update skip locked;
  if d.id is null then return now(); end if;
  if d.status = 'lobby' and d.scheduled_at is not null and d.scheduled_at <= now() then
    perform _start(p_draft);
    return now();
  end if;
  if d.status = 'live' and d.pick_deadline is not null and d.pick_deadline <= now() then
    select team_abbr into cur from picks where draft_id = d.id and overall = d.current_pick;
    pid := _autopick_pid(d, cur);
    if pid is null then perform _advance(d.id); else perform _do_pick(d.id, pid, null, true); end if;
  end if;
  return now();
end $$;

create or replace function public._cron_tick() returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select id from drafts
            where (status = 'live' and pick_deadline <= now())
               or (status = 'lobby' and scheduled_at <= now()) loop
    perform tick(r.id);
  end loop;
end $$;

-- ---------- admin RPCs ----------
create or replace function public.admin_start(p_token text) returns void
language plpgsql security definer set search_path = public as $$
declare me participants;
begin
  me := _require_admin(p_token);
  perform _start(me.draft_id);
end $$;

create or replace function public.admin_pause(p_token text) returns void
language plpgsql security definer set search_path = public as $$
declare me participants; d drafts;
begin
  me := _require_admin(p_token);
  select * into d from drafts where id = me.draft_id for update;
  if d.status <> 'live' then return; end if;
  update drafts set status = 'paused',
    paused_remaining_ms = greatest(1000, (extract(epoch from (pick_deadline - now())) * 1000)::int),
    pick_deadline = null, updated_at = now() where id = d.id;
  perform _sys(d.id, 'The draft is paused.');
end $$;

create or replace function public.admin_resume(p_token text) returns void
language plpgsql security definer set search_path = public as $$
declare me participants; d drafts;
begin
  me := _require_admin(p_token);
  select * into d from drafts where id = me.draft_id for update;
  if d.status <> 'paused' then return; end if;
  update drafts set status = 'live',
    pick_deadline = now() + make_interval(secs => coalesce(paused_remaining_ms, pick_seconds * 1000) / 1000.0),
    paused_remaining_ms = null, updated_at = now() where id = d.id;
  perform _sys(d.id, 'The draft has resumed.');
end $$;

create or replace function public.admin_undo(p_token text) returns void
language plpgsql security definer set search_path = public as $$
declare me participants; d drafts; last_ov int; abbr text; was text;
begin
  me := _require_admin(p_token);
  select * into d from drafts where id = me.draft_id for update;
  if d.status = 'lobby' then return; end if;
  select max(overall) into last_ov from picks where draft_id = d.id and player_pid is not null;
  if last_ov is null then return; end if;
  select pl.first || ' ' || pl.last, pk.team_abbr into was, abbr
    from picks pk join players pl on pl.draft_id = pk.draft_id and pl.pid = pk.player_pid
   where pk.draft_id = d.id and pk.overall = last_ov;
  update picks set player_pid = null, picked_by = null, auto = false, made_at = null where draft_id = d.id and overall = last_ov;
  update drafts set status = case when status = 'complete' then 'paused' else status end, completed_at = null,
         current_pick = last_ov,
         pick_deadline = case when status = 'live' then now() + make_interval(secs => pick_seconds) else null end,
         paused_remaining_ms = case when status <> 'live' then pick_seconds * 1000 else null end,
         updated_at = now()
   where id = d.id;
  perform _sys(d.id, 'Commissioner undid pick #' || last_ov || ' (' || abbr || ': ' || was || ').');
end $$;

create or replace function public.admin_autopick_now(p_token text) returns void
language plpgsql security definer set search_path = public as $$
declare me participants; d drafts; cur text; pid int;
begin
  me := _require_admin(p_token);
  select * into d from drafts where id = me.draft_id for update;
  if d.status not in ('live','paused') then return; end if;
  select team_abbr into cur from picks where draft_id = d.id and overall = d.current_pick;
  pid := _autopick_pid(d, cur);
  if pid is not null then perform _do_pick(d.id, pid, me.id, true); end if;
end $$;

create or replace function public.admin_assign_team(p_token text, p_team text, p_participant uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me participants; who text;
begin
  me := _require_admin(p_token);
  if p_participant is not null and not exists (select 1 from participants where id = p_participant and draft_id = me.draft_id) then
    raise exception 'NO_PARTICIPANT';
  end if;
  update draft_teams set participant_id = p_participant where draft_id = me.draft_id and abbr = p_team;
  select name into who from participants where id = p_participant;
  perform _sys(me.draft_id, p_team || ' is now ' || coalesce('run by ' || who, 'open (CPU)') || '.');
end $$;

create or replace function public.admin_set_order(p_token text, p_abbrs text[]) returns void
language plpgsql security definer set search_path = public as $$
declare me participants; i int;
begin
  me := _require_admin(p_token);
  if (select status from drafts where id = me.draft_id) <> 'lobby' then raise exception 'ALREADY_STARTED'; end if;
  for i in 1..array_length(p_abbrs, 1) loop
    update draft_teams set order_pos = i where draft_id = me.draft_id and abbr = p_abbrs[i];
  end loop;
end $$;

create or replace function public.admin_update_settings(p_token text, p_settings jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare me participants; d drafts;
begin
  me := _require_admin(p_token);
  select * into d from drafts where id = me.draft_id for update;
  update drafts set
    name = coalesce(left(nullif(trim(p_settings->>'name'), ''), 60), name),
    pick_seconds = coalesce((p_settings->>'pick_seconds')::int, pick_seconds),
    cpu_mode = coalesce(p_settings->>'cpu_mode', cpu_mode),
    rounds = case when d.status = 'lobby' then coalesce((p_settings->>'rounds')::int, rounds) else rounds end,
    order_type = case when d.status = 'lobby' then coalesce(p_settings->>'order_type', order_type) else order_type end,
    scheduled_at = case when d.status = 'lobby' and p_settings ? 'scheduled_at'
                        then nullif(p_settings->>'scheduled_at', '')::timestamptz else scheduled_at end,
    updated_at = now()
  where id = d.id;
end $$;

create or replace function public.admin_set_pick_team(p_token text, p_overall int, p_team text) returns void
language plpgsql security definer set search_path = public as $$
declare me participants; d drafts; old text;
begin
  me := _require_admin(p_token);
  select * into d from drafts where id = me.draft_id for update;
  if not exists (select 1 from draft_teams where draft_id = d.id and abbr = p_team) then raise exception 'NO_TEAM'; end if;
  select team_abbr into old from picks where draft_id = d.id and overall = p_overall and player_pid is null;
  if old is null then raise exception 'PICK_USED'; end if;
  update picks set team_abbr = p_team where draft_id = d.id and overall = p_overall;
  if p_overall = d.current_pick and d.status = 'live' then
    update drafts set pick_deadline = now() + make_interval(secs => _slot_seconds(d, p_team)) where id = d.id;
  end if;
  perform _sys(d.id, 'Pick #' || p_overall || ' moved from ' || old || ' to ' || p_team || '.');
end $$;

create or replace function public.admin_kick(p_token text, p_participant uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me participants; who text;
begin
  me := _require_admin(p_token);
  if p_participant = me.id then raise exception 'CANT_KICK_SELF'; end if;
  select name into who from participants where id = p_participant and draft_id = me.draft_id;
  delete from participants where id = p_participant and draft_id = me.draft_id;
  if who is not null then perform _sys(me.draft_id, who || ' was removed from the room.'); end if;
end $$;

create or replace function public.admin_set_admin(p_token text, p_participant uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me participants;
begin
  me := _require_admin(p_token);
  if p_participant = me.id then raise exception 'CANT_CHANGE_SELF'; end if;
  update participants set is_admin = p_on where id = p_participant and draft_id = me.draft_id;
end $$;

create or replace function public.admin_reset(p_token text) returns void
language plpgsql security definer set search_path = public as $$
declare me participants;
begin
  me := _require_admin(p_token);
  delete from picks where draft_id = me.draft_id;
  update drafts set status = 'lobby', current_pick = 0, pick_deadline = null, paused_remaining_ms = null,
         started_at = null, completed_at = null, updated_at = now() where id = me.draft_id;
  perform _sys(me.draft_id, 'The commissioner reset the draft to the lobby.');
end $$;

-- ---------- permissions ----------
revoke all on function public._rand_code(), public._me(text), public._require_admin(text), public._sys(uuid, text),
  public._slot_seconds(public.drafts, text), public._autopick_pid(public.drafts, text), public._advance(uuid),
  public._do_pick(uuid, int, uuid, boolean), public._start(uuid), public._cron_tick() from public, anon, authenticated;

grant execute on function public.server_time(), public.create_draft(uuid, text, jsonb, jsonb, jsonb, text, text, text),
  public.join_draft(text, text, text), public.whoami(text), public.heartbeat(text), public.claim_team(text, text),
  public.set_queue(text, int[]), public.set_autodraft(text, boolean), public.make_pick(text, int),
  public.send_message(text, text), public.tick(uuid),
  public.admin_start(text), public.admin_pause(text), public.admin_resume(text), public.admin_undo(text),
  public.admin_autopick_now(text), public.admin_assign_team(text, text, uuid), public.admin_set_order(text, text[]),
  public.admin_update_settings(text, jsonb), public.admin_set_pick_team(text, int, text), public.admin_kick(text, uuid),
  public.admin_set_admin(text, uuid, boolean), public.admin_reset(text)
  to anon, authenticated;

-- backstop clock: fires pending auto-picks and scheduled starts even if nobody is watching
create extension if not exists pg_cron;
select cron.schedule('bbdraft-tick', '5 seconds', $$select public._cron_tick()$$);
