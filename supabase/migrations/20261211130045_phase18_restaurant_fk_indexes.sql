-- Supporting indexes for every Phase 18 foreign key.
-- Keep a non-partial composite index so catalog checks and FK probes can use it.
begin;
create index if not exists sales_store_restaurant_order_fk_idx
  on public.sales(store_id, restaurant_order_id);
create index if not exists restaurant_order_refunds_store_sale_fk_idx
  on public.restaurant_order_refunds(store_id, sale_id);
create index if not exists restaurant_order_refunds_created_by_fk_idx
  on public.restaurant_order_refunds(created_by);
commit;
