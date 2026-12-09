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

    if v_line.variant_id is not null then
      select * into v_variant
      from public.product_variants
      where id = v_line.variant_id and store_id = p_store_id
        and product_id = v_product.id
      for update;
      if not found or v_variant.archived or v_product.unit <> 'piece' then raise exception 'variant_unavailable_or_unit_not_supported'; end if;
      if v_variant.quantity < v_line.quantity then raise exception 'insufficient_variant_stock:%',coalesce(v_variant.size,'') || ' ' || coalesce(v_variant.color,''); end if;
      v_unit_cost := case
        when v_variant.quantity > 0 and v_variant.stock_value > 0 then floor(v_variant.stock_value::numeric / v_variant.quantity)::bigint
        else v_variant.unit_cost
      end;
      v_line_cost := (v_unit_cost::numeric * v_line.quantity)::bigint;
      v_variant_label := nullif(concat_ws(' / ',v_variant.size,v_variant.color,v_variant.model), '');
      insert into public.sale_lines(
        id,store_id,sale_id,product_id,variant_id,variant_label_snapshot,product_name_snapshot,quantity,
        entered_quantity,entered_unit,conversion_factor_snapshot,unit_price,line_total,cost,cost_known
      ) values (
        v_line.line_id,p_store_id,v_sale_id,v_product.id,v_variant.id,v_variant_label,v_product.name,v_line.quantity,
        v_line.entered_quantity,v_line.entered_unit,v_line.conversion_factor_snapshot,
        v_line.unit_price,v_line.line_total,v_line_cost,
        (v_variant.quantity > 0 or v_variant.unit_cost > 0)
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

    -- The parent product remains the aggregate; each selected variant owns its own cost layer.
    if v_line.variant_id is not null then
      select * into v_variant
      from public.product_variants
      where id = v_line.variant_id and store_id = p_store_id
        and product_id = v_product.id
      for update;
      if not found or v_variant.archived or v_product.unit <> 'piece' then raise exception 'variant_unavailable_or_unit_not_supported'; end if;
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
        entered_quantity,entered_unit,conversion_factor_snapshot,unit_cost,line_total
      ) values (
        v_line.line_id,p_store_id,v_purchase_id,v_product.id,v_variant.id,v_variant_label,v_product.name,v_line.quantity,
        v_line.entered_quantity,v_line.entered_unit,v_line.conversion_factor_snapshot,
        v_line.unit_cost,v_line.line_total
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
        entered_quantity,entered_unit,conversion_factor_snapshot,unit_cost,line_total
      ) values (
        v_line.line_id,p_store_id,v_purchase_id,v_product.id,v_product.name,v_line.quantity,
        v_line.entered_quantity,v_line.entered_unit,v_line.conversion_factor_snapshot,
        v_line.unit_cost,v_line.line_total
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
$function$
;

CREATE OR REPLACE FUNCTION public.apply_product_variant_sync_event(p_store_id uuid, p_local_variant_id uuid, p_remote_product_id uuid, p_event_key text, p_sku text DEFAULT NULL::text, p_barcode text DEFAULT NULL::text, p_size text DEFAULT NULL::text, p_color text DEFAULT NULL::text, p_model text DEFAULT NULL::text, p_attributes jsonb DEFAULT '{}'::jsonb, p_retail_price bigint DEFAULT 0, p_wholesale_price bigint DEFAULT 0, p_reorder_level numeric DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_local_product_id uuid;
  v_remote_variant_id uuid;
  v_existing public.sync_entity_mappings%rowtype;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager') then
    raise exception 'variant_management_role_not_allowed';
  end if;
  if p_local_variant_id is null or p_remote_product_id is null
     or p_event_key is null or length(trim(p_event_key)) < 8 or length(p_event_key) > 160
     or coalesce(jsonb_typeof(p_attributes),'') <> 'object'
     or p_retail_price < 0 or p_wholesale_price < 0 or p_reorder_level < 0 then
    raise exception 'invalid_product_variant_sync_request';
  end if;
  select * into v_existing
  from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='productVariant'
    and local_entity_id=p_local_variant_id
  for update;
  if found then
    return jsonb_build_object('ok',true,'entityType','productVariant',
      'localId',p_local_variant_id,'remoteId',v_existing.remote_entity_id);
  end if;
  if not exists (
    select 1 from public.products p
    where p.id=p_remote_product_id and p.store_id=p_store_id and not p.archived
      and p.unit='piece' and p.quantity=0 and p.stock_value=0
  ) then raise exception 'variant_parent_product_unavailable_or_has_legacy_stock'; end if;

  insert into public.product_variants(
    store_id,product_id,sku,barcode,size,color,model,attributes,
    quantity,stock_value,unit_cost,retail_price,wholesale_price,reorder_level,archived
  ) values (
    p_store_id,p_remote_product_id,nullif(trim(p_sku),''),nullif(trim(p_barcode),''),
    nullif(trim(p_size),''),nullif(trim(p_color),''),nullif(trim(p_model),''),
    p_attributes,0,0,0,p_retail_price,p_wholesale_price,p_reorder_level,false
  ) returning id into v_remote_variant_id;

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'productVariant',p_local_variant_id,v_remote_variant_id,p_event_key,v_user_id
  );
  return jsonb_build_object('ok',true,'entityType','productVariant',
    'localId',p_local_variant_id,'remoteId',v_remote_variant_id);
end;
$function$
;
