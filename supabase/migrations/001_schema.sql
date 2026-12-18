-- Barnburners Draft Room schema
create extension if not exists pgcrypto;

create table public.drafts (
  id uuid primary key,
  code text unique not null,
  name text not null,
  status text not null default 'lobby' check (status in ('lobby','live','paused','complete')),
  scheduled_at timestamptz,
  pick_seconds int not null default 90 check (pick_seconds between 10 and 86400),
  rounds int not null default 13 check (rounds between 1 and 60),
  order_type text not null default 'snake' check (order_type in ('snake','linear')),
  cpu_mode text not null default 'auto' check (cpu_mode in ('auto','timer')),
  current_pick int not null default 0,
  pick_deadline timestamptz,
  paused_remaining_ms int,
  roster_name text,
  asset_base text,
  player_count int not null default 0,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);

create table public.participants (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references public.drafts on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  is_admin boolean not null default false,
  autodraft boolean not null default false,
  joined_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create index on public.participants(draft_id);

create table public.participant_tokens (
  participant_id uuid primary key references public.participants on delete cascade,
  token text not null unique
);

create table public.draft_teams (
  draft_id uuid not null references public.drafts on delete cascade,
  abbr text not null,
  city text, nick text, conference text, division text,
  primary_color text, secondary_color text, tertiary_color text,
  logo text,
  order_pos int not null,
  participant_id uuid references public.participants on delete set null,
  primary key (draft_id, abbr)
);

create table public.players (
  draft_id uuid not null references public.drafts on delete cascade,
  pid int not null,
  first text, last text,
  pos text not null,
  grp text generated always as (case when pos = 'G' then 'G' when pos in ('LD','RD') then 'D' else 'F' end) stored,
  age int,
  ovr int not null default 50,
  orig_abbr text,
  data jsonb not null default '{}'::jsonb,
  primary key (draft_id, pid)
);

create table public.picks (
  draft_id uuid not null references public.drafts on delete cascade,
  overall int not null,
  round int not null,
  pick_in_round int not null,
  team_abbr text not null,
  player_pid int,
  picked_by uuid,
  auto boolean not null default false,
  made_at timestamptz,
  primary key (draft_id, overall),
  unique (draft_id, player_pid)
);

create table public.queues (
  participant_id uuid primary key references public.participants on delete cascade,
  draft_id uuid not null references public.drafts on delete cascade,
  pids int[] not null default '{}'
);

create table public.messages (
  id bigserial primary key,
  draft_id uuid not null references public.drafts on delete cascade,
  participant_id uuid,
  name text,
  body text not null check (char_length(body) between 1 and 500),
  kind text not null default 'chat',
  created_at timestamptz not null default now()
);
create index on public.messages(draft_id, id);

-- RLS: public read on room data, no direct writes. Tokens and queues are private.
alter table public.drafts enable row level security;
alter table public.participants enable row level security;
alter table public.participant_tokens enable row level security;
alter table public.draft_teams enable row level security;
alter table public.players enable row level security;
alter table public.picks enable row level security;
alter table public.queues enable row level security;
alter table public.messages enable row level security;

create policy "read drafts" on public.drafts for select to anon, authenticated using (true);
create policy "read participants" on public.participants for select to anon, authenticated using (true);
create policy "read teams" on public.draft_teams for select to anon, authenticated using (true);
create policy "read players" on public.players for select to anon, authenticated using (true);
create policy "read picks" on public.picks for select to anon, authenticated using (true);
create policy "read messages" on public.messages for select to anon, authenticated using (true);

alter publication supabase_realtime add table public.drafts, public.participants, public.draft_teams, public.picks, public.messages;

-- Storage for logos + original roster zip
insert into storage.buckets (id, name, public, file_size_limit)
values ('draft-assets', 'draft-assets', true, 15728640)
on conflict (id) do nothing;

create policy "anon upload draft assets" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'draft-assets');
