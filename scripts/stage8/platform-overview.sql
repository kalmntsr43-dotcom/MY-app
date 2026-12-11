-- Stage 8 candidate: read-only platform aggregates, no tenant financial data.
begin;
create or replace function private.admin_platform_overview_impl()
returns jsonb language plpgsql stable security definer set search_path=''
as $$
begin
 if not public.is_current_user_app_admin() then raise exception 'subscription_admin_required' using errcode='42501'; end if;
 return (
 with accounts as (
   select aa.user_id, case when aa.status='blocked' then 'blocked'
   when aa.subscription_until>now() then 'subscription'
   when aa.trial_started_at+make_interval(days=>aa.trial_days)>now() then 'trial'
   else 'expired' end as mode, aa.created_at
   from public.account_access aa
 ), shops as (
   select s.activity,s.created_at,s.onboarding_completed,coalesce(a.mode,'unknown') as owner_mode
   from public.stores s left join accounts a on a.user_id=s.owner_user_id
 ), activity_counts as (
   select activity,count(*) as total from shops group by activity
 )
 select jsonb_build_object(
   'as_of',now(),
   'stores', (select jsonb_build_object('total',count(*),'new_30_days',count(*) filter(where created_at>=now()-interval '30 days'),'onboarded',count(*) filter(where onboarding_completed),'trial',count(*) filter(where owner_mode='trial'),'subscription',count(*) filter(where owner_mode='subscription'),'expired',count(*) filter(where owner_mode='expired'),'blocked',count(*) filter(where owner_mode='blocked'),'unknown',count(*) filter(where owner_mode='unknown')) from shops),
   'accounts',(select jsonb_build_object('total',count(*),'new_30_days',count(*) filter(where created_at>=now()-interval '30 days'),'trial',count(*) filter(where mode='trial'),'subscription',count(*) filter(where mode='subscription'),'expired',count(*) filter(where mode='expired'),'blocked',count(*) filter(where mode='blocked')) from accounts),
   'codes',(select jsonb_build_object('issued',count(*),'available',count(*) filter(where is_active and redeemed_count<max_redemptions and (expires_at is null or expires_at>now())),'disabled',count(*) filter(where not is_active),'monthly_issued',count(*) filter(where duration_days=30),'annual_issued',count(*) filter(where duration_days=365)) from public.activation_codes),
   'redemptions',(select jsonb_build_object('total',count(*),'monthly',count(*) filter(where c.duration_days=30),'annual',count(*) filter(where c.duration_days=365),'custom',count(*) filter(where c.duration_days not in (30,365))) from public.activation_code_redemptions r join public.activation_codes c on c.id=r.activation_code_id),
   'activities',(select coalesce(jsonb_agg(jsonb_build_object('activity',activity,'total',total) order by activity),'[]'::jsonb) from activity_counts)
 ));
end;
$$;
create or replace function public.admin_platform_overview()
returns jsonb language sql stable security invoker set search_path=''
as $$ select private.admin_platform_overview_impl(); $$;
revoke all on function private.admin_platform_overview_impl(),public.admin_platform_overview() from public,anon,authenticated;
grant execute on function private.admin_platform_overview_impl(),public.admin_platform_overview() to authenticated;
commit;
