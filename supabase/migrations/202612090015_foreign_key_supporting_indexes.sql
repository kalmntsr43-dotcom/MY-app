-- Phase 10.21: add indexes supporting foreign-key lookups and parent-row deletes/updates.
-- This migration is additive. It does not change application data or relax constraints.
begin;

create index if not exists fkidx_store_memberships_store on public.store_memberships(store_id);
create index if not exists fkidx_sales_store_customer on public.sales(store_id, customer_id);
create index if not exists fkidx_sale_lines_store_product on public.sale_lines(store_id, product_id);
create index if not exists fkidx_purchases_store_supplier on public.purchases(store_id, supplier_id);
create index if not exists fkidx_purchase_lines_store_product on public.purchase_lines(store_id, product_id);

create index if not exists fkidx_stock_counts_store on public.stock_counts(store_id);
create index if not exists fkidx_stock_counts_store_product on public.stock_counts(store_id, product_id);
create index if not exists fkidx_damages_store on public.damages(store_id);
create index if not exists fkidx_damages_store_product on public.damages(store_id, product_id);

create index if not exists fkidx_debts_store_customer on public.debts(store_id, customer_id);
create index if not exists fkidx_debts_store_supplier on public.debts(store_id, supplier_id);
create index if not exists fkidx_payments_store_customer on public.payments(store_id, customer_id);
create index if not exists fkidx_payments_store_supplier on public.payments(store_id, supplier_id);

create index if not exists fkidx_payment_allocations_debt on public.payment_allocations(debt_id);
create index if not exists fkidx_payment_allocations_store_payment on public.payment_allocations(store_id, payment_id);
create index if not exists fkidx_cash_accounts_store on public.cash_accounts(store_id);
create index if not exists fkidx_day_closes_store on public.day_closes(store_id);

create index if not exists fkidx_sale_returns_store_sale on public.sale_returns(store_id, sale_id);
create index if not exists fkidx_sale_return_lines_sale_line on public.sale_return_lines(sale_line_id);
create index if not exists fkidx_sale_return_lines_store_return on public.sale_return_lines(store_id, sale_return_id);
create index if not exists fkidx_sale_return_lines_store_product on public.sale_return_lines(store_id, product_id);

create index if not exists fkidx_purchase_returns_store_purchase on public.purchase_returns(store_id, purchase_id);
create index if not exists fkidx_purchase_return_lines_purchase_line on public.purchase_return_lines(purchase_line_id);
create index if not exists fkidx_purchase_return_lines_store_return on public.purchase_return_lines(store_id, purchase_return_id);
create index if not exists fkidx_purchase_return_lines_store_product on public.purchase_return_lines(store_id, product_id);

create index if not exists fkidx_suspended_carts_store_customer on public.suspended_carts(store_id, customer_id);
create index if not exists fkidx_suspended_carts_store_debt on public.suspended_carts(store_id, debt_id);

commit;

notify pgrst, 'reload schema';
