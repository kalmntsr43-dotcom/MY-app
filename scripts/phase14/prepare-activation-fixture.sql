\set ON_ERROR_STOP on
\if :{?PHASE14_USER_A_ID}
\else
  \echo 'Set PHASE14_USER_A_ID.'
  \quit 64
\endif
\if :{?PHASE14_USER_B_ID}
\else
  \echo 'Set PHASE14_USER_B_ID.'
  \quit 64
\endif
\if :{?PHASE14_ACTIVATION_CODE}
\else
  \echo 'Set PHASE14_ACTIVATION_CODE.'
  \quit 64
\endif

do $guard$
begin
  if left(current_database(),13) <> 'phase14_test_' then
    raise exception 'refusing_non_phase14_test_database';
  end if;
  if inet_server_addr() is not null
     and inet_server_addr() not in ('127.0.0.1'::inet, '::1'::inet) then
    raise exception 'refusing_non_local_postgres_server';
  end if;
end;
$guard$;

select (:'PHASE14_USER_A_ID'::uuid <> :'PHASE14_USER_B_ID'::uuid) as users_are_distinct \gset
\if :users_are_distinct
\else
  \echo 'Activation race requires two different Auth users.'
  \quit 64
\endif

select count(*) = 2 as users_exist
from auth.users
where id in (:'PHASE14_USER_A_ID'::uuid,:'PHASE14_USER_B_ID'::uuid) \gset
\if :users_exist
\else
  \echo 'Activation race Auth users are missing.'
  \quit 64
\endif

select count(*) = 2 as accounts_eligible
from public.account_access
where user_id in (:'PHASE14_USER_A_ID'::uuid,:'PHASE14_USER_B_ID'::uuid)
  and status='active'
  and (subscription_until > now()
    or trial_started_at + make_interval(days => trial_days) > now()) \gset
\if :accounts_eligible
\else
  \echo 'Activation race requires two active eligible accounts.'
  \quit 64
\endif

insert into public.activation_codes(
  code_hash,duration_days,max_redemptions,redeemed_count,expires_at,is_active,created_by
)
values (
  crypt(upper(:'PHASE14_ACTIVATION_CODE'), gen_salt('bf')),
  30,1,0,now() + interval '1 day',true,:'PHASE14_USER_A_ID'::uuid
);

select 'PHASE14_ACTIVATION_FIXTURE status=prepared max_redemptions=1 users=2' as result;
