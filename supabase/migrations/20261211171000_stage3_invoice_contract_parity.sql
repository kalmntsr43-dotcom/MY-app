-- Align server validation and purchase fallback cost with the local invoice contract.
-- Preserve all existing function fields, authorization, locking and side effects.
-- Fail closed if the expected definition has changed instead of overwriting it blindly.
begin;
do $migration$
declare
  v_definition text;
begin
  v_definition := pg_get_functiondef('public.post_purchase(uuid,date,bigint,bigint,bigint,text,jsonb,uuid)'::regprocedure);
  if strpos(v_definition, $old$and x.line_total = x.entered_quantity * x.unit_cost;$old$) = 0 then
    raise exception 'stage3_invoice_contract_baseline_mismatch: public.post_purchase';
  end if;
  v_definition := replace(v_definition, $old$and x.line_total = x.entered_quantity * x.unit_cost;$old$, $new$and x.line_total = case when x.entered_unit = 'gram'
      then floor((x.entered_quantity * x.unit_cost + 500) / 1000)
      else x.entered_quantity * x.unit_cost end;$new$);
  if strpos(v_definition, $old$last_known_cost = floor(v_line.line_total::numeric / v_line.quantity)::bigint,$old$) = 0 then
    raise exception 'stage3_invoice_contract_baseline_mismatch: public.post_purchase';
  end if;
  v_definition := replace(v_definition, $old$last_known_cost = floor(v_line.line_total::numeric / v_line.quantity)::bigint,$old$, $new$last_known_cost = case v_line.entered_unit
            when 'carton' then round(v_line.unit_cost::numeric / v_product.units_per_carton)::bigint
            when 'half_kilogram' then v_line.unit_cost * 2
            when 'quarter_kilogram' then v_line.unit_cost * 4
            else v_line.unit_cost end,$new$);
  if strpos(v_definition, $old$    if v_line.variant_id is not null then$old$) = 0 then
    raise exception 'stage3_invoice_contract_baseline_mismatch: public.post_purchase';
  end if;
  v_definition := replace(v_definition, $old$    if v_line.variant_id is not null then$old$, $new$    if v_line.variant_id is null and exists (
      select 1 from public.product_variants pv
      where pv.store_id=p_store_id and pv.product_id=v_product.id and not pv.archived
    ) then
      raise exception 'active_variant_required';
    end if;

    if v_line.variant_id is not null then$new$);
  execute v_definition;

  v_definition := pg_get_functiondef('public.post_sale(uuid,date,bigint,bigint,bigint,bigint,bigint,text,jsonb,uuid)'::regprocedure);
  if strpos(v_definition, $old$coalesce(sum(x.line_total),0)::bigint$old$) = 0 then
    raise exception 'stage3_invoice_contract_baseline_mismatch: public.post_sale';
  end if;
  v_definition := replace(v_definition, $old$coalesce(sum(x.line_total),0)::bigint$old$, $new$coalesce(sum(x.entered_quantity * x.unit_price),0)::bigint$new$);
  if strpos(v_definition, $old$and x.line_total = x.entered_quantity * x.unit_price;$old$) = 0 then
    raise exception 'stage3_invoice_contract_baseline_mismatch: public.post_sale';
  end if;
  v_definition := replace(v_definition, $old$and x.line_total = x.entered_quantity * x.unit_price;$old$, $new$and x.line_total <= x.entered_quantity * x.unit_price;$new$);
  if strpos(v_definition, $old$  if v_line_count <> jsonb_array_length(p_lines) or v_line_subtotal <> p_subtotal then
    raise exception 'invalid_sale_lines_or_subtotal';
  end if;$old$) = 0 then
    raise exception 'stage3_invoice_contract_baseline_mismatch: public.post_sale';
  end if;
  v_definition := replace(v_definition, $old$  if v_line_count <> jsonb_array_length(p_lines) or v_line_subtotal <> p_subtotal then
    raise exception 'invalid_sale_lines_or_subtotal';
  end if;$old$, $new$  if v_line_count <> jsonb_array_length(p_lines) or v_line_subtotal <> p_subtotal then
    raise exception 'invalid_sale_lines_or_subtotal';
  end if;

  -- The client stores net line totals, using cumulative floor allocation
  -- in original invoice order. Verify every share, not merely the sum.
  if exists (
    select 1
    from (
      select line_total, gross,
        sum(gross) over (order by ord rows unbounded preceding) as cumulative_gross
      from (
        select ord, (item->>'line_total')::numeric as line_total,
          (item->>'entered_quantity')::numeric * (item->>'unit_price')::numeric as gross
        from jsonb_array_elements(p_lines) with ordinality as e(item,ord)
      ) amounts
    ) shares
    where line_total <> gross - case when p_subtotal = 0 then 0 else
      floor(p_discount::numeric * cumulative_gross / p_subtotal)
      - floor(p_discount::numeric * (cumulative_gross - gross) / p_subtotal)
    end
  ) then
    raise exception 'invalid_sale_discount_allocation';
  end if;$new$);
  if strpos(v_definition, $old$    if v_line.variant_id is not null then$old$) = 0 then
    raise exception 'stage3_invoice_contract_baseline_mismatch: public.post_sale';
  end if;
  v_definition := replace(v_definition, $old$    if v_line.variant_id is not null then$old$, $new$    if v_line.variant_id is null and exists (
      select 1 from public.product_variants pv
      where pv.store_id=p_store_id and pv.product_id=v_product.id and not pv.archived
    ) then
      raise exception 'active_variant_required';
    end if;

    if v_line.variant_id is not null then$new$);
  execute v_definition;

end;
$migration$;
commit;
notify pgrst, 'reload schema';
