-- Validate previously NOT VALID lot/variant integrity constraints.
-- Existing production tables were confirmed empty during the 2026-12-10
-- read-only inventory. If any legacy row violates a constraint, this migration
-- fails safely and leaves the constraint NOT VALID; it does not rewrite data.
begin;

alter table public.damages
  validate constraint damages_lot_allocations_array_check;
alter table public.stock_counts
  validate constraint stock_counts_lot_allocations_array_check;

alter table public.damages
  validate constraint damages_variant_product_store_fkey;
alter table public.stock_counts
  validate constraint stock_counts_variant_product_store_fkey;

commit;
