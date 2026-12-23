-- Count the club's existing player types once per pick instead of once per candidate.
do $$ declare s text; n text;
begin
  s := pg_get_functiondef('public._autopick_pid(public.drafts,text)'::regprocedure);
  n := replace(s, '  select p.pid into res from pool p
   where not exists', '  , owned as (
    select pl2.arch, count(*) as n from picks pk2 join players pl2 on pl2.draft_id = pk2.draft_id and pl2.pid = pk2.player_pid
     where pk2.draft_id = d.id and pk2.team_abbr = p_abbr and pl2.arch is not null group by pl2.arch
  )
  select p.pid into res from pool p left join owned o on o.arch = p.arch
   where not exists');
  n := replace(n, '3 * (select count(*) from picks pk2 join players pl2 on pl2.draft_id = pk2.draft_id and pl2.pid = pk2.player_pid
                       where pk2.draft_id = d.id and pk2.team_abbr = p_abbr and pl2.arch = p.arch)', '3 * coalesce(o.n, 0)');
  if position('left join owned o' in n) = 0 or position('3 * coalesce(o.n, 0)' in n) = 0 then raise exception 'perf patch failed'; end if;
  execute n;
end $$;
