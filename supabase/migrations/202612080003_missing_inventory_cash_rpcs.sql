-- Phase 10.4: fill missing atomic RPCs for opening cash, damage and stock counts.
-- Git-only migration. Do not apply until reviewed and tested in an isolated Supabase project.

begin;

create or replace function public.open_cash_account(
  p_store_id uuid,
  p_date_key date,
  p_opening_balance bigint,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_cash_account_id uuid;
  v_request_hash text;
  v_existing_hash text;
  v_existing_status text;
  v_existing_result uuid;
  v_has_movements boolean;
  v_now timestamptz := now();
begin
  if v_user_id is null then
    raise exception 'authentication_required';
  end if;
  if not public.is_store_member(p_store_id) then
    raise exception 'store_access_denied';
  end if;
  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager') then
    raise exception 'cash_opening_role_not_allowed';
  end if;
  if p_date_key is null or p_opening_balance is null or p_opening_balance < 0
     or length(trim(coalesce(p_idempotency_key,''))) < 8
     or length(p_idempotency_key) > 160 then
    raise exception 'invalid_cash_opening_details';
  end if;

  v_request_hash := md5(jsonb_build_object(
    'operation_type','cash_opening','store_id',p_store_id,
    'date_key',p_date_key,'opening_balance',p_opening_balance
  )::text);

  insert into public.operation_requests(
    store_id,idempotency_key,operation_type,request_hash,status,created_by
  ) values (
    p_store_id,p_idempotency_key,'cash_opening',v_request_hash,'processing',v_user_id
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

  select id into v_cash_account_id
  from public.cash_accounts
  where store_id = p_store_id
  for update;

  select exists (
    select 1 from public.cash_movements where store_id = p_store_id
  ) into v_has_movements;

  if v_has_movements or exists (
    select 1 from public.cash_accounts
    where id = v_cash_account_id
      and (balance <> 0 or opening_balance <> 0)
  ) then
    raise exception 'cash_opening_not_allowed_after_cash_activity';
  end if;

  update public.cash_accounts
  set balance = p_opening_balance,
      opening_balance = p_opening_balance,
      opened_date_key = p_date_key,
      updated_at = v_now
  where id = v_cash_account_id;

  insert into public.cash_movements(
    store_id,date_key,movement_type,amount,direction,reference_id,
    description,idempotency_key,created_by
  ) values (
    p_store_id,p_date_key,'opening',p_opening_balance,'in',v_cash_account_id,
    'رصيد افتتاحي',p_idempotency_key,v_user_id
  );

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'cash.opening_created','cash_account',v_cash_account_id,
    jsonb_build_object('opening_balance',p_opening_balance,'date_key',p_date_key),
    p_idempotency_key
  );

  update public.operation_requests
  set result_id = v_cash_account_id,status = 'completed',completed_at = v_now
  where store_id = p_store_id and idempotency_key = p_idempotency_key;

  return v_cash_account_id;
end;
$$;

create or replace function public.post_inventory_damage(
  p_store_id uuid,
  p_product_id uuid,
  p_date_key date,
  p_quantity bigint,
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
  v_product public.products%rowtype;
  v_prevent_negative boolean;
  v_damage_id uuid;
  v_known_quantity numeric(20,0);
  v_excess_quantity numeric(20,0);
  v_known_cost numeric(30,0);
  v_excess_cost numeric(30,0);
  v_total_cost numeric(30,0);
  v_request_hash text;
  v_existing_hash text;
  v_existing_status text;
  v_existing_result uuid;
  v_now timestamptz := now();
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager') then
    raise exception 'damage_role_not_allowed';
  end if;
  if p_product_id is null or p_date_key is null or p_quantity is null or p_quantity <= 0
     or length(trim(coalesce(p_idempotency_key,''))) < 8
     or length(p_idempotency_key) > 160
     or length(coalesce(p_note,'')) > 1000 then
    raise exception 'invalid_damage_details';
  end if;

  v_request_hash := md5(jsonb_build_object(
    'operation_type','inventory_damage','store_id',p_store_id,
    'product_id',p_product_id,'date_key',p_date_key,
    'quantity',p_quantity,'note',p_note
  )::text);

  insert into public.operation_requests(
    store_id,idempotency_key,operation_type,request_hash,status,created_by
  ) values (
    p_store_id,p_idempotency_key,'inventory_damage',v_request_hash,'processing',v_user_id
  ) on conflict (store_id,idempotency_key) do nothing;

  select request_hash,status,result_id
    into v_existing_hash,v_existing_status,v_existing_result
  from public.operation_requests
  where store_id = p_store_id and idempotency_key = p_idempotency_key
  for update;

  if v_existing_hash <> v_request_hash then
    raise exception 'idempotency_key_reused_with_different_payload';
  end if;
  if v_existing_status = 'completed' then return v_existing_result; end if;

  select prevent_negative_stock into v_prevent_negative
  from public.stores where id = p_store_id;
  if not found then raise exception 'store_not_found'; end if;

  select * into v_product
  from public.products
  where id = p_product_id and store_id = p_store_id
  for update;
  if not found then raise exception 'product_not_found_in_store'; end if;

  if v_prevent_negative and p_quantity > v_product.quantity then
    raise exception 'damage_exceeds_available_stock';
  end if;

  v_known_quantity := case
    when v_product.quantity > 0 then least(v_product.quantity,p_quantity)
    else 0
  end;
  v_excess_quantity := p_quantity - v_known_quantity;

  if v_known_quantity = 0 then
    v_known_cost := 0;
  elsif v_product.stock_value > 0 then
    v_known_cost := floor(v_product.stock_value::numeric * v_known_quantity / v_product.quantity);
  elsif v_product.unit = 'gram' then
    v_known_cost := floor((v_known_quantity * v_product.last_known_cost + 500)::numeric / 1000);
  else
    v_known_cost := v_known_quantity * v_product.last_known_cost;
  end if;

  if v_excess_quantity = 0 then
    v_excess_cost := 0;
  elsif v_product.unit = 'gram' then
    v_excess_cost := floor((v_excess_quantity * v_product.last_known_cost + 500)::numeric / 1000);
  else
    v_excess_cost := v_excess_quantity * v_product.last_known_cost;
  end if;

  v_total_cost := v_known_cost + v_excess_cost;
  if v_total_cost < 0 or v_total_cost > 9223372036854775807 then
    raise exception 'damage_cost_out_of_range';
  end if;

  insert into public.damages(
    store_id,product_id,date_key,quantity,cost,note,idempotency_key,created_by
  ) values (
    p_store_id,p_product_id,p_date_key,p_quantity,v_total_cost,
    nullif(trim(coalesce(p_note,'')),''),p_idempotency_key,v_user_id
  ) returning id into v_damage_id;

  update public.products
  set quantity = quantity - p_quantity,
      stock_value = case
        when quantity - p_quantity <= 0 then 0
        else greatest(0,stock_value - v_known_cost::bigint)
      end,
      updated_at = v_now
  where id = p_product_id and store_id = p_store_id;

  insert into public.stock_movements(
    store_id,product_id,date_key,movement_type,quantity_change,cost_impact,
    reference_id,note,idempotency_key,created_by
  ) values (
    p_store_id,p_product_id,p_date_key,'damage',-p_quantity,-v_total_cost,
    v_damage_id,nullif(trim(coalesce(p_note,'')),''),p_idempotency_key,v_user_id
  );

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,reason,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'damage','damage',v_damage_id,
    nullif(trim(coalesce(p_note,'')), ''),
    jsonb_build_object('product_id',p_product_id,'quantity',p_quantity,'cost',v_total_cost),
    p_idempotency_key
  );

  update public.operation_requests
  set result_id = v_damage_id,status = 'completed',completed_at = v_now
  where store_id = p_store_id and idempotency_key = p_idempotency_key;

  return v_damage_id;
end;
$$;

create or replace function public.post_stock_count(
  p_store_id uuid,
  p_product_id uuid,
  p_date_key date,
  p_actual_quantity bigint,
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
  v_product public.products%rowtype;
  v_count_id uuid;
  v_system_quantity numeric(20,0);
  v_difference numeric(20,0);
  v_units_to_value numeric(20,0);
  v_added_cost numeric(30,0);
  v_removed_cost numeric(30,0);
  v_cost_impact numeric(30,0) := 0;
  v_request_hash text;
  v_existing_hash text;
  v_existing_status text;
  v_existing_result uuid;
  v_now timestamptz := now();
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager') then
    raise exception 'stock_count_role_not_allowed';
  end if;
  if p_product_id is null or p_date_key is null or p_actual_quantity is null or p_actual_quantity < 0
     or length(trim(coalesce(p_idempotency_key,''))) < 8
     or length(p_idempotency_key) > 160
     or length(coalesce(p_note,'')) > 1000 then
    raise exception 'invalid_stock_count_details';
  end if;

  v_request_hash := md5(jsonb_build_object(
    'operation_type','stock_count','store_id',p_store_id,
    'product_id',p_product_id,'date_key',p_date_key,
    'actual_quantity',p_actual_quantity,'note',p_note
  )::text);

  insert into public.operation_requests(
    store_id,idempotency_key,operation_type,request_hash,status,created_by
  ) values (
    p_store_id,p_idempotency_key,'stock_count',v_request_hash,'processing',v_user_id
  ) on conflict (store_id,idempotency_key) do nothing;

  select request_hash,status,result_id
    into v_existing_hash,v_existing_status,v_existing_result
  from public.operation_requests
  where store_id = p_store_id and idempotency_key = p_idempotency_key
  for update;

  if v_existing_hash <> v_request_hash then
    raise exception 'idempotency_key_reused_with_different_payload';
  end if;
  if v_existing_status = 'completed' then return v_existing_result; end if;

  select * into v_product
  from public.products
  where id = p_product_id and store_id = p_store_id
  for update;
  if not found then raise exception 'product_not_found_in_store'; end if;

  v_system_quantity := v_product.quantity;
  if v_system_quantity <= 0 and v_product.stock_value <> 0 then
    raise exception 'stock_value_inconsistent_with_nonpositive_quantity';
  end if;
  v_difference := p_actual_quantity - v_system_quantity;

  if v_difference > 0 then
    if v_system_quantity > 0 and v_product.stock_value > 0 then
      v_added_cost := floor(
        (2 * v_product.stock_value::numeric * v_difference + v_system_quantity)
        / (2 * v_system_quantity)
      );
    else
      v_units_to_value := case
        when v_system_quantity < 0 then p_actual_quantity
        else v_difference
      end;
      if v_product.unit = 'gram' then
        v_added_cost := floor((v_units_to_value * v_product.last_known_cost + 500)::numeric / 1000);
      else
        v_added_cost := v_units_to_value * v_product.last_known_cost;
      end if;
    end if;
    v_cost_impact := v_added_cost;
  elsif v_difference < 0 then
    if v_system_quantity <= 0 then
      raise exception 'cannot_remove_stock_from_nonpositive_quantity';
    end if;
    v_removed_cost := floor(
      v_product.stock_value::numeric * (-v_difference) / v_system_quantity
    );
    if v_removed_cost < 0 or v_removed_cost > v_product.stock_value then
      raise exception 'stock_count_cost_out_of_range';
    end if;
    v_cost_impact := -v_removed_cost;
  end if;

  if v_cost_impact < -9223372036854775808 or v_cost_impact > 9223372036854775807
     or v_product.stock_value + v_cost_impact < 0
     or v_product.stock_value + v_cost_impact > 9223372036854775807 then
    raise exception 'stock_count_cost_out_of_range';
  end if;

  insert into public.stock_counts(
    store_id,product_id,date_key,system_quantity,actual_quantity,difference,
    note,idempotency_key,created_by
  ) values (
    p_store_id,p_product_id,p_date_key,v_system_quantity,p_actual_quantity,v_difference,
    nullif(trim(coalesce(p_note,'')),''),p_idempotency_key,v_user_id
  ) returning id into v_count_id;

  update public.products
  set quantity = p_actual_quantity,
      stock_value = case when p_actual_quantity = 0 then 0
        else stock_value + v_cost_impact::bigint end,
      updated_at = v_now
  where id = p_product_id and store_id = p_store_id;

  insert into public.stock_movements(
    store_id,product_id,date_key,movement_type,quantity_change,cost_impact,
    reference_id,note,idempotency_key,created_by
  ) values (
    p_store_id,p_product_id,p_date_key,'count',v_difference,v_cost_impact,
    v_count_id,nullif(trim(coalesce(p_note,'')),''),p_idempotency_key,v_user_id
  );

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,reason,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'stock_count','stock_count',v_count_id,
    nullif(trim(coalesce(p_note,'')), ''),
    jsonb_build_object(
      'product_id',p_product_id,'system_quantity',v_system_quantity,
      'actual_quantity',p_actual_quantity,'difference',v_difference,
      'cost_impact',v_cost_impact
    ),
    p_idempotency_key
  );

  update public.operation_requests
  set result_id = v_count_id,status = 'completed',completed_at = v_now
  where store_id = p_store_id and idempotency_key = p_idempotency_key;

  return v_count_id;
end;
$$;

revoke all on function public.open_cash_account(uuid,date,bigint,text) from public, anon;
revoke all on function public.post_inventory_damage(uuid,uuid,date,bigint,text,text) from public, anon;
revoke all on function public.post_stock_count(uuid,uuid,date,bigint,text,text) from public, anon;

grant execute on function public.open_cash_account(uuid,date,bigint,text) to authenticated;
grant execute on function public.post_inventory_damage(uuid,uuid,date,bigint,text,text) to authenticated;
grant execute on function public.post_stock_count(uuid,uuid,date,bigint,text,text) to authenticated;

commit;
