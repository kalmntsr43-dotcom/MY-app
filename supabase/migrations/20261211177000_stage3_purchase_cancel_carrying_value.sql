-- Use current carrying value, not original purchase price, when cancelling a
-- purchase. Keep the existing later-movement and lot-protection guards.
do $migration$
declare v_definition text;
begin
  v_definition := pg_get_functiondef('public.cancel_purchase_once(uuid,uuid,date,text,text)'::regprocedure);
  if strpos(v_definition,$old$  v_variant public.product_variants%rowtype;$old$)=0
     or strpos(v_definition,$old$    if v_line.variant_id is not null then
      select * into v_variant$old$)=0 then
    raise exception 'stage3_purchase_cancel_baseline_mismatch';
  end if;
  v_definition := replace(v_definition,$old$  v_variant public.product_variants%rowtype;$old$,$new$  v_variant public.product_variants%rowtype;
  v_product public.products%rowtype;
  v_cost_removed bigint;$new$);
  if strpos(v_definition,$old$      if not found or v_variant.quantity < v_line.quantity
         or v_variant.stock_value < v_line.line_total then
        raise exception 'purchase_variant_stock_cannot_be_reversed';
      end if;$old$)=0 then raise exception 'stage3_purchase_cancel_variant_baseline_mismatch'; end if;
  v_definition := replace(v_definition,$old$      if not found or v_variant.quantity < v_line.quantity
         or v_variant.stock_value < v_line.line_total then
        raise exception 'purchase_variant_stock_cannot_be_reversed';
      end if;$old$,$new$      if not found or v_line.quantity <= 0 or v_variant.quantity < v_line.quantity
         or v_variant.stock_value < 0 then
        raise exception 'purchase_variant_stock_cannot_be_reversed';
      end if;
      v_cost_removed := floor(v_variant.stock_value::numeric * v_line.quantity / v_variant.quantity)::bigint;$new$);
  if strpos(v_definition,$old$      if not exists (
        select 1 from public.products p
        where p.id=v_line.product_id and p.store_id=p_store_id
          and p.quantity >= v_line.quantity
          and p.stock_value >= v_line.line_total
      ) then raise exception 'purchase_stock_cannot_be_reversed'; end if;$old$)=0 then
    raise exception 'stage3_purchase_cancel_product_baseline_mismatch';
  end if;
  v_definition := replace(v_definition,$old$      if not exists (
        select 1 from public.products p
        where p.id=v_line.product_id and p.store_id=p_store_id
          and p.quantity >= v_line.quantity
          and p.stock_value >= v_line.line_total
      ) then raise exception 'purchase_stock_cannot_be_reversed'; end if;$old$,$new$      select * into v_product from public.products
      where id=v_line.product_id and store_id=p_store_id for update;
      if not found or v_line.quantity <= 0 or v_product.quantity < v_line.quantity
         or v_product.stock_value < 0 then
        raise exception 'purchase_stock_cannot_be_reversed';
      end if;
      v_cost_removed := floor(v_product.stock_value::numeric * v_line.quantity / v_product.quantity)::bigint;$new$);
  if strpos(v_definition,$old$stock_value=stock_value-v_line.line_total$old$)=0
     or strpos(v_definition,$old$-v_line.quantity,-v_line.line_total,p_purchase_id$old$)=0 then
    raise exception 'stage3_purchase_cancel_cost_baseline_mismatch';
  end if;
  v_definition := replace(v_definition,'stock_value=stock_value-v_line.line_total','stock_value=stock_value-v_cost_removed');
  v_definition := replace(v_definition,'(stock_value-v_line.line_total)::numeric','(stock_value-v_cost_removed)::numeric');
  v_definition := replace(v_definition,'-v_line.quantity,-v_line.line_total,p_purchase_id','-v_line.quantity,-v_cost_removed,p_purchase_id');
  execute v_definition;
end;
$migration$;
