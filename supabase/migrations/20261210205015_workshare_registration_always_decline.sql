-- Keep exact field-change preferences alongside the existing deferred decisions.
-- Uploads retain all decisions; the server matches ruleKeys to account/athlete IDs
-- and the exact before/after values when projecting subsequent exports.
begin;

create or replace function public.review_workshare_registration(input jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  review private.workshare_registration_review%rowtype;
  action text := input->>'action';
  change_key text := input->>'key';
  versions jsonb;
begin
  perform private.workshare_require_staff();
  select * into strict review from private.workshare_registration_review where singleton for update;
  if review.revision is distinct from (input->>'revision')::uuid then
    raise serialization_failure using message = 'The registration export changed. Refresh the review.';
  end if;
  if action = 'upload' then
    if jsonb_typeof(input->'source'->'rows') is distinct from 'array'
       or jsonb_array_length(input->'source'->'rows') not between 1 and 5000 then
      raise check_violation using message = 'Choose a registration export with 1 to 5,000 rows.';
    end if;
    update private.workshare_registration_review set revision=gen_random_uuid(), source=input->'source' where singleton;
    return;
  end if;
  if review.revision is null or change_key is null or change_key !~ '^[0-9a-f]{64}$'
     or action is null or action not in ('approve','archived','declined','always_declined','restore','resolve') then
    raise check_violation using message = 'Invalid registration decision.';
  end if;
  if (review.decisions->change_key->>'status') is distinct from (input->>'expected') then
    raise serialization_failure using message = 'Another reviewer changed this item. Refresh the review.';
  end if;
  -- A field rule can affect other proposal keys. New clients protect the entire
  -- decision snapshot, including rules saved by another reviewer after loading.
  if input ? 'expectedDecisions' and review.decisions is distinct from input->'expectedDecisions' then
    raise serialization_failure using message = 'The registration decisions changed. Refresh the review.';
  end if;
  if action = 'always_declined' then
    if jsonb_typeof(input->'change') is distinct from 'object'
       or input->'change'->>'key' is distinct from change_key
       or jsonb_typeof(input->'change'->'ruleKeys') is distinct from 'array' then
      raise check_violation using message = 'Choose an exact registration change to always decline.';
    end if;
    if jsonb_array_length(input->'change'->'ruleKeys') = 0
       or exists (
         select 1 from jsonb_array_elements(input->'change'->'ruleKeys') as rule(value)
         where jsonb_typeof(value) is distinct from 'string'
           or value #>> '{}' !~ '^[0-9a-f]{64}$'
       ) then
      raise check_violation using message = 'Invalid registration decline rules.';
    end if;
  end if;
  if action = 'approve' then
    -- Retain the existing atomic roster check before applying any roster write.
    lock table public.workshare_accounts in exclusive mode;
    select coalesce(jsonb_object_agg(id, updated_at), '{}'::jsonb) into versions from public.workshare_accounts;
    if versions is distinct from input->'versions' then
      raise serialization_failure using message = 'The roster changed. Refresh and review the current differences.';
    end if;
    perform public.save_workshare_account(input->'save');
  end if;
  if action in ('archived','declined','always_declined') then
    update private.workshare_registration_review set decisions = jsonb_set(decisions, array[change_key],
      jsonb_build_object('status', action, 'change', input->'change')) where singleton;
  else
    update private.workshare_registration_review set decisions = decisions - change_key where singleton;
  end if;
end;
$$;

revoke all on function public.review_workshare_registration(jsonb) from public, anon;
grant execute on function public.review_workshare_registration(jsonb) to authenticated, service_role;
notify pgrst, 'reload schema';
commit;
