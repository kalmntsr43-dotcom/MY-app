begin;

select plan(10);

select is(
  (select count(*)::bigint from pg_constraint
   where conrelid='public.sale_lines'::regclass
     and conname='sale_lines_variant_product_store_fkey' and contype='f' and convalidated),
  1::bigint,
  'sale lines require variants to belong to the selected product and store'
);

select is(
  (select count(*)::bigint from pg_constraint
   where conrelid='public.purchase_lines'::regclass
     and conname='purchase_lines_variant_product_store_fkey' and contype='f' and convalidated),
  1::bigint,
  'purchase lines require variants to belong to the selected product and store'
);

select is(
  (select count(*)::bigint from pg_constraint
   where conrelid='public.sale_return_lines'::regclass
     and conname='sale_return_lines_variant_product_store_fkey' and contype='f' and convalidated),
  1::bigint,
  'sale return lines require variants to belong to the selected product and store'
);

select is(
  (select count(*)::bigint from pg_constraint
   where conrelid='public.purchase_return_lines'::regclass
     and conname='purchase_return_lines_variant_product_store_fkey' and contype='f' and convalidated),
  1::bigint,
  'purchase return lines require variants to belong to the selected product and store'
);

select is(
  (select count(*)::bigint from pg_constraint
   where conrelid='public.stock_movements'::regclass
     and conname='stock_movements_variant_product_store_fkey' and contype='f' and convalidated),
  1::bigint,
  'stock movements require variants to belong to the selected product and store'
);

select is(
  (select count(*)::bigint from pg_constraint
   where conrelid='public.sale_return_lines'::regclass
     and conname='sale_return_lines_source_line_store_fkey' and contype='f' and convalidated),
  1::bigint,
  'sale returns can only reference source lines in the same store'
);

select is(
  (select count(*)::bigint from pg_constraint
   where conrelid='public.purchase_return_lines'::regclass
     and conname='purchase_return_lines_source_line_store_fkey' and contype='f' and convalidated),
  1::bigint,
  'purchase returns can only reference source lines in the same store'
);

select is(
  (select count(*)::bigint from pg_constraint
   where conrelid='public.damages'::regclass
     and conname='damages_variant_product_store_fkey' and contype='f' and convalidated),
  1::bigint,
  'damage records use the validated product-variant relationship'
);

select is(
  (select count(*)::bigint from pg_constraint
   where conrelid='public.stock_counts'::regclass
     and conname='stock_counts_variant_product_store_fkey' and contype='f' and convalidated),
  1::bigint,
  'stock counts use the validated product-variant relationship'
);

select is(
  (select count(*)::bigint from (
    select sl.id
    from public.sale_lines sl
    left join public.product_variants pv
      on pv.store_id=sl.store_id and pv.product_id=sl.product_id and pv.id=sl.variant_id
    where sl.variant_id is not null and pv.id is null
    union all
    select pl.id
    from public.purchase_lines pl
    left join public.product_variants pv
      on pv.store_id=pl.store_id and pv.product_id=pl.product_id and pv.id=pl.variant_id
    where pl.variant_id is not null and pv.id is null
  ) invalid_rows),
  0::bigint,
  'existing sales and purchases contain no cross-product variant references'
);

select * from finish();

rollback;
