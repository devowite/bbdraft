-- Pick reveal for the first 10 picks, and a smarter auto-pick
alter table public.drafts add column if not exists reveal_picks boolean not null default true;

-- Auto-pick: owner's shortlist first; otherwise score every available player.
-- Score = percentile within his position group (F/D/G) across the whole pool
--       + roster-need bonus / over-target penalty (targets scale with this club's number of picks)
--       + urgency when the remaining picks are needed to reach targets
--       + small C/W and LD/RD balance bonus, small youth bonus, a little randomness.
create or replace function public._autopick_pid(d public.drafts, p_abbr text) returns int
language plpgsql volatile security definer set search_path = public as $$
declare
  q int[]; res int;
  nf int; nd int; ng int; nc int; nw int; nl int; nr int;
  remaining int; total int; pool_f int; pool_d int; pool_g int; pool_n int;
  tf int; td int; tg int; rest int;
  need_f int; need_d int; need_g int; urgent boolean; g_bonus numeric := 0;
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

  select count(*) filter (where pl.grp = 'F'), count(*) filter (where pl.grp = 'D'), count(*) filter (where pl.grp = 'G'),
         count(*) filter (where pl.pos = 'C'), count(*) filter (where pl.pos in ('LW','RW')),
         count(*) filter (where pl.pos = 'LD'), count(*) filter (where pl.pos = 'RD')
    into nf, nd, ng, nc, nw, nl, nr
    from picks pk join players pl on pl.draft_id = pk.draft_id and pl.pid = pk.player_pid
   where pk.draft_id = d.id and pk.team_abbr = p_abbr;
  select count(*) into remaining from picks where draft_id = d.id and team_abbr = p_abbr and player_pid is null;
  total := nf + nd + ng + remaining;

  select count(*) filter (where grp = 'F'), count(*) filter (where grp = 'D'), count(*) filter (where grp = 'G'), count(*)
    into pool_f, pool_d, pool_g, pool_n from players where draft_id = d.id;

  -- targets: goalies by pool share (min 1, 2 once a club gets 20+ picks, max 3); skaters split by pool share
  tg := greatest(1, least(3, round(total * pool_g::numeric / greatest(pool_n, 1))::int));
  if total >= 20 then tg := greatest(tg, 2); end if;
  rest := greatest(0, total - tg);
  td := round(rest * pool_d::numeric / greatest(pool_f + pool_d, 1))::int;
  tf := rest - td;
  need_f := greatest(0, tf - nf); need_d := greatest(0, td - nd); need_g := greatest(0, tg - ng);
  urgent := remaining <= need_f + need_d + need_g;

  -- starting goalie nudge: a club still without a goalie after ~30% of its picks leans toward one
  if ng = 0 and remaining <= total * 0.7 then g_bonus := 6; end if;

  with pool as (
    select pl.pid, pl.grp, pl.pos, pl.age, pl.ovr,
           case when count(*) over (partition by pl.grp) > 1
                then percent_rank() over (partition by pl.grp order by pl.ovr) * 100 else 50 end as pct
      from players pl where pl.draft_id = d.id
  )
  select p.pid into res from pool p
   where not exists (select 1 from picks pk where pk.draft_id = d.id and pk.player_pid = p.pid)
   order by
     p.pct
     + case p.grp
         when 'F' then case when need_f > 0 then 6 else -18 - 10 * (nf - tf) end
         when 'D' then case when need_d > 0 then 6 else -18 - 10 * (nd - td) end
         else          case when need_g > 0 then 6 else -18 - 10 * (ng - tg) end
       end
     + case when p.grp = 'G' then g_bonus else 0 end
     + case when urgent and ((p.grp = 'F' and need_f > 0) or (p.grp = 'D' and need_d > 0) or (p.grp = 'G' and need_g > 0)) then 60 else 0 end
     + case
         when p.pos = 'C' and nc < ceil(tf / 3.0) then 6
         when p.pos in ('LW','RW') and nw < tf - ceil(tf / 3.0) then 2
         when p.pos = 'LD' and nl < ceil(td / 2.0) then 2
         when p.pos = 'RD' and nr < ceil(td / 2.0) then 2
         else 0 end
     + case when p.age <= 23 then 1.5 when p.age >= 34 then -2 else 0 end
     + random() * 3
     desc
   limit 1;
  return res;
end $$;

-- clock: add reveal time after one of the first 10 picks
create or replace function public._advance(p_draft uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d drafts; nxt int; abbr text; left_players int; extra int := 0;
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
  if d.reveal_picks and exists (select 1 from picks where draft_id = p_draft and overall <= 10 and overall < nxt
                                  and made_at > now() - interval '2 seconds') then
    extra := 7;
  end if;
  select team_abbr into abbr from picks where draft_id = p_draft and overall = nxt;
  update drafts set current_pick = nxt,
         pick_deadline = case when status = 'live' then now() + make_interval(secs => _slot_seconds(d, abbr) + extra) else null end,
         paused_remaining_ms = case when status = 'paused' then _slot_seconds(d, abbr) * 1000 else null end,
         updated_at = now()
   where id = p_draft;
end $$;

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

  insert into drafts(id, code, name, scheduled_at, pick_seconds, rounds, order_type, cpu_mode, roster_name, asset_base, player_count, reveal_picks)
  values (p_id, v_code, left(trim(p_name), 60),
          nullif(p_settings->>'scheduled_at', '')::timestamptz,
          coalesce((p_settings->>'pick_seconds')::int, 90),
          coalesce((p_settings->>'rounds')::int, 13),
          coalesce(p_settings->>'order_type', 'snake'),
          coalesce(p_settings->>'cpu_mode', 'auto'),
          left(p_settings->>'roster_name', 80), p_asset_base, nplayers,
          coalesce((p_settings->>'reveal_picks')::boolean, true));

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
    reveal_picks = coalesce((p_settings->>'reveal_picks')::boolean, reveal_picks),
    rounds = case when d.status = 'lobby' then coalesce((p_settings->>'rounds')::int, rounds) else rounds end,
    order_type = case when d.status = 'lobby' then coalesce(p_settings->>'order_type', order_type) else order_type end,
    scheduled_at = case when d.status = 'lobby' and p_settings ? 'scheduled_at'
                        then nullif(p_settings->>'scheduled_at', '')::timestamptz else scheduled_at end,
    updated_at = now()
  where id = d.id;
end $$;

revoke all on function public._autopick_pid(public.drafts, text), public._advance(uuid) from public, anon, authenticated;
