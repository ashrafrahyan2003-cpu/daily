-- Daily Planner 1. Run once with a SHA-256 verifier for the private Site.
-- The planner role can never insert, update or delete a Daily document.
begin;
create schema daily_bridge;
revoke all on schema daily_bridge from public, anon, authenticated;
create table daily_bridge.links (
  viewer text primary key, owner uuid unique, nonce uuid unique, expires timestamptz, zone text
);
create table daily_bridge.drafts (
  id uuid primary key default gen_random_uuid(), viewer text references daily_bridge.links on delete cascade,
  rev text not null, commands text not null, refs jsonb not null, expires timestamptz not null,
  opened boolean not null default false
);
revoke all on all tables in schema daily_bridge from public,anon,authenticated;
create function daily_bridge.keep(doc jsonb, keys text[]) returns jsonb
language sql immutable set search_path='' as $$
 select coalesce(jsonb_object_agg(k,v),'{}') from jsonb_each(case when jsonb_typeof(doc)='object' then doc else '{}' end) as fields(k,v) where k=any(keys)
$$;
create function daily_bridge.projection(who uuid, tz text, stats boolean default false) returns jsonb
language sql stable set search_path='' as $$
 with bounds as (select (now() at time zone tz)::date as today),
 src as (
   select id,data from public.docs where user_id=who and
    (id in ('timer','cfg','calendar-colors') or id like 's-%' or id like 'activity-%' or
      id ~ '^d-[0-9]{4}-[0-9]{2}-[0-9]{2}$')
 ), days as (
   select substr(id,3) as day,data from src,bounds where id like 'd-%' and
   (substr(id,3) between (today - (case when stats then 30 else 7 end))::text and (today+7)::text
     or exists(select from jsonb_array_elements(case when jsonb_typeof(data->'plan')='array' then data->'plan' else '[]' end) it where it->>'untilDay'>=today::text and it->>'date'<= (today+7)::text))
 ), plans as (
   select day,coalesce(jsonb_agg(
    case when stats then daily_bridge.keep(x,array['id','date','cat','at','len','done','fixed','legacy','estimate','removed']) ||
      jsonb_build_object('moves',(select count(*) from jsonb_array_elements(case when jsonb_typeof(x->'history')='array' then x->'history' else '[]' end) h where h->>'type'='moved'))
    else daily_bridge.keep(x,array['id','date','title','cat','at','len','done','fixed','step','flag','legacy','removed','untilDay','allDay','travel','rules','estimate','recovery','series','attendance']) ||
      jsonb_build_object('original',daily_bridge.keep(x->'history'->0,array['at','date','len','allDay','untilDay']))
    end order by ord) filter(where x is not null and (not stats or day<(select today::text from bounds))),'[]') as items
   from days left join lateral jsonb_array_elements(case when jsonb_typeof(data->'plan')='array' then data->'plan' else '[]' end) with ordinality as el(x,ord) on true group by day
 ), payload as (
  select jsonb_build_object('zone',tz,'date',today,
    'calendar',coalesce((select jsonb_object_agg(day,case when stats then jsonb_build_object('plan',items)
      else daily_bridge.keep(data,array['tt','ticks']) || case when jsonb_typeof(data->'plan')='array' then jsonb_build_object('plan',items) else '{}'::jsonb end end)
      from days join plans using(day)),'{}'),
    'timer',case when not stats then (select daily_bridge.keep(data,array['task','first','tgt','paused','at','acc','segments']) from src where id='timer') end,
    'cfg',case when not stats then (select daily_bridge.keep(data,array['tt','cats','organizer']) from src where id='cfg') end,
    'colors',case when not stats then (select data from src where id='calendar-colors') end,
    'logs',coalesce((select jsonb_agg(daily_bridge.keep(data,array['task','activeMs','ms','start','mins','cat'])||jsonb_build_object('focus',id like 's-%') order by id)
      from src where (id like 's-%' or id like 'activity-%') and
       (data->>'task' in (select item->>'id' from plans, jsonb_array_elements(case when jsonb_typeof(items)='array' then items else '[]' end) item)
        or (stats and data->>'start' ~ '^[0-9]{10,15}$' and (data->>'start')::numeric >= extract(epoch from now()-interval '32 days')*1000))),'[]')
    ) as obj from bounds
 )
 select obj||jsonb_build_object('revision','R'||substr(encode(sha256(convert_to(obj::text,'UTF8')),'hex'),1,32)) from payload
$$;

create function public.daily_planner_api(pass text, viewer_key text, op text, args jsonb default '{}')
 returns jsonb language plpgsql security definer set search_path='' as $$
declare l daily_bridge.links; p jsonb; d daily_bridge.drafts; code uuid;
begin
 if pass is null or encode(sha256(convert_to(pass,'UTF8')),'hex') <> '__VERIFIER__' or
    viewer_key is null or viewer_key !~ '^[a-f0-9]{64}$' then raise exception 'Denied'; end if;
 select * into l from daily_bridge.links where viewer=viewer_key for update;
 if op='status' then return jsonb_build_object('connected',l.owner is not null,'zone',l.zone); end if;
 if op='pair' and l.owner is null then
   delete from daily_bridge.links where owner is null and expires<now();
   code:=gen_random_uuid();
   insert into daily_bridge.links(viewer,nonce,expires) values(viewer_key,code,now()+interval '10 minutes')
     on conflict(viewer) do update set nonce=excluded.nonce,expires=excluded.expires where daily_bridge.links.owner is null;
   return jsonb_build_object('code',code);
 end if;
 if l.owner is null then return jsonb_build_object('error','Connect Daily first'); end if;
 if op='disconnect' then delete from daily_bridge.links where viewer=viewer_key; return '{"connected":false}'; end if;
 if op='insights' then return daily_bridge.projection(l.owner,l.zone,true); end if;
 p:=daily_bridge.projection(l.owner,l.zone);
 if op='plan' then return p; end if;
 if op='receipt' then
   select * into d from daily_bridge.drafts where id=(args->>'id')::uuid and viewer=viewer_key;
   if d.id is null then raise exception 'No proposal'; end if;
   return jsonb_build_object('applied',exists(select from public.docs a, jsonb_array_elements(case when jsonb_typeof(a.data->'plan')='array' then a.data->'plan' else '[]' end) x,
      jsonb_array_elements(case when jsonb_typeof(x->'history')='array' then x->'history' else '[]' end) h where a.user_id=l.owner and a.id like 'd-%' and h->>'aiRevision'='R'||replace(d.id::text,'-','')),
     'valid',d.rev=p->>'revision' and d.expires>now(),'opened',d.opened);
 end if;
 if op is distinct from 'draft' or args->>'revision' is distinct from p->>'revision' then return jsonb_build_object('error','Plan changed. Read the schedule again.'); end if;
 if length(args->>'commands')>12000 or jsonb_typeof(args->'refs')<>'object' then raise exception 'Invalid proposal';end if;
 delete from daily_bridge.drafts where viewer=viewer_key and expires<now()-interval '7 days';
 select * into d from daily_bridge.drafts where viewer=viewer_key and rev=p->>'revision'
   and commands=args->>'commands' and refs=args->'refs' and expires>now();
 if d.id is null then
   insert into daily_bridge.drafts(viewer,rev,commands,refs,expires) values
     (viewer_key,p->>'revision',args->>'commands',args->'refs',now()+interval '45 minutes') returning * into d;
 end if;
 return jsonb_build_object('id',d.id);
end $$;
revoke all on function public.daily_planner_api(text,text,text,jsonb) from public,authenticated;
grant execute on function public.daily_planner_api(text,text,text,jsonb) to anon;

-- Only a logged-in Daily client can opt in, inspect a proposal or disconnect.
create function public.daily_planner_client(op text, code uuid default null, tz text default null)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); l daily_bridge.links; p jsonb; d daily_bridge.drafts;
begin
 if u is null then raise exception 'Sign in first';end if;
 if op='connect' then
   if not exists(select from pg_catalog.pg_timezone_names where name=tz) then raise exception 'Invalid time zone';end if;
   update daily_bridge.links set owner=u,nonce=null,expires=null,zone=tz
    where nonce=code and expires>now() and owner is null returning * into l;
   if l.owner is null then raise exception 'Connection link expired';end if;
   return '{"connected":true}';
 end if;
 select * into l from daily_bridge.links where owner=u for update;
 if op='status' then return jsonb_build_object('connected',l.owner is not null,'zone',l.zone); end if;
 if l.owner is null then raise exception 'Connect Daily first';end if;
 if op='disconnect' then delete from daily_bridge.links where owner=u; return '{"connected":false}';end if;
 select * into d from daily_bridge.drafts where id=code and viewer=l.viewer;
 if d.id is null then raise exception 'No proposal';end if;
 if op='undo' then return jsonb_build_object('batch','R'||replace(code::text,'-',''));end if;
 p:=daily_bridge.projection(u,l.zone);
 if d.expires<=now() or d.rev<>p->>'revision' or tz is distinct from l.zone then raise exception 'Stale proposal';end if;
 if op='review' then
   update daily_bridge.drafts set opened=true where id=code;
   return jsonb_build_object('batch','R'||replace(code::text,'-',''),'refs',d.refs,'commands',d.commands,'date',p->>'date');
 end if;
 if op='validate' then return '{"valid":true}';end if;
 raise exception 'Invalid operation';
end $$;
revoke all on function public.daily_planner_client(text,uuid,text) from public,anon;
grant execute on function public.daily_planner_client(text,uuid,text) to authenticated;
notify pgrst,'reload schema';
commit;
