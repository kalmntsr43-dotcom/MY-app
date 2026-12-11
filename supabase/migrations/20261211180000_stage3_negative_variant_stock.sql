-- Individual variants may carry a quantity deficit only with zero carrying value.
-- The parent's net quantity is a signed sum; its stock value is a sum of physical option values.
alter table public.product_variants drop constraint product_variants_quantity_check;
alter table public.product_variants add constraint product_variants_deficit_has_zero_value check (quantity>0 or stock_value=0);

create or replace function public.stage3_incoming_carrying_value(p_quantity numeric,p_incoming numeric,p_cost bigint)
returns bigint language sql immutable strict security invoker set search_path=pg_catalog
as $$
  select case when p_quantity<0 then
    floor((2*p_cost::numeric*greatest(p_quantity+p_incoming,0)+p_incoming)/(2*p_incoming))::bigint
    else p_cost end
$$;
revoke all on function public.stage3_incoming_carrying_value(numeric,numeric,bigint) from public,anon,authenticated;

do $migration$
declare v_definition text; v_old text; v_new text;
begin
  v_definition := pg_get_functiondef('public.post_sale(uuid,date,bigint,bigint,bigint,bigint,bigint,text,jsonb,uuid)'::regprocedure);
  v_old := $old$  v_known_quantity numeric;$old$;
  v_new := $new$  v_known_quantity numeric;
  v_group_variant_unit_cost bigint;
  v_variant_value_removed bigint;$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$if (coalesce(v_prevent_negative,true) or v_line.variant_id is not null) and v_product.quantity < v_line.quantity then$old$;
  v_new := $new$if coalesce(v_prevent_negative,true) and v_product.quantity < v_line.quantity then$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$if v_variant.quantity < v_line.quantity then raise exception$old$;
  v_new := $new$if coalesce(v_prevent_negative,true) and v_variant.quantity < v_line.quantity then raise exception$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$        v_group_remaining_cost := case
          when v_variant.quantity > 0 and v_variant.stock_value > 0
            then floor(v_variant.stock_value::numeric * v_group_remaining_quantity / v_variant.quantity)::bigint
          else (v_variant.unit_cost::numeric * v_group_remaining_quantity)::bigint
        end;$old$;
  v_new := $new$        v_group_variant_unit_cost := v_variant.unit_cost;
        v_known_quantity := least(greatest(v_variant.quantity,0),v_group_remaining_quantity);
        v_excess_quantity := v_group_remaining_quantity-v_known_quantity;
        v_group_remaining_cost := (case
          when v_known_quantity=0 then 0
          when v_variant.stock_value>0 then floor(v_variant.stock_value::numeric*v_known_quantity/v_variant.quantity)
          else v_variant.unit_cost::numeric*v_known_quantity end
          + v_variant.unit_cost::numeric*v_excess_quantity)::bigint;
        if v_group_remaining_cost>9007199254740991 then raise exception 'sale_cost_out_of_safe_range'; end if;$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$      update public.product_variants
      set quantity = quantity - v_line.quantity,
          stock_value = greatest(0,stock_value - v_line_cost),
          unit_cost = case when quantity - v_line.quantity > 0 and stock_value - v_line_cost > 0
            then floor((stock_value - v_line_cost)::numeric / (quantity - v_line.quantity))::bigint
            else unit_cost end,$old$;
  v_new := $new$      v_variant_value_removed := case when v_variant.quantity-v_line.quantity<=0 then v_variant.stock_value
        else least(v_variant.stock_value,v_line_cost) end;
      update public.product_variants
      set quantity = quantity - v_line.quantity,
          stock_value = stock_value-v_variant_value_removed,
          unit_cost = case when v_group_remaining_quantity=0 and quantity-v_line.quantity>0 and stock_value-v_variant_value_removed>0
            then floor((stock_value-v_variant_value_removed)::numeric/(quantity-v_line.quantity))::bigint
            else v_group_variant_unit_cost end,$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$stock_value = greatest(0,stock_value - least(v_variant.stock_value,v_line_cost)),$old$;
  v_new := $new$stock_value = stock_value-v_variant_value_removed,$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  execute v_definition;
  v_definition := pg_get_functiondef('public.post_purchase(uuid,date,bigint,bigint,bigint,text,jsonb,uuid)'::regprocedure);
  v_old := $old$  v_variant_label text;$old$;
  v_new := $new$  v_variant_label text;
  v_added_variant_value bigint;$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$      update public.product_variants
      set quantity = quantity + v_line.quantity,
          stock_value = stock_value + v_line.line_total,
          unit_cost = case when quantity + v_line.quantity > 0
            then floor((stock_value + v_line.line_total)::numeric / (quantity + v_line.quantity))::bigint
            else v_line.unit_cost end,$old$;
  v_new := $new$      v_added_variant_value := public.stage3_incoming_carrying_value(v_variant.quantity,v_line.quantity,v_line.line_total);
      update public.product_variants
      set quantity = quantity + v_line.quantity,
          stock_value = stock_value + v_added_variant_value,
          unit_cost = case when quantity + v_line.quantity > 0
            then floor((stock_value + v_added_variant_value)::numeric / (quantity + v_line.quantity))::bigint
            when v_line.entered_unit='carton' then round(v_line.unit_cost::numeric/v_product.units_per_carton)::bigint
            else v_line.unit_cost end,$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$      update public.products
      set quantity = quantity + v_line.quantity,
          stock_value = stock_value + v_line.line_total,$old$;
  v_new := $new$      update public.products
      set quantity = quantity + v_line.quantity,
          stock_value = stock_value + v_added_variant_value,$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  execute v_definition;
  v_definition := pg_get_functiondef('public.post_sale_return(uuid,uuid,date,text,jsonb,text,text)'::regprocedure);
  v_old := $old$  v_cost bigint;$old$;
  v_new := $new$  v_cost bigint;
  v_added_variant_value bigint;$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$      update public.product_variants
      set quantity = quantity + v_line.quantity,
          stock_value = stock_value + v_cost,
          unit_cost = case when quantity + v_line.quantity > 0
            then floor((stock_value + v_cost)::numeric / (quantity + v_line.quantity))::bigint$old$;
  v_new := $new$      v_added_variant_value := public.stage3_incoming_carrying_value(v_variant.quantity,v_line.quantity,v_cost);
      update public.product_variants
      set quantity = quantity + v_line.quantity,
          stock_value = stock_value + v_added_variant_value,
          unit_cost = case when quantity + v_line.quantity > 0
            then floor((stock_value + v_added_variant_value)::numeric / (quantity + v_line.quantity))::bigint$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$        stock_value = stock_value + case when v_sale_line.variant_id is null and quantity < 0$old$;
  v_new := $new$        stock_value = stock_value + case when v_sale_line.variant_id is not null then v_added_variant_value
          when quantity < 0$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  execute v_definition;
  v_definition := pg_get_functiondef('public.post_sale_credit_return(uuid,uuid,date,text,jsonb,text,text)'::regprocedure);
  v_old := $old$  v_cost bigint;$old$;
  v_new := $new$  v_cost bigint;
  v_added_variant_value bigint;$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$      update public.product_variants
      set quantity = quantity + v_line.quantity,
          stock_value = stock_value + v_cost,
          unit_cost = case when quantity + v_line.quantity > 0
            then floor((stock_value + v_cost)::numeric / (quantity + v_line.quantity))::bigint$old$;
  v_new := $new$      v_added_variant_value := public.stage3_incoming_carrying_value(v_variant.quantity,v_line.quantity,v_cost);
      update public.product_variants
      set quantity = quantity + v_line.quantity,
          stock_value = stock_value + v_added_variant_value,
          unit_cost = case when quantity + v_line.quantity > 0
            then floor((stock_value + v_added_variant_value)::numeric / (quantity + v_line.quantity))::bigint$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$        stock_value = stock_value + case when v_sale_line.variant_id is null and quantity < 0$old$;
  v_new := $new$        stock_value = stock_value + case when v_sale_line.variant_id is not null then v_added_variant_value
          when quantity < 0$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  execute v_definition;
  v_definition := pg_get_functiondef('public.cancel_sale_once(uuid,uuid,date,text,text)'::regprocedure);
  v_old := $old$  v_variant public.product_variants%rowtype;$old$;
  v_new := $new$  v_variant public.product_variants%rowtype;
  v_added_variant_value bigint;$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$      update public.product_variants
      set quantity=quantity+v_line.quantity,
          stock_value=stock_value+v_line.cost,
          unit_cost=case when quantity+v_line.quantity > 0
            then floor((stock_value+v_line.cost)::numeric/(quantity+v_line.quantity))::bigint$old$;
  v_new := $new$      v_added_variant_value := public.stage3_incoming_carrying_value(v_variant.quantity,v_line.quantity,v_line.cost);
      update public.product_variants
      set quantity=quantity+v_line.quantity,
          stock_value=stock_value+v_added_variant_value,
          unit_cost=case when quantity+v_line.quantity > 0
            then floor((stock_value+v_added_variant_value)::numeric/(quantity+v_line.quantity))::bigint$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$        stock_value=stock_value+case when v_line.variant_id is null and quantity < 0$old$;
  v_new := $new$        stock_value=stock_value+case when v_line.variant_id is not null then v_added_variant_value
          when quantity < 0$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  execute v_definition;
  v_definition := pg_get_functiondef('public.post_inventory_damage_variant(uuid,uuid,uuid,date,bigint,text,text)'::regprocedure);
  v_old := $old$   update public.products set quantity=quantity-p_quantity,
     stock_value=case when quantity-p_quantity<=0 then 0 else greatest(0,stock_value-v_known_cost::bigint) end,$old$;
  v_new := $new$   update public.products set quantity=quantity-p_quantity,
     stock_value=stock_value-least(v_variant.stock_value,v_known_cost::bigint),$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  execute v_definition;
  v_definition := pg_get_functiondef('public.post_stock_count_variant(uuid,uuid,uuid,date,bigint,text,text)'::regprocedure);
  v_old := $old$   update public.products set quantity=quantity+v_difference,
     stock_value=case when quantity+v_difference=0 then 0 else greatest(0,stock_value+v_cost_impact::bigint) end,$old$;
  v_new := $new$   update public.products set quantity=quantity+v_difference,
     stock_value=stock_value+v_cost_impact::bigint,$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  execute v_definition;
  v_definition := pg_get_functiondef('public.post_purchase_return(uuid,uuid,date,text,jsonb,text,text)'::regprocedure);
  v_old := $old$if not found or v_product.quantity < v_line.quantity then$old$;
  v_new := $new$if not found or (v_purchase_line.variant_id is null and v_product.quantity < v_line.quantity) then$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$    update public.products
    set quantity = quantity - v_line.quantity,
        stock_value = case when quantity - v_line.quantity = 0 then 0
          else stock_value - v_cost_removed end,$old$;
  v_new := $new$    update public.products
    set quantity = quantity - v_line.quantity,
        stock_value = stock_value-v_cost_removed,$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_variant_baseline_mismatch: %',left(v_old,100); end if;
  v_definition := replace(v_definition,v_old,v_new);
  execute v_definition;
end;
$migration$;
