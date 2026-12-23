-- CPU team identities: each club gets a style; scheme fits get a small, capped bonus in auto-pick.
alter table public.players add column if not exists arch text;
alter table public.draft_teams add column if not exists scheme text;

-- How well an archetype fits a style: 5 = core fit, 2 = good fit, 0 = neutral.
create or replace function public._scheme_fit(p_scheme text, p_arch text) returns numeric
language sql immutable set search_path = public as $$
  select case
    when p_scheme is null or p_arch is null then 0
    when p_scheme = 'speed' then case
      when p_arch in ('speedster','dangler','energy','puck_mover','offensive_d') then 5
      when p_arch in ('sniper','playmaker','franchise','franchise_d','rover','scrambler') then 2 else 0 end
    when p_scheme = 'heavy' then case
      when p_arch in ('power_fwd','grinder','net_front','enforcer','enforcer_d','stay_home','bomber') then 5
      when p_arch in ('heavy_shooter','workhorse_d','the_wall','franchise','franchise_d') then 2 else 0 end
    when p_scheme = 'defense' then case
      when p_arch in ('shutdown_f','two_way','faceoff','shutdown_d','two_way_d','the_wall','butterfly') then 5
      when p_arch in ('workhorse_d','stay_home','grinder','franchise','franchise_d') then 2 else 0 end
    when p_scheme = 'firepower' then case
      when p_arch in ('sniper','playmaker','heavy_shooter','bomber','offensive_d') then 5
      when p_arch in ('dangler','power_fwd','franchise','franchise_d','challenger') then 2 else 0 end
    when p_scheme = 'balanced' then case
      when p_arch in ('two_way','two_way_d','franchise','franchise_d','energy','puck_mover') then 5
      when p_arch in ('faceoff','shutdown_d','playmaker','workhorse_d','sniper') then 2 else 0 end
    else 0 end
$$;

-- Patch existing functions in place (text replacements, each checked).
do $$ declare s text; n text;
begin
  -- create_draft: store each player's archetype
  s := pg_get_functiondef('public.create_draft(uuid,text,jsonb,jsonb,jsonb,text,text,text)'::regprocedure);
  n := replace(s, 'insert into players(draft_id, pid, first, last, pos, age, ovr, orig_abbr, data)', 'insert into players(draft_id, pid, first, last, pos, age, ovr, orig_abbr, data, arch)');
  n := replace(n, 'x->>''orig_abbr'', coalesce(x->''data'', ''{}''::jsonb)', 'x->>''orig_abbr'', coalesce(x->''data'', ''{}''::jsonb), nullif(x->>''arch'', '''')');
  if n = s or position('nullif(x->>''arch''' in n) = 0 then raise exception 'create_draft patch failed'; end if;
  execute n;

  -- _start: give every club an identity, spread evenly across the five styles
  s := pg_get_functiondef('public._start(uuid)'::regprocedure);
  n := replace(s, '  update drafts set status = ''live'', started_at = now(), current_pick = 0, updated_at = now() where id = p_draft;',
'  update draft_teams t set scheme = x.sch from (
    select abbr, (array[''speed'',''heavy'',''defense'',''firepower'',''balanced''])[1 + ((row_number() over (order by random()) - 1) % 5)::int] as sch
      from draft_teams where draft_id = p_draft) x
   where t.draft_id = p_draft and t.abbr = x.abbr and t.scheme is null;
  update drafts set status = ''live'', started_at = now(), current_pick = 0, updated_at = now() where id = p_draft;');
  if n = s then raise exception '_start patch failed'; end if;
  execute n;

  -- _autopick_pid: scheme-fit bonus (max +5) and a penalty for stacking the same type
  s := pg_get_functiondef('public._autopick_pid(public.drafts,text)'::regprocedure);
  n := replace(s, 'urgent boolean; g_bonus numeric := 0;', 'urgent boolean; g_bonus numeric := 0; v_scheme text;');
  n := replace(n, '  total := nf + nd + ng + remaining;', '  total := nf + nd + ng + remaining;
  select scheme into v_scheme from draft_teams where draft_id = d.id and abbr = p_abbr;');
  n := replace(n, 'select pl.pid, pl.grp, pl.pos, pl.age, pl.ovr,', 'select pl.pid, pl.grp, pl.pos, pl.age, pl.ovr, pl.arch,');
  n := replace(n, '     + random() * 3', '     + _scheme_fit(v_scheme, p.arch)
     - case when p.arch is null or p.grp = ''G'' or p.arch like ''utility%'' then 0
            else 3 * (select count(*) from picks pk2 join players pl2 on pl2.draft_id = pk2.draft_id and pl2.pid = pk2.player_pid
                       where pk2.draft_id = d.id and pk2.team_abbr = p_abbr and pl2.arch = p.arch) end
     + random() * 3');
  if position('_scheme_fit(v_scheme' in n) = 0 or position('pl.arch,' in n) = 0 or position('v_scheme text' in n) = 0 then raise exception '_autopick patch failed'; end if;
  execute n;
end $$;
revoke all on function public._scheme_fit(text, text) from public, anon, authenticated;
