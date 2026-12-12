alter table public.account_access add column if not exists is_test_account boolean not null default false;
update public.account_access set is_test_account=true where created_at <= '2026-12-12 01:35:28.877572+00'::timestamptz;
CREATE OR REPLACE FUNCTION private.admin_platform_overview_impl()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not public.is_current_user_app_admin() then raise exception 'subscription_admin_required' using errcode='42501'; end if;
 return (
 with accounts as (
   select aa.user_id, case when aa.status='blocked' then 'blocked' when aa.subscription_until>now() then 'subscription' when aa.trial_started_at+make_interval(days=>aa.trial_days)>now() then 'trial' else 'expired' end as mode, aa.created_at from public.account_access aa where not aa.is_test_account
 ), shops as (
   select s.activity,s.created_at,s.onboarding_completed,coalesce(a.mode,'unknown') as owner_mode from public.stores s left join accounts a on a.user_id=s.owner_user_id where not exists (select 1 from public.account_access t where t.user_id=s.owner_user_id and t.is_test_account)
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
$function$
;
