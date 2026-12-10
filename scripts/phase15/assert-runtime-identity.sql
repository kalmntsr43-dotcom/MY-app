\set ON_ERROR_STOP on
\if :{?PHASE15_ACTOR_ID}
\else
  \echo 'Missing PHASE15_ACTOR_ID'
  \quit 64
\endif
\if :{?PHASE15_EXPECTED_ROLE}
\else
  \echo 'Missing PHASE15_EXPECTED_ROLE'
  \quit 64
\endif
\if :{?PHASE15_EXPECTED_MEMBER}
\else
  \echo 'Missing PHASE15_EXPECTED_MEMBER'
  \quit 64
\endif
\if :{?PHASE15_EXPECTED_MANAGER}
\else
  \echo 'Missing PHASE15_EXPECTED_MANAGER'
  \quit 64
\endif
\if :{?PHASE15_EXPECTED_ADMIN}
\else
  \echo 'Missing PHASE15_EXPECTED_ADMIN'
  \quit 64
\endif
\if :{?PHASE15_EXPECTED_ALLOWED}
\else
  \echo 'Missing PHASE15_EXPECTED_ALLOWED'
  \quit 64
\endif
\if :{?PHASE15_OUTSIDER_ID}
\else
  \echo 'Missing PHASE15_OUTSIDER_ID'
  \quit 64
\endif

begin;
set role authenticated;
select set_config('request.jwt.claim.sub', :'PHASE15_ACTOR_ID', true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims',
  jsonb_build_object('sub',:'PHASE15_ACTOR_ID','role','authenticated','aud','authenticated')::text,true);
select set_config('phase15.store_id',:'PHASE15_STORE_ID',true);
select set_config('phase15.product_id',:'PHASE15_PRODUCT_ID',true);
select set_config('phase15.outsider_id',:'PHASE15_OUTSIDER_ID',true);
select set_config('phase15.expected_role',:'PHASE15_EXPECTED_ROLE',true);
select set_config('phase15.expected_member',:'PHASE15_EXPECTED_MEMBER',true);
select set_config('phase15.expected_manager',:'PHASE15_EXPECTED_MANAGER',true);
select set_config('phase15.expected_admin',:'PHASE15_EXPECTED_ADMIN',true);
select set_config('phase15.expected_allowed',:'PHASE15_EXPECTED_ALLOWED',true);

do $assert$
declare
  v_store uuid := current_setting('phase15.store_id')::uuid;
  v_product uuid := current_setting('phase15.product_id')::uuid;
  v_role text := current_setting('phase15.expected_role');
  v_member boolean := current_setting('phase15.expected_member')::boolean;
  v_manager boolean := current_setting('phase15.expected_manager')::boolean;
  v_admin boolean := current_setting('phase15.expected_admin')::boolean;
  v_allowed boolean := current_setting('phase15.expected_allowed')::boolean;
  v_actual_role text;
  v_actual_member boolean;
  v_actual_manager boolean;
  v_actual_admin boolean;
  v_actual_allowed boolean;
  v_count integer;
  v_insert_ok boolean := false;
  v_message text;
begin
  if auth.uid() is null then raise exception 'phase15_auth_uid_missing'; end if;
  v_actual_allowed := public.is_current_user_account_allowed();
  v_actual_member := public.is_store_member(v_store);
  v_actual_role := public.current_store_role(v_store);
  v_actual_manager := public.is_store_manager_or_owner(v_store);
  v_actual_admin := public.is_current_user_app_admin();

  if v_actual_allowed <> v_allowed then raise exception 'phase15_account_gate_mismatch'; end if;
  if v_actual_member <> v_member then raise exception 'phase15_membership_gate_mismatch'; end if;
  if coalesce(v_actual_role,'') <> v_role then raise exception 'phase15_role_resolver_mismatch'; end if;
  if v_actual_manager <> v_manager then raise exception 'phase15_manager_owner_gate_mismatch'; end if;
  if v_actual_admin <> v_admin then raise exception 'phase15_app_admin_gate_mismatch'; end if;

  select count(*) into v_count from public.stores where id=v_store;
  if v_count <> (case when v_member then 1 else 0 end) then
    raise exception 'phase15_store_rls_visibility_mismatch';
  end if;

  select count(*) into v_count from public.products where id=v_product and store_id=v_store;
  if v_count <> (case when v_member then 1 else 0 end) then
    raise exception 'phase15_product_rls_visibility_mismatch';
  end if;

  select count(*) into v_count from public.store_memberships where store_id=v_store;
  if v_count <> (case
    when v_role='owner' then 5
    when v_role in ('manager','cashier') and v_member then 1
    when v_actual_role is null and auth.uid() in (
      select user_id from public.store_memberships
      where store_id=v_store and status='suspended'
    ) then 1
    when v_actual_role is null and auth.uid() in (
      select user_id from public.store_memberships
      where store_id=v_store
    ) and not v_allowed then 1
    else 0
  end) then
    raise exception 'phase15_membership_rls_visibility_mismatch';
  end if;

  select count(*) into v_count from public.operation_requests where store_id=v_store;
  if v_count <> (case when v_manager then 1 else 0 end) then
    raise exception 'phase15_operation_requests_rls_mismatch';
  end if;

  select count(*) into v_count from public.audit_logs where store_id=v_store;
  if v_count <> (case when v_manager then 1 else 0 end) then
    raise exception 'phase15_audit_logs_rls_mismatch';
  end if;

  begin
    perform public.post_purchase(
      v_store,current_date,0,0,0,'phase15-rpc-probe-'||auth.uid()::text,'[]'::jsonb,null
    );
    raise exception 'phase15_post_purchase_unexpected_success';
  exception when others then
    get stacked diagnostics v_message = message_text;
    if v_role in ('owner','manager') then
      if v_message <> 'purchase_requires_lines' then
        raise exception 'phase15_owner_manager_rpc_gate_wrong: %',v_message;
      end if;
    elsif v_role='cashier' then
      if v_message <> 'purchase_role_not_allowed' then
        raise exception 'phase15_cashier_rpc_gate_wrong: %',v_message;
      end if;
    else
      if v_message <> 'store_access_denied' then
        raise exception 'phase15_nonmember_rpc_gate_wrong: %',v_message;
      end if;
    end if;
  end;

  begin
    insert into public.products(id,store_id,name,unit)
    values(gen_random_uuid(),v_store,'PHASE15 transient write probe','piece');
    v_insert_ok := true;
  exception when insufficient_privilege then
    v_insert_ok := false;
  end;
  if v_insert_ok <> v_manager then
    raise exception 'phase15_catalog_insert_policy_mismatch';
  end if;

  v_insert_ok := false;
  begin
    insert into public.store_memberships(store_id,user_id,role,status)
    values(v_store,current_setting('phase15.outsider_id')::uuid,'cashier','invited');
    v_insert_ok := true;
  exception when insufficient_privilege then
    v_insert_ok := false;
  end;
  if v_insert_ok <> (v_role='owner') then
    raise exception 'phase15_membership_write_policy_mismatch';
  end if;

  if v_admin then
    select count(*) into v_count from public.admin_list_account_access();
    if v_count < 7 then raise exception 'phase15_admin_rpc_missing_accounts'; end if;
  else
    begin
      perform count(*) from public.admin_list_account_access();
      raise exception 'phase15_non_admin_rpc_unexpectedly_allowed';
    exception when others then
      get stacked diagnostics v_message = message_text;
      if position('مسؤول النظام' in v_message)=0 then
        raise exception 'phase15_non_admin_rpc_wrong_rejection: %',v_message;
      end if;
    end;
  end if;

  if not (select relrowsecurity from pg_class where oid='storage.objects'::regclass) then
    raise exception 'phase15_storage_rls_not_enabled';
  end if;
  if has_table_privilege(current_user,'storage.objects','SELECT') then
    execute 'select count(*) from storage.objects where bucket_id=$1 and name=$2'
      into v_count using 'phase15-private-test','phase15-private-probe.txt';
    if v_count <> 0 then raise exception 'phase15_private_storage_object_visible'; end if;
  end if;
  if has_table_privilege(current_user,'storage.objects','INSERT') then
    begin
      execute 'insert into storage.objects(bucket_id,name) values ($1,$2)'
        using 'phase15-private-test','denied-'||auth.uid()::text||'.txt';
      raise exception 'phase15_private_storage_upload_unexpectedly_allowed';
    exception when insufficient_privilege then
      null;
    end;
  end if;
  if has_table_privilege(current_user,'storage.objects','UPDATE') then
    execute 'update storage.objects set metadata=coalesce(metadata,''{}''::jsonb) where bucket_id=$1 and name=$2'
      using 'phase15-private-test','phase15-private-probe.txt';
    get diagnostics v_count = row_count;
    if v_count <> 0 then raise exception 'phase15_private_storage_update_unexpectedly_allowed'; end if;
  end if;
  if has_table_privilege(current_user,'storage.objects','DELETE') then
    execute 'delete from storage.objects where bucket_id=$1 and name=$2'
      using 'phase15-private-test','phase15-private-probe.txt';
    get diagnostics v_count = row_count;
    if v_count <> 0 then raise exception 'phase15_private_storage_delete_unexpectedly_allowed'; end if;
  end if;
end;
$assert$;

rollback;
\echo 'PHASE15_IDENTITY_ASSERTIONS=PASS'
