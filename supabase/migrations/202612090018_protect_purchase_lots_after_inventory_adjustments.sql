-- Prevent purchase reversal while inventory adjustments have ambiguous lot provenance.
-- Damage and stock-count records do not yet persist purchase-line allocations.
-- Fail closed until those operations can identify the exact affected lot.

begin;

-- Support the trigger's store/product/variant/date existence checks.
create index if not exists damages_purchase_cancel_guard_idx
  on public.damages (store_id, product_id, variant_id, date_key);

create index if not exists stock_counts_purchase_cancel_guard_idx
  on public.stock_counts (store_id, product_id, variant_id, date_key);

create or replace function public.prevent_cancel_purchase_after_inventory_adjustment()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  if old.status = 'confirmed' and new.status = 'cancelled' then
    if exists (
      select 1
      from public.purchase_lines pl
      where pl.store_id = old.store_id
        and pl.purchase_id = old.id
        and (
          exists (
            select 1
            from public.damages d
            where d.store_id = pl.store_id
              and d.product_id = pl.product_id
              and d.variant_id is not distinct from pl.variant_id
              and d.date_key >= old.date_key
          )
          or exists (
            select 1
            from public.stock_counts sc
            where sc.store_id = pl.store_id
              and sc.product_id = pl.product_id
              and sc.variant_id is not distinct from pl.variant_id
              and sc.date_key >= old.date_key
          )
        )
    ) then
      raise exception 'purchase_has_inventory_adjustments_without_lot_allocation';
    end if;
  end if;

  return new;
end;
$function$;

drop trigger if exists trg_prevent_cancel_purchase_after_inventory_adjustment
  on public.purchases;

create trigger trg_prevent_cancel_purchase_after_inventory_adjustment
before update of status on public.purchases
for each row
execute function public.prevent_cancel_purchase_after_inventory_adjustment();

commit;
