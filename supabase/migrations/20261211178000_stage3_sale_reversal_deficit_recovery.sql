-- For simple-product sale reversals after a stock deficit, capitalize only
-- the units remaining physically available. Economic reversal COGS remains
-- the original invoice's allocated cost. Variant aggregate rules are separate.
do $migration$
declare
  v_signature text;
  v_definition text;
  v_old text;
  v_new text;
begin
  foreach v_signature in array array[
    'public.post_sale_return(uuid,uuid,date,text,jsonb,text,text)',
    'public.post_sale_credit_return(uuid,uuid,date,text,jsonb,text,text)'
  ] loop
    v_definition := pg_get_functiondef(v_signature::regprocedure);
    v_old := $old$    update public.products
    set quantity = quantity + v_line.quantity,
        stock_value = stock_value + v_cost,$old$;
    v_new := $new$    if v_sale_line.variant_id is null and v_product.quantity <= 0 and v_product.stock_value <> 0 then
      raise exception 'stock_value_inconsistent_with_nonpositive_quantity';
    end if;
    update public.products
    set quantity = quantity + v_line.quantity,
        stock_value = stock_value + case when v_sale_line.variant_id is null and quantity < 0
          then floor((2 * v_cost::numeric * greatest(quantity + v_line.quantity,0) + v_line.quantity) / (2 * v_line.quantity))::bigint
          else v_cost end,$new$;
    if strpos(v_definition,v_old)=0 then raise exception 'stage3_sale_return_recovery_baseline_mismatch: %',v_signature; end if;
    execute replace(v_definition,v_old,v_new);
  end loop;
  v_definition := pg_get_functiondef('public.cancel_sale_once(uuid,uuid,date,text,text)'::regprocedure);
  v_old := $old$    update public.products
    set quantity=quantity+v_line.quantity,
        stock_value=stock_value+v_line.cost,$old$;
  v_new := $new$    if v_line.variant_id is null and exists (
      select 1 from public.products where store_id=p_store_id and id=v_line.product_id
      and quantity <= 0 and stock_value <> 0
    ) then raise exception 'stock_value_inconsistent_with_nonpositive_quantity'; end if;
    update public.products
    set quantity=quantity+v_line.quantity,
        stock_value=stock_value+case when v_line.variant_id is null and quantity < 0
          then floor((2 * v_line.cost::numeric * greatest(quantity+v_line.quantity,0) + v_line.quantity) / (2 * v_line.quantity))::bigint
          else v_line.cost end,$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_sale_cancel_recovery_baseline_mismatch'; end if;
  execute replace(v_definition,v_old,v_new);
end;
$migration$;
