-- Keep the current registration projection and deferred review items available to staff.
begin;
create table private.workshare_registration_review (
  singleton boolean primary key default true check (singleton),
  revision uuid,
  source jsonb,
  decisions jsonb not null default '{}'
);
insert into private.workshare_registration_review default values;
alter table private.workshare_registration_review enable row level security;
create policy registration_staff on private.workshare_registration_review for all to authenticated
  using ((select private.is_workshare_staff())) with check ((select private.is_workshare_staff()));
revoke all on private.workshare_registration_review from public, anon, authenticated;
grant select, update on private.workshare_registration_review to authenticated, service_role;

create function public.read_workshare_registration() returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
begin
  perform private.workshare_require_staff();
  return (select jsonb_build_object('revision', revision, 'source', source, 'decisions', decisions)
    from private.workshare_registration_review where singleton);
end;
$$;

create function public.review_workshare_registration(input jsonb) returns void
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
     or action is null or action not in ('approve','archived','declined','restore','resolve') then
    raise check_violation using message = 'Invalid registration decision.';
  end if;
  if (review.decisions->change_key->>'status') is distinct from (input->>'expected') then
    raise serialization_failure using message = 'Another reviewer changed this item. Refresh the review.';
  end if;
  if action = 'approve' then
    -- The server matched identities across households. Check the same roster atomically,
    -- including new accounts, before permitting a create, update or archive.
    lock table public.workshare_accounts in exclusive mode;
    select coalesce(jsonb_object_agg(id, updated_at), '{}'::jsonb) into versions from public.workshare_accounts;
    if versions is distinct from input->'versions' then
      raise serialization_failure using message = 'The roster changed. Refresh and review the current differences.';
    end if;
    perform public.save_workshare_account(input->'save');
  end if;
  if action in ('archived','declined') then
    update private.workshare_registration_review set decisions = jsonb_set(decisions, array[change_key],
      jsonb_build_object('status', action, 'change', input->'change')) where singleton;
  else
    update private.workshare_registration_review set decisions = decisions - change_key where singleton;
  end if;
end;
$$;
revoke all on function public.read_workshare_registration(), public.review_workshare_registration(jsonb) from public, anon;
grant execute on function public.read_workshare_registration(), public.review_workshare_registration(jsonb) to authenticated, service_role;
notify pgrst, 'reload schema';
commit;
