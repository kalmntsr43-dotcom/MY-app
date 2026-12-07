-- Phase 9.6: atomic expenses and cash deposits/withdrawals.
-- All financial writes are transactional, idempotent and append-only.

begin;

-- Add a distinct incoming cash movement type; keep all existing types valid.
alter table public.cash_movements
  drop constraint if exists cash_movements_movement_type_check;

alter table public.cash_movements
  add constraint cash_movements_movement_type_check
  check (movement_type in (
    'sale','purchase','customer_payment','supplier_payment',
    'expense','withdrawal','opening','cash_deposit',
    'sale_return','purchase_return','damage','stock_count',
    'sale_cancel','purchase_cancel'
  ));

create or replace function public.post_expense(
  p_store_id uuid,
  p_date_key date,
  p_amount bigint,
  p_category text,
  p_idempotency_key text,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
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
  if p_date_key is null or p_amount is null or p_amount <= 0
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

  if v_balance < p_amount then
    raise exception 'insufficient_cash_balance';
  end if;

  insert into public.expenses(
    store_id,date_key,amount,category,note,idempotency_key,created_by
  ) values (
    p_store_id,p_date_key,p_amount,trim(p_category),nullif(trim(coalesce(p_note,'')),''),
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
$$;

create or replace function public.post_cash_adjustment(
  p_store_id uuid,
  p_date_key date,
  p_direction text,
  p_amount bigint,
  p_description text,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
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
     or p_date_key is null or p_amount is null or p_amount <= 0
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

  if p_direction = 'out' and v_balance < p_amount then
    raise exception 'insufficient_cash_balance';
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
$$;

revoke all on function public.post_expense(uuid,date,bigint,text,text,text) from public, anon;
grant execute on function public.post_expense(uuid,date,bigint,text,text,text) to authenticated;

revoke all on function public.post_cash_adjustment(uuid,date,text,bigint,text,text) from public, anon;
grant execute on function public.post_cash_adjustment(uuid,date,text,bigint,text,text) to authenticated;

commit;
