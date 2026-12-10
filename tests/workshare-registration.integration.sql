\set ON_ERROR_STOP on
begin;
-- Fixtures and review changes are restored by the final rollback.
update private.workshare_registration_review set revision = null, source = null, decisions = '{}';
insert into auth.users (id,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data)
values ('a3643fa8-0c7b-4f5c-8d31-70e190061a31','registration-staff@example.test',now(),'{}','{}'),
       ('a3643fa8-0c7b-4f5c-8d31-70e190061a32','registration-family@example.test',now(),'{}','{}');
insert into public.administrators(user_id) values ('a3643fa8-0c7b-4f5c-8d31-70e190061a31');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a3643fa8-0c7b-4f5c-8d31-70e190061a31","role":"authenticated"}',true);
do $$
declare
  review jsonb;
  original_revision text;
  change_key text := repeat('a',64);
  second_key text := repeat('b',64);
  change jsonb := jsonb_build_object(
    'key',repeat('a',64), 'accountId','test-family', 'accountName','Example Family',
    'title','Update account', 'rows',jsonb_build_array(2),
    'fields',jsonb_build_array(jsonb_build_object('label','Account name','before','Example Family','after','example family')),
    'ruleKeys',jsonb_build_array(repeat('c',64))
  );
  command jsonb;
  invalid_rules jsonb;
begin
  perform public.review_workshare_registration('{"action":"upload","revision":null,"source":{"filename":"first.xlsx","rows":[{"row":2}]}}');
  review := public.read_workshare_registration();
  original_revision := review->>'revision';
  command := jsonb_build_object('action','always_declined','revision',original_revision,'key',change_key,
    'expected',null,'expectedDecisions',review->'decisions','change',change);
  perform public.review_workshare_registration(command);
  review := public.read_workshare_registration();
  assert review->'decisions'->change_key->>'status' = 'always_declined', 'Permanent status persists';
  assert review->'decisions'->change_key->'change' = change, 'Exact rules and review snapshot persist';

  begin
    perform public.review_workshare_registration(command);
    raise exception 'Expected stale decision conflict';
  exception when serialization_failure then null;
  end;
  begin
    perform public.review_workshare_registration(command || jsonb_build_object('action','declined','key',second_key,
      'change',change || jsonb_build_object('key',second_key)));
    raise exception 'Expected cross-key decision conflict';
  exception when serialization_failure then null;
  end;

  perform public.review_workshare_registration(jsonb_build_object('action','upload','revision',original_revision,
    'source',jsonb_build_object('filename','later.xlsx','rows',jsonb_build_array(jsonb_build_object('row',87)))));
  review := public.read_workshare_registration();
  assert review->>'revision' <> original_revision, 'A new upload advances the revision';
  assert review->'decisions'->change_key->'change' = change, 'New export retains permanent rules';
  begin
    perform public.review_workshare_registration(command || jsonb_build_object('action','restore','expected','always_declined'));
    raise exception 'Expected stale export conflict';
  exception when serialization_failure then null;
  end;

  -- Clearing a permanent decision removes its rules; the next server projection
  -- may recommend that exact change again.
  perform public.review_workshare_registration(jsonb_build_object('action','restore','revision',review->>'revision',
    'key',change_key,'expected','always_declined','expectedDecisions',review->'decisions'));
  review := public.read_workshare_registration();
  assert not (review->'decisions' ? change_key), 'Restore removes permanent rules';

  -- Ordinary declines keep their existing persistence and can be upgraded.
  command := jsonb_build_object('action','declined','revision',review->>'revision','key',change_key,
    'expected',null,'change',change);
  perform public.review_workshare_registration(command);
  perform public.review_workshare_registration(jsonb_build_object('action','upload','revision',review->>'revision',
    'source',jsonb_build_object('filename','third.xlsx','rows',jsonb_build_array(jsonb_build_object('row',3)))));
  review := public.read_workshare_registration();
  assert review->'decisions'->change_key->>'status' = 'declined', 'Ordinary decline behavior is preserved';
  command := command || jsonb_build_object('action','always_declined','revision',review->>'revision',
    'expected','declined','expectedDecisions',review->'decisions');
  perform public.review_workshare_registration(command);
  review := public.read_workshare_registration();
  assert review->'decisions'->change_key->>'status' = 'always_declined', 'Existing decline upgrades';

  -- Invalid permanent rules must fail atomically without changing any decisions.
  command := jsonb_build_object('action','always_declined','revision',review->>'revision','key',second_key,
    'expected',null,'expectedDecisions',review->'decisions','change',change || jsonb_build_object('key',second_key));
  for invalid_rules in select value from jsonb_array_elements('[null,{},[],["bad"],[7],[null]]'::jsonb)
  loop
    begin
      perform public.review_workshare_registration(jsonb_set(command,'{change,ruleKeys}',invalid_rules));
      raise exception 'Expected invalid decline rules to fail: %', invalid_rules;
    exception when check_violation then null;
    end;
    assert public.read_workshare_registration()->'decisions' = review->'decisions', 'Invalid rules roll back';
  end loop;
  begin
    perform public.review_workshare_registration(jsonb_set(command,'{change,key}',to_jsonb(change_key)));
    raise exception 'Expected mismatched change key to fail';
  exception when check_violation then null;
  end;
  perform public.review_workshare_registration(command || jsonb_build_object('action','archived'));
  review := public.read_workshare_registration();
  perform public.review_workshare_registration(command || jsonb_build_object('expected','archived','expectedDecisions',review->'decisions'));
  assert public.read_workshare_registration()->'decisions'->second_key->>'status' = 'always_declined', 'Archived item upgrades';
end;
$$;

select set_config('request.jwt.claims','{"sub":"a3643fa8-0c7b-4f5c-8d31-70e190061a32","role":"authenticated"}',true);
do $$
begin
  begin
    perform public.read_workshare_registration();
    raise exception 'Expected non-staff read rejection';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.review_workshare_registration('{"action":"always_declined"}');
    raise exception 'Expected non-staff write rejection';
  exception when insufficient_privilege then null;
  end;
  assert (select count(*) from private.workshare_registration_review) = 0, 'RLS excludes non-staff';
end;
$$;
set local role anon;
do $$
begin
  begin
    perform public.review_workshare_registration('{"action":"always_declined"}');
    raise exception 'Expected anonymous write rejection';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;
do $$
begin
  assert not (select prosecdef from pg_proc where oid = 'public.review_workshare_registration(jsonb)'::regprocedure),
    'Registration writes remain security invoker';
  assert not has_function_privilege('anon','public.review_workshare_registration(jsonb)','EXECUTE'),
    'Anonymous users cannot execute registration writes';
end;
$$;
select 'Registration always-decline persistence, validation, concurrency and security passed';
rollback;
