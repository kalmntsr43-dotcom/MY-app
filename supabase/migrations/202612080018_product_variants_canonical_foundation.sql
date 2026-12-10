-- Canonical foundation for product variants.
-- Replaces two unrecorded local-only migrations (202612090001/0002).
-- Safe on the live project where these objects were provisioned before migration-ledger capture.
begin;

create table if not exists public.product_variants (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  product_id uuid not null,
  sku text,
  barcode text,
  size text,
  color text,
  model text,
  attributes jsonb not null default '{}'::jsonb,
  quantity numeric(20,3) not null default 0,
  stock_value bigint not null default 0,
  unit_cost bigint not null default 0,
  retail_price bigint not null default 0,
  wholesale_price bigint not null default 0,
  reorder_level numeric(20,3) not null default 0,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint product_variants_store_id_id_key unique (store_id,id),
  constraint product_variants_product_store_fkey
    foreign key (store_id,product_id)
    references public.products(store_id,id) on delete restrict,
  constraint product_variants_quantity_check check (quantity >= 0),
  constraint product_variants_stock_value_check check (stock_value >= 0),
  constraint product_variants_unit_cost_check check (unit_cost >= 0),
  constraint product_variants_retail_price_check check (retail_price >= 0),
  constraint product_variants_wholesale_price_check check (wholesale_price >= 0),
  constraint product_variants_reorder_level_check check (reorder_level >= 0),
  constraint product_variants_attributes_object_check
    check (jsonb_typeof(attributes) = 'object')
);

create unique index if not exists product_variants_store_sku_unique
  on public.product_variants(store_id,lower(sku))
  where sku is not null and length(trim(sku)) > 0;
create unique index if not exists product_variants_store_barcode_unique
  on public.product_variants(store_id,barcode)
  where barcode is not null and length(trim(barcode)) > 0;
create index if not exists product_variants_product_idx
  on public.product_variants(store_id,product_id)
  where archived = false;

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
declare
  item record;
begin
  for item in
    select * from (values
      ('sale_lines','sale_lines_variant_store_fkey'),
      ('purchase_lines','purchase_lines_variant_store_fkey'),
      ('stock_movements','stock_movements_variant_store_fkey'),
      ('stock_counts','stock_counts_variant_store_fkey'),
      ('damages','damages_variant_store_fkey'),
      ('sale_return_lines','sale_return_lines_variant_store_fkey'),
      ('purchase_return_lines','purchase_return_lines_variant_store_fkey')
    ) as x(table_name,constraint_name)
  loop
    if not exists (
      select 1 from pg_constraint
      where conrelid = format('public.%I',item.table_name)::regclass
        and conname = item.constraint_name
    ) then
      execute format(
        'alter table public.%I add constraint %I foreign key (store_id,variant_id) references public.product_variants(store_id,id) on delete restrict',
        item.table_name,item.constraint_name
      );
    end if;
  end loop;
end $$;

create index if not exists sale_lines_variant_idx
  on public.sale_lines(store_id,variant_id) where variant_id is not null;
create index if not exists purchase_lines_variant_idx
  on public.purchase_lines(store_id,variant_id) where variant_id is not null;
create index if not exists stock_movements_variant_idx
  on public.stock_movements(store_id,variant_id) where variant_id is not null;
create index if not exists stock_counts_variant_idx
  on public.stock_counts(store_id,variant_id) where variant_id is not null;
create index if not exists damages_variant_idx
  on public.damages(store_id,variant_id) where variant_id is not null;
create index if not exists sale_return_lines_variant_idx
  on public.sale_return_lines(store_id,variant_id) where variant_id is not null;
create index if not exists purchase_return_lines_variant_idx
  on public.purchase_return_lines(store_id,variant_id) where variant_id is not null;

alter table public.product_variants enable row level security;
drop policy if exists product_variants_member_read on public.product_variants;
create policy product_variants_member_read on public.product_variants
  for select to authenticated using (public.is_store_member(store_id));
drop policy if exists product_variants_manager_insert on public.product_variants;
create policy product_variants_manager_insert on public.product_variants
  for insert to authenticated with check (public.is_store_manager_or_owner(store_id));
drop policy if exists product_variants_manager_update on public.product_variants;
create policy product_variants_manager_update on public.product_variants
  for update to authenticated
  using (public.is_store_manager_or_owner(store_id))
  with check (public.is_store_manager_or_owner(store_id));
grant select,insert,update on public.product_variants to authenticated;

comment on table public.product_variants is
  'Variant-level catalog and stock records (e.g. clothing size/color); existing product-level records remain unchanged.';
comment on column public.sale_lines.variant_id is
  'Optional exact product variant sold; NULL preserves legacy/base-product sale behavior.';
comment on column public.sale_lines.variant_label_snapshot is
  'Human-readable size/color/model snapshot captured at sale time.';
comment on column public.purchase_lines.variant_id is
  'Optional exact product variant received; NULL preserves legacy/base-product purchase behavior.';
comment on column public.purchase_lines.variant_label_snapshot is
  'Human-readable size/color/model snapshot captured at purchase time.';

commit;
