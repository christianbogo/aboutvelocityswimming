insert into auth.users values
('72730000-0000-4000-8000-000000000001','coach@velocity-swimming.com',now(),false),
('72730000-0000-4000-8000-000000000002','christiancutter02@gmail.com',now(),false),
('72730000-0000-4000-8000-000000000003','unverified@velocity-swimming.com',null,false),
('72730000-0000-4000-8000-000000000004','coach@velocity-swimming.com.evil.test',now(),false),
('72730000-0000-4000-8000-000000000005','other-staff@example.test',now(),false),
('72730000-0000-4000-8000-000000000006','anonymous@velocity-swimming.com',now(),true);
insert into public.workshare_accounts values ('active',false),('archived',true);
insert into public.athletes values ('swimmer','{"gender":"F","dob":"2010-01-15"}'),('inferred','{}');
insert into public.workshare_athletes values
('roster1','Swimmer','active','Seniors','swimmer',false),
('roster2','Missing link','active','Juniors',null,false),
('roster3','Old athlete','active','Seniors','swimmer',true),
('roster4','Old account','archived','Seniors','swimmer',false),
('roster5','Other','active','Other','swimmer',false),
('roster6','Inferred','active','Age Groupers','inferred',false);
insert into private.velocity_rankable_swims values
('older','swimmer','50_FR_SCY','SCY',25000,'F','2025-01-01','{"meet":{"name":"Old meet"}}'),
('recent','swimmer','50_FR_SCY','SCY',26000,'F','2026-01-01','{"meet":{"name":"Recent meet"},"sourceObservation":{"officialStatusAssumed":true,"url":"https://example.com/result"}}'),
('future','swimmer','50_FR_SCY','SCY',20000,'F','2099-01-01','{}'),
('bad-date','swimmer','50_FR_SCY','SCY',19000,'F','2026-99-99','{}'),
('lcm','swimmer','50_FR_LCM','LCM',29000,'F','2026-01-01','{}'),
('inferred-time','inferred','50_FR_SCY','SCY',30000,'M','2026-01-01','{}');
do $$ begin
  assert not has_function_privilege('anon','public.coach_snapshot(date,date,date)','execute');
  assert not has_function_privilege('anon','private.coach_snapshot(date,date,date)','execute');
end $$;
set role authenticated;
select set_config('request.jwt.claims','{"sub":"72730000-0000-4000-8000-000000000001"}',false);
do $$ declare report jsonb; begin
  report := public.coach_snapshot('2027-01-14');
  assert jsonb_array_length(report->'athletes') = 3, 'Only active competitive roster and accounts';
  assert jsonb_array_length(report->'swims') = 3, 'One best per event/course/category; invalid and future dates excluded';
  assert report->>'latestSwimDate' = '2026-01-01';
  assert exists(select 1 from jsonb_array_elements(report->'athletes') a where a->>'id'='roster1' and a->>'age'='16');
  assert exists(select 1 from jsonb_array_elements(report->'athletes') a where a->>'id'='roster6' and a->>'gender'='M');
  assert exists(select 1 from jsonb_array_elements(report->'swims') s where s->>'id'='older');
  report := public.coach_snapshot('2027-01-14','2026-01-01','2026-01-01');
  assert exists(select 1 from jsonb_array_elements(report->'swims') s where s->>'id'='recent' and (s->>'officialAssumed')::boolean and s->>'sourceUrl'='https://example.com/result');
end $$;
-- Changed database rows change the next report, with no precomputed report cache.
reset role;
update private.velocity_rankable_swims set time_ms=24000 where id='recent';
set role authenticated;
do $$ declare report jsonb; begin
  report := public.coach_snapshot('2027-01-14');
  assert exists(select 1 from jsonb_array_elements(report->'swims') s where s->>'id'='recent' and s->>'timeMs'='24000');
end $$;
select set_config('request.jwt.claims','{"sub":"72730000-0000-4000-8000-000000000002"}',false);
do $$ begin perform public.coach_snapshot('2027-01-14'); end $$;
do $$ declare uid text; begin
  foreach uid in array array['72730000-0000-4000-8000-000000000003','72730000-0000-4000-8000-000000000004','72730000-0000-4000-8000-000000000005','72730000-0000-4000-8000-000000000006','72730000-0000-4000-8000-000000000099'] loop
    perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'email','christiancutter02@gmail.com','user_metadata',jsonb_build_object('email','coach@velocity-swimming.com'))::text,false);
    begin perform public.coach_snapshot('2027-01-14'); raise exception 'Unauthorized identity read report';
    exception when insufficient_privilege then null; end;
  end loop;
end $$;
reset role;
\echo 'Coach database passed'
