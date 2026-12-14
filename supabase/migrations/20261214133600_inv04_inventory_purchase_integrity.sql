-- INV04: forward-only integrity guards, without rewriting historical data.
begin;

-- Existing capture trigger serializes with day close. Completed catalog replay
-- does not insert another movement.
create trigger zz_inv04_closed_opening_stock
after insert on public.stock_movements
for each row when (new.movement_type='opening')
execute function public.stage3_guard_closed_inventory_day();

-- Product's legacy barcode and unit barcode may be aliases, but neither
-- may also denote a carton. Keep existing inter-product uniqueness guard.
create or replace function public.inv04_guard_carton_barcode()
returns trigger language plpgsql security invoker
set search_path=pg_catalog,public as $guard$
begin
  if nullif(btrim(new.carton_barcode),'') is not null and
      (nullif(btrim(new.carton_barcode),'')=nullif(btrim(new.barcode),'')
       or nullif(btrim(new.carton_barcode),'')=nullif(btrim(new.unit_barcode),'')) then
    raise exception 'catalog_carton_barcode_conflicts_with_unit' using errcode='23514';
  end if;
  return new;
end;
$guard$;
revoke all on function public.inv04_guard_carton_barcode() from public,anon,authenticated;
create trigger inv04_guard_carton_barcode before insert or update of barcode,unit_barcode,carton_barcode
on public.products for each row execute function public.inv04_guard_carton_barcode();

-- Limit the ledger values that the JavaScript client can represent exactly.
-- Triggers validate new writes, not unrelated metadata or historical rows.
create or replace function public.inv04_guard_stock_numeric()
returns trigger language plpgsql security invoker
set search_path=pg_catalog,public as $guard$
declare
  v_limit constant numeric:=9007199254740991;
begin
  if tg_table_name in ('products','product_variants') then
    if abs(new.quantity::numeric)>v_limit or new.quantity<>trunc(new.quantity)
      or new.stock_value<0 or new.stock_value::numeric>v_limit then
      raise exception 'inventory_stock_out_of_safe_range';
    end if;
  elsif tg_table_name='stock_counts' then
    if abs(new.system_quantity::numeric)>v_limit
      or new.actual_quantity<0 or new.actual_quantity::numeric>v_limit
      or abs(new.difference::numeric)>v_limit
      or new.system_quantity<>trunc(new.system_quantity)
      or new.actual_quantity<>trunc(new.actual_quantity)
      or new.difference<>trunc(new.difference) then
      raise exception 'inventory_stock_out_of_safe_range';
    end if;
  else
    if abs(new.quantity_change::numeric)>v_limit
      or new.quantity_change<>trunc(new.quantity_change)
      or abs(new.cost_impact::numeric)>v_limit
      or abs(new.carrying_value_impact::numeric)>v_limit then
      raise exception 'inventory_stock_out_of_safe_range';
    end if;
  end if;
  return new;
end;
$guard$;
revoke all on function public.inv04_guard_stock_numeric() from public,anon,authenticated;
create trigger inv04_guard_stock_numeric before insert or update of quantity,stock_value
on public.products for each row execute function public.inv04_guard_stock_numeric();
create trigger inv04_guard_stock_numeric before insert or update of quantity,stock_value
on public.product_variants for each row execute function public.inv04_guard_stock_numeric();
create trigger inv04_guard_stock_numeric before insert on public.stock_counts
for each row execute function public.inv04_guard_stock_numeric();
create trigger inv04_guard_stock_numeric before insert on public.stock_movements
for each row execute function public.inv04_guard_stock_numeric();

-- A purchase inserts its new debt before updating the supplier. Check the
-- resulting supplier balance against the complete ledger in the existing
-- transaction. The store's capture lock already serializes ledger writes.
do $migration$
declare
  v_definition text:=pg_get_functiondef('public.post_purchase(uuid,date,bigint,bigint,bigint,text,jsonb,uuid)'::regprocedure);
  v_old text:=$old$    update public.suppliers
    set balance = balance + p_credit_paid, updated_at = v_now
    where id = p_supplier_id and store_id = p_store_id;$old$;
  v_new text:=$new$    update public.suppliers s
    set balance = (s.balance::numeric + p_credit_paid)::bigint, updated_at = v_now
    where s.id = p_supplier_id and s.store_id = p_store_id
      and s.balance between 0 and 9007199254740991
      and s.balance::numeric+p_credit_paid<=9007199254740991
      and s.balance::numeric+p_credit_paid=(
        select coalesce(sum(d.remaining_amount::numeric),0)
        from public.debts d where d.store_id=p_store_id
          and d.party_type='supplier' and d.supplier_id=p_supplier_id
      )
      and not exists(
        select 1 from public.debts d where d.store_id=p_store_id
          and d.party_type='supplier' and d.supplier_id=p_supplier_id
          and (d.remaining_amount<0 or d.remaining_amount>9007199254740991
            or d.settled is distinct from (d.remaining_amount=0))
      );
    if not found then
      raise exception 'supplier_balance_does_not_match_debt_ledger';
    end if;$new$;
begin
  if strpos(v_definition,v_old)=0 then raise exception 'inv04_purchase_baseline_mismatch'; end if;
  execute replace(v_definition,v_old,v_new);
end;
$migration$;

commit;
