-- Stage 4: reuse the established expense posting and sync receipt contract.
-- Normal requests retain their historical hashes; explicit deficit requests use a distinct hash.
CREATE OR REPLACE FUNCTION phase10_private.stage4_post_expense(p_store_id uuid, p_date_key date, p_amount bigint, p_category text, p_idempotency_key text, p_note text, p_allow_negative boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_expense_id uuid;
  v_request_hash text;
  v_existing_hash text;
  v_existing_status text;
  v_existing_result uuid;
  v_balance bigint;
  v_now timestamptz := now();
begin
  if v_user_id is null then
    raise exception 'authentication_required';
  end if;

  if not public.is_store_member(p_store_id) then
    raise exception 'store_access_denied';
  end if;

  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager') then
    raise exception 'expense_role_not_allowed';
  end if;

  if p_allow_negative is null then raise exception 'invalid_expense_cash_policy'; end if;
  if p_date_key is null or p_amount is null or p_amount <= 0 or p_amount > 9007199254740991
     or length(trim(coalesce(p_category,''))) = 0
     or length(trim(coalesce(p_idempotency_key,''))) < 8
     or length(p_idempotency_key) > 160 then
    raise exception 'invalid_expense_details';
  end if;

  if length(p_category) > 100 or length(coalesce(p_note,'')) > 1000 then
    raise exception 'expense_text_too_long';
  end if;

  v_request_hash := md5(jsonb_build_object(
    'operation_type','expense','store_id',p_store_id,
    'date_key',p_date_key,'amount',p_amount,
    'category',p_category,'note',p_note
  )::text);

  if p_allow_negative then v_request_hash := md5(v_request_hash || ':allow_negative_cash'); end if;

  insert into public.operation_requests(
    store_id,idempotency_key,operation_type,request_hash,status,created_by
  ) values (
    p_store_id,p_idempotency_key,'expense',v_request_hash,'processing',v_user_id
  ) on conflict (store_id,idempotency_key) do nothing;

  select request_hash,status,result_id
    into v_existing_hash,v_existing_status,v_existing_result
  from public.operation_requests
  where store_id = p_store_id and idempotency_key = p_idempotency_key
  for update;

  if v_existing_hash <> v_request_hash then
    raise exception 'idempotency_key_reused_with_different_payload';
  end if;

  if v_existing_status = 'completed' then
    return v_existing_result;
  end if;

  insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
  values (p_store_id,0,0,p_date_key)
  on conflict (store_id) do nothing;

  select balance into v_balance
  from public.cash_accounts
  where store_id = p_store_id
  for update;

  if v_balance < p_amount and not p_allow_negative then
    raise exception 'insufficient_cash_balance';
  end if;
  if v_balance not between -9007199254740991 and 9007199254740991
     or v_balance::numeric - p_amount not between -9007199254740991 and 9007199254740991 then
    raise exception 'cash_balance_out_of_safe_range';
  end if;

  insert into public.expenses(
    store_id,date_key,amount,category,note,idempotency_key,created_by
  ) values (
    p_store_id,p_date_key,p_amount,trim(p_category),
    nullif(trim(coalesce(p_note,'')),''),
    p_idempotency_key,v_user_id
  ) returning id into v_expense_id;

  update public.cash_accounts
  set balance = balance - p_amount, updated_at = v_now
  where store_id = p_store_id;

  insert into public.cash_movements(
    store_id,date_key,movement_type,amount,direction,reference_id,
    description,idempotency_key,created_by
  ) values (
    p_store_id,p_date_key,'expense',p_amount,'out',v_expense_id,
    trim(p_category),p_idempotency_key,v_user_id
  );

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'expense.created','expense',v_expense_id,
    jsonb_build_object('amount',p_amount,'category',trim(p_category)),
    p_idempotency_key
  );

  update public.operation_requests
  set result_id = v_expense_id,status = 'completed',completed_at = v_now
  where store_id = p_store_id and idempotency_key = p_idempotency_key;

  return v_expense_id;
end;
$function$;

revoke all on function phase10_private.stage4_post_expense(uuid,date,bigint,text,text,text,boolean) from public,anon,authenticated;

create or replace function public.post_expense(p_store_id uuid,p_date_key date,p_amount bigint,p_category text,p_idempotency_key text,p_note text default null)
returns uuid language sql security definer set search_path=pg_catalog,public as $expense$
  select phase10_private.stage4_post_expense(p_store_id,p_date_key,p_amount,p_category,p_idempotency_key,p_note,false);
$expense$;
revoke all on function public.post_expense(uuid,date,bigint,text,text,text) from public,anon;
grant execute on function public.post_expense(uuid,date,bigint,text,text,text) to authenticated;

CREATE OR REPLACE FUNCTION public.apply_expense_sync_event_with_negative_cash(p_store_id uuid, p_local_expense_id uuid, p_local_cash_movement_id uuid, p_event_key text, p_date_key date, p_amount bigint, p_category text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_remote_expense_id uuid;
  v_remote_cash_movement_id uuid;
  v_mapping public.sync_entity_mappings%rowtype;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or p_local_expense_id is null
     or p_local_cash_movement_id is null
     or p_event_key is null or length(trim(p_event_key)) < 8
     or length(p_event_key) > 160 then
    raise exception 'invalid_expense_sync_wrapper_request';
  end if;

  v_remote_expense_id := phase10_private.stage4_post_expense(
    p_store_id,p_date_key,p_amount,p_category,p_event_key,p_note,true
  );

  select id into v_remote_cash_movement_id
  from public.cash_movements
  where store_id=p_store_id
    and movement_type='expense'
    and reference_id=v_remote_expense_id
    and idempotency_key=p_event_key
  for update;
  if not found then raise exception 'expense_cash_movement_not_found'; end if;

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'expense',p_local_expense_id,v_remote_expense_id,p_event_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  select * into v_mapping
  from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='expense'
    and local_entity_id=p_local_expense_id
  for update;
  if not found or v_mapping.remote_entity_id <> v_remote_expense_id then
    raise exception 'expense_identity_mapping_conflict';
  end if;

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'cashMovement',p_local_cash_movement_id,
    v_remote_cash_movement_id,p_event_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  select * into v_mapping
  from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='cashMovement'
    and local_entity_id=p_local_cash_movement_id
  for update;
  if not found or v_mapping.remote_entity_id <> v_remote_cash_movement_id then
    raise exception 'expense_cash_movement_mapping_conflict';
  end if;

  return jsonb_build_object(
    'ok',true,'entityType','expense',
    'localId',p_local_expense_id,'remoteId',v_remote_expense_id,
    'cashMovementRemoteId',v_remote_cash_movement_id
  );
end;
$function$;

revoke all on function public.apply_expense_sync_event_with_negative_cash(uuid,uuid,uuid,text,date,bigint,text,text) from public,anon;
grant execute on function public.apply_expense_sync_event_with_negative_cash(uuid,uuid,uuid,text,date,bigint,text,text) to authenticated;

-- Both existing adjustment RPCs retain their own request hashes, roles and permissions.
CREATE OR REPLACE FUNCTION public.post_cash_adjustment(p_store_id uuid, p_date_key date, p_direction text, p_amount bigint, p_description text, p_idempotency_key text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_role text;
  v_movement_id uuid;
  v_request_hash text;
  v_existing_hash text;
  v_existing_status text;
  v_existing_result uuid;
  v_balance bigint;
  v_now timestamptz := now();
begin
  if v_user_id is null then
    raise exception 'authentication_required';
  end if;

  if not public.is_store_member(p_store_id) then
    raise exception 'store_access_denied';
  end if;

  v_role := coalesce(public.current_store_role(p_store_id),'');
  if v_role not in ('owner','manager') then
    raise exception 'cash_adjustment_role_not_allowed';
  end if;

  if p_direction is null or p_direction not in ('in','out')
     or p_date_key is null or p_amount is null or p_amount <= 0 or p_amount > 9007199254740991
     or length(trim(coalesce(p_description,''))) = 0
     or length(trim(coalesce(p_idempotency_key,''))) < 8
     or length(p_idempotency_key) > 160 then
    raise exception 'invalid_cash_adjustment_details';
  end if;

  if length(p_description) > 300 then
    raise exception 'cash_description_too_long';
  end if;

  v_request_hash := md5(jsonb_build_object(
    'operation_type','cash_adjustment','store_id',p_store_id,
    'date_key',p_date_key,'direction',p_direction,
    'amount',p_amount,'description',p_description
  )::text);

  insert into public.operation_requests(
    store_id,idempotency_key,operation_type,request_hash,status,created_by
  ) values (
    p_store_id,p_idempotency_key,'cash_adjustment',
    v_request_hash,'processing',v_user_id
  ) on conflict (store_id,idempotency_key) do nothing;

  select request_hash,status,result_id
    into v_existing_hash,v_existing_status,v_existing_result
  from public.operation_requests
  where store_id = p_store_id and idempotency_key = p_idempotency_key
  for update;

  if v_existing_hash <> v_request_hash then
    raise exception 'idempotency_key_reused_with_different_payload';
  end if;

  if v_existing_status = 'completed' then
    return v_existing_result;
  end if;

  insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
  values (p_store_id,0,0,p_date_key)
  on conflict (store_id) do nothing;

  select balance into v_balance
  from public.cash_accounts
  where store_id = p_store_id
  for update;

  if p_direction = 'out' and v_balance < p_amount then
    raise exception 'insufficient_cash_balance';
  end if;

  if v_balance not between -9007199254740991 and 9007199254740991
     or (v_balance::numeric + (case when p_direction='in' then p_amount else -p_amount end)) not between -9007199254740991 and 9007199254740991 then
    raise exception 'cash_balance_out_of_safe_range';
  end if;

  update public.cash_accounts
  set balance = balance + case
    when p_direction = 'in' then p_amount
    else -p_amount
  end,
  updated_at = v_now
  where store_id = p_store_id;

  insert into public.cash_movements(
    store_id,date_key,movement_type,amount,direction,description,
    idempotency_key,created_by
  ) values (
    p_store_id,p_date_key,
    case when p_direction = 'in' then 'cash_deposit' else 'withdrawal' end,
    p_amount,p_direction,trim(p_description),p_idempotency_key,v_user_id
  ) returning id into v_movement_id;

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,
    case when p_direction = 'in' then 'cash.deposit' else 'cash.withdrawal' end,
    'cash_movement',v_movement_id,
    jsonb_build_object(
      'amount',p_amount,
      'direction',p_direction,
      'description',trim(p_description)
    ),
    p_idempotency_key
  );

  update public.operation_requests
  set result_id = v_movement_id,status = 'completed',completed_at = v_now
  where store_id = p_store_id and idempotency_key = p_idempotency_key;

  return v_movement_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.post_cash_adjustment_with_policy(p_store_id uuid, p_date_key date, p_direction text, p_amount bigint, p_description text, p_idempotency_key text, p_allow_negative boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_role text;
  v_movement_id uuid;
  v_request_hash text;
  v_existing_hash text;
  v_existing_status text;
  v_existing_result uuid;
  v_balance bigint;
  v_now timestamptz := now();
begin
  if v_user_id is null then
    raise exception 'authentication_required';
  end if;
  if not public.is_store_member(p_store_id) then
    raise exception 'store_access_denied';
  end if;

  v_role := coalesce(public.current_store_role(p_store_id),'');
  if v_role not in ('owner','manager') then
    raise exception 'cash_adjustment_role_not_allowed';
  end if;

  if p_allow_negative is null or (p_direction <> 'out' and p_allow_negative) then
    raise exception 'invalid_negative_cash_policy';
  end if;

  if p_direction is null or p_direction not in ('in','out')
     or p_date_key is null or p_amount is null or p_amount <= 0 or p_amount > 9007199254740991
     or length(trim(coalesce(p_description,''))) = 0
     or length(trim(coalesce(p_idempotency_key,''))) < 8
     or length(p_idempotency_key) > 160 then
    raise exception 'invalid_cash_adjustment_details';
  end if;
  if length(p_description) > 300 then
    raise exception 'cash_description_too_long';
  end if;

  v_request_hash := md5(jsonb_build_object(
    'operation_type','cash_adjustment','store_id',p_store_id,
    'date_key',p_date_key,'direction',p_direction,
    'amount',p_amount,'description',p_description,
    'allow_negative',p_allow_negative
  )::text);

  insert into public.operation_requests(
    store_id,idempotency_key,operation_type,request_hash,status,created_by
  ) values (
    p_store_id,p_idempotency_key,'cash_adjustment',v_request_hash,'processing',v_user_id
  ) on conflict (store_id,idempotency_key) do nothing;

  select request_hash,status,result_id
    into v_existing_hash,v_existing_status,v_existing_result
  from public.operation_requests
  where store_id = p_store_id and idempotency_key = p_idempotency_key
  for update;

  if v_existing_hash <> v_request_hash then
    raise exception 'idempotency_key_reused_with_different_payload';
  end if;
  if v_existing_status = 'completed' then
    return v_existing_result;
  end if;

  insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
  values (p_store_id,0,0,p_date_key)
  on conflict (store_id) do nothing;

  select balance into v_balance
  from public.cash_accounts
  where store_id = p_store_id
  for update;

  if p_direction = 'out' and v_balance < p_amount and not p_allow_negative then
    raise exception 'insufficient_cash_balance';
  end if;

  if v_balance not between -9007199254740991 and 9007199254740991
     or (v_balance::numeric + (case when p_direction='in' then p_amount else -p_amount end)) not between -9007199254740991 and 9007199254740991 then
    raise exception 'cash_balance_out_of_safe_range';
  end if;

  update public.cash_accounts
  set balance = balance + case when p_direction = 'in' then p_amount else -p_amount end,
      updated_at = v_now
  where store_id = p_store_id;

  insert into public.cash_movements(
    store_id,date_key,movement_type,amount,direction,description,
    idempotency_key,created_by
  ) values (
    p_store_id,p_date_key,
    case when p_direction = 'in' then 'cash_deposit' else 'withdrawal' end,
    p_amount,p_direction,trim(p_description),p_idempotency_key,v_user_id
  ) returning id into v_movement_id;

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,
    case when p_direction = 'in' then 'cash.deposit' else 'cash.withdrawal' end,
    'cash_movement',v_movement_id,
    jsonb_build_object('amount',p_amount,'direction',p_direction,'description',trim(p_description)),
    p_idempotency_key
  );

  update public.operation_requests
  set result_id = v_movement_id,status = 'completed',completed_at = v_now
  where store_id = p_store_id and idempotency_key = p_idempotency_key;

  return v_movement_id;
end;
$function$;

