begin;

-- The partial active-variant lookup index cannot support the product foreign
-- key for archived rows. Add a full leading-column index only when absent.
do $migration$
begin
  if to_regclass('public.product_variants') is not null
     and not exists (
       select 1
       from pg_constraint c
       where c.contype = 'f'
         and c.conrelid = 'public.product_variants'::regclass
         and c.conname = 'product_variants_product_store_fkey'
         and not exists (
           select 1
           from pg_index i
           where i.indrelid = c.conrelid
             and i.indisvalid
             and i.indpred is null
             and i.indnkeyatts >= cardinality(c.conkey)
             and (
               select array_agg(k.attnum::smallint order by k.ord)
               from unnest(i.indkey::smallint[]) with ordinality k(attnum,ord)
               where k.ord <= cardinality(c.conkey)
             ) = c.conkey
         )
     ) then
    execute 'create index if not exists product_variants_product_fk_idx on public.product_variants(store_id, product_id)';
  end if;
end;
$migration$;

commit;