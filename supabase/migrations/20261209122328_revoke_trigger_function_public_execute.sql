begin;

-- These routines are trigger-only. PostgreSQL invokes them through their
-- attached triggers; they are not intended to be callable as Data API RPCs.
revoke all on function public.validate_sale_line_lot_allocations() from public, anon, authenticated;
revoke all on function public.prevent_reversal_of_sold_purchase_lot() from public, anon, authenticated;
revoke all on function public.prevent_return_of_adjusted_purchase_lot() from public, anon, authenticated;
revoke all on function public.prevent_cancel_purchase_after_inventory_adjustment() from public, anon, authenticated;

commit;
