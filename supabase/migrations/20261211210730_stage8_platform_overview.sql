-- Stage 8: read-only platform overview and bounded admin directories.
begin;
create index if not exists account_access_admin_page_idx on public.account_access(created_at desc,user_id desc);
create index if not exists stores_admin_page_idx on public.stores(created_at desc,id desc);
create index if not exists store_memberships_admin_active_idx on public.store_memberships(store_id) where status='active';
create or replace function private.admin_platform_overview_impl()
returns jsonb language plpgsql stable security definer set search_path=''
as $$
begin
 if not public.is_current_user_app_admin() then raise exception 'subscription_admin_required' using errcode='42501'; end if;
 return (
 with accounts as (
   select aa.user_id, case when aa.status='blocked' then 'blocked' when aa.subscription_until>now() then 'subscription' when aa.trial_started_at+make_interval(days=>aa.trial_days)>now() then 'trial' else 'expired' end as mode, aa.created_at from public.account_access aa
 ), shops as (
   select s.activity,s.created_at,s.onboarding_completed,coalesce(a.mode,'unknown') as owner_mode from public.stores s left join accounts a on a.user_id=s.owner_user_id
 ), activity_counts as (select activity,count(*) as total from shops group by activity),
 db_stats as (select d.xact_rollback,d.deadlocks,d.blks_hit,d.blks_read from pg_catalog.pg_stat_database d where d.datname=current_database())
 select jsonb_build_object(
 'as_of',now(),
 'stores',(select jsonb_build_object('total',count(*),'new_30_days',count(*) filter(where created_at>=now()-interval '30 days'),'onboarded',count(*) filter(where onboarding_completed),'trial',count(*) filter(where owner_mode='trial'),'subscription',count(*) filter(where owner_mode='subscription'),'expired',count(*) filter(where owner_mode='expired'),'blocked',count(*) filter(where owner_mode='blocked'),'unknown',count(*) filter(where owner_mode='unknown')) from shops),
 'accounts',(select jsonb_build_object('total',count(*),'new_30_days',count(*) filter(where created_at>=now()-interval '30 days'),'trial',count(*) filter(where mode='trial'),'subscription',count(*) filter(where mode='subscription'),'expired',count(*) filter(where mode='expired'),'blocked',count(*) filter(where mode='blocked')) from accounts),
 'codes',(select jsonb_build_object('issued',count(*),'available',count(*) filter(where is_active and redeemed_count<max_redemptions and (expires_at is null or expires_at>now())),'disabled',count(*) filter(where not is_active),'monthly_issued',count(*) filter(where duration_days=30),'annual_issued',count(*) filter(where duration_days=365)) from public.activation_codes),
 'redemptions',(select jsonb_build_object('total',count(*),'monthly',count(*) filter(where c.duration_days=30),'annual',count(*) filter(where c.duration_days=365),'custom',count(*) filter(where c.duration_days not in (30,365))) from public.activation_code_redemptions r join public.activation_codes c on c.id=r.activation_code_id),
 'activities',(select coalesce(jsonb_agg(jsonb_build_object('activity',activity,'total',total) order by activity),'[]'::jsonb) from activity_counts),
 'database',(select jsonb_build_object('version',current_setting('server_version'),'size_bytes',pg_catalog.pg_database_size(current_database()),'active_connections',(select count(*) from pg_catalog.pg_stat_activity where datname=current_database() and state='active'),'transactions_rolled_back',coalesce(xact_rollback,0),'deadlocks',coalesce(deadlocks,0),'cache_hit_percent',case when coalesce(blks_hit,0)+coalesce(blks_read,0)=0 then null else round(100.0*blks_hit/(blks_hit+blks_read),1) end) from db_stats)
 ));
end;
$$;

create or replace function private.admin_list_platform_accounts_impl(p_limit integer,p_offset integer,p_search text,p_access_mode text)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare v_limit integer:=least(greatest(coalesce(p_limit,25),1),100); v_offset integer:=greatest(coalesce(p_offset,0),0); v_search text:=lower(btrim(coalesce(p_search,''))); v_mode text:=coalesce(nullif(p_access_mode,''),'all');
begin
 if not public.is_current_user_app_admin() then raise exception 'subscription_admin_required' using errcode='42501'; end if;
 if coalesce(p_limit,25)<1 or coalesce(p_limit,25)>100 or coalesce(p_offset,0)<0 or coalesce(p_offset,0)>1000000 or length(v_search)>100 or v_mode not in ('all','trial','subscription','expired','blocked','expiring') then raise exception 'invalid_platform_account_query' using errcode='22023'; end if;
 return (with base as (
  select aa.user_id,u.email,aa.status,aa.trial_started_at,aa.trial_days,aa.subscription_until,aa.created_at,
   case when aa.subscription_until>now() then greatest(0,ceil(extract(epoch from (aa.subscription_until-now()))/86400.0)::integer) else greatest(0,ceil(extract(epoch from ((aa.trial_started_at+make_interval(days=>aa.trial_days))-now()))/86400.0)::integer) end as remaining_days,
   case when aa.status='blocked' then 'blocked' when aa.subscription_until>now() then 'subscription' when aa.trial_started_at+make_interval(days=>aa.trial_days)>now() then 'trial' else 'expired' end as access_mode
  from public.account_access aa join auth.users u on u.id=aa.user_id
 ), filtered as (
  select * from base b where (v_search='' or position(v_search in lower(coalesce(b.email,'')||' '||b.user_id::text))>0)
   and (v_mode='all' or b.access_mode=v_mode or (v_mode='expiring' and b.access_mode in ('trial','subscription') and b.remaining_days between 1 and 7))
 ), page as (select * from filtered order by created_at desc,user_id desc limit v_limit offset v_offset)
 select jsonb_build_object('total',(select count(*) from filtered),'limit',v_limit,'offset',v_offset,'items',coalesce((select jsonb_agg(jsonb_build_object('user_id',user_id,'email',coalesce(email,''),'status',status,'trial_started_at',trial_started_at,'trial_days',trial_days,'subscription_until',subscription_until,'remaining_days',remaining_days,'access_mode',access_mode,'created_at',created_at) order by created_at desc,user_id desc) from page),'[]'::jsonb)));
end;
$$;

create or replace function private.admin_list_platform_stores_impl(p_limit integer,p_offset integer,p_search text,p_activity text,p_access_mode text)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare v_limit integer:=least(greatest(coalesce(p_limit,25),1),100); v_offset integer:=greatest(coalesce(p_offset,0),0); v_search text:=lower(btrim(coalesce(p_search,''))); v_activity text:=nullif(btrim(coalesce(p_activity,'')),''); v_mode text:=coalesce(nullif(p_access_mode,''),'all');
begin
 if not public.is_current_user_app_admin() then raise exception 'subscription_admin_required' using errcode='42501'; end if;
 if coalesce(p_limit,25)<1 or coalesce(p_limit,25)>100 or coalesce(p_offset,0)<0 or coalesce(p_offset,0)>1000000 or length(v_search)>100 or length(coalesce(v_activity,''))>80 or v_mode not in ('all','trial','subscription','expired','blocked','unknown') then raise exception 'invalid_platform_store_query' using errcode='22023'; end if;
 return (with base as (
  select s.id,s.owner_user_id,s.name,s.activity,s.onboarding_completed,s.created_at,s.updated_at,coalesce(u.email,'') as owner_email,
   case when aa.user_id is null then 'unknown' when aa.status='blocked' then 'blocked' when aa.subscription_until>now() then 'subscription' when aa.trial_started_at+make_interval(days=>aa.trial_days)>now() then 'trial' else 'expired' end as owner_access_mode,
   (select count(*) from public.store_memberships sm where sm.store_id=s.id and sm.status='active')::integer as active_members
  from public.stores s left join auth.users u on u.id=s.owner_user_id left join public.account_access aa on aa.user_id=s.owner_user_id
 ), filtered as (
  select * from base b where (v_search='' or position(v_search in lower(coalesce(b.name,'')||' '||coalesce(b.owner_email,'')||' '||b.owner_user_id::text))>0) and (v_activity is null or b.activity=v_activity) and (v_mode='all' or b.owner_access_mode=v_mode)
 ), page as (select * from filtered order by created_at desc,id desc limit v_limit offset v_offset)
 select jsonb_build_object('total',(select count(*) from filtered),'limit',v_limit,'offset',v_offset,'items',coalesce((select jsonb_agg(jsonb_build_object('id',id,'owner_user_id',owner_user_id,'name',name,'activity',activity,'owner_email',owner_email,'owner_access_mode',owner_access_mode,'onboarding_completed',onboarding_completed,'active_members',active_members,'created_at',created_at,'updated_at',updated_at) order by created_at desc,id desc) from page),'[]'::jsonb)));
end;
$$;

create or replace function public.admin_platform_overview() returns jsonb language sql stable security invoker set search_path='' as $$ select private.admin_platform_overview_impl(); $$;
create or replace function public.admin_list_platform_accounts(p_limit integer default 25,p_offset integer default 0,p_search text default '',p_access_mode text default 'all') returns jsonb language sql stable security invoker set search_path='' as $$ select private.admin_list_platform_accounts_impl(p_limit,p_offset,p_search,p_access_mode); $$;
create or replace function public.admin_list_platform_stores(p_limit integer default 25,p_offset integer default 0,p_search text default '',p_activity text default null,p_access_mode text default 'all') returns jsonb language sql stable security invoker set search_path='' as $$ select private.admin_list_platform_stores_impl(p_limit,p_offset,p_search,p_activity,p_access_mode); $$;

revoke all on function private.admin_platform_overview_impl(),public.admin_platform_overview() from public,anon,authenticated;
revoke all on function private.admin_list_platform_accounts_impl(integer,integer,text,text),public.admin_list_platform_accounts(integer,integer,text,text) from public,anon,authenticated;
revoke all on function private.admin_list_platform_stores_impl(integer,integer,text,text,text),public.admin_list_platform_stores(integer,integer,text,text,text) from public,anon,authenticated;
grant execute on function private.admin_platform_overview_impl(),public.admin_platform_overview() to authenticated;
grant execute on function private.admin_list_platform_accounts_impl(integer,integer,text,text),public.admin_list_platform_accounts(integer,integer,text,text) to authenticated;
grant execute on function private.admin_list_platform_stores_impl(integer,integer,text,text,text),public.admin_list_platform_stores(integer,integer,text,text,text) to authenticated;
commit;
