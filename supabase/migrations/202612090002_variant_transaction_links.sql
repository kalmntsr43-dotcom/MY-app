begin;

alter table public.sale_lines add column if not exists variant_id uuid;
alter table public.sale_lines add column if not exists variant_label_snapshot text;
alter table public.purchase_lines add column if not exists variant_id uuid;
alter table public.purchase_lines add column if not exists variant_label_snapshot text;
alter table public.stock_movements add column if not exists variant_id uuid;
alter table public.stock_counts add column if not exists variant_id uuid;
alter table public.damages add column if not exists variant_id uuid;
alter table public.sale_return_lines add column if not exists variant_id uuid;
alter table public.purchase_return_lines add column if not exists variant_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname='sale_lines_variant_store_fkey') then
    alter table public.sale_lines add constraint sale_lines_variant_store_fkey
      foreign key (store_id,variant_id) references public.product_variants(store_id,id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname='purchase_lines_variant_store_fkey') then
    alter table public.purchase_lines add constraint purchase_lines_variant_store_fkey
      foreign key (store_id,variant_id) references public.product_variants(store_id,id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname='stock_movements_variant_store_fkey') then
    alter table public.stock_movements add constraint stock_movements_variant_store_fkey
      foreign key (store_id,variant_id) references public.product_variants(store_id,id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname='stock_counts_variant_store_fkey') then
    alter table public.stock_counts add constraint stock_counts_variant_store_fkey
      foreign key (store_id,variant_id) references public.product_variants(store_id,id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname='damages_variant_store_fkey') then
    alter table public.damages add constraint damages_variant_store_fkey
      foreign key (store_id,variant_id) references public.product_variants(store_id,id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname='sale_return_lines_variant_store_fkey') then
    alter table public.sale_return_lines add constraint sale_return_lines_variant_store_fkey
      foreign key (store_id,variant_id) references public.product_variants(store_id,id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname='purchase_return_lines_variant_store_fkey') then
    alter table public.purchase_return_lines add constraint purchase_return_lines_variant_store_fkey
      foreign key (store_id,variant_id) references public.product_variants(store_id,id) on delete restrict;
  end if;
end $$;

create index if not exists sale_lines_variant_idx on public.sale_lines(store_id,variant_id) where variant_id is not null;
create index if not exists purchase_lines_variant_idx on public.purchase_lines(store_id,variant_id) where variant_id is not null;
create index if not exists stock_movements_variant_idx on public.stock_movements(store_id,variant_id) where variant_id is not null;
create index if not exists stock_counts_variant_idx on public.stock_counts(store_id,variant_id) where variant_id is not null;
create index if not exists damages_variant_idx on public.damages(store_id,variant_id) where variant_id is not null;
create index if not exists sale_return_lines_variant_idx on public.sale_return_lines(store_id,variant_id) where variant_id is not null;
create index if not exists purchase_return_lines_variant_idx on public.purchase_return_lines(store_id,variant_id) where variant_id is not null;

comment on column public.sale_lines.variant_id is 'Optional exact product variant sold; NULL preserves legacy/base-product sale behavior.';
comment on column public.sale_lines.variant_label_snapshot is 'Human-readable size/color/model snapshot captured at sale time.';
comment on column public.purchase_lines.variant_id is 'Optional exact product variant received; NULL preserves legacy/base-product purchase behavior.';
comment on column public.purchase_lines.variant_label_snapshot is 'Human-readable size/color/model snapshot captured at purchase time.';

commit;
