-- Expiry-aware purchase lots and sale-return allocation metadata.
-- Apply only after reviewing the isolated development database and backup.
begin;

alter table public.purchase_lines
  add column if not exists expiry_date date;

alter table public.sale_lines
  add column if not exists lot_allocations jsonb not null default '[]'::jsonb;

create index if not exists purchase_lines_store_product_expiry_idx
  on public.purchase_lines(store_id,product_id,expiry_date);

alter table public.sale_return_lines
  add column if not exists lot_allocations jsonb not null default '[]'::jsonb;

alter table public.sale_lines
  drop constraint if exists sale_lines_lot_allocations_array;
alter table public.sale_lines
  add constraint sale_lines_lot_allocations_array
  check (jsonb_typeof(lot_allocations) = 'array');

alter table public.sale_return_lines
  drop constraint if exists sale_return_lines_lot_allocations_array;
alter table public.sale_return_lines
  add constraint sale_return_lines_lot_allocations_array
  check (jsonb_typeof(lot_allocations) = 'array');

CREATE OR REPLACE FUNCTION public.post_sale(p_store_id uuid, p_date_key date, p_subtotal bigint, p_discount bigint, p_total bigint, p_cash_paid bigint, p_credit_paid bigint, p_idempotency_key text, p_lines jsonb, p_customer_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_sale_id uuid;
  v_request_hash text;
  v_existing_hash text;
  v_existing_status text;
  v_existing_result uuid;
  v_line record;
  v_product public.products%rowtype;
  v_variant public.product_variants%rowtype;
  v_variant_label text;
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
    variant_id uuid,
    quantity numeric,
    entered_quantity numeric,
    entered_unit text,
    conversion_factor_snapshot numeric,
    unit_price bigint,
    line_total bigint,
      category_snapshot text,
      lot_allocations jsonb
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

  perform pv.id
  from public.product_variants pv
  join jsonb_to_recordset(p_lines) as x(variant_id uuid)
    on x.variant_id = pv.id
  where pv.store_id = p_store_id
  order by pv.id
  for update of pv;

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
      variant_id uuid,
      quantity numeric,
      entered_quantity numeric,
      entered_unit text,
      conversion_factor_snapshot numeric,
      unit_price bigint,
      line_total bigint,
      category_snapshot text,
      lot_allocations jsonb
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

    if v_line.variant_id is not null then
      select * into v_variant
      from public.product_variants
      where id = v_line.variant_id and store_id = p_store_id
        and product_id = v_product.id
      for update;
      if not found or v_variant.archived then raise exception 'variant_unavailable'; end if;
      if v_variant.quantity < v_line.quantity then raise exception 'insufficient_variant_stock:%',coalesce(v_variant.size,'') || ' ' || coalesce(v_variant.color,''); end if;
      v_unit_cost := case
        when v_variant.quantity > 0 and v_variant.stock_value > 0 then floor(v_variant.stock_value::numeric / v_variant.quantity)::bigint
        else v_variant.unit_cost
      end;
      v_line_cost := (v_unit_cost::numeric * v_line.quantity)::bigint;
      v_variant_label := nullif(concat_ws(' / ',v_variant.size,v_variant.color,v_variant.model), '');
      insert into public.sale_lines(
        id,store_id,sale_id,product_id,variant_id,variant_label_snapshot,product_name_snapshot,quantity,
        entered_quantity,entered_unit,conversion_factor_snapshot,unit_price,line_total,cost,cost_known,category_snapshot,lot_allocations
      ) values (
        v_line.line_id,p_store_id,v_sale_id,v_product.id,v_variant.id,v_variant_label,v_product.name,v_line.quantity,
        v_line.entered_quantity,v_line.entered_unit,v_line.conversion_factor_snapshot,
        v_line.unit_price,v_line.line_total,v_line_cost,
        (v_variant.quantity > 0 or v_variant.unit_cost > 0),
        coalesce(v_line.category_snapshot,'غير مصنف'),coalesce(v_line.lot_allocations,'[]'::jsonb)
      );
      update public.product_variants
      set quantity = quantity - v_line.quantity,
          stock_value = greatest(0,stock_value - v_line_cost),
          updated_at = v_now
      where id = v_variant.id and store_id = p_store_id;
      update public.products
      set quantity = quantity - v_line.quantity,
          stock_value = greatest(0,stock_value - v_line_cost),
          updated_at = v_now
      where id = v_product.id and store_id = p_store_id;
    else
      v_unit_cost := case
        when v_product.quantity > 0 then floor(v_product.stock_value::numeric / v_product.quantity)::bigint
        else v_product.last_known_cost
      end;
      v_line_cost := (v_unit_cost::numeric * v_line.quantity)::bigint;
      insert into public.sale_lines(
        id,store_id,sale_id,product_id,product_name_snapshot,quantity,
        entered_quantity,entered_unit,conversion_factor_snapshot,
        unit_price,line_total,cost,cost_known,category_snapshot,lot_allocations
      ) values (
        v_line.line_id,p_store_id,v_sale_id,v_product.id,v_product.name,v_line.quantity,
        v_line.entered_quantity,v_line.entered_unit,v_line.conversion_factor_snapshot,
        v_line.unit_price,v_line.line_total,v_line_cost,
        (v_product.quantity > 0 or v_product.last_known_cost > 0),
        coalesce(v_line.category_snapshot,'غير مصنف'),coalesce(v_line.lot_allocations,'[]'::jsonb)
      );
      update public.products
      set quantity = quantity - v_line.quantity,
          stock_value = greatest(0,stock_value - v_line_cost),
          updated_at = v_now
      where id = v_product.id and store_id = p_store_id;
    end if;

    insert into public.stock_movements(
      store_id,product_id,variant_id,date_key,movement_type,quantity_change,cost_impact,
      reference_id,note,idempotency_key,created_by
    ) values (
      p_store_id,v_product.id,v_line.variant_id,p_date_key,'sale',-v_line.quantity,-v_line_cost,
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
$function$


;

CREATE OR REPLACE FUNCTION public.post_purchase(p_store_id uuid, p_date_key date, p_total bigint, p_cash_paid bigint, p_credit_paid bigint, p_idempotency_key text, p_lines jsonb, p_supplier_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_purchase_id uuid;
  v_request_hash text;
  v_existing_hash text;
  v_existing_status text;
  v_existing_result uuid;
  v_line record;
  v_product public.products%rowtype;
  v_variant public.product_variants%rowtype;
  v_variant_label text;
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
    variant_id uuid,
    quantity numeric,
    entered_quantity numeric,
    entered_unit text,
    conversion_factor_snapshot numeric,
    unit_cost bigint,
    line_total bigint,
      expiry_date date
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

  perform pv.id
  from public.product_variants pv
  join jsonb_to_recordset(p_lines) as x(variant_id uuid)
    on x.variant_id = pv.id
  where pv.store_id = p_store_id
  order by pv.id
  for update of pv;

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
      variant_id uuid,
      quantity numeric,
      entered_quantity numeric,
      entered_unit text,
      conversion_factor_snapshot numeric,
      unit_cost bigint,
      line_total bigint,
      expiry_date date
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

    -- The parent product remains the aggregate; each selected variant owns its own cost layer.
    if v_line.variant_id is not null then
      select * into v_variant
      from public.product_variants
      where id = v_line.variant_id and store_id = p_store_id
        and product_id = v_product.id
      for update;
      if not found or v_variant.archived then raise exception 'variant_unavailable'; end if;
      update public.product_variants
      set quantity = quantity + v_line.quantity,
          stock_value = stock_value + v_line.line_total,
          unit_cost = case when quantity + v_line.quantity > 0
            then floor((stock_value + v_line.line_total)::numeric / (quantity + v_line.quantity))::bigint
            else v_line.unit_cost end,
          updated_at = v_now
      where id = v_variant.id and store_id = p_store_id;
      update public.products
      set quantity = quantity + v_line.quantity,
          stock_value = stock_value + v_line.line_total,
          last_known_cost = floor(v_line.line_total::numeric / v_line.quantity)::bigint,
          updated_at = v_now
      where id = v_product.id and store_id = p_store_id;
      v_variant_label := nullif(concat_ws(' / ',v_variant.size,v_variant.color,v_variant.model), '');
      insert into public.purchase_lines(
        id,store_id,purchase_id,product_id,variant_id,variant_label_snapshot,product_name_snapshot,quantity,
        entered_quantity,entered_unit,conversion_factor_snapshot,unit_cost,line_total,expiry_date
      ) values (
        v_line.line_id,p_store_id,v_purchase_id,v_product.id,v_variant.id,v_variant_label,v_product.name,v_line.quantity,
        v_line.entered_quantity,v_line.entered_unit,v_line.conversion_factor_snapshot,
        v_line.unit_cost,v_line.line_total,v_line.expiry_date
      );
    else
      update public.products
      set quantity = quantity + v_line.quantity,
          stock_value = stock_value + v_line.line_total,
          last_known_cost = floor(v_line.line_total::numeric / v_line.quantity)::bigint,
          updated_at = v_now
      where id = v_product.id and store_id = p_store_id;
      insert into public.purchase_lines(
        id,store_id,purchase_id,product_id,product_name_snapshot,quantity,
        entered_quantity,entered_unit,conversion_factor_snapshot,unit_cost,line_total,expiry_date
      ) values (
        v_line.line_id,p_store_id,v_purchase_id,v_product.id,v_product.name,v_line.quantity,
        v_line.entered_quantity,v_line.entered_unit,v_line.conversion_factor_snapshot,
        v_line.unit_cost,v_line.line_total,v_line.expiry_date
      );
    end if;

    insert into public.stock_movements(
      store_id,product_id,variant_id,date_key,movement_type,quantity_change,cost_impact,
      reference_id,note,idempotency_key,created_by
    ) values (
      p_store_id,v_product.id,v_line.variant_id,p_date_key,'purchase',v_line.quantity,v_line.line_total,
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
$function$;

CREATE OR REPLACE FUNCTION public.post_sale_return(p_store_id uuid, p_sale_id uuid, p_date_key date, p_refund_mode text, p_lines jsonb, p_idempotency_key text, p_reason text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_sale public.sales%rowtype;
  v_sale_line public.sale_lines%rowtype;
  v_debt public.debts%rowtype;
  v_product public.products%rowtype;
  v_variant public.product_variants%rowtype;
  v_return_id uuid;
  v_line record;
  v_line_count integer;
  v_prior_qty numeric;
  v_amount bigint;
  v_cost bigint;
  v_lot_allocations jsonb;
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

    if v_sale_line.variant_id is not null then
      select * into v_variant
      from public.product_variants
      where id = v_sale_line.variant_id and store_id = p_store_id
        and product_id = v_sale_line.product_id
      for update;
      if not found then raise exception 'sale_return_variant_not_found'; end if;
      update public.product_variants
      set quantity = quantity + v_line.quantity,
          stock_value = stock_value + v_cost,
          unit_cost = case when quantity + v_line.quantity > 0
            then floor((stock_value + v_cost)::numeric / (quantity + v_line.quantity))::bigint
            else unit_cost end,
          updated_at = v_now
      where id = v_variant.id and store_id = p_store_id;
    end if;
    update public.products
    set quantity = quantity + v_line.quantity,
        stock_value = stock_value + v_cost,
        updated_at = v_now
    where id = v_product.id and store_id = p_store_id;

    select coalesce(jsonb_agg(jsonb_build_object(
      'purchase_id',x.purchase_id,
      'purchase_line_id',x.purchase_line_id,
      'quantity',floor((x.quantity * (v_prior_qty + v_line.quantity) * 2 + v_sale_line.quantity) / (2 * v_sale_line.quantity))
        - floor((x.quantity * v_prior_qty * 2 + v_sale_line.quantity) / (2 * v_sale_line.quantity))
    ) order by x.purchase_line_id),'[]'::jsonb)
    into v_lot_allocations
    from jsonb_to_recordset(coalesce(v_sale_line.lot_allocations,'[]'::jsonb))
      as x(purchase_id uuid,purchase_line_id uuid,quantity numeric)
    where floor((x.quantity * (v_prior_qty + v_line.quantity) * 2 + v_sale_line.quantity) / (2 * v_sale_line.quantity))
      - floor((x.quantity * v_prior_qty * 2 + v_sale_line.quantity) / (2 * v_sale_line.quantity)) > 0;

    insert into public.sale_return_lines(
      store_id,sale_return_id,sale_line_id,product_id,variant_id,quantity,amount,cost,lot_allocations
    ) values (
      p_store_id,v_return_id,v_sale_line.id,v_sale_line.product_id,v_sale_line.variant_id,
      v_line.quantity,v_amount,v_cost,coalesce(v_lot_allocations,'[]'::jsonb)
    );

    insert into public.stock_movements(
      store_id,product_id,variant_id,date_key,movement_type,quantity_change,cost_impact,
      reference_id,note,idempotency_key,created_by
    ) values (
      p_store_id,v_sale_line.product_id,v_sale_line.variant_id,p_date_key,'sale_return',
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
$function$
;

CREATE OR REPLACE FUNCTION public.post_sale_credit_return(p_store_id uuid, p_sale_id uuid, p_date_key date, p_refund_mode text, p_lines jsonb, p_idempotency_key text, p_reason text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_sale public.sales%rowtype;
  v_sale_line public.sale_lines%rowtype;
  v_debt public.debts%rowtype;
  v_product public.products%rowtype;
  v_variant public.product_variants%rowtype;
  v_return_id uuid;
  v_line record;
  v_line_count integer;
  v_prior_qty numeric;
  v_amount bigint;
  v_cost bigint;
  v_lot_allocations jsonb;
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

    if v_sale_line.variant_id is not null then
      select * into v_variant
      from public.product_variants
      where id = v_sale_line.variant_id and store_id = p_store_id
        and product_id = v_sale_line.product_id
      for update;
      if not found then raise exception 'sale_return_variant_not_found'; end if;
      update public.product_variants
      set quantity = quantity + v_line.quantity,
          stock_value = stock_value + v_cost,
          unit_cost = case when quantity + v_line.quantity > 0
            then floor((stock_value + v_cost)::numeric / (quantity + v_line.quantity))::bigint
            else unit_cost end,
          updated_at = v_now
      where id = v_variant.id and store_id = p_store_id;
    end if;
    update public.products
    set quantity = quantity + v_line.quantity,
        stock_value = stock_value + v_cost,
        updated_at = v_now
    where id = v_product.id and store_id = p_store_id;

    select coalesce(jsonb_agg(jsonb_build_object(
      'purchase_id',x.purchase_id,
      'purchase_line_id',x.purchase_line_id,
      'quantity',floor((x.quantity * (v_prior_qty + v_line.quantity) * 2 + v_sale_line.quantity) / (2 * v_sale_line.quantity))
        - floor((x.quantity * v_prior_qty * 2 + v_sale_line.quantity) / (2 * v_sale_line.quantity))
    ) order by x.purchase_line_id),'[]'::jsonb)
    into v_lot_allocations
    from jsonb_to_recordset(coalesce(v_sale_line.lot_allocations,'[]'::jsonb))
      as x(purchase_id uuid,purchase_line_id uuid,quantity numeric)
    where floor((x.quantity * (v_prior_qty + v_line.quantity) * 2 + v_sale_line.quantity) / (2 * v_sale_line.quantity))
      - floor((x.quantity * v_prior_qty * 2 + v_sale_line.quantity) / (2 * v_sale_line.quantity)) > 0;

    insert into public.sale_return_lines(
      store_id,sale_return_id,sale_line_id,product_id,variant_id,quantity,amount,cost,lot_allocations
    ) values (
      p_store_id,v_return_id,v_sale_line.id,v_sale_line.product_id,v_sale_line.variant_id,
      v_line.quantity,v_amount,v_cost,coalesce(v_lot_allocations,'[]'::jsonb)
    );

    insert into public.stock_movements(
      store_id,product_id,variant_id,date_key,movement_type,quantity_change,cost_impact,
      reference_id,note,idempotency_key,created_by
    ) values (
      p_store_id,v_sale_line.product_id,v_sale_line.variant_id,p_date_key,'sale_return',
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
$function$
;


-- Validate each allocation against the source purchase line and its remaining
-- quantity. This prevents a modified client from assigning stock to another
-- store, product, variant, or already-consumed lot.
create or replace function public.validate_sale_line_lot_allocations()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_allocation record;
  v_purchase_line public.purchase_lines%rowtype;
  v_purchase_status text;
  v_sold numeric(20,0);
  v_restored numeric(20,0);
  v_supplier_returned numeric(20,0);
  v_available numeric(20,0);
  v_total_allocated numeric(20,0);
  v_stock_available numeric(20,0);
begin
  if coalesce(jsonb_typeof(new.lot_allocations),'array') <> 'array' then
    raise exception 'invalid_sale_lot_allocations';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(coalesce(new.lot_allocations,'[]'::jsonb))
      as x(purchase_id uuid,purchase_line_id uuid,quantity numeric)
    where x.purchase_id is null or x.purchase_line_id is null
       or x.quantity is null or x.quantity <= 0 or x.quantity <> trunc(x.quantity)
  ) then
    raise exception 'invalid_sale_lot_allocation_item';
  end if;

  select coalesce(sum(x.quantity),0)
    into v_total_allocated
  from jsonb_to_recordset(coalesce(new.lot_allocations,'[]'::jsonb))
    as x(purchase_id uuid,purchase_line_id uuid,quantity numeric);
  if v_total_allocated < 0 or v_total_allocated > new.quantity then
    raise exception 'sale_lot_allocations_exceed_sale_quantity';
  end if;

  if new.variant_id is not null then
    select quantity into v_stock_available
    from public.product_variants
    where store_id=new.store_id and id=new.variant_id and product_id=new.product_id
    for update;
  else
    select quantity into v_stock_available
    from public.products
    where store_id=new.store_id and id=new.product_id
    for update;
  end if;
  if not found or v_total_allocated > greatest(v_stock_available,0) then
    raise exception 'sale_lot_allocations_exceed_physical_stock';
  end if;

  for v_allocation in
    select purchase_id,purchase_line_id,sum(quantity)::numeric(20,0) as quantity
    from jsonb_to_recordset(coalesce(new.lot_allocations,'[]'::jsonb))
      as x(purchase_id uuid,purchase_line_id uuid,quantity numeric)
    group by purchase_id,purchase_line_id
  loop
    if v_allocation.purchase_id is null or v_allocation.purchase_line_id is null
       or v_allocation.quantity is null or v_allocation.quantity <= 0 or v_allocation.quantity <> trunc(v_allocation.quantity) then
      raise exception 'invalid_sale_lot_allocation_item';
    end if;

    select pl.*
      into v_purchase_line
    from public.purchase_lines pl
    where pl.store_id=new.store_id
      and pl.id=v_allocation.purchase_line_id
      and pl.purchase_id=v_allocation.purchase_id
      and pl.product_id=new.product_id
      and pl.variant_id is not distinct from new.variant_id
    for update;

    if not found then
      raise exception 'sale_lot_reference_not_available';
    end if;

    select p.status
      into v_purchase_status
    from public.purchases p
    where p.store_id=new.store_id and p.id=v_purchase_line.purchase_id
    for update;

    if v_purchase_status <> 'confirmed' then
      raise exception 'sale_lot_reference_not_available';
    end if;

    select coalesce(sum((a.item->>'quantity')::numeric),0)
      into v_sold
    from public.sale_lines sl
    join public.sales s on s.store_id=sl.store_id and s.id=sl.sale_id
    cross join lateral jsonb_array_elements(coalesce(sl.lot_allocations,'[]'::jsonb)) a(item)
    where sl.store_id=new.store_id and s.status='confirmed'
      and sl.id <> new.id
      and a.item->>'purchase_line_id'=v_allocation.purchase_line_id::text;

    select coalesce(sum((a.item->>'quantity')::numeric),0)
      into v_restored
    from public.sale_return_lines srl
    cross join lateral jsonb_array_elements(coalesce(srl.lot_allocations,'[]'::jsonb)) a(item)
    where srl.store_id=new.store_id
      and a.item->>'purchase_line_id'=v_allocation.purchase_line_id::text;

    select coalesce(sum(prl.quantity),0)
      into v_supplier_returned
    from public.purchase_return_lines prl
    where prl.store_id=new.store_id
      and prl.purchase_line_id=v_allocation.purchase_line_id;

    v_available := v_purchase_line.quantity-v_sold+v_restored-v_supplier_returned;
    if v_available < v_allocation.quantity then
      raise exception 'sale_lot_quantity_exceeded';
    end if;
  end loop;

  return new;
end;
$function$;

drop trigger if exists trg_validate_sale_line_lot_allocations on public.sale_lines;
create trigger trg_validate_sale_line_lot_allocations
before insert or update of lot_allocations on public.sale_lines
for each row execute function public.validate_sale_line_lot_allocations();

-- A lot already used by a sale cannot be cancelled or returned to the supplier.
-- First record a customer return so its lot quantity is restored explicitly.
create or replace function public.prevent_reversal_of_sold_purchase_lot()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  if tg_table_name='purchase_return_lines' then
    if exists (
      select 1
      from public.sale_lines sl
      join public.sales s on s.store_id=sl.store_id and s.id=sl.sale_id
      cross join lateral jsonb_array_elements(coalesce(sl.lot_allocations,'[]'::jsonb)) a(item)
      where sl.store_id=new.store_id and s.status='confirmed'
        and a.item->>'purchase_line_id'=new.purchase_line_id::text
    ) then
      raise exception 'purchase_lot_has_been_sold';
    end if;
    return new;
  end if;

  if tg_table_name='purchases' and old.status='confirmed' and new.status='cancelled' then
    if exists (
      select 1
      from public.purchase_lines pl
      join public.sale_lines sl on sl.store_id=pl.store_id
      join public.sales s on s.store_id=sl.store_id and s.id=sl.sale_id
      cross join lateral jsonb_array_elements(coalesce(sl.lot_allocations,'[]'::jsonb)) a(item)
      where pl.store_id=old.store_id and pl.purchase_id=old.id
        and s.status='confirmed'
        and a.item->>'purchase_line_id'=pl.id::text
    ) then
      raise exception 'purchase_contains_sold_lot';
    end if;
    return new;
  end if;

  return new;
end;
$function$;

drop trigger if exists trg_prevent_return_of_sold_purchase_lot on public.purchase_return_lines;
create trigger trg_prevent_return_of_sold_purchase_lot
before insert on public.purchase_return_lines
for each row execute function public.prevent_reversal_of_sold_purchase_lot();

drop trigger if exists trg_prevent_cancel_of_sold_purchase_lot on public.purchases;
create trigger trg_prevent_cancel_of_sold_purchase_lot
before update of status on public.purchases
for each row execute function public.prevent_reversal_of_sold_purchase_lot();

commit;
notify pgrst, 'reload schema';
