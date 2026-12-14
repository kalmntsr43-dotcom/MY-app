begin;
-- DB01-006: retain originals, reject visually equivalent references. A collision
-- in historical data stops the migration for explicit review rather than deleting records.
create unique index pharmacy_invoice_normalized on private.pharmacy_operations
(store_id, ((payload->>'party')::uuid), lower(btrim(translate(normalize(payload->>'invoice',NFKC),'٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','01234567890123456789')))) where kind='purchase';
-- DB01-010: enforce matching store and product at the database boundary.
alter table public.purchase_lines add constraint db01_purchase_line_scope_unique unique(store_id,product_id,id);
alter table public.sale_lines add constraint db01_sale_line_scope_unique unique(store_id,product_id,id);
alter table private.pharmacy_lots add constraint db01_pharmacy_purchase_line_scope foreign key(store_id,product_id,purchase_line_id) references public.purchase_lines(store_id,product_id,id);
alter table private.pharmacy_events add constraint db01_pharmacy_sale_line_scope foreign key(store_id,product_id,sale_line_id) references public.sale_lines(store_id,product_id,id);
-- DB01-014: validate without rewriting existing movements. Fail on an invalid row.
alter table public.damages validate constraint damages_lot_allocations_array_check;
alter table public.stock_counts validate constraint stock_counts_lot_allocations_array_check;
commit;
