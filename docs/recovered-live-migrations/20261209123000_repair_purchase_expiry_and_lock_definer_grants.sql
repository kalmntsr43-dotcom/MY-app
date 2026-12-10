-- Repair the non-variant purchase insert after expiry_date was added.
begin;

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

-- Remove inherited PUBLIC/anon execution from every SECURITY DEFINER RPC.
-- Preserve the exact authenticated access that existed before this hardening.
do $$
declare
  item record;
  authenticated_had_execute boolean;
begin
  for item in
    select p.oid, p.oid::regprocedure as signature
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
  loop
    authenticated_had_execute := has_function_privilege('authenticated', item.oid, 'EXECUTE');
    execute format('revoke all on function %s from public, anon', item.signature);
    if authenticated_had_execute then
      execute format('grant execute on function %s to authenticated', item.signature);
    end if;
  end loop;
end;
$$;

commit;
