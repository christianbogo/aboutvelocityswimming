-- Data browser filters apply to the full record set before pagination.
-- This predicate reads only its arguments; the existing owner-gated RPC remains
-- the only public entry point and retains get/save semantics and permissions.
create function private.result_matches_filters(kind text, body jsonb, filters jsonb)
returns boolean language sql stable set search_path='' as $function$
 select
  (coalesce(filters->>'gender','')='' or
    case when kind='standard' then exists (
      select 1 from jsonb_each(coalesce(body->'cuts','{}')) c
      where (coalesce(filters->>'course','')='' or c.key=filters->>'course')
        and (c.value ? (filters->>'gender')
          or (filters->>'gender' in ('X','Mixed') and (c.value ? 'X' or c.value ? 'Mixed')))
    ) else body->>'gender'=filters->>'gender' end)
  and (coalesce(filters->>'course','')='' or
    case when kind='standard' then coalesce(body->'cuts','{}') ? (filters->>'course')
      else body->>'course'=filters->>'course' end)
  and (coalesce(filters->>'status','')='' or body->>'status'=filters->>'status')
  and (coalesce(filters->>'stroke','')='' or body->>'stroke'=filters->>'stroke')
  and (coalesce(filters->>'distance','')='' or body->>'distance'=filters->>'distance')
  and (coalesce(filters->>'round','')='' or body->>'round'=filters->>'round')
  and (coalesce(filters->>'official','')='' or coalesce(body->>'isOfficial','true')=filters->>'official')
  and (coalesce(filters->>'birthYear','')='' or left(body->>'dob',4)=filters->>'birthYear')
  and (coalesce(filters->>'hasBirthday','')='' or
    (nullif(body->>'dob','') is not null)::text=filters->>'hasBirthday')
  and (coalesce(filters->>'hasSanction','')='' or
    (nullif(btrim(body->>'sanctionNumber'),'') is not null)::text=filters->>'hasSanction')
  and (coalesce(filters->>'location','')='' or
    position(lower(filters->>'location') in lower(coalesce(body->>'location','')))>0)
  and (coalesce(filters->>'category','')='' or body->>'category'=filters->>'category')
  and (coalesce(filters->>'governingBody','')='' or
    position(lower(filters->>'governingBody') in lower(coalesce(body->>'governingBody','')))>0)
  and (coalesce(filters->>'seasonYears','')='' or
    position(lower(filters->>'seasonYears') in lower(coalesce(body->>'seasonYears','')))>0)
  and (coalesce(filters->>'startDate','')='' or
    case when kind='meet' then coalesce(nullif(body->>'endsOn',''),nullif(body->>'endDate',''),nullif(body#>>'{dates,endDate}',''),nullif(body->>'startsOn',''),nullif(body->>'startDate',''),body#>>'{dates,startDate}')
      else body#>>'{meet,date}' end >= filters->>'startDate')
  and (coalesce(filters->>'endDate','')='' or
    case when kind='meet' then coalesce(nullif(body->>'startsOn',''),nullif(body->>'startDate',''),body#>>'{dates,startDate}')
      else body#>>'{meet,date}' end <= filters->>'endDate')
  and (coalesce(filters->>'validity','')='' or
    case filters->>'validity'
      when 'current' then coalesce(nullif(body->>'effectiveDate',''),'0001-01-01') <= (now() at time zone 'America/Los_Angeles')::date::text
        and coalesce(nullif(body->>'expirationDate',''),'9999-12-31') >= (now() at time zone 'America/Los_Angeles')::date::text
      when 'upcoming' then body->>'effectiveDate' > (now() at time zone 'America/Los_Angeles')::date::text
      when 'expired' then nullif(body->>'expirationDate','') < (now() at time zone 'America/Los_Angeles')::date::text
      else false end);
$function$;
revoke all on function private.result_matches_filters(text,jsonb,jsonb) from public,anon,authenticated;

create or replace function public.manage_result_records(input jsonb) returns jsonb
language plpgsql security definer set search_path='' set statement_timeout='45s' as $$
declare kind text:=input->>'kind'; rid text:=input->>'id'; body jsonb; tab text; rows jsonb; offset_n integer:=coalesce((input->>'offset')::int,0); query text:=coalesce(input->>'search',''); related jsonb; saved jsonb; parent_id text:=nullif(input->>'parentRelayId','');
begin
 if not private.is_data_owner() then raise insufficient_privilege using message='Only the data owner can manage records.'; end if;
 if kind is null or kind not in ('swim','relay','athlete','meet','standard') or offset_n<0 or offset_n>1000000 or length(query)>100 then raise invalid_parameter_value; end if;
 if input->>'action'='save' then
  if input ? 'related' and (kind<>'relay' or jsonb_typeof(input->'related') is distinct from 'array' or jsonb_array_length(input->'related')>10) then raise invalid_parameter_value using message='Save at most ten linked first-leg corrections with a relay.'; end if;
  if input ? 'related' then set constraints public.relay_leadoff_children_consistent deferred; end if;
  saved:=private.save_result_record(kind,rid,input->'data',input->>'version',jsonb_build_object('method','manual'));
  for related in select * from jsonb_array_elements(coalesce(input->'related','[]')) loop
   if related#>>'{data,parentRelayResultId}' is distinct from rid or not exists(select 1 from public.swims where id=related#>>'{data,id}' and parent_relay_result_id=rid) then raise invalid_parameter_value using message='A related correction must belong to this relay.'; end if;
   perform private.save_result_record('swim',related#>>'{data,id}',related->'data',related->>'version',jsonb_build_object('method','manual','relatedRelay',rid));
  end loop;
  if input ? 'related' then set constraints public.relay_leadoff_children_consistent immediate; end if;
  return saved;
 elsif input->>'action'='get' then
  body:=private.result_record(kind,rid);
  if body is null then raise no_data_found using message='Record not found.'; end if;
  return jsonb_build_object('id',rid,'data',body,'version',md5(body::text));
 elsif input->>'action' is distinct from 'list' then raise invalid_parameter_value; end if;
 tab:=split_part(private.result_path(kind,''),'/',1);
 if kind='athlete' then
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'data',data,'version',md5(data::text))),'[]') into rows
  from (select a.id,private.athlete_snapshot(a.data,a.person_id,a.group_id) data from public.athletes a join public.people p on p.id=a.person_id
    where private.result_matches_filters('athlete', a.data, coalesce(input->'filters','{}')) and (query='' or p.name ilike '%'||query||'%' or a.id=query) order by p.name,a.id limit 51 offset offset_n) found;
 else
  execute format('select coalesce(jsonb_agg(jsonb_build_object(''id'',id,''data'',data,''version'',md5(data::text))),''[]'') from (select id,data from public.%I where private.result_matches_filters($4,data,$5) and ($3 is null or ($4=''swim'' and data->>''parentRelayResultId''=$3)) and ($1='''' or id=$1 or coalesce(data->>''name'',data#>>''{meet,name}'','''') ilike ''%%''||$1||''%%'' or trim(coalesce(data#>>''{athleteName,first}'','''')||'' ''||coalesce(data#>>''{athleteName,last}'','''')) ilike ''%%''||$1||''%%'') order by id limit 51 offset $2) found',tab) into rows using query,offset_n,parent_id,kind,coalesce(input->'filters','{}');
 end if;
 return jsonb_build_object('rows',case when jsonb_array_length(rows)>50 then rows-50 else rows end,'hasMore',jsonb_array_length(rows)>50);
end; $$;
revoke all on function public.manage_result_records(jsonb) from public,anon;
grant execute on function public.manage_result_records(jsonb) to authenticated;

