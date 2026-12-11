-- Match local grouped integer cost allocation and customer credit limits.
-- Preserve function signature, security grants and all other fields/side effects.
begin;
do $migration$
declare v_definition text;
begin
  v_definition := pg_get_functiondef('public.post_sale(uuid,date,bigint,bigint,bigint,bigint,bigint,text,jsonb,uuid)'::regprocedure);
  if strpos(v_definition, $old$  v_unit_cost bigint;$old$) = 0 then
    raise exception 'stage3_sale_cost_baseline_mismatch';
  end if;
  v_definition := replace(v_definition, $old$  v_unit_cost bigint;$old$, $new$  v_unit_cost bigint;
  v_group_product_id uuid;
  v_group_variant_id uuid;
  v_group_remaining_quantity numeric;
  v_group_remaining_cost bigint;
  v_group_cost_known boolean;
  v_customer public.customers%rowtype;$new$);
  if strpos(v_definition, $old$  -- Lock products in stable order to prevent concurrent sales overselling stock.$old$) = 0 then
    raise exception 'stage3_sale_cost_baseline_mismatch';
  end if;
  v_definition := replace(v_definition, $old$  -- Lock products in stable order to prevent concurrent sales overselling stock.$old$, $new$  -- Serialize credit sales for the customer before any stock or cash mutation.
  if p_credit_paid > 0 then
    select * into v_customer from public.customers
    where id=p_customer_id and store_id=p_store_id for update;
    if not found then raise exception 'customer_not_in_store'; end if;
    if v_customer.balance < 0 or v_customer.balance::numeric + p_credit_paid > 9007199254740991 then
      raise exception 'invalid_customer_balance';
    end if;
    if v_customer.credit_limit > 0 and v_customer.balance::numeric + p_credit_paid > v_customer.credit_limit then
      raise exception 'customer_credit_limit_exceeded';
    end if;
  end if;

  -- Lock products in stable order to prevent concurrent sales overselling stock.$new$);
  if strpos(v_definition, $old$  for v_line in
    select *
    from jsonb_to_recordset(p_lines) as x($old$) = 0 then
    raise exception 'stage3_sale_cost_baseline_mismatch';
  end if;
  v_definition := replace(v_definition, $old$  for v_line in
    select *
    from jsonb_to_recordset(p_lines) as x($old$, $new$  for v_line in
    select x.*
    from jsonb_array_elements(p_lines) with ordinality as e(item,ord)
    cross join lateral jsonb_to_record(e.item) as x($new$);
  if strpos(v_definition, $old$    order by x.product_id
  loop$old$) = 0 then
    raise exception 'stage3_sale_cost_baseline_mismatch';
  end if;
  v_definition := replace(v_definition, $old$    order by x.product_id
  loop$old$, $new$    order by x.product_id, x.variant_id, e.ord
  loop$new$);
  if strpos(v_definition, $old$      v_unit_cost := case
        when v_variant.quantity > 0 and v_variant.stock_value > 0 then floor(v_variant.stock_value::numeric / v_variant.quantity)::bigint
        else v_variant.unit_cost
      end;
      v_line_cost := (v_unit_cost::numeric * v_line.quantity)::bigint;$old$) = 0 then
    raise exception 'stage3_sale_cost_baseline_mismatch';
  end if;
  v_definition := replace(v_definition, $old$      v_unit_cost := case
        when v_variant.quantity > 0 and v_variant.stock_value > 0 then floor(v_variant.stock_value::numeric / v_variant.quantity)::bigint
        else v_variant.unit_cost
      end;
      v_line_cost := (v_unit_cost::numeric * v_line.quantity)::bigint;$old$, $new$      if v_group_product_id is distinct from v_line.product_id
         or v_group_variant_id is distinct from v_line.variant_id then
        v_group_product_id := v_line.product_id;
        v_group_variant_id := v_line.variant_id;
        select sum((item->>'quantity')::numeric) into v_group_remaining_quantity
        from jsonb_array_elements(p_lines) as e(item)
        where (item->>'product_id')::uuid = v_group_product_id
          and (item->>'variant_id')::uuid is not distinct from v_group_variant_id;
        v_group_cost_known := v_variant.stock_value > 0 or v_variant.unit_cost > 0;
        v_group_remaining_cost := case
          when v_variant.quantity > 0 and v_variant.stock_value > 0
            then floor(v_variant.stock_value::numeric * v_group_remaining_quantity / v_variant.quantity)::bigint
          else (v_variant.unit_cost::numeric * v_group_remaining_quantity)::bigint
        end;
      end if;
      v_line_cost := floor(v_group_remaining_cost::numeric * v_line.quantity / v_group_remaining_quantity)::bigint;
      v_group_remaining_cost := v_group_remaining_cost - v_line_cost;
      v_group_remaining_quantity := v_group_remaining_quantity - v_line.quantity;$new$);
  if strpos(v_definition, $old$      v_unit_cost := case
        when v_product.quantity > 0 then floor(v_product.stock_value::numeric / v_product.quantity)::bigint
        else v_product.last_known_cost
      end;
      v_line_cost := (v_unit_cost::numeric * v_line.quantity)::bigint;$old$) = 0 then
    raise exception 'stage3_sale_cost_baseline_mismatch';
  end if;
  v_definition := replace(v_definition, $old$      v_unit_cost := case
        when v_product.quantity > 0 then floor(v_product.stock_value::numeric / v_product.quantity)::bigint
        else v_product.last_known_cost
      end;
      v_line_cost := (v_unit_cost::numeric * v_line.quantity)::bigint;$old$, $new$      if v_group_product_id is distinct from v_line.product_id
         or v_group_variant_id is distinct from v_line.variant_id then
        v_group_product_id := v_line.product_id;
        v_group_variant_id := v_line.variant_id;
        select sum((item->>'quantity')::numeric) into v_group_remaining_quantity
        from jsonb_array_elements(p_lines) as e(item)
        where (item->>'product_id')::uuid = v_group_product_id
          and (item->>'variant_id')::uuid is not distinct from v_group_variant_id;
        v_group_cost_known := v_product.stock_value > 0 or v_product.last_known_cost > 0;
        v_group_remaining_cost := case
          when v_product.quantity > 0 and v_product.stock_value > 0
            then floor(v_product.stock_value::numeric * v_group_remaining_quantity / v_product.quantity)::bigint
          when v_product.unit = 'gram'
            then floor((v_product.last_known_cost::numeric * v_group_remaining_quantity + 500) / 1000)::bigint
          else (v_product.last_known_cost::numeric * v_group_remaining_quantity)::bigint
        end;
      end if;
      v_line_cost := floor(v_group_remaining_cost::numeric * v_line.quantity / v_group_remaining_quantity)::bigint;
      v_group_remaining_cost := v_group_remaining_cost - v_line_cost;
      v_group_remaining_quantity := v_group_remaining_quantity - v_line.quantity;$new$);
  if strpos(v_definition, $old$(v_variant.quantity > 0 or v_variant.unit_cost > 0)$old$) = 0 then
    raise exception 'stage3_sale_cost_baseline_mismatch';
  end if;
  v_definition := replace(v_definition, $old$(v_variant.quantity > 0 or v_variant.unit_cost > 0)$old$, $new$v_group_cost_known$new$);
  if strpos(v_definition, $old$(v_product.quantity > 0 or v_product.last_known_cost > 0)$old$) = 0 then
    raise exception 'stage3_sale_cost_baseline_mismatch';
  end if;
  v_definition := replace(v_definition, $old$(v_product.quantity > 0 or v_product.last_known_cost > 0)$old$, $new$v_group_cost_known$new$);
  if strpos(v_definition, $old$      update public.product_variants
      set quantity = quantity - v_line.quantity,
          stock_value = greatest(0,stock_value - v_line_cost),
          updated_at = v_now$old$) = 0 then
    raise exception 'stage3_sale_cost_baseline_mismatch';
  end if;
  v_definition := replace(v_definition, $old$      update public.product_variants
      set quantity = quantity - v_line.quantity,
          stock_value = greatest(0,stock_value - v_line_cost),
          updated_at = v_now$old$, $new$      update public.product_variants
      set quantity = quantity - v_line.quantity,
          stock_value = greatest(0,stock_value - v_line_cost),
          unit_cost = case when quantity - v_line.quantity > 0 and stock_value - v_line_cost > 0
            then floor((stock_value - v_line_cost)::numeric / (quantity - v_line.quantity))::bigint
            else unit_cost end,
          updated_at = v_now$new$);
  if strpos(v_definition, $old$      where id = v_variant.id and store_id = p_store_id;
      update public.products
      set quantity = quantity - v_line.quantity,
          stock_value = greatest(0,stock_value - v_line_cost),$old$) = 0 then
    raise exception 'stage3_sale_parent_cost_baseline_mismatch';
  end if;
  v_definition := replace(v_definition, $old$      where id = v_variant.id and store_id = p_store_id;
      update public.products
      set quantity = quantity - v_line.quantity,
          stock_value = greatest(0,stock_value - v_line_cost),$old$, $new$      where id = v_variant.id and store_id = p_store_id;
      update public.products
      set quantity = quantity - v_line.quantity,
          stock_value = greatest(0,stock_value - least(v_variant.stock_value,v_line_cost)),$new$);
  execute v_definition;
end;
$migration$;
commit;
notify pgrst, 'reload schema';
