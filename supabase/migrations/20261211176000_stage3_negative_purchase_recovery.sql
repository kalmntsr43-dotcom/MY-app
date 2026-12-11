-- A simple product with negative physical quantity carries zero stock value.
-- Receipts that first cover that deficit must not capitalize the consumed units.
-- Match createPurchase's integer half-up proportional valuation.
do $migration$
declare v_definition text;
begin
  v_definition := pg_get_functiondef('public.post_purchase(uuid,date,bigint,bigint,bigint,text,jsonb,uuid)'::regprocedure);
  if strpos(v_definition,$old$    else
      update public.products
      set quantity = quantity + v_line.quantity,
          stock_value = stock_value + v_line.line_total,$old$)=0 then
    raise exception 'stage3_purchase_recovery_baseline_mismatch';
  end if;
  v_definition := replace(v_definition,$old$    else
      update public.products
      set quantity = quantity + v_line.quantity,
          stock_value = stock_value + v_line.line_total,$old$,$new$    else
      if v_product.quantity <= 0 and v_product.stock_value <> 0 then
        raise exception 'stock_value_inconsistent_with_nonpositive_quantity';
      end if;
      update public.products
      set quantity = quantity + v_line.quantity,
          stock_value = case when quantity < 0
            then floor((2 * v_line.line_total::numeric * greatest(quantity + v_line.quantity,0)
                        + v_line.quantity) / (2 * v_line.quantity))::bigint
            else stock_value + v_line.line_total end,$new$);
  -- Preserve submitted order among lines belonging to the same product:
  -- deficit recovery depends on which receipt cost covers the deficit first.
  if strpos(v_definition,$old$  for v_line in
    select *
    from jsonb_to_recordset(p_lines) as x($old$)=0
    or strpos(v_definition,$old$    order by x.product_id
  loop$old$)=0 then
    raise exception 'stage3_purchase_line_order_baseline_mismatch';
  end if;
  v_definition := replace(v_definition,$old$  for v_line in
    select *
    from jsonb_to_recordset(p_lines) as x($old$,$new$  for v_line in
    select x.*
    from jsonb_array_elements(p_lines) with ordinality as e(item,ord)
    cross join lateral jsonb_to_record(e.item) as x($new$);
  v_definition := replace(v_definition,$old$    order by x.product_id
  loop$old$,$new$    order by x.product_id, e.ord
  loop$new$);
  execute v_definition;
end;
$migration$;
