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

do $fixture$
begin
  if :'PHASE14_USER_A_ID'::uuid = :'PHASE14_USER_B_ID'::uuid then
    raise exception 'activation_race_requires_two_distinct_users';
  end if;
  if not exists (
    select 1 from auth.users
    where id in (:'PHASE14_USER_A_ID'::uuid, :'PHASE14_USER_B_ID'::uuid)
    group by 1 having count(*) = 2
  ) then
    raise exception 'activation_race_auth_users_missing';
  end if;
  if exists (
    select 1 from public.account_access
    where user_id in (:'PHASE14_USER_A_ID'::uuid, :'PHASE14_USER_B_ID'::uuid)
      and (status <> 'active'
        or not (subscription_until > now()
          or trial_started_at + make_interval(days => trial_days) > now()))
  ) then
    raise exception 'activation_race_requires_two_eligible_accounts';
  end if;
end;
$fixture$;

insert into public.activation_codes(
  code_hash,duration_days,max_redemptions,redeemed_count,expires_at,is_active,created_by
)
values (
  crypt(upper(:'PHASE14_ACTIVATION_CODE'), gen_salt('bf')),
  30,1,0,now() + interval '1 day',true,:'PHASE14_USER_A_ID'::uuid
);

select 'PHASE14_ACTIVATION_FIXTURE status=prepared max_redemptions=1 users=2' as result;
