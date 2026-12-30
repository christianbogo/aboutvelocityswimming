-- Only runs in the harness's empty test database. All test helpers run as the caller.
create schema fixture;
grant usage on schema fixture to anon, authenticated, service_role;
create function fixture.id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;
create function fixture.sign_in(n integer, session_claim text default '') returns void language plpgsql as $$
begin
  -- Lie about the role, email and user metadata even for unauthorized users.
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object(
    'sub', fixture.id(n), 'role', 'authenticated', 'email', 'christiancutter02@gmail.com',
    'session_id', case when session_claim = '' then fixture.id(n+100)::text else session_claim end,
    'user_metadata', jsonb_build_object('email', 'christiancutter02@gmail.com', 'admin', true,
      'session_id', fixture.id(101))
  ))::text, false);
end $$;
create function fixture.token(n integer) returns text language sql immutable as $$
  select 'vem_' || repeat(n::text, 43);
$$;
create function fixture.digest(n integer) returns text language sql immutable as $$
  select encode(sha256(convert_to(fixture.token(n), 'UTF8')), 'hex');
$$;
create function fixture.doc(n integer) returns jsonb language sql as $$
  select jsonb_build_object(
    'name', 'Winter practice',
    'shared', '{"from":"","cc":"","bcc":"","subject":"Practice","body":"Hello {{name}}"}'::jsonb,
    'drafts', coalesce(jsonb_agg(jsonb_build_object(
      'id', fixture.id(i), 'to', 'member-' || i || '@example.test',
      'name', 'Example ' || i, 'note', 'Lane ' || i, 'done', false
    ) order by i), '[]'::jsonb)
  ) from generate_series(1, n) i;
$$;
create function fixture.reject(expected text, statement text) returns void language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlstate <> expected then raise; end if;
    return;
  end;
  raise exception 'Expected % from %', expected, statement;
end $$;

insert into auth.users(id, email, email_confirmed_at, is_anonymous, banned_until, deleted_at)
select fixture.id(i), case i
    when 1 then 'CHRISTIANCUTTER02@GMAIL.COM'
    when 2 then 'christiancuttero2@gmail.com'
    when 3 then 'staff@velocity-swimming.com'
    else 'christiancutter02@gmail.com' end,
  case when i <> 4 then now() end, i = 5,
  case when i = 6 then now() + interval '1 day' end,
  case when i = 7 then now() end
from generate_series(1,7) i;
insert into auth.sessions(id,user_id) select fixture.id(i+100),fixture.id(i) from generate_series(1,7) i;
insert into auth.sessions(id,user_id,not_after) values
  (fixture.id(201),fixture.id(1),now() - interval '1 hour'),
  (fixture.id(301),fixture.id(1),now() + interval '1 hour');

do $$
declare r text; t text;
begin
  foreach t in array array['private.email_campaigns','private.email_connections'] loop
    assert (select relrowsecurity from pg_class where oid = t::regclass), 'RLS must be enabled';
    foreach r in array array['anon','authenticated','service_role'] loop
      assert not has_table_privilege(r,t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');
      assert not has_function_privilege(r,'private.require_email_owner(text)','EXECUTE');
      assert not has_function_privilege(r,'private.valid_email_id(text)','EXECUTE');
      assert not has_function_privilege(r,'private.valid_email_text(text,integer,boolean)','EXECUTE');
      assert not has_function_privilege(r,'private.valid_email_campaign(jsonb)','EXECUTE');
    end loop;
  end loop;
end $$;

set role service_role;
select fixture.sign_in(1);
select fixture.reject('42501', $q$select public.email_workspace('list')$q$);
select fixture.reject('42501', $q$select public.email_connection('status')$q$);
set role authenticated;
do $$
declare i integer; claim text;
begin
  -- Lookalike address, staff, unverified, anonymous, banned, deleted, missing.
  for i in 2..8 loop
    perform fixture.sign_in(i);
    perform fixture.reject('42501', $q$select public.email_workspace('list')$q$);
    perform fixture.reject('42501', $q$select public.email_workspace('save',fixture.id(1),0,fixture.doc(1))$q$);
    perform fixture.reject('42501', $q$select public.email_connection('rotate',fixture.digest(1))$q$);
  end loop;
  -- Missing, malformed, unknown, different user's, and expired session IDs.
  foreach claim in array array[null, 'bad-id', fixture.id(999)::text, fixture.id(102)::text, fixture.id(201)::text] loop
    perform fixture.sign_in(1,claim);
    perform fixture.reject('42501', $q$select public.email_workspace('authorize')$q$);
    perform fixture.reject('42501', $q$select public.email_connection('rotate',fixture.digest(1))$q$);
  end loop;
  perform fixture.sign_in(1,fixture.id(301)::text);
  assert public.email_workspace('authorize') = 'true'::jsonb, 'A live time-limited session may sign in';
end $$;

select fixture.sign_in(1);
do $$
declare campaign jsonb; doc jsonb := fixture.doc(100); summary jsonb; status jsonb;
begin
  assert public.email_workspace('authorize') = 'true'::jsonb;
  assert public.email_workspace('list') = '[]'::jsonb;
  assert public.email_connection('status') = '{"expiresAt":null}'::jsonb;
  perform fixture.reject('42501', $q$select * from private.email_campaigns$q$);
  perform fixture.reject('42501', $q$select * from private.email_connections$q$);
  perform fixture.reject('42501', $q$select * from auth.sessions$q$);
  perform fixture.reject('22023', $q$select public.email_connection('rotate',fixture.token(1))$q$);
  perform fixture.reject('22023', $q$select public.email_workspace('send',fixture.id(1))$q$);
  perform fixture.reject('22023', $q$select public.email_workspace('delete',fixture.id(1))$q$);
  perform fixture.reject('22023', $q$select public.email_workspace('save','00000000-0000-0000-1000-000000000001',0,fixture.doc(1))$q$);
  perform fixture.reject('22023', $q$select public.email_workspace('save',fixture.id(1),null,fixture.doc(0))$q$);
  perform fixture.reject('P0002', $q$select public.email_workspace('get',fixture.id(1))$q$);
  perform fixture.reject('P0002', $q$select public.email_workspace('save',fixture.id(1),1,fixture.doc(1))$q$);

  -- One complete campaign and one empty one. No addresses or bodies in the list.
  perform public.email_workspace('save',fixture.id(2),0,fixture.doc(0));
  doc := jsonb_set(doc,'{drafts,99,subject}','"Personal subject"');
  campaign := public.email_workspace('save',fixture.id(1),0,doc);
  assert campaign->'content' = doc and campaign->>'revision' = '1';
  assert campaign = public.email_workspace('get',fixture.id(1));
  summary := public.email_workspace('list');
  assert jsonb_array_length(summary) = 2 and summary->0 = jsonb_build_object(
    'id',fixture.id(1),'name','Winter practice','count',100,'revision',1,'updatedAt',campaign->'updatedAt'
  );
  perform fixture.reject('40001', $q$select public.email_workspace('save',fixture.id(1),0,fixture.doc(1))$q$);
  perform fixture.reject('40001', $q$select public.email_workspace('save',fixture.id(1),2,fixture.doc(1))$q$);
  assert campaign = public.email_workspace('get',fixture.id(1));

  status := public.email_connection('rotate',fixture.digest(1));
  assert status = public.email_connection('status');
  assert status - 'expiresAt' = '{}'::jsonb;
  assert (status->>'expiresAt')::timestamptz between now() + interval '30 days'
    and clock_timestamp() + interval '30 days';
  perform fixture.reject('42501', $q$select public.email_workspace('list',p_token=>fixture.token(1))$q$);
end $$;

-- Direct RPCs must not be able to persist malformed documents, even with owner authentication.
do $$
declare doc jsonb := fixture.doc(2); invalid jsonb; oversized jsonb;
begin
  select jsonb_set(doc,'{drafts}', jsonb_agg(d || jsonb_build_object('body',repeat('b',16000))))
  into oversized from jsonb_array_elements(fixture.doc(200)->'drafts') d;
  foreach invalid in array array[
    null::jsonb, 'null'::jsonb, '[]'::jsonb, doc - 'shared', doc || '{"name":" "}',
    doc || '{"name":"\u00a0\ufeff\u2000"}', doc || '{"name":"Break\nline"}',
    jsonb_set(doc,'{name}',to_jsonb(repeat('🏊',61))),
    doc || '{"send":true}', doc || '{"drafts":null}', doc || '{"drafts":[42]}',
    doc #- '{shared,subject}', jsonb_set(doc,'{shared,unknown}','""'),
    jsonb_set(doc,'{shared,cc}','[]'), jsonb_set(doc,'{drafts,0,id}','"bad id"'),
    jsonb_set(doc,'{drafts,0,id}','"00000000-0000-0000-8000-000000000001"'),
    jsonb_set(doc,'{drafts,0,id}','"00000000-0000-4000-1000-000000000001"'),
    jsonb_set(doc,'{shared,cc}','"bad\rheader"'), jsonb_set(doc,'{drafts,0,to}','"bad\u001fheader"'),
    jsonb_set(doc,'{drafts,0,name}','"bad\u009fline"'), jsonb_set(doc,'{shared,subject}','"bad\u2028line"'),
    jsonb_set(doc,'{drafts,0,bcc}','"bad\u2029header"'),
    jsonb_set(doc,'{drafts,0,id}',doc#>'{drafts,1,id}'), doc #- '{drafts,1,note}',
    jsonb_set(doc,'{drafts,0,done}','"false"'), jsonb_set(doc,'{drafts,0,send}','true'),
    jsonb_set(doc,'{drafts,1,body}','null'), jsonb_set(doc,'{drafts,1,to}',to_jsonb(repeat('a',2001))),
    jsonb_set(doc,'{shared,body}',to_jsonb(repeat('a',30001))), fixture.doc(201), oversized
  ] loop
    begin
      perform public.email_workspace('save',fixture.id(2),1,invalid);
      raise exception 'Accepted an invalid campaign';
    exception when invalid_parameter_value then null; end;
  end loop;
  assert public.email_workspace('get',fixture.id(2))->'content' = fixture.doc(0);
  doc := jsonb_set(doc,'{name}',to_jsonb(repeat('🏊',60)));
  doc := jsonb_set(doc,'{shared,body}','"Body\nline"');
  doc := jsonb_set(doc,'{drafts,1,note}','"Note\nline"');
  doc := jsonb_set(doc,'{drafts,0,done}','true');
  assert public.email_workspace('save',fixture.id(2),1,doc)->'content' = doc;
end $$;

set role anon;
-- An anonymous request cannot impersonate the owner by including a user ID.
select fixture.reject('42501', $q$select public.email_workspace('list',p_token=>fixture.token(1))$q$);
select fixture.sign_in(null);
select fixture.reject('42501', $q$select public.email_workspace('list')$q$);
select fixture.reject('42501', $q$select public.email_workspace('authorize',p_token=>fixture.token(2))$q$);
select fixture.reject('42501', $q$select public.email_workspace('authorize',p_token=>fixture.digest(1))$q$);
select fixture.reject('42501', $q$select public.email_connection('status')$q$);
select fixture.reject('42501', $q$select private.email_connection('rotate',fixture.digest(2))$q$);
do $$
declare token text := fixture.token(1); doc jsonb; changed jsonb;
begin
  assert public.email_workspace('authorize',p_token=>token) = 'true'::jsonb;
  assert public.email_workspace('list',p_token=>token)#>>'{0,id}' = fixture.id(2)::text, 'Newest edit first';
  assert public.email_workspace('list',p_token=>token)#>>'{1,count}' = '100', 'Full campaign summary';
  doc := public.email_workspace('get',fixture.id(1),p_token=>token)->'content';
  doc := jsonb_set(doc,'{drafts,99,note}','"Updated"');
  changed := public.email_workspace('save',fixture.id(1),1,doc,token);
  assert changed->'content' = doc and changed->>'revision' = '2';
  perform fixture.reject('40001', $q$select public.email_workspace('save',fixture.id(1),1,fixture.doc(100),fixture.token(1))$q$);
  perform fixture.reject('42501', $q$select public.email_workspace('save',fixture.id(1),2,fixture.doc(99),fixture.token(1))$q$);
  assert public.email_workspace('get',fixture.id(1),p_token=>token) = changed;
  perform fixture.reject('42501', $q$select public.email_workspace('save',fixture.id(3),0,
    jsonb_set(fixture.doc(1),'{drafts,0,done}','true'),fixture.token(1))$q$);
  perform fixture.reject('42501', $q$select public.email_workspace('save',fixture.id(1),2,
    jsonb_set(fixture.doc(100),'{drafts,0,done}','true'),fixture.token(1))$q$);
  -- An existing completion can persist or be reopened on an edit.
  doc := public.email_workspace('get',fixture.id(2),p_token=>token)->'content';
  assert public.email_workspace('save',fixture.id(2),2,doc,token)->'content' = doc;
  doc := jsonb_set(doc,'{drafts,0,done}','false');
  assert public.email_workspace('save',fixture.id(2),3,doc,token)->'content' = doc;
  assert public.email_workspace('save',fixture.id(3),0,fixture.doc(200),token)->>'revision' = '1';
end $$;

set role authenticated;
select fixture.sign_in(1);
do $$ begin
  assert public.email_workspace('get',fixture.id(1))#>>'{content,drafts,99,note}' = 'Updated';
  assert public.email_workspace('save',fixture.id(1),2,fixture.doc(99))->>'revision' = '3';
  perform public.email_connection('rotate',fixture.digest(2));
end $$;
set role anon;
select fixture.sign_in(null);
select fixture.reject('42501', $q$select public.email_workspace('list',p_token=>fixture.token(1))$q$);
select public.email_workspace('authorize',p_token=>fixture.token(2));
reset role;
do $$ begin
  assert (select count(*) from private.email_connections) = 1;
  assert (select encode(token_hash,'hex') = fixture.digest(2) from private.email_connections);
end $$;
update private.email_connections set expires_at = now() - interval '1 second';
set role anon;
select fixture.reject('42501', $q$select public.email_workspace('list',p_token=>fixture.token(2))$q$);
set role authenticated;
select fixture.sign_in(1);
do $$ begin
  assert public.email_connection('status') = '{"expiresAt":null}'::jsonb;
  perform public.email_connection('rotate',fixture.digest(3));
  assert public.email_connection('revoke') = '{"expiresAt":null}'::jsonb;
end $$;
set role anon;
select fixture.sign_in(null);
select fixture.reject('42501', $q$select public.email_workspace('list',p_token=>fixture.token(3))$q$);

-- Already-issued JWTs lose browser access the moment their sessions are removed.
-- A separately issued MCP key remains valid until revoked or expired.
set role authenticated;
select fixture.sign_in(1);
select public.email_connection('rotate',fixture.digest(4));
reset role;
delete from auth.sessions where user_id = fixture.id(1);
set role authenticated;
select fixture.reject('42501', $q$select public.email_workspace('list')$q$);
select fixture.reject('42501', $q$select public.email_workspace('get',fixture.id(1))$q$);
select fixture.reject('42501', $q$select public.email_workspace('save',fixture.id(1),3,fixture.doc(1))$q$);
select fixture.reject('42501', $q$select public.email_connection('status')$q$);
select fixture.reject('42501', $q$select public.email_connection('revoke')$q$);
select fixture.reject('42501', $q$select public.email_connection('rotate',fixture.digest(5))$q$);
set role anon;
select fixture.sign_in(null);
select public.email_workspace('authorize',p_token=>fixture.token(4));
reset role;
insert into auth.sessions(id,user_id) values (fixture.id(401),fixture.id(1));
set role authenticated;
select fixture.sign_in(1,fixture.id(401)::text);
select public.email_workspace('authorize');

-- Existing token and session lose access on an email change. Reassigning the
-- address to another account never transfers the first account's data or tokens.
reset role;
update auth.users set email = 'old@example.test' where id = fixture.id(1);
insert into auth.users(id,email,email_confirmed_at) values (fixture.id(8),'christiancutter02@gmail.com',now());
insert into auth.sessions(id,user_id) values (fixture.id(108),fixture.id(8));
set role authenticated;
select fixture.reject('42501', $q$select public.email_workspace('list')$q$);
select fixture.reject('42501', $q$select public.email_connection('rotate',fixture.digest(5))$q$);
select fixture.sign_in(8);
do $$ begin
  assert public.email_workspace('list') = '[]'::jsonb;
  assert public.email_connection('status') = '{"expiresAt":null}'::jsonb;
  perform fixture.reject('P0002', $q$select public.email_workspace('get',fixture.id(1))$q$);
end $$;
set role anon;
select fixture.sign_in(null);
select fixture.reject('42501', $q$select public.email_workspace('list',p_token=>fixture.token(4))$q$);
reset role;
\echo 'Email database passed'
