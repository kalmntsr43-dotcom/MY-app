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

    insert into public.sale_return_lines(
      store_id,sale_return_id,sale_line_id,product_id,variant_id,quantity,amount,cost
    ) values (
      p_store_id,v_return_id,v_sale_line.id,v_sale_line.product_id,v_sale_line.variant_id,
      v_line.quantity,v_amount,v_cost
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
