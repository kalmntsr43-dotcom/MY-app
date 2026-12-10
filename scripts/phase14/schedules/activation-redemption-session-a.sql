\set ON_ERROR_STOP on
\getenv test_user_id PHASE14_SESSION_A_USER_ID
\getenv test_code PHASE14_ACTIVATION_CODE
\if :{?test_user_id}
\else
  \echo 'Missing PHASE14_SESSION_A_USER_ID'
  \quit 64
\endif
\if :{?test_code}
\else
  \echo 'Missing PHASE14_ACTIVATION_CODE'
  \quit 64
\endif
set role authenticated;
select set_config('request.jwt.claim.sub', :'test_user_id', false);
select set_config('phase14.activation_code', :'test_code', false);
do $phase14$
declare
  v_code text := current_setting('phase14.activation_code');
begin
  perform public.redeem_activation_code(v_code);
  raise notice 'PHASE14_ACTIVATION_RESULT=SUCCESS';
exception
  when others then
    if sqlstate in ('22023', '23505') then
      raise notice 'PHASE14_ACTIVATION_RESULT=REJECTED';
    else
      raise;
    end if;
end
$phase14$;
