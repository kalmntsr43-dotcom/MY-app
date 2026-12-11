-- Remove two redundant indexes on restaurant_order_refunds.
-- Equivalent pre-existing indexes remain in place for both column sets.
drop index if exists public.restaurant_order_refunds_created_by_fk_idx;
drop index if exists public.restaurant_order_refunds_store_sale_fk_idx;
