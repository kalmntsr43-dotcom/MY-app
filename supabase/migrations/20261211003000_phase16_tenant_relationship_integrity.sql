-- Phase 16: enforce same-tenant and same-product relationships for inventory variants.
-- Existing rows were audited before adding these constraints; all mismatch counts were zero.
-- Nullable variant_id remains valid for legacy/non-variant inventory rows.

begin;

-- Composite unique keys are required as FK targets and make tenant ownership explicit.
-- The global UUID primary key alone does not prove the product/store tuple.
create unique index if not exists product_variants_store_product_id_uq
  on public.product_variants(store_id, product_id, id);

create unique index if not exists sale_lines_store_id_id_uq
  on public.sale_lines(store_id, id);
create unique index if not exists purchase_lines_store_id_id_uq
  on public.purchase_lines(store_id, id);

-- Supporting indexes keep tenant-scoped FK checks and parent deletes efficient.
create index if not exists sale_lines_store_product_variant_fk_idx
  on public.sale_lines(store_id, product_id, variant_id);
create index if not exists purchase_lines_store_product_variant_fk_idx
  on public.purchase_lines(store_id, product_id, variant_id);
create index if not exists sale_return_lines_store_product_variant_fk_idx
  on public.sale_return_lines(store_id, product_id, variant_id);
create index if not exists purchase_return_lines_store_product_variant_fk_idx
  on public.purchase_return_lines(store_id, product_id, variant_id);
create index if not exists stock_movements_store_product_variant_fk_idx
  on public.stock_movements(store_id, product_id, variant_id);
create index if not exists sale_return_lines_store_source_line_fk_idx
  on public.sale_return_lines(store_id, sale_line_id);
create index if not exists purchase_return_lines_store_source_line_fk_idx
  on public.purchase_return_lines(store_id, purchase_line_id);

create index if not exists damages_store_product_variant_fk_idx
  on public.damages(store_id, product_id, variant_id);
create index if not exists stock_counts_store_product_variant_fk_idx
  on public.stock_counts(store_id, product_id, variant_id);

create index if not exists employee_ledger_entries_store_reversal_fk_idx
  on public.employee_ledger_entries(store_id, reversal_of_id);

-- A line's selected variant must belong to the exact product and store on that line.
do $constraint$ begin
  if not exists (select 1 from pg_constraint where conrelid='public.sale_lines'::regclass and conname='sale_lines_variant_product_store_fkey') then
    alter table public.sale_lines
      add constraint sale_lines_variant_product_store_fkey foreign key (store_id, product_id, variant_id)
      references public.product_variants(store_id, product_id, id) on delete restrict not valid;
  end if;
end; $constraint$;

do $constraint$ begin
  if not exists (select 1 from pg_constraint where conrelid='public.purchase_lines'::regclass and conname='purchase_lines_variant_product_store_fkey') then
    alter table public.purchase_lines
      add constraint purchase_lines_variant_product_store_fkey foreign key (store_id, product_id, variant_id)
      references public.product_variants(store_id, product_id, id) on delete restrict not valid;
  end if;
end; $constraint$;

do $constraint$ begin
  if not exists (select 1 from pg_constraint where conrelid='public.sale_return_lines'::regclass and conname='sale_return_lines_variant_product_store_fkey') then
    alter table public.sale_return_lines
      add constraint sale_return_lines_variant_product_store_fkey foreign key (store_id, product_id, variant_id)
      references public.product_variants(store_id, product_id, id) on delete restrict not valid;
  end if;
end; $constraint$;

do $constraint$ begin
  if not exists (select 1 from pg_constraint where conrelid='public.purchase_return_lines'::regclass and conname='purchase_return_lines_variant_product_store_fkey') then
    alter table public.purchase_return_lines
      add constraint purchase_return_lines_variant_product_store_fkey foreign key (store_id, product_id, variant_id)
      references public.product_variants(store_id, product_id, id) on delete restrict not valid;
  end if;
end; $constraint$;

do $constraint$ begin
  if not exists (select 1 from pg_constraint where conrelid='public.stock_movements'::regclass and conname='stock_movements_variant_product_store_fkey') then
    alter table public.stock_movements
      add constraint stock_movements_variant_product_store_fkey foreign key (store_id, product_id, variant_id)
      references public.product_variants(store_id, product_id, id) on delete restrict not valid;
  end if;
end; $constraint$;

-- Return lines must refer to a source line belonging to the same store.
do $constraint$ begin
  if not exists (select 1 from pg_constraint where conrelid='public.sale_return_lines'::regclass and conname='sale_return_lines_source_line_store_fkey') then
    alter table public.sale_return_lines
      add constraint sale_return_lines_source_line_store_fkey foreign key (store_id, sale_line_id)
      references public.sale_lines(store_id, id) on delete restrict not valid;
  end if;
end; $constraint$;

do $constraint$ begin
  if not exists (select 1 from pg_constraint where conrelid='public.purchase_return_lines'::regclass and conname='purchase_return_lines_source_line_store_fkey') then
    alter table public.purchase_return_lines
      add constraint purchase_return_lines_source_line_store_fkey foreign key (store_id, purchase_line_id)
      references public.purchase_lines(store_id, id) on delete restrict not valid;
  end if;
end; $constraint$;

-- Earlier inventory hardening introduced these constraints as NOT VALID.
-- Bring the older inventory tables onto the same composite relationship.
-- Some deployed databases already contain these constraints; clean installs do not.
do $migration$
begin
  if not exists (select 1 from pg_constraint where conrelid='public.damages'::regclass and conname='damages_variant_product_store_fkey') then
    alter table public.damages
      add constraint damages_variant_product_store_fkey
      foreign key (store_id, product_id, variant_id)
      references public.product_variants(store_id, product_id, id)
      on delete restrict not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.stock_counts'::regclass and conname='stock_counts_variant_product_store_fkey') then
    alter table public.stock_counts
      add constraint stock_counts_variant_product_store_fkey
      foreign key (store_id, product_id, variant_id)
      references public.product_variants(store_id, product_id, id)
      on delete restrict not valid;
  end if;
end;
$migration$;

-- Validate after adding/recognizing constraints; this scans existing rows once.
alter table public.damages
  validate constraint damages_variant_product_store_fkey;
alter table public.stock_counts
  validate constraint stock_counts_variant_product_store_fkey;

alter table public.sale_lines
  validate constraint sale_lines_variant_product_store_fkey;
alter table public.purchase_lines
  validate constraint purchase_lines_variant_product_store_fkey;
alter table public.sale_return_lines
  validate constraint sale_return_lines_variant_product_store_fkey;
alter table public.purchase_return_lines
  validate constraint purchase_return_lines_variant_product_store_fkey;
alter table public.stock_movements
  validate constraint stock_movements_variant_product_store_fkey;
alter table public.sale_return_lines
  validate constraint sale_return_lines_source_line_store_fkey;
alter table public.purchase_return_lines
  validate constraint purchase_return_lines_source_line_store_fkey;

commit;

notify pgrst, 'reload schema';
