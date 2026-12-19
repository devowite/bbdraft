# Barnburners Draft Room

Live online-franchise drafts for Barnburners. A commissioner uploads a roster file (the zipped folder the game exports), sets the pick clock and schedule, and shares a 6-character code. GMs join, claim a club and draft in real time. When it's over, anyone can download a new roster `.zip` with every player on his drafted club, ready to import in game.

## Features
- Create a draft from a roster `.zip` (teams.csv, players.csv, logos/)
- Choose clubs, rounds, snake/straight order, pick clock, CPU behaviour, manual or scheduled start
- Join by code: name + open club, or spectate; claim an open club later
- Commissioner: start, pause/resume, undo, force auto-pick, pick for anyone, reassign clubs, move picks (trades), reorder, co-commissioners, remove people, reset
- Live draft board, player list with ratings/OVR/value, player cards, team rosters vs. roster minimums
- Shortlist (drag to reorder) that drives auto-pick; auto-draft toggle
- Pick log, chat, on-the-clock sound, tab flash and browser notification
- Export: game roster `.zip` (lines/pairs/goalies assigned by OVR, farm filled, numbers de-duplicated) and results `.csv`

## Stack
- Vite + React (static, deployed on Vercel)
- Supabase: Postgres + Realtime + Storage. All writes go through `security definer` functions in `supabase/migrations/002_functions.sql`; tables are read-only to the browser. A `pg_cron` job every 5 seconds fires expired pick clocks and scheduled starts even if no one has the room open.

## Local dev
```
cp .env.example .env
npm install
npm run dev
```

## Notes
- Grades (A+ to F) rank each player against the rest of the pool at his position group, from position-weighted ratings. CPU clubs draft by the same ranking plus roster needs.
- Contract value shows the file's `salary`/`years` when present; otherwise an estimate from OVR and age (marked with *).
