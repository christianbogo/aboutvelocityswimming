-- One document per campaign keeps shared copy and individual edits in one
-- atomic revision. Only the two guarded RPCs can read or change this data.
create table private.email_campaigns (
  owner_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default clock_timestamp(),
  content jsonb not null,
  primary key (owner_id, id)
);

create table private.email_connections (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  expires_at timestamptz not null
);

alter table private.email_campaigns enable row level security;
alter table private.email_connections enable row level security;
revoke all on private.email_campaigns, private.email_connections
  from public, anon, authenticated, service_role;

-- Called only inside the private definer functions. The request's database
-- role survives SECURITY DEFINER. Never trust a role or address in user metadata.
create function private.require_email_owner(p_token text) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  actor uuid;
  session_claim text;
begin
  if current_setting('role', true) = 'authenticated' and p_token is null then
    -- A signed JWT can outlive sign-out. Require the exact live session for
    -- browser access, including issuing or replacing an MCP credential.
    session_claim := auth.jwt()->>'session_id';
    if pg_input_is_valid(session_claim, 'uuid') then
      select s.user_id into actor from auth.sessions s
      where s.id = session_claim::uuid and s.user_id = auth.uid()
        and (s.not_after is null or s.not_after > clock_timestamp());
    end if;
  elsif current_setting('role', true) = 'anon' and auth.uid() is null
    and p_token ~ '^vem_[A-Za-z0-9_-]{43}$' then
    -- Serialize in-flight token operations with rotation and revocation.
    select owner_id into actor from private.email_connections
      where token_hash = sha256(convert_to(p_token, 'UTF8'))
        and expires_at > clock_timestamp()
      for share;
  end if;
  if actor is null or not exists (
    select 1 from auth.users u where u.id = actor
      and lower(btrim(u.email)) = 'christiancutter02@gmail.com'
      and u.email_confirmed_at is not null and u.is_anonymous is false
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= clock_timestamp())
  ) then
    raise insufficient_privilege using message = 'Email access denied.';
  end if;
  return actor;
end $$;
revoke all on function private.require_email_owner(text) from public, anon, authenticated, service_role;

-- Keep direct RPC writes readable by the application's z.uuid() and z.string()
-- validators. JavaScript counts non-BMP characters as two UTF-16 code units.
create function private.valid_email_id(value text) returns boolean
language sql immutable strict security invoker set search_path = '' as $$
  select value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or value in ('00000000-0000-0000-0000-000000000000', 'ffffffff-ffff-ffff-ffff-ffffffffffff');
$$;
create function private.valid_email_text(value text, max_units integer, single_line boolean) returns boolean
language sql immutable strict security invoker set search_path = '' as $$
  select (not single_line or value !~ U&'[\0001-\001F\007F-\009F\2028\2029]')
    and length(value) + regexp_count(value, U&'[\+010000-\+10FFFF]') <= max_units;
$$;
revoke all on function private.valid_email_id(text), private.valid_email_text(text,integer,boolean)
  from public, anon, authenticated, service_role;

-- Drafts can be incomplete. Enforce the storage contract even for direct RPCs.
create function private.valid_email_campaign(doc jsonb) returns boolean
language plpgsql immutable security invoker set search_path = '' as $$
declare
  shared jsonb := doc->'shared';
  drafts jsonb := doc->'drafts';
  shared_keys text[] := array['from','cc','bcc','subject','body'];
  limits jsonb := '{"from":320,"cc":2000,"bcc":2000,"subject":500,"body":30000,
                    "id":36,"to":2000,"name":150,"note":10000}';
begin
  if jsonb_typeof(doc) is distinct from 'object' or octet_length(doc::text) > 3145728
    or jsonb_typeof(doc->'name') is distinct from 'string'
    or not private.valid_email_text(doc->>'name', 120, true)
    -- Remaining ECMAScript whitespace after single-line control checks.
    or doc->>'name' ~ U&'^[ \00A0\1680\2000-\200A\202F\205F\3000\FEFF]*$'
    or jsonb_typeof(shared) is distinct from 'object'
    or jsonb_typeof(drafts) is distinct from 'array' then
    return false;
  end if;
  if doc - array['name','shared','drafts'] <> '{}'::jsonb
    or not (shared ?& shared_keys) or shared - shared_keys <> '{}'::jsonb
    or jsonb_array_length(drafts) > 200 then
    return false;
  end if;
  if exists (
    select 1 from jsonb_array_elements(drafts) d
    where jsonb_typeof(d) <> 'object' or not (d ?& array['id','to','name','note'])
      or not private.valid_email_id(d->>'id')
      or (d ? 'done' and jsonb_typeof(d->'done') <> 'boolean')
  ) or (select count(distinct lower(d->>'id')) from jsonb_array_elements(drafts) d)
       <> jsonb_array_length(drafts) then
    return false;
  end if;
  return not exists (
    select 1 from jsonb_array_elements(jsonb_build_array(shared) || drafts) item,
      lateral jsonb_each(item) field
    where field.key <> 'done' and (
      not (limits ? field.key) or jsonb_typeof(field.value) <> 'string'
      or not private.valid_email_text(
        field.value #>> '{}', (limits->>field.key)::integer, field.key not in ('body','note')
      )
    )
  );
end $$;
revoke all on function private.valid_email_campaign(jsonb) from public, anon, authenticated, service_role;

-- Only the owner's signed-in session can manage the single connection. The
-- one-time plaintext credential is generated outside the database.
create function private.email_connection(p_action text, p_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.require_email_owner(null);
  expiry timestamptz;
begin
  if p_action = 'rotate' and p_hash ~ '^[0-9a-f]{64}$' then
    insert into private.email_connections(owner_id, token_hash, expires_at)
    values (actor, decode(p_hash, 'hex'), clock_timestamp() + interval '30 days')
    on conflict (owner_id) do update set token_hash = excluded.token_hash, expires_at = excluded.expires_at
    returning expires_at into expiry;
  elsif p_action = 'revoke' and p_hash is null then
    delete from private.email_connections where owner_id = actor;
  elsif p_action = 'status' and p_hash is null then
    select expires_at into expiry from private.email_connections
    where owner_id = actor and expires_at > clock_timestamp();
  else
    raise invalid_parameter_value using message = 'Invalid Email connection request.';
  end if;
  return jsonb_build_object('expiresAt', expiry);
end $$;

create function public.email_connection(p_action text, p_hash text default null) returns jsonb
language sql security invoker set search_path = '' as $$
  select private.email_connection(p_action, p_hash);
$$;
revoke all on function private.email_connection(text,text), public.email_connection(text,text)
  from public, anon, authenticated, service_role;
grant execute on function private.email_connection(text,text), public.email_connection(text,text)
  to authenticated;

create function private.email_workspace(p_action text, p_id uuid, p_revision integer, p_content jsonb, p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.require_email_owner(p_token);
  campaign private.email_campaigns%rowtype;
begin
  if p_action = 'authorize' then
    return 'true'::jsonb;
  elsif p_action = 'list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'name', content->>'name', 'revision', revision,
        'updatedAt', updated_at, 'count', jsonb_array_length(content->'drafts')
      ) order by updated_at desc, id)
      from private.email_campaigns where owner_id = actor
    ), '[]'::jsonb);
  elsif p_id is null or not private.valid_email_id(p_id::text)
    or p_action is null or p_action not in ('get', 'save') then
    raise invalid_parameter_value using message = 'Invalid Email campaign request.';
  end if;

  if p_action = 'get' then
    select * into campaign from private.email_campaigns where owner_id = actor and id = p_id;
    if not found then
      raise no_data_found using message = 'Email campaign not found.';
    end if;
  else
    if p_revision is null or p_revision < 0 or not private.valid_email_campaign(p_content) then
      raise invalid_parameter_value using message = 'Invalid Email campaign or revision.';
    end if;
    if p_revision > 0 then
      select * into campaign from private.email_campaigns
        where owner_id = actor and id = p_id for update;
      if not found then
        raise no_data_found using message = 'Email campaign not found.';
      elsif campaign.revision <> p_revision then
        raise serialization_failure using message = 'Email campaign changed.';
      end if;
    end if;
    -- On creation the previous set is empty. A token may add, revise and
    -- reopen drafts, but only a person can remove or mark them complete.
    if p_token is not null and exists (
      select 1 from jsonb_array_elements(campaign.content->'drafts') prior(draft)
      full join jsonb_array_elements(p_content->'drafts') proposed(draft)
        on prior.draft->>'id' = proposed.draft->>'id'
      where proposed.draft is null
        or (proposed.draft->>'done' = 'true' and prior.draft->>'done' is distinct from 'true')
    ) then
      raise insufficient_privilege using message = 'Only the owner can remove or complete a draft.';
    end if;
    if p_revision = 0 then
      insert into private.email_campaigns(owner_id, id, content) values (actor, p_id, p_content)
        on conflict do nothing returning * into campaign;
      if not found then
        raise serialization_failure using message = 'Email campaign already exists.';
      end if;
    else
      update private.email_campaigns
      set content = p_content, revision = revision + 1, updated_at = clock_timestamp()
      where owner_id = actor and id = p_id
      returning * into campaign;
    end if;
  end if;
  return jsonb_build_object(
    'id', campaign.id, 'revision', campaign.revision,
    'updatedAt', campaign.updated_at, 'content', campaign.content
  );
end $$;

create function public.email_workspace(
  p_action text, p_id uuid default null, p_revision integer default null,
  p_content jsonb default null, p_token text default null
) returns jsonb language sql security invoker set search_path = '' as $$
  select private.email_workspace(p_action, p_id, p_revision, p_content, p_token);
$$;
revoke all on function private.email_workspace(text,uuid,integer,jsonb,text),
  public.email_workspace(text,uuid,integer,jsonb,text) from public, anon, authenticated, service_role;
grant execute on function private.email_workspace(text,uuid,integer,jsonb,text),
  public.email_workspace(text,uuid,integer,jsonb,text) to anon, authenticated;

notify pgrst, 'reload schema';
