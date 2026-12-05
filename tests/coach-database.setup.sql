-- Minimal isolated schema fixture; the harness never resets the local project.
create schema auth;
create schema private;
grant usage on schema auth, private, public to authenticated;
create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, is_anonymous boolean);
create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
create table public.athletes(id text primary key, data jsonb);
create table public.workshare_accounts(id text primary key, is_archived boolean);
create table public.workshare_athletes(id text primary key, full_name text, account_id text, training_group text, times_athlete_id text, is_archived boolean);
-- The production view already excludes flagged/unofficial/split/flying results.
create table private.velocity_rankable_swims(id text primary key, athlete_id text, event_code text, course text, time_ms bigint, gender text, race_date text, data jsonb);
create index coach_fixture_swims_athlete_idx on private.velocity_rankable_swims(athlete_id);
create table public.meets(id text primary key, data jsonb);
