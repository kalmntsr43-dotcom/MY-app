-- Respect the store setting for simple-product sales. Variant deficits are
-- deliberately handled separately because they require aggregate invariants.
do $migration$
declare v_definition text; v_old text; v_new text;
begin
  v_definition := pg_get_functiondef('public.post_sale(uuid,date,bigint,bigint,bigint,bigint,bigint,text,jsonb,uuid)'::regprocedure);
  v_old := '  v_group_cost_known boolean;';
  v_new := v_old || E'\n  v_prevent_negative boolean;\n  v_known_quantity numeric;\n  v_excess_quantity numeric;';
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_negative_sale_declaration_mismatch'; end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$  if exists (
    select 1 from (
      select product_id, sum(quantity) requested_quantity$old$;
  v_new := $new$  select prevent_negative_stock into v_prevent_negative from public.stores where id=p_store_id;
  if coalesce(v_prevent_negative,true) and exists (
    select 1 from (
      select product_id, sum(quantity) requested_quantity$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_negative_sale_aggregate_mismatch'; end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$    if v_product.quantity < v_line.quantity then$old$;
  v_new := $new$    if v_line.variant_id is null and v_group_product_id is distinct from v_line.product_id
       and v_product.quantity <= 0 and v_product.stock_value <> 0 then
      raise exception 'stock_value_inconsistent_with_nonpositive_quantity';
    end if;
    if (coalesce(v_prevent_negative,true) or v_line.variant_id is not null) and v_product.quantity < v_line.quantity then$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_negative_sale_line_mismatch'; end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$        v_group_remaining_cost := case
          when v_product.quantity > 0 and v_product.stock_value > 0
            then floor(v_product.stock_value::numeric * v_group_remaining_quantity / v_product.quantity)::bigint
          when v_product.unit = 'gram'
            then floor((v_product.last_known_cost::numeric * v_group_remaining_quantity + 500) / 1000)::bigint
          else (v_product.last_known_cost::numeric * v_group_remaining_quantity)::bigint
        end;$old$;
  v_new := $new$        v_known_quantity := least(greatest(v_product.quantity,0),v_group_remaining_quantity);
        v_excess_quantity := v_group_remaining_quantity-v_known_quantity;
        v_group_remaining_cost := (case
          when v_known_quantity=0 then 0
          when v_product.stock_value>0
            then floor(v_product.stock_value::numeric * v_known_quantity / v_product.quantity)
          when v_product.unit='gram'
            then floor((v_product.last_known_cost::numeric * v_known_quantity + 500)/1000)
          else v_product.last_known_cost::numeric * v_known_quantity
        end + case when v_product.unit='gram'
          then floor((v_product.last_known_cost::numeric * v_excess_quantity + 500)/1000)
          else v_product.last_known_cost::numeric * v_excess_quantity end)::bigint;
        if v_group_remaining_cost > 9007199254740991 then raise exception 'sale_cost_out_of_safe_range'; end if;$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_negative_sale_cost_mismatch'; end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$      update public.products
      set quantity = quantity - v_line.quantity,
          stock_value = greatest(0,stock_value - v_line_cost),$old$;
  v_new := $new$      update public.products
      set quantity = quantity - v_line.quantity,
          stock_value = case when quantity-v_line.quantity<=0 then 0
            else greatest(0,stock_value-v_line_cost) end,$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_negative_sale_value_mismatch'; end if;
  v_definition := replace(v_definition,v_old,v_new);
  execute v_definition;
end;
$migration$;
