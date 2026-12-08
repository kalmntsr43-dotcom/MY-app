-- Phase 10.6: stable client invoice-line IDs and repeated product lines.
-- Append-only RPC replacements; old migration files remain unchanged.
-- Git-only. Requires isolated PostgreSQL integration tests before deployment.

-- Phase 10.6: compatible sale RPC with client-generated invoice-line IDs.
-- Apply after phases 9.1 and 9.2.
-- Sales, sale lines, stock, customer debt, cash and audit trail commit together.

begin;

create or replace function public.post_sale(
  p_store_id uuid,
  p_date_key date,
  p_subtotal bigint,
  p_discount bigint,
  p_total bigint,
  p_cash_paid bigint,
  p_credit_paid bigint,
  p_idempotency_key text,
  p_lines jsonb,
  p_customer_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_sale_id uuid;
  v_request_hash text;
  v_existing_hash text;
  v_existing_status text;
  v_existing_result uuid;
  v_line record;
  v_product public.products%rowtype;
  v_line_count integer := 0;
  v_line_subtotal bigint := 0;
  v_line_cost bigint;
  v_available numeric(20,0);
  v_unit_cost bigint;
  v_now timestamptz := now();
begin
  if v_user_id is null then
    raise exception 'authentication_required';
  end if;

  if not public.is_store_member(p_store_id) then
    raise exception 'store_access_denied';
  end if;

  if coalesce(public.current_store_role(p_store_id), '') not in ('owner','manager','cashier') then
    raise exception 'sale_role_not_allowed';
  end if;

  if p_date_key is null
     or p_subtotal is null or p_subtotal < 0
     or p_discount is null or p_discount < 0
     or p_total is null or p_total < 0
     or p_cash_paid is null or p_cash_paid < 0
     or p_credit_paid is null or p_credit_paid < 0
     or p_discount > p_subtotal
     or p_subtotal - p_discount <> p_total
     or p_cash_paid + p_credit_paid <> p_total then
    raise exception 'invalid_sale_amounts';
  end if;

  if length(trim(coalesce(p_idempotency_key,''))) < 8
     or length(p_idempotency_key) > 160 then
    raise exception 'invalid_idempotency_key';
  end if;

  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'sale_requires_lines';
  end if;

  if p_credit_paid > 0 and p_customer_id is null then
    raise exception 'customer_required_for_credit_sale';
  end if;

  if p_customer_id is not null and not exists (
    select 1 from public.customers c
    where c.id = p_customer_id and c.store_id = p_store_id
  ) then
    raise exception 'customer_not_in_store';
  end if;

  -- Validate and total the submitted lines before changing any balances.
  select count(*)::integer, coalesce(sum(x.line_total),0)::bigint
    into v_line_count, v_line_subtotal
  from jsonb_to_recordset(p_lines) as x(
    line_id uuid,
    product_id uuid,
    quantity numeric,
    entered_quantity numeric,
    entered_unit text,
    conversion_factor_snapshot numeric,
    unit_price bigint,
    line_total bigint
  )
  where x.line_id is not null
    and x.product_id is not null
    and x.quantity > 0
    and x.quantity = trunc(x.quantity)
    and x.entered_quantity > 0
    and x.entered_quantity = trunc(x.entered_quantity)
    and x.entered_unit in ('piece','carton','gram','kilogram','half_kilogram','quarter_kilogram')
    and x.unit_price >= 0
    and x.line_total >= 0
    and x.line_total = x.entered_quantity * x.unit_price;

  if v_line_count <> jsonb_array_length(p_lines) or v_line_subtotal <> p_subtotal then
    raise exception 'invalid_sale_lines_or_subtotal';
  end if;

  if exists (
    select 1 from jsonb_to_recordset(p_lines) as x(line_id uuid)
    group by x.line_id
    having x.line_id is null or count(*) > 1
  ) then raise exception 'invalid_or_duplicate_sale_line_id'; end if;

  v_request_hash := md5(jsonb_build_object(
    'store_id',p_store_id,'date_key',p_date_key,'subtotal',p_subtotal,
    'discount',p_discount,'total',p_total,'cash_paid',p_cash_paid,
    'credit_paid',p_credit_paid,'customer_id',p_customer_id,'lines',p_lines
  )::text);

  insert into public.operation_requests(
    store_id,idempotency_key,operation_type,request_hash,status,created_by
  ) values (
    p_store_id,p_idempotency_key,'sale',v_request_hash,'processing',v_user_id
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

  -- Lock products in stable order to prevent concurrent sales overselling stock.
  perform p.id
  from public.products p
  join jsonb_to_recordset(p_lines) as x(product_id uuid)
    on x.product_id = p.id
  where p.store_id = p_store_id
  order by p.id
  for update of p;

  if (
    select count(*)
    from public.products p
    join jsonb_to_recordset(p_lines) as x(product_id uuid)
      on x.product_id = p.id
    where p.store_id = p_store_id
  ) <> v_line_count then
    raise exception 'product_not_found_in_store';
  end if;

  if exists (
    select 1 from (
      select product_id, sum(quantity) requested_quantity
      from jsonb_to_recordset(p_lines) as x(product_id uuid, quantity numeric)
      group by product_id
    ) requested
    join public.products p on p.id=requested.product_id and p.store_id=p_store_id
    where p.quantity < requested.requested_quantity
  ) then raise exception 'insufficient_aggregate_stock'; end if;

  insert into public.sales(
    store_id,customer_id,date_key,subtotal,discount,total,cash_paid,credit_paid,
    status,idempotency_key,created_by
  ) values (
    p_store_id,p_customer_id,p_date_key,p_subtotal,p_discount,p_total,
    p_cash_paid,p_credit_paid,'confirmed',p_idempotency_key,v_user_id
  ) returning id into v_sale_id;

  for v_line in
    select *
    from jsonb_to_recordset(p_lines) as x(
      line_id uuid,
      product_id uuid,
      quantity numeric,
      entered_quantity numeric,
      entered_unit text,
      conversion_factor_snapshot numeric,
      unit_price bigint,
      line_total bigint
    )
    order by x.product_id
  loop
    select * into v_product
    from public.products
    where id = v_line.product_id and store_id = p_store_id
    for update;

    if not found or v_product.archived then
      raise exception 'product_unavailable';
    end if;

    if v_product.unit = 'piece' and v_line.entered_unit in ('gram','kilogram','half_kilogram','quarter_kilogram') then
      raise exception 'unit_not_compatible_with_product';
    end if;

    if v_product.unit = 'gram' and v_line.entered_unit in ('piece','carton') then
      raise exception 'unit_not_compatible_with_product';
    end if;

    if v_product.unit = 'piece' and v_line.entered_unit = 'carton'
       and (v_line.conversion_factor_snapshot is null
            or v_line.conversion_factor_snapshot <> v_product.units_per_carton
            or v_line.quantity <> v_line.entered_quantity * v_product.units_per_carton) then
      raise exception 'invalid_carton_conversion';
    end if;

    if v_product.unit = 'gram' and (
         (v_line.entered_unit = 'kilogram' and v_line.quantity <> v_line.entered_quantity * 1000)
         or (v_line.entered_unit = 'half_kilogram' and v_line.quantity <> v_line.entered_quantity * 500)
         or (v_line.entered_unit = 'quarter_kilogram' and v_line.quantity <> v_line.entered_quantity * 250)
       ) then
      raise exception 'invalid_weight_conversion';
    end if;

    if v_product.unit = 'piece' and v_line.entered_unit = 'piece'
       and v_line.quantity <> v_line.entered_quantity then
      raise exception 'invalid_piece_quantity';
    end if;

    if v_product.unit = 'gram' and v_line.entered_unit = 'gram'
       and v_line.quantity <> v_line.entered_quantity then
      raise exception 'invalid_gram_quantity';
    end if;

    if v_product.quantity < v_line.quantity then
      raise exception 'insufficient_stock_for_product:%',v_product.name;
    end if;

    v_unit_cost := case
      when v_product.quantity > 0 then floor(v_product.stock_value::numeric / v_product.quantity)::bigint
      else v_product.last_known_cost
    end;
    v_line_cost := (v_unit_cost::numeric * v_line.quantity)::bigint;

    insert into public.sale_lines(
      id,store_id,sale_id,product_id,product_name_snapshot,quantity,
      entered_quantity,entered_unit,conversion_factor_snapshot,
      unit_price,line_total,cost,cost_known
    ) values (
      v_line.line_id,p_store_id,v_sale_id,v_product.id,v_product.name,v_line.quantity,
      v_line.entered_quantity,v_line.entered_unit,v_line.conversion_factor_snapshot,
      v_line.unit_price,v_line.line_total,v_line_cost,
      (v_product.quantity > 0 or v_product.last_known_cost > 0)
    );

    update public.products
    set quantity = quantity - v_line.quantity,
        stock_value = greatest(0,stock_value - v_line_cost),
        updated_at = v_now
    where id = v_product.id and store_id = p_store_id;

    insert into public.stock_movements(
      store_id,product_id,date_key,movement_type,quantity_change,cost_impact,
      reference_id,note,idempotency_key,created_by
    ) values (
      p_store_id,v_product.id,p_date_key,'sale',-v_line.quantity,-v_line_cost,
      v_sale_id,'بيع',md5(p_idempotency_key || ':' || v_line.line_id::text),v_user_id
    );
  end loop;

  if p_credit_paid > 0 then
    insert into public.debts(
      store_id,party_type,customer_id,reference_id,original_amount,
      remaining_amount,date_key,settled
    ) values (
      p_store_id,'customer',p_customer_id,v_sale_id,p_credit_paid,
      p_credit_paid,p_date_key,false
    );

    update public.customers
    set balance = balance + p_credit_paid, updated_at = v_now
    where id = p_customer_id and store_id = p_store_id;
  end if;

  if p_cash_paid > 0 then
    insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
    values (p_store_id,p_cash_paid,0,p_date_key)
    on conflict (store_id) do update
      set balance = public.cash_accounts.balance + excluded.balance,
          updated_at = v_now;

    insert into public.cash_movements(
      store_id,date_key,movement_type,amount,direction,reference_id,
      description,idempotency_key,created_by
    ) values (
      p_store_id,p_date_key,'sale',p_cash_paid,'in',v_sale_id,
      'متحصلات بيع',p_idempotency_key,v_user_id
    );
  end if;

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'sale.posted','sale',v_sale_id,
    jsonb_build_object('total',p_total,'cash_paid',p_cash_paid,
                       'credit_paid',p_credit_paid,'line_count',v_line_count),
    p_idempotency_key
  );

  update public.operation_requests
  set result_id = v_sale_id,status = 'completed',completed_at = v_now
  where store_id = p_store_id and idempotency_key = p_idempotency_key;

  return v_sale_id;
end;
$$;

revoke all on function public.post_sale(
  uuid,date,bigint,bigint,bigint,bigint,bigint,text,jsonb,uuid
) from public, anon;
grant execute on function public.post_sale(
  uuid,date,bigint,bigint,bigint,bigint,bigint,text,jsonb,uuid
) to authenticated;

commit;

-- Phase 10.6: compatible purchase RPC with client-generated invoice-line IDs.
-- Apply after phases 9.1, 9.2 and 9.3.
-- Purchase, purchase lines, stock, supplier debt, cash and audit trail commit together.

begin;

create or replace function public.post_purchase(
  p_store_id uuid,
  p_date_key date,
  p_total bigint,
  p_cash_paid bigint,
  p_credit_paid bigint,
  p_idempotency_key text,
  p_lines jsonb,
  p_supplier_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_purchase_id uuid;
  v_request_hash text;
  v_existing_hash text;
  v_existing_status text;
  v_existing_result uuid;
  v_line record;
  v_product public.products%rowtype;
  v_line_count integer := 0;
  v_line_total bigint := 0;
  v_now timestamptz := now();
begin
  if v_user_id is null then
    raise exception 'authentication_required';
  end if;

  if not public.is_store_member(p_store_id) then
    raise exception 'store_access_denied';
  end if;

  if coalesce(public.current_store_role(p_store_id), '') not in ('owner','manager') then
    raise exception 'purchase_role_not_allowed';
  end if;

  if p_date_key is null
     or p_total is null or p_total < 0
     or p_cash_paid is null or p_cash_paid < 0
     or p_credit_paid is null or p_credit_paid < 0
     or p_cash_paid + p_credit_paid <> p_total then
    raise exception 'invalid_purchase_amounts';
  end if;

  if length(trim(coalesce(p_idempotency_key,''))) < 8
     or length(p_idempotency_key) > 160 then
    raise exception 'invalid_idempotency_key';
  end if;

  if coalesce(jsonb_typeof(p_lines),'') <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'purchase_requires_lines';
  end if;

  if p_credit_paid > 0 and p_supplier_id is null then
    raise exception 'supplier_required_for_credit_purchase';
  end if;

  if p_supplier_id is not null and not exists (
    select 1 from public.suppliers s
    where s.id = p_supplier_id and s.store_id = p_store_id
  ) then
    raise exception 'supplier_not_in_store';
  end if;

  select count(*)::integer, coalesce(sum(x.line_total),0)::bigint
    into v_line_count, v_line_total
  from jsonb_to_recordset(p_lines) as x(
    line_id uuid,
    product_id uuid,
    quantity numeric,
    entered_quantity numeric,
    entered_unit text,
    conversion_factor_snapshot numeric,
    unit_cost bigint,
    line_total bigint
  )
  where x.line_id is not null
    and x.product_id is not null
    and x.quantity > 0 and x.quantity = trunc(x.quantity)
    and x.entered_quantity > 0 and x.entered_quantity = trunc(x.entered_quantity)
    and x.entered_unit in ('piece','carton','gram','kilogram','half_kilogram','quarter_kilogram')
    and x.unit_cost >= 0 and x.line_total >= 0
    and x.line_total = x.entered_quantity * x.unit_cost;

  if v_line_count <> jsonb_array_length(p_lines) or v_line_total <> p_total then
    raise exception 'invalid_purchase_lines_or_total';
  end if;

  if exists (
    select 1 from jsonb_to_recordset(p_lines) as x(line_id uuid)
    group by x.line_id
    having x.line_id is null or count(*) > 1
  ) then raise exception 'invalid_or_duplicate_purchase_line_id'; end if;

  v_request_hash := md5(jsonb_build_object(
    'operation_type','purchase','store_id',p_store_id,'date_key',p_date_key,
    'total',p_total,'cash_paid',p_cash_paid,'credit_paid',p_credit_paid,
    'supplier_id',p_supplier_id,'lines',p_lines
  )::text);

  insert into public.operation_requests(
    store_id,idempotency_key,operation_type,request_hash,status,created_by
  ) values (
    p_store_id,p_idempotency_key,'purchase',v_request_hash,'processing',v_user_id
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

  -- Lock all referenced products in stable order before changing stock.
  perform p.id
  from public.products p
  join jsonb_to_recordset(p_lines) as x(product_id uuid)
    on x.product_id = p.id
  where p.store_id = p_store_id
  order by p.id
  for update of p;

  if (
    select count(*)
    from public.products p
    join jsonb_to_recordset(p_lines) as x(product_id uuid)
      on x.product_id = p.id
    where p.store_id = p_store_id
  ) <> v_line_count then
    raise exception 'product_not_found_in_store';
  end if;

  insert into public.purchases(
    store_id,supplier_id,date_key,total,cash_paid,credit_paid,
    status,idempotency_key,created_by
  ) values (
    p_store_id,p_supplier_id,p_date_key,p_total,p_cash_paid,p_credit_paid,
    'confirmed',p_idempotency_key,v_user_id
  ) returning id into v_purchase_id;

  for v_line in
    select *
    from jsonb_to_recordset(p_lines) as x(
      line_id uuid,
      product_id uuid,
      quantity numeric,
      entered_quantity numeric,
      entered_unit text,
      conversion_factor_snapshot numeric,
      unit_cost bigint,
      line_total bigint
    )
    order by x.product_id
  loop
    select * into v_product
    from public.products
    where id = v_line.product_id and store_id = p_store_id
    for update;

    if not found or v_product.archived then
      raise exception 'product_unavailable';
    end if;

    if v_product.unit = 'piece' and v_line.entered_unit in ('gram','kilogram','half_kilogram','quarter_kilogram') then
      raise exception 'unit_not_compatible_with_product';
    end if;

    if v_product.unit = 'gram' and v_line.entered_unit in ('piece','carton') then
      raise exception 'unit_not_compatible_with_product';
    end if;

    if v_product.unit = 'piece' and v_line.entered_unit = 'carton'
       and (v_line.conversion_factor_snapshot is null
            or v_line.conversion_factor_snapshot <> v_product.units_per_carton
            or v_line.quantity <> v_line.entered_quantity * v_product.units_per_carton) then
      raise exception 'invalid_carton_conversion';
    end if;

    if v_product.unit = 'gram' and (
         (v_line.entered_unit = 'kilogram' and v_line.quantity <> v_line.entered_quantity * 1000)
         or (v_line.entered_unit = 'half_kilogram' and v_line.quantity <> v_line.entered_quantity * 500)
         or (v_line.entered_unit = 'quarter_kilogram' and v_line.quantity <> v_line.entered_quantity * 250)
       ) then
      raise exception 'invalid_weight_conversion';
    end if;

    if v_product.unit = 'piece' and v_line.entered_unit = 'piece'
       and v_line.quantity <> v_line.entered_quantity then
      raise exception 'invalid_piece_quantity';
    end if;

    if v_product.unit = 'gram' and v_line.entered_unit = 'gram'
       and v_line.quantity <> v_line.entered_quantity then
      raise exception 'invalid_gram_quantity';
    end if;

    -- Purchase line total is the actual acquisition value for the received base quantity.
    -- Stock value is cumulative; the resulting average cost is derived from total value / total quantity.
    update public.products
    set quantity = quantity + v_line.quantity,
        stock_value = stock_value + v_line.line_total,
        last_known_cost = floor(v_line.line_total::numeric / v_line.quantity)::bigint,
        updated_at = v_now
    where id = v_product.id and store_id = p_store_id;

    insert into public.purchase_lines(
      id,store_id,purchase_id,product_id,product_name_snapshot,quantity,
      entered_quantity,entered_unit,conversion_factor_snapshot,unit_cost,line_total
    ) values (
      v_line.line_id,p_store_id,v_purchase_id,v_product.id,v_product.name,v_line.quantity,
      v_line.entered_quantity,v_line.entered_unit,v_line.conversion_factor_snapshot,
      v_line.unit_cost,v_line.line_total
    );

    insert into public.stock_movements(
      store_id,product_id,date_key,movement_type,quantity_change,cost_impact,
      reference_id,note,idempotency_key,created_by
    ) values (
      p_store_id,v_product.id,p_date_key,'purchase',v_line.quantity,v_line.line_total,
      v_purchase_id,'توريد مشتريات',md5(p_idempotency_key || ':' || v_line.line_id::text),v_user_id
    );
  end loop;

  if p_credit_paid > 0 then
    insert into public.debts(
      store_id,party_type,supplier_id,reference_id,original_amount,
      remaining_amount,date_key,settled
    ) values (
      p_store_id,'supplier',p_supplier_id,v_purchase_id,p_credit_paid,
      p_credit_paid,p_date_key,false
    );

    update public.suppliers
    set balance = balance + p_credit_paid, updated_at = v_now
    where id = p_supplier_id and store_id = p_store_id;
  end if;

  if p_cash_paid > 0 then
    insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
    values (p_store_id,-p_cash_paid,0,p_date_key)
    on conflict (store_id) do update
      set balance = public.cash_accounts.balance + excluded.balance,
          updated_at = v_now;

    insert into public.cash_movements(
      store_id,date_key,movement_type,amount,direction,reference_id,
      description,idempotency_key,created_by
    ) values (
      p_store_id,p_date_key,'purchase',p_cash_paid,'out',v_purchase_id,
      'مدفوعات مشتريات',p_idempotency_key,v_user_id
    );
  end if;

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'purchase.posted','purchase',v_purchase_id,
    jsonb_build_object('total',p_total,'cash_paid',p_cash_paid,
                       'credit_paid',p_credit_paid,'line_count',v_line_count),
    p_idempotency_key
  );

  update public.operation_requests
  set result_id = v_purchase_id,status = 'completed',completed_at = v_now
  where store_id = p_store_id and idempotency_key = p_idempotency_key;

  return v_purchase_id;
end;
$$;

revoke all on function public.post_purchase(
  uuid,date,bigint,bigint,bigint,text,jsonb,uuid
) from public, anon;
grant execute on function public.post_purchase(
  uuid,date,bigint,bigint,bigint,text,jsonb,uuid
) to authenticated;

commit;

