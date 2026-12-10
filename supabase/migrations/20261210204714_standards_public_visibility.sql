-- Public picker visibility is independent of the canonical cuts used by reports.
-- No row means visible, so existing and newly imported standards stay available.
create table public.standards_public_visibility (
  standard_id text primary key references public.standards(id) on delete cascade,
  visible boolean not null default true
);

alter table public.standards_public_visibility enable row level security;

revoke all on table public.standards_public_visibility from public, anon, authenticated;
grant select on table public.standards_public_visibility to anon, authenticated;
grant insert, update on table public.standards_public_visibility to authenticated;
grant all on table public.standards_public_visibility to service_role;

create policy standards_public_visibility_read
  on public.standards_public_visibility for select
  to anon, authenticated using (true);

create policy standards_public_visibility_insert
  on public.standards_public_visibility for insert
  to authenticated with check ((select private.is_workshare_staff()));

create policy standards_public_visibility_update
  on public.standards_public_visibility for update
  to authenticated using ((select private.is_workshare_staff()))
  with check ((select private.is_workshare_staff()));

comment on table public.standards_public_visibility is
  'Website Standards picker visibility. Missing rows are visible; canonical standards remain available for rankings and reports. Editable by verified Admin staff.';

notify pgrst, 'reload schema';
