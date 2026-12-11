-- Preserve legacy economic cost_impact; record actual carrying-value changes separately.
-- Existing movements remain NULL (unknown), never guessed from estimated cost.
alter table public.stock_movements add column if not exists carrying_value_impact bigint;
revoke select (carrying_value_impact) on public.stock_movements from public, anon, authenticated;

do $migration$
declare
  v_fn regprocedure;
  v_def text;
  v_old text;
  v_new text;
  v_case text;
  v_before text;
  v_after text;
  v_name text;
begin
  for v_fn, v_name in
    select p.oid::regprocedure, p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in (
      'post_sale','post_purchase','post_sale_return','post_sale_credit_return','post_sale_return_with_negative_cash',
      'post_purchase_return','cancel_purchase_once','cancel_sale_once','post_inventory_damage','post_inventory_damage_variant',
      'post_stock_count','post_stock_count_variant','apply_catalog_sync_event'
    )
  loop
    v_def:=pg_get_functiondef(v_fn);
    if position('insert into public.stock_movements' in v_def)=0 then
      raise exception 'stage3_carrying_value_baseline_missing: %', v_fn;
    end if;
    v_before:=v_def;
    -- Carrying change for outgoing sales is capped at available physical value.
    if v_name='post_sale' then
      v_old:='-v_line.quantity,-v_line_cost,';
      v_new:=v_old||'case when v_line.variant_id is not null then -v_variant_value_removed when v_product.quantity-v_line.quantity<=0 then -v_product.stock_value else -least(v_product.stock_value,v_line_cost) end,';
    elsif v_name='post_purchase' then
      v_old:='v_line.quantity,v_line.line_total,';
      v_new:=v_old||'case when v_line.variant_id is not null then v_added_variant_value when v_product.quantity<0 then public.stage3_incoming_carrying_value(v_product.quantity,v_line.quantity,v_line.line_total) else v_line.line_total end,';
    elsif v_name in ('post_sale_return','post_sale_credit_return','post_sale_return_with_negative_cash') then
      v_old:='v_line.quantity,v_cost,v_return_id';
      v_new:='v_line.quantity,v_cost,case when v_sale_line.variant_id is not null then v_added_variant_value else public.stage3_incoming_carrying_value(v_product.quantity,v_line.quantity,v_cost) end,v_return_id';
    elsif v_name='cancel_sale_once' then
      v_def:=replace(v_def,'stock_value=stock_value+case when v_line.variant_id is not null then v_added_variant_value','stock_value=stock_value+case when v_line.variant_id is not null then v_added_variant_value');
      -- Capture simple-product value addition from its locked pre-update quantity.
      v_def:=replace(v_def,'    update public.products'||chr(10)||'    set quantity=quantity+v_line.quantity,', '    if v_line.variant_id is null then'||chr(10)||'      select public.stage3_incoming_carrying_value(quantity,v_line.quantity,v_line.cost) into v_added_variant_value from public.products where id=v_line.product_id and store_id=p_store_id for update;'||chr(10)||'    end if;'||chr(10)||'    update public.products'||chr(10)||'    set quantity=quantity+v_line.quantity,');
      if v_def=v_before then raise exception 'stage3_cancel_carrying_baseline_missing'; end if;
      v_old:='v_line.quantity,v_line.cost,p_sale_id';
      v_new:='v_line.quantity,v_line.cost,v_added_variant_value,p_sale_id';
    elsif v_name='post_purchase_return' then
      v_old:='-v_line.quantity,-v_cost_removed,v_return_id';
      v_new:='-v_line.quantity,-v_cost_removed,-v_cost_removed,v_return_id';
    elsif v_name='cancel_purchase_once' then
      v_old:='-v_line.quantity,-v_cost_removed,p_purchase_id';
      v_new:='-v_line.quantity,-v_cost_removed,-v_cost_removed,p_purchase_id';
    elsif v_name='post_inventory_damage' then
      v_old:='-p_quantity,-v_total_cost,';
      v_new:=v_old||'case when v_product.quantity-p_quantity<=0 then -v_product.stock_value else -least(v_product.stock_value,v_known_cost) end,';
    elsif v_name='post_inventory_damage_variant' then
      v_old:='-p_quantity,-v_total_cost,v_damage_id';
      v_new:='-p_quantity,-v_total_cost,-least(v_variant.stock_value,v_known_cost),v_damage_id';
    elsif v_name='post_stock_count' then
      v_old:='v_difference,v_cost_impact,';
      v_new:=v_old||'v_cost_impact,';
    elsif v_name='post_stock_count_variant' then
      v_old:='v_difference,v_cost_impact,v_count_id';
      v_new:='v_difference,v_cost_impact,v_cost_impact,v_count_id';
    elsif v_name='apply_catalog_sync_event' then
      v_old:='(p_opening_movement->>''costImpact'')::bigint,';
      v_new:=v_old||'(p_opening_movement->>''costImpact'')::bigint,';
    else raise exception 'unknown carrying value function';
    end if;
    -- Restrict rewriting to the stock movement insert, not invoice inserts.
    v_before:=split_part(v_def,'insert into public.stock_movements',1);
    v_after:=substring(v_def from length(v_before)+1);
    v_case:=split_part(v_after,';',1);
    if position('cost_impact,' in v_case)=0 or position(v_old in v_case)=0 then
      raise exception 'stage3_carrying_value_insert_missing: %',v_fn;
    end if;
    -- Rewrite the column list and values independently. A PL/pgSQL variable
    -- named v_cost_impact must not be treated as the column cost_impact.
    if position(') values' in lower(v_case))=0 and position(')values' in lower(v_case))=0
       and v_case !~* '\)\s*values\s*\(' then
      raise exception 'stage3_carrying_value_values_missing: %',v_fn;
    end if;
    v_case:=regexp_replace(v_case,'\mcost_impact\M,','cost_impact,carrying_value_impact,');
    v_case:=replace(v_case,v_old,v_new);
    v_def:=v_before||v_case||substring(v_after from length(split_part(v_after,';',1))+1);
    execute v_def;
  end loop;
  v_def:=pg_get_functiondef('public.redact_store_sync_row(text,jsonb,boolean)'::regprocedure);
  v_old:='(p_row_data - ''cost_impact'') || jsonb_build_object(''cost_impact'',0)';
  v_new:='(p_row_data - array[''cost_impact'',''carrying_value_impact'']) || jsonb_build_object(''cost_impact'',0,''carrying_value_impact'',null)';
  if position(v_old in v_def)=0 then raise exception 'stage3_snapshot_redaction_baseline_missing'; end if;
  execute replace(v_def,v_old,v_new);
  v_def:=pg_get_functiondef('public.read_store_changes(uuid,bigint,integer)'::regprocedure);
  if position('''cost_known'',''cost_impact''' in v_def)=0 or position('''cost_impact'',0' in v_def)=0 then raise exception 'stage3_change_redaction_baseline_missing'; end if;
  execute replace(replace(v_def,'''cost_known'',''cost_impact''','''cost_known'',''cost_impact'',''carrying_value_impact'''),'''cost_impact'',0','''cost_impact'',0,''carrying_value_impact'',null');
end;
$migration$;
