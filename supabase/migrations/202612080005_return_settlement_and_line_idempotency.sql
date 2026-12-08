-- Phase 10.8: align server return settlement and line-level idempotency with local ledger behavior.
-- Git-only migration. Review and test in isolated PostgreSQL before applying anywhere.
begin;

create or replace function public.post_sale_return(
  p_store_id uuid,
  p_sale_id uuid,
  p_date_key date,
  p_refund_mode text,
  p_lines jsonb,
  p_idempotency_key text,
  p_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_sale public.sales%rowtype;
  v_sale_line public.sale_lines%rowtype;
  v_debt public.debts%rowtype;
  v_product public.products%rowtype;
  v_return_id uuid;
  v_line record;
  v_line_count integer;
  v_prior_qty numeric;
  v_amount bigint;
  v_cost bigint;
  v_total bigint := 0;
  v_debt_applied bigint := 0;
  v_cash_refund bigint := 0;
  v_cash_balance bigint;
  v_request_hash text;
  v_existing_hash text;
  v_existing_status text;
  v_existing_result uuid;
  v_now timestamptz := now();
begin
  if v_user_id is null then
    raise exception 'authentication_required';
  end if;
  if not public.is_store_member(p_store_id) then
    raise exception 'store_access_denied';
  end if;
  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager') then
    raise exception 'sale_return_role_not_allowed';
  end if;
  if p_date_key is null or p_sale_id is null
     or p_refund_mode is distinct from 'cash'
     or length(trim(coalesce(p_idempotency_key,''))) < 8
     or length(p_idempotency_key) > 160
     or length(coalesce(p_reason,'')) > 500 then
    raise exception 'invalid_sale_return_details';
  end if;
  if coalesce(jsonb_typeof(p_lines),'') <> 'array'
     or jsonb_array_length(p_lines) = 0 then
    raise exception 'sale_return_requires_lines';
  end if;

  select * into v_sale
  from public.sales
  where id = p_sale_id and store_id = p_store_id
  for update;
  if not found or v_sale.status <> 'confirmed' then
    raise exception 'sale_not_found_or_not_returnable';
  end if;

  select count(*)::integer into v_line_count
  from jsonb_to_recordset(p_lines) as x(sale_line_id uuid, quantity numeric)
  where x.sale_line_id is not null
    and x.quantity > 0
    and x.quantity = trunc(x.quantity);

  if v_line_count <> jsonb_array_length(p_lines) then
    raise exception 'invalid_sale_return_lines';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_lines) as x(sale_line_id uuid)
    group by x.sale_line_id
    having count(*) > 1
  ) then
    raise exception 'duplicate_sale_return_lines';
  end if;

  perform sl.id
  from public.sale_lines sl
  join jsonb_to_recordset(p_lines) as x(sale_line_id uuid)
    on x.sale_line_id = sl.id
  where sl.store_id = p_store_id and sl.sale_id = p_sale_id
  order by sl.id
  for update of sl;

  if (
    select count(*)
    from public.sale_lines sl
    join jsonb_to_recordset(p_lines) as x(sale_line_id uuid)
      on x.sale_line_id = sl.id
    where sl.store_id = p_store_id and sl.sale_id = p_sale_id
  ) <> v_line_count then
    raise exception 'sale_line_not_found';
  end if;

  v_request_hash := md5(jsonb_build_object(
    'operation_type','sale_return','store_id',p_store_id,
    'sale_id',p_sale_id,'date_key',p_date_key,
    'refund_mode',p_refund_mode,'lines',p_lines,'reason',p_reason
  )::text);

  insert into public.operation_requests(
    store_id,idempotency_key,operation_type,request_hash,status,created_by
  ) values (
    p_store_id,p_idempotency_key,'sale_return',v_request_hash,
    'processing',v_user_id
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

  for v_line in
    select * from jsonb_to_recordset(p_lines)
      as x(sale_line_id uuid, quantity numeric)
    order by x.sale_line_id
  loop
    select * into v_sale_line
    from public.sale_lines
    where id = v_line.sale_line_id
      and store_id = p_store_id and sale_id = p_sale_id;

    select coalesce(sum(srl.quantity),0)
      into v_prior_qty
    from public.sale_return_lines srl
    join public.sale_returns sr
      on sr.store_id = srl.store_id and sr.id = srl.sale_return_id
    where srl.store_id = p_store_id
      and srl.sale_line_id = v_sale_line.id;

    if v_prior_qty + v_line.quantity > v_sale_line.quantity then
      raise exception 'return_quantity_exceeds_sold_quantity';
    end if;

    v_amount :=
      floor(v_sale_line.line_total::numeric *
        (v_prior_qty + v_line.quantity) / v_sale_line.quantity)
      - floor(v_sale_line.line_total::numeric *
        v_prior_qty / v_sale_line.quantity);

    v_total := v_total + v_amount;
  end loop;

  if v_sale.customer_id is not null then
    select * into v_debt
    from public.debts
    where store_id = p_store_id
      and party_type = 'customer'
      and reference_id = p_sale_id
      and customer_id = v_sale.customer_id
    for update;

    if found then
      if v_debt.remaining_amount < 0 then
        raise exception 'invalid_outstanding_sale_debt';
      end if;
      v_debt_applied := least(v_debt.remaining_amount,v_total);
    end if;
  end if;

  v_cash_refund := v_total - v_debt_applied;

  if v_cash_refund > 0 then
    select balance into v_cash_balance
    from public.cash_accounts
    where store_id = p_store_id
    for update;

    if not found or v_cash_balance < v_cash_refund then
      raise exception 'insufficient_cash_balance_for_refund';
    end if;
  end if;

  insert into public.sale_returns(
    store_id,sale_id,date_key,total_amount,refund_mode,
    idempotency_key,reason,created_by
  ) values (
    p_store_id,p_sale_id,p_date_key,v_total,'cash',
    p_idempotency_key,nullif(trim(coalesce(p_reason,'')),''),v_user_id
  ) returning id into v_return_id;

  for v_line in
    select * from jsonb_to_recordset(p_lines)
      as x(sale_line_id uuid, quantity numeric)
    order by x.sale_line_id
  loop
    select * into v_sale_line
    from public.sale_lines
    where id = v_line.sale_line_id
      and store_id = p_store_id and sale_id = p_sale_id;

    select coalesce(sum(srl.quantity),0)
      into v_prior_qty
    from public.sale_return_lines srl
    join public.sale_returns sr
      on sr.store_id = srl.store_id and sr.id = srl.sale_return_id
    where srl.store_id = p_store_id
      and srl.sale_line_id = v_sale_line.id
      and sr.id <> v_return_id;

    v_amount :=
      floor(v_sale_line.line_total::numeric *
        (v_prior_qty + v_line.quantity) / v_sale_line.quantity)
      - floor(v_sale_line.line_total::numeric *
        v_prior_qty / v_sale_line.quantity);

    v_cost :=
      floor(v_sale_line.cost::numeric *
        (v_prior_qty + v_line.quantity) / v_sale_line.quantity)
      - floor(v_sale_line.cost::numeric *
        v_prior_qty / v_sale_line.quantity);

    select * into v_product
    from public.products
    where id = v_sale_line.product_id and store_id = p_store_id
    for update;

    update public.products
    set quantity = quantity + v_line.quantity,
        stock_value = stock_value + v_cost,
        updated_at = v_now
    where id = v_product.id and store_id = p_store_id;

    insert into public.sale_return_lines(
      store_id,sale_return_id,sale_line_id,product_id,quantity,amount,cost
    ) values (
      p_store_id,v_return_id,v_sale_line.id,v_sale_line.product_id,
      v_line.quantity,v_amount,v_cost
    );

    insert into public.stock_movements(
      store_id,product_id,date_key,movement_type,quantity_change,cost_impact,
      reference_id,note,idempotency_key,created_by
    ) values (
      p_store_id,v_sale_line.product_id,p_date_key,'sale_return',
      v_line.quantity,v_cost,v_return_id,'مرتجع مبيعات',
      p_idempotency_key || ':' || v_sale_line.id::text,v_user_id
    );
  end loop;

  if v_debt_applied > 0 then
    update public.debts
    set remaining_amount = remaining_amount - v_debt_applied,
        settled = (remaining_amount - v_debt_applied = 0),
        updated_at = v_now
    where id = v_debt.id and store_id = p_store_id
      and remaining_amount >= v_debt_applied;
    if not found then
      raise exception 'customer_debt_changed_during_sale_return';
    end if;

    update public.customers
    set balance = balance - v_debt_applied, updated_at = v_now
    where id = v_sale.customer_id and store_id = p_store_id
      and balance >= v_debt_applied;
    if not found then
      raise exception 'customer_balance_inconsistent_for_sale_return';
    end if;
  end if;

  if v_cash_refund > 0 then
    update public.cash_accounts
    set balance = balance - v_cash_refund, updated_at = v_now
    where store_id = p_store_id;

    insert into public.cash_movements(
      store_id,date_key,movement_type,amount,direction,reference_id,
      description,idempotency_key,created_by
    ) values (
      p_store_id,p_date_key,'sale_return',v_cash_refund,'out',v_return_id,
      'رد نقدي بعد تسوية دين مرتجع المبيعات',p_idempotency_key,v_user_id
    );
  end if;

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'sale.returned','sale_return',v_return_id,
    jsonb_build_object(
      'sale_id',p_sale_id,'total_amount',v_total,
      'refund_mode','cash','line_count',v_line_count,
      'debt_reduced',v_debt_applied,'cash_refunded',v_cash_refund
    ),
    p_idempotency_key
  );

  update public.operation_requests
  set result_id = v_return_id,status = 'completed',completed_at = v_now
  where store_id = p_store_id and idempotency_key = p_idempotency_key;

  return v_return_id;
end;
$$;

revoke all on function public.post_sale_return(
  uuid,uuid,date,text,jsonb,text,text
) from public, anon;

grant execute on function public.post_sale_return(
  uuid,uuid,date,text,jsonb,text,text
) to authenticated;

create or replace function public.post_sale_credit_return(
  p_store_id uuid,
  p_sale_id uuid,
  p_date_key date,
  p_refund_mode text,
  p_lines jsonb,
  p_idempotency_key text,
  p_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_sale public.sales%rowtype;
  v_sale_line public.sale_lines%rowtype;
  v_debt public.debts%rowtype;
  v_product public.products%rowtype;
  v_return_id uuid;
  v_line record;
  v_line_count integer;
  v_prior_qty numeric;
  v_amount bigint;
  v_cost bigint;
  v_total bigint := 0;
  v_total_prior_credit_refunds bigint := 0;
  v_request_hash text;
  v_existing_hash text;
  v_existing_status text;
  v_existing_result uuid;
  v_now timestamptz := now();
begin
  if v_user_id is null then
    raise exception 'authentication_required';
  end if;
  if not public.is_store_member(p_store_id) then
    raise exception 'store_access_denied';
  end if;
  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager') then
    raise exception 'sale_return_role_not_allowed';
  end if;
  if p_date_key is null or p_sale_id is null
     or p_refund_mode is distinct from 'credit'
     or length(trim(coalesce(p_idempotency_key,''))) < 8
     or length(p_idempotency_key) > 160
     or length(coalesce(p_reason,'')) > 500 then
    raise exception 'invalid_sale_return_details';
  end if;
  if coalesce(jsonb_typeof(p_lines),'') <> 'array'
     or jsonb_array_length(p_lines) = 0 then
    raise exception 'sale_return_requires_lines';
  end if;

  select * into v_sale
  from public.sales
  where id = p_sale_id and store_id = p_store_id
  for update;
  if not found or v_sale.status <> 'confirmed' then
    raise exception 'sale_not_found_or_not_returnable';
  end if;

  select count(*)::integer into v_line_count
  from jsonb_to_recordset(p_lines) as x(sale_line_id uuid, quantity numeric)
  where x.sale_line_id is not null
    and x.quantity > 0
    and x.quantity = trunc(x.quantity);

  if v_line_count <> jsonb_array_length(p_lines) then
    raise exception 'invalid_sale_return_lines';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_lines) as x(sale_line_id uuid)
    group by x.sale_line_id
    having count(*) > 1
  ) then
    raise exception 'duplicate_sale_return_lines';
  end if;

  perform sl.id
  from public.sale_lines sl
  join jsonb_to_recordset(p_lines) as x(sale_line_id uuid)
    on x.sale_line_id = sl.id
  where sl.store_id = p_store_id and sl.sale_id = p_sale_id
  order by sl.id
  for update of sl;

  if (
    select count(*)
    from public.sale_lines sl
    join jsonb_to_recordset(p_lines) as x(sale_line_id uuid)
      on x.sale_line_id = sl.id
    where sl.store_id = p_store_id and sl.sale_id = p_sale_id
  ) <> v_line_count then
    raise exception 'sale_line_not_found';
  end if;

  v_request_hash := md5(jsonb_build_object(
    'operation_type','sale_return','store_id',p_store_id,
    'sale_id',p_sale_id,'date_key',p_date_key,
    'refund_mode',p_refund_mode,'lines',p_lines,'reason',p_reason
  )::text);

  insert into public.operation_requests(
    store_id,idempotency_key,operation_type,request_hash,status,created_by
  ) values (
    p_store_id,p_idempotency_key,'sale_return',v_request_hash,
    'processing',v_user_id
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

  for v_line in
    select * from jsonb_to_recordset(p_lines)
      as x(sale_line_id uuid, quantity numeric)
    order by x.sale_line_id
  loop
    select * into v_sale_line
    from public.sale_lines
    where id = v_line.sale_line_id
      and store_id = p_store_id and sale_id = p_sale_id;

    select coalesce(sum(srl.quantity),0)
      into v_prior_qty
    from public.sale_return_lines srl
    join public.sale_returns sr
      on sr.store_id = srl.store_id and sr.id = srl.sale_return_id
    where srl.store_id = p_store_id
      and srl.sale_line_id = v_sale_line.id;

    if v_prior_qty + v_line.quantity > v_sale_line.quantity then
      raise exception 'return_quantity_exceeds_sold_quantity';
    end if;

    v_amount :=
      floor(v_sale_line.line_total::numeric *
        (v_prior_qty + v_line.quantity) / v_sale_line.quantity)
      - floor(v_sale_line.line_total::numeric *
        v_prior_qty / v_sale_line.quantity);

    v_total := v_total + v_amount;
  end loop;

  select coalesce(sum(total_amount),0)
    into v_total_prior_credit_refunds
  from public.sale_returns
  where store_id = p_store_id
    and sale_id = p_sale_id
    and refund_mode = 'credit';

  if v_total_prior_credit_refunds + v_total > v_sale.credit_paid then
    raise exception 'credit_refund_exceeds_credit_sale';
  end if;

  select * into v_debt
  from public.debts
  where store_id = p_store_id
    and party_type = 'customer'
    and reference_id = p_sale_id
    and customer_id = v_sale.customer_id
  for update;

  if not found or v_debt.remaining_amount < v_total then
    raise exception 'credit_return_exceeds_outstanding_sale_debt';
  end if;

  insert into public.sale_returns(
    store_id,sale_id,date_key,total_amount,refund_mode,
    idempotency_key,reason,created_by
  ) values (
    p_store_id,p_sale_id,p_date_key,v_total,'credit',
    p_idempotency_key,nullif(trim(coalesce(p_reason,'')),''),v_user_id
  ) returning id into v_return_id;

  for v_line in
    select * from jsonb_to_recordset(p_lines)
      as x(sale_line_id uuid, quantity numeric)
    order by x.sale_line_id
  loop
    select * into v_sale_line
    from public.sale_lines
    where id = v_line.sale_line_id
      and store_id = p_store_id and sale_id = p_sale_id;

    select coalesce(sum(srl.quantity),0)
      into v_prior_qty
    from public.sale_return_lines srl
    join public.sale_returns sr
      on sr.store_id = srl.store_id and sr.id = srl.sale_return_id
    where srl.store_id = p_store_id
      and srl.sale_line_id = v_sale_line.id
      and sr.id <> v_return_id;

    v_amount :=
      floor(v_sale_line.line_total::numeric *
        (v_prior_qty + v_line.quantity) / v_sale_line.quantity)
      - floor(v_sale_line.line_total::numeric *
        v_prior_qty / v_sale_line.quantity);

    v_cost :=
      floor(v_sale_line.cost::numeric *
        (v_prior_qty + v_line.quantity) / v_sale_line.quantity)
      - floor(v_sale_line.cost::numeric *
        v_prior_qty / v_sale_line.quantity);

    select * into v_product
    from public.products
    where id = v_sale_line.product_id and store_id = p_store_id
    for update;

    update public.products
    set quantity = quantity + v_line.quantity,
        stock_value = stock_value + v_cost,
        updated_at = v_now
    where id = v_product.id and store_id = p_store_id;

    insert into public.sale_return_lines(
      store_id,sale_return_id,sale_line_id,product_id,quantity,amount,cost
    ) values (
      p_store_id,v_return_id,v_sale_line.id,v_sale_line.product_id,
      v_line.quantity,v_amount,v_cost
    );

    insert into public.stock_movements(
      store_id,product_id,date_key,movement_type,quantity_change,cost_impact,
      reference_id,note,idempotency_key,created_by
    ) values (
      p_store_id,v_sale_line.product_id,p_date_key,'sale_return',
      v_line.quantity,v_cost,v_return_id,'مرتجع مبيعات',
      p_idempotency_key || ':' || v_sale_line.id::text,v_user_id
    );
  end loop;

  update public.debts
  set remaining_amount = remaining_amount - v_total,
      settled = (remaining_amount - v_total = 0),
      updated_at = v_now
  where id = v_debt.id and store_id = p_store_id;

  update public.customers
  set balance = balance - v_total, updated_at = v_now
  where id = v_sale.customer_id and store_id = p_store_id;

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'sale.returned','sale_return',v_return_id,
    jsonb_build_object(
      'sale_id',p_sale_id,'total_amount',v_total,
      'refund_mode','credit','line_count',v_line_count
    ),
    p_idempotency_key
  );

  update public.operation_requests
  set result_id = v_return_id,status = 'completed',completed_at = v_now
  where store_id = p_store_id and idempotency_key = p_idempotency_key;

  return v_return_id;
end;
$$;

revoke all on function public.post_sale_credit_return(
  uuid,uuid,date,text,jsonb,text,text
) from public, anon;

grant execute on function public.post_sale_credit_return(
  uuid,uuid,date,text,jsonb,text,text
) to authenticated;

create or replace function public.post_purchase_return(
  p_store_id uuid,
  p_purchase_id uuid,
  p_date_key date,
  p_settlement_mode text,
  p_lines jsonb,
  p_idempotency_key text,
  p_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_purchase public.purchases%rowtype;
  v_purchase_line public.purchase_lines%rowtype;
  v_debt public.debts%rowtype;
  v_product public.products%rowtype;
  v_return_id uuid;
  v_line record;
  v_line_count integer;
  v_prior_qty numeric;
  v_line_amount bigint;
  v_cost_removed bigint;
  v_debt_applied bigint := 0;
  v_cash_refund bigint := 0;
  v_total bigint := 0;
  v_prior_cash_returns bigint := 0;
  v_prior_credit_returns bigint := 0;
  v_request_hash text;
  v_existing_hash text;
  v_existing_status text;
  v_existing_result uuid;
  v_now timestamptz := now();
begin
  if v_user_id is null then
    raise exception 'authentication_required';
  end if;
  if not public.is_store_member(p_store_id) then
    raise exception 'store_access_denied';
  end if;
  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager') then
    raise exception 'purchase_return_role_not_allowed';
  end if;
  if p_purchase_id is null or p_date_key is null
     or p_settlement_mode is distinct from 'cash'
        and p_settlement_mode is distinct from 'credit'
        and p_settlement_mode is distinct from 'mixed'
     or length(trim(coalesce(p_idempotency_key,''))) < 8
     or length(p_idempotency_key) > 160
     or length(coalesce(p_reason,'')) > 500 then
    raise exception 'invalid_purchase_return_details';
  end if;
  if coalesce(jsonb_typeof(p_lines),'') <> 'array'
     or jsonb_array_length(p_lines) = 0 then
    raise exception 'purchase_return_requires_lines';
  end if;

  select * into v_purchase
  from public.purchases
  where id = p_purchase_id and store_id = p_store_id
  for update;
  if not found or v_purchase.status <> 'confirmed' then
    raise exception 'purchase_not_found_or_not_returnable';
  end if;

  select count(*)::integer into v_line_count
  from jsonb_to_recordset(p_lines) as x(purchase_line_id uuid, quantity numeric)
  where x.purchase_line_id is not null
    and x.quantity > 0
    and x.quantity = trunc(x.quantity);
  if v_line_count <> jsonb_array_length(p_lines) then
    raise exception 'invalid_purchase_return_lines';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_lines) as x(purchase_line_id uuid)
    group by x.purchase_line_id
    having count(*) > 1
  ) then
    raise exception 'duplicate_purchase_return_lines';
  end if;

  perform pl.id
  from public.purchase_lines pl
  join jsonb_to_recordset(p_lines) as x(purchase_line_id uuid)
    on x.purchase_line_id = pl.id
  where pl.store_id = p_store_id and pl.purchase_id = p_purchase_id
  order by pl.id
  for update of pl;

  if (
    select count(*)
    from public.purchase_lines pl
    join jsonb_to_recordset(p_lines) as x(purchase_line_id uuid)
      on x.purchase_line_id = pl.id
    where pl.store_id = p_store_id and pl.purchase_id = p_purchase_id
  ) <> v_line_count then
    raise exception 'purchase_line_not_found';
  end if;

  v_request_hash := md5(jsonb_build_object(
    'operation_type','purchase_return',
    'store_id',p_store_id,
    'purchase_id',p_purchase_id,
    'date_key',p_date_key,
    'settlement_mode',p_settlement_mode,
    'lines',p_lines,
    'reason',p_reason
  )::text);

  insert into public.operation_requests(
    store_id,idempotency_key,operation_type,request_hash,status,created_by
  ) values (
    p_store_id,p_idempotency_key,'purchase_return',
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

  for v_line in
    select * from jsonb_to_recordset(p_lines)
      as x(purchase_line_id uuid, quantity numeric)
    order by x.purchase_line_id
  loop
    select * into v_purchase_line
    from public.purchase_lines
    where id = v_line.purchase_line_id
      and store_id = p_store_id and purchase_id = p_purchase_id;

    select coalesce(sum(prl.quantity),0)
      into v_prior_qty
    from public.purchase_return_lines prl
    join public.purchase_returns pr
      on pr.store_id = prl.store_id and pr.id = prl.purchase_return_id
    where prl.store_id = p_store_id
      and prl.purchase_line_id = v_purchase_line.id;

    if v_prior_qty + v_line.quantity > v_purchase_line.quantity then
      raise exception 'return_quantity_exceeds_purchased_quantity';
    end if;

    v_line_amount :=
      floor(v_purchase_line.line_total::numeric *
        (v_prior_qty + v_line.quantity) / v_purchase_line.quantity)
      - floor(v_purchase_line.line_total::numeric *
        v_prior_qty / v_purchase_line.quantity);

    v_total := v_total + v_line_amount;
  end loop;

  -- The return table has no settlement column. The operation request hash
  -- is therefore not used to classify older rows; this migration records
  -- settlement mode in audit details. Enforce each mode against its original paid amount.
  select coalesce(sum(
      coalesce(
        (details->>'cash_refunded')::bigint,
        case when details->>'settlement_mode' = 'cash'
          then (details->>'total_amount')::bigint else 0 end
      )
    ),0)
    into v_prior_cash_returns
  from public.audit_logs
  where store_id = p_store_id
    and action = 'purchase.returned'
    and entity_type = 'purchase_return'
    and details->>'purchase_id' = p_purchase_id::text;

  select coalesce(sum((details->>'total_amount')::bigint),0)
    into v_prior_credit_returns
  from public.audit_logs
  where store_id = p_store_id
    and action = 'purchase.returned'
    and entity_type = 'purchase_return'
    and details->>'purchase_id' = p_purchase_id::text
    and details->>'settlement_mode' = 'credit';

  if p_settlement_mode in ('credit','mixed') then
    select * into v_debt
    from public.debts
    where store_id = p_store_id
      and party_type = 'supplier'
      and reference_id = p_purchase_id
      and supplier_id = v_purchase.supplier_id
    for update;

    if p_settlement_mode = 'credit' then
      if v_prior_credit_returns + v_total > v_purchase.credit_paid then
        raise exception 'credit_return_exceeds_purchase_credit_paid';
      end if;
      if not found or v_debt.remaining_amount < v_total then
        raise exception 'credit_return_exceeds_outstanding_supplier_debt';
      end if;
      v_debt_applied := v_total;
    elsif found then
      if v_debt.remaining_amount < 0 then
        raise exception 'invalid_outstanding_supplier_debt';
      end if;
      v_debt_applied := least(v_debt.remaining_amount,v_total);
    end if;
  end if;

  v_cash_refund := v_total - v_debt_applied;

  if p_settlement_mode = 'cash'
     and v_prior_cash_returns + v_cash_refund > v_purchase.cash_paid then
    raise exception 'cash_return_exceeds_purchase_cash_paid';
  end if;

  insert into public.purchase_returns(
    store_id,purchase_id,date_key,total_amount,idempotency_key,reason,created_by
  ) values (
    p_store_id,p_purchase_id,p_date_key,v_total,p_idempotency_key,
    nullif(trim(coalesce(p_reason,'')),''),v_user_id
  ) returning id into v_return_id;

  for v_line in
    select * from jsonb_to_recordset(p_lines)
      as x(purchase_line_id uuid, quantity numeric)
    order by x.purchase_line_id
  loop
    select * into v_purchase_line
    from public.purchase_lines
    where id = v_line.purchase_line_id
      and store_id = p_store_id and purchase_id = p_purchase_id;

    select coalesce(sum(prl.quantity),0)
      into v_prior_qty
    from public.purchase_return_lines prl
    join public.purchase_returns pr
      on pr.store_id = prl.store_id and pr.id = prl.purchase_return_id
    where prl.store_id = p_store_id
      and prl.purchase_line_id = v_purchase_line.id
      and pr.id <> v_return_id;

    v_line_amount :=
      floor(v_purchase_line.line_total::numeric *
        (v_prior_qty + v_line.quantity) / v_purchase_line.quantity)
      - floor(v_purchase_line.line_total::numeric *
        v_prior_qty / v_purchase_line.quantity);

    select * into v_product
    from public.products
    where id = v_purchase_line.product_id and store_id = p_store_id
    for update;

    if not found or v_product.quantity < v_line.quantity then
      raise exception 'insufficient_stock_for_purchase_return';
    end if;
    if v_product.quantity <= 0 or v_product.stock_value < 0 then
      raise exception 'invalid_stock_value_for_purchase_return';
    end if;

    v_cost_removed := floor(
      (v_product.stock_value::numeric * v_line.quantity * 2 + v_product.quantity)
      / (2 * v_product.quantity)
    );

    if v_cost_removed < 0 or v_cost_removed > v_product.stock_value then
      raise exception 'stock_value_insufficient_for_purchase_return';
    end if;

    update public.products
    set quantity = quantity - v_line.quantity,
        stock_value = case when quantity - v_line.quantity = 0 then 0
          else stock_value - v_cost_removed end,
        updated_at = v_now
    where id = v_product.id and store_id = p_store_id;

    insert into public.purchase_return_lines(
      store_id,purchase_return_id,purchase_line_id,product_id,quantity,amount
    ) values (
      p_store_id,v_return_id,v_purchase_line.id,v_purchase_line.product_id,
      v_line.quantity,v_line_amount
    );

    insert into public.stock_movements(
      store_id,product_id,date_key,movement_type,quantity_change,cost_impact,
      reference_id,note,idempotency_key,created_by
    ) values (
      p_store_id,v_purchase_line.product_id,p_date_key,'purchase_return',
      -v_line.quantity,-v_cost_removed,v_return_id,'مرتجع مشتريات',
      p_idempotency_key || ':' || v_purchase_line.id::text,v_user_id
    );
  end loop;

  if v_debt_applied > 0 then
    update public.debts
    set remaining_amount = remaining_amount - v_debt_applied,
        settled = (remaining_amount - v_debt_applied = 0),
        updated_at = v_now
    where id = v_debt.id and store_id = p_store_id
      and remaining_amount >= v_debt_applied;
    if not found then
      raise exception 'supplier_debt_changed_during_purchase_return';
    end if;

    update public.suppliers
    set balance = balance - v_debt_applied, updated_at = v_now
    where id = v_purchase.supplier_id and store_id = p_store_id
      and balance >= v_debt_applied;
    if not found then
      raise exception 'supplier_balance_inconsistent_for_purchase_return';
    end if;
  end if;

  if v_cash_refund > 0 then
    insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
    values (p_store_id,v_cash_refund,0,p_date_key)
    on conflict (store_id) do update
      set balance = public.cash_accounts.balance + excluded.balance,
          updated_at = v_now;

    insert into public.cash_movements(
      store_id,date_key,movement_type,amount,direction,reference_id,
      description,idempotency_key,created_by
    ) values (
      p_store_id,p_date_key,'purchase_return',v_cash_refund,'in',v_return_id,
      'استرداد نقدي بعد تسوية دين مرتجع المشتريات',p_idempotency_key,v_user_id
    );
  end if;

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'purchase.returned','purchase_return',v_return_id,
    jsonb_build_object(
      'purchase_id',p_purchase_id,
      'total_amount',v_total,
      'settlement_mode',p_settlement_mode,
      'debt_reduced',v_debt_applied,
      'cash_refunded',v_cash_refund,
      'line_count',v_line_count
    ),
    p_idempotency_key
  );

  update public.operation_requests
  set result_id = v_return_id,status = 'completed',completed_at = v_now
  where store_id = p_store_id and idempotency_key = p_idempotency_key;

  return v_return_id;
end;
$$;

revoke all on function public.post_purchase_return(
  uuid,uuid,date,text,jsonb,text,text
) from public, anon;
grant execute on function public.post_purchase_return(
  uuid,uuid,date,text,jsonb,text,text
) to authenticated;

commit;
