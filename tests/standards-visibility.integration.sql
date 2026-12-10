\set ON_ERROR_STOP on
begin;

-- Only synthetic fixtures are created, and the transaction always rolls back.
insert into auth.users(id,email,email_confirmed_at,is_anonymous,raw_app_meta_data,raw_user_meta_data)
values
('38380000-0000-4000-8000-000000000001','standards-staff@velocity-swimming.com',now(),false,'{}','{}'),
('38380000-0000-4000-8000-000000000002','standards-admin@example.test',now(),false,'{}','{}'),
('38380000-0000-4000-8000-000000000003','standards-viewer@example.test',now(),false,'{}','{"staff":true,"email":"coach@velocity-swimming.com"}'),
('38380000-0000-4000-8000-000000000004','standards-unverified@velocity-swimming.com',null,false,'{}','{}'),
('38380000-0000-4000-8000-000000000005','standards@velocity-swimming.com.evil.test',now(),false,'{}','{}'),
('38380000-0000-4000-8000-000000000006','standards-anonymous@velocity-swimming.com',now(),true,'{}','{}');
insert into public.administrators(user_id) values('38380000-0000-4000-8000-000000000002');
insert into public.standards(id,data)
select id, jsonb_build_object(
  'id',id,'name','Synthetic website visibility standard',
  'governingBody','USA_Swimming','category','motivational',
  'seasonYears','2024–2028','effectiveDate','2024-09-01',
  'expirationDate','2028-08-31','sourceUrl','https://example.test/standard',
  'cuts','{"SCY":{"F":{"13-14":{"100_FR_SCY":{"cutsByTier":[{"tierName":"B","timeMs":70000}]}}}}}'::jsonb
)
from unnest(array['visibility-test-current','visibility-test-default']) as id;
create temp table visibility_canonical_before as
  select id,data from public.standards where id like 'visibility-test-%';

set local role anon;
do $$ begin
  assert has_table_privilege(current_user,'public.standards_public_visibility','SELECT');
  assert not has_table_privilege(current_user,'public.standards_public_visibility','INSERT');
  assert not has_table_privilege(current_user,'public.standards_public_visibility','UPDATE');
  assert not has_table_privilege(current_user,'public.standards_public_visibility','DELETE');
  assert (select coalesce(v.visible,true) from public.standards s
    left join public.standards_public_visibility v on v.standard_id=s.id
    where s.id='visibility-test-current'), 'Missing visibility rows default to shown';
  begin
    insert into public.standards_public_visibility values('visibility-test-current',false);
    raise exception 'Anonymous write unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"38380000-0000-4000-8000-000000000001","role":"authenticated"}',true);
insert into public.standards_public_visibility(standard_id,visible)
  values('visibility-test-current',false)
  on conflict (standard_id) do update set visible=excluded.visible;
insert into public.standards_public_visibility(standard_id) values('visibility-test-default');
do $$ begin
  assert (select not visible from public.standards_public_visibility where standard_id='visibility-test-current'), 'Verified team staff can hide a standard';
  assert (select visible from public.standards_public_visibility where standard_id='visibility-test-default'), 'Explicit visibility rows default true';
  begin
    insert into public.standards_public_visibility values('visibility-test-nonexistent',false);
    raise exception 'Unknown standard unexpectedly accepted';
  exception when foreign_key_violation then null; end;
end $$;

do $$ declare uid text; affected integer; begin
  foreach uid in array array[
    '38380000-0000-4000-8000-000000000003',
    '38380000-0000-4000-8000-000000000004',
    '38380000-0000-4000-8000-000000000005',
    '38380000-0000-4000-8000-000000000006'
  ] loop
    perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated')::text,true);
    begin
      insert into public.standards_public_visibility(standard_id,visible)
        values('visibility-test-current',true)
        on conflict (standard_id) do update set visible=excluded.visible;
      raise exception 'Unauthorized upsert unexpectedly succeeded';
    exception when insufficient_privilege then null; end;
    update public.standards_public_visibility set visible=true where standard_id='visibility-test-current';
    get diagnostics affected = row_count;
    assert affected=0, 'Unauthorized updates must not change visibility';
    assert (select not visible from public.standards_public_visibility where standard_id='visibility-test-current'), 'Readers still see the persisted visibility';
  end loop;
end $$;
reset role;

set local role anon;
do $$ begin
  assert (select not visible from public.standards_public_visibility where standard_id='visibility-test-current'), 'Hidden status is readable without sign-in';
  assert exists(select 1 from public.standards where id='visibility-test-current'), 'Hiding a picker entry does not remove the canonical standard';
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"38380000-0000-4000-8000-000000000002","role":"authenticated"}',true);
insert into public.standards_public_visibility(standard_id,visible)
  values('visibility-test-current',true)
  on conflict (standard_id) do update set visible=excluded.visible;
do $$ begin
  assert (select visible from public.standards_public_visibility where standard_id='visibility-test-current'), 'Explicit admins can show a standard again';
end $$;
reset role;

do $$ begin
  assert not exists(select 1 from visibility_canonical_before b
    join public.standards s using(id) where s.data is distinct from b.data), 'Settings must preserve the canonical cut matrix';
end $$;
delete from public.standards where id='visibility-test-default';
do $$ begin
  assert not exists(select 1 from public.standards_public_visibility where standard_id='visibility-test-default'), 'Deleting a canonical set removes its orphaned preference';
end $$;

rollback;
\echo 'Standards visibility permissions and persistence passed'
