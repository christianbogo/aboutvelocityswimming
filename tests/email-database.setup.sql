-- Minimal synthetic Auth schema. Match Supabase's default API grants so that
-- missing revokes fail the tests even in an otherwise empty database.
create schema auth;
create schema private;
grant usage on schema public, private, auth to anon, authenticated, service_role;
alter default privileges in schema public, private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public, private grant execute on functions to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key, email text, email_confirmed_at timestamptz,
  is_anonymous boolean default false, banned_until timestamptz, deleted_at timestamptz
);
create table auth.sessions (
  id uuid primary key, user_id uuid not null references auth.users(id), not_after timestamptz
);
create function auth.jwt() returns jsonb language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true), '')::jsonb;
$$;
create function auth.uid() returns uuid language sql stable as $$
  select (auth.jwt()->>'sub')::uuid;
$$;
set plpgsql.check_asserts = on;
