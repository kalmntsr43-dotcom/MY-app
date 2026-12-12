CREATE OR REPLACE FUNCTION private.admin_list_platform_accounts_impl(p_limit integer, p_offset integer, p_search text, p_access_mode text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_limit integer:=least(greatest(coalesce(p_limit,25),1),100); v_offset integer:=greatest(coalesce(p_offset,0),0); v_search text:=lower(btrim(coalesce(p_search,''))); v_mode text:=coalesce(nullif(p_access_mode,''),'all');
begin
 if not public.is_current_user_app_admin() then raise exception 'subscription_admin_required' using errcode='42501'; end if;
 if coalesce(p_limit,25)<1 or coalesce(p_limit,25)>100 or coalesce(p_offset,0)<0 or coalesce(p_offset,0)>1000000 or length(v_search)>100 or v_mode not in ('all','trial','subscription','expired','blocked','expiring') then raise exception 'invalid_platform_account_query' using errcode='22023'; end if;
 return (with base as (
  select aa.user_id,u.email,aa.status,aa.trial_started_at,aa.trial_days,aa.subscription_until,aa.created_at,aa.is_test_account,exists(select 1 from public.app_admins a where a.user_id=aa.user_id) as is_admin,
   case when aa.subscription_until>now() then greatest(0,ceil(extract(epoch from (aa.subscription_until-now()))/86400.0)::integer) else greatest(0,ceil(extract(epoch from ((aa.trial_started_at+make_interval(days=>aa.trial_days))-now()))/86400.0)::integer) end as remaining_days,
   case when aa.status='blocked' then 'blocked' when aa.subscription_until>now() then 'subscription' when aa.trial_started_at+make_interval(days=>aa.trial_days)>now() then 'trial' else 'expired' end as access_mode
  from public.account_access aa join auth.users u on u.id=aa.user_id
 ), filtered as (
  select * from base b where (v_search='' or position(v_search in lower(coalesce(b.email,'')||' '||b.user_id::text))>0)
   and (v_mode='all' or b.access_mode=v_mode or (v_mode='expiring' and b.access_mode in ('trial','subscription') and b.remaining_days between 1 and 7))
 ), page as (select * from filtered order by created_at desc,user_id desc limit v_limit offset v_offset)
 select jsonb_build_object('total',(select count(*) from filtered),'limit',v_limit,'offset',v_offset,'items',coalesce((select jsonb_agg(jsonb_build_object('user_id',user_id,'email',coalesce(email,''),'status',status,'trial_started_at',trial_started_at,'trial_days',trial_days,'subscription_until',subscription_until,'remaining_days',remaining_days,'access_mode',access_mode,'created_at',created_at,'is_test_account',is_test_account,'is_admin',is_admin) order by created_at desc,user_id desc) from page),'[]'::jsonb)));
end;
$function$
;
