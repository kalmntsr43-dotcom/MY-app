-- Stage 3: reject new stock operations on a closed store day.
-- Run AFTER the existing trg_capture_store_sync_change trigger, which
-- serializes each store's writes through store_sync_state. This deliberately
-- reuses that lock order rather than introducing a second lock hierarchy.
-- Completed RPC replays return before inserting new rows.
create or replace function public.stage3_guard_closed_inventory_day()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  if exists (
    select 1 from public.day_closes d
    where d.store_id = new.store_id and d.date_key = new.date_key
  ) then
    raise exception 'inventory_day_closed' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.stage3_guard_closed_inventory_day() from public, anon, authenticated;

-- Check the required serialization trigger on a clean rebuild too.
do $$
declare
  v_table text;
begin
  foreach v_table in array array['sales','purchases','sale_returns','purchase_returns','stock_counts','damages','stock_movements','day_closes']
  loop
    if not exists (
      select 1 from pg_catalog.pg_trigger t
      join pg_catalog.pg_class c on c.oid=t.tgrelid
      join pg_catalog.pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relname=v_table
        and t.tgname='trg_capture_store_sync_change'
        and t.tgenabled in ('O','A')
        and not t.tgisinternal
    ) then
      raise exception 'missing_store_serialization_trigger: %', v_table;
    end if;
  end loop;
end;
$$;
create trigger zz_stage3_closed_inventory_day after insert on public.sales
for each row execute function public.stage3_guard_closed_inventory_day();
create trigger zz_stage3_closed_inventory_day after insert on public.purchases
for each row execute function public.stage3_guard_closed_inventory_day();
create trigger zz_stage3_closed_inventory_day after insert on public.sale_returns
for each row execute function public.stage3_guard_closed_inventory_day();
create trigger zz_stage3_closed_inventory_day after insert on public.purchase_returns
for each row execute function public.stage3_guard_closed_inventory_day();
create trigger zz_stage3_closed_inventory_day after insert on public.stock_counts
for each row execute function public.stage3_guard_closed_inventory_day();
create trigger zz_stage3_closed_inventory_day after insert on public.damages
for each row execute function public.stage3_guard_closed_inventory_day();
-- Cancellations update the original invoice rather than inserting one;
-- their new stock movements carry the actual cancellation date.
create trigger zz_stage3_closed_inventory_day after insert on public.stock_movements
for each row when (new.movement_type in ('sale_cancel','purchase_cancel'))
execute function public.stage3_guard_closed_inventory_day();
