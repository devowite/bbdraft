-- pgcrypto lives in the extensions schema on Supabase; expose gen_random_bytes to public functions
create or replace function public.gen_random_bytes(n int) returns bytea
language sql volatile set search_path = extensions as $$ select extensions.gen_random_bytes(n) $$;
revoke all on function public.gen_random_bytes(int) from public, anon, authenticated;
