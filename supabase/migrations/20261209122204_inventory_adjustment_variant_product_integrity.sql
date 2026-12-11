begin;

-- Ensure a variant referenced by an inventory adjustment belongs to the
-- exact product as well as the same store. NOT VALID protects new writes
-- immediately while allowing existing rows to be audited before validation.
create unique index if not exists product_variants_store_product_id_uq
  on public.product_variants (store_id, product_id, id);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'damages_variant_product_store_fkey'
      and conrelid = 'public.damages'::regclass
  ) then
    alter table public.damages
      add constraint damages_variant_product_store_fkey
      foreign key (store_id, product_id, variant_id)
      references public.product_variants (store_id, product_id, id)
      on delete restrict not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'stock_counts_variant_product_store_fkey'
      and conrelid = 'public.stock_counts'::regclass
  ) then
    alter table public.stock_counts
      add constraint stock_counts_variant_product_store_fkey
      foreign key (store_id, product_id, variant_id)
      references public.product_variants (store_id, product_id, id)
      on delete restrict not valid;
  end if;
end;
$$;

commit;
