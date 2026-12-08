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
  constraint product_variants_product_store_fkey foreign key (store_id,product_id) references public.products(store_id,id) on delete restrict,
  constraint product_variants_quantity_check check (quantity >= 0),
  constraint product_variants_stock_value_check check (stock_value >= 0),
  constraint product_variants_unit_cost_check check (unit_cost >= 0),
  constraint product_variants_retail_price_check check (retail_price >= 0),
  constraint product_variants_wholesale_price_check check (wholesale_price >= 0),
  constraint product_variants_reorder_level_check check (reorder_level >= 0),
  constraint product_variants_attributes_object_check check (jsonb_typeof(attributes) = 'object')
);

create unique index if not exists product_variants_store_sku_unique
  on public.product_variants(store_id, lower(sku))
  where sku is not null and length(trim(sku)) > 0;

create unique index if not exists product_variants_store_barcode_unique
  on public.product_variants(store_id, barcode)
  where barcode is not null and length(trim(barcode)) > 0;

create index if not exists product_variants_product_idx
  on public.product_variants(store_id,product_id)
  where archived = false;

alter table public.product_variants enable row level security;

drop policy if exists product_variants_member_read on public.product_variants;
create policy product_variants_member_read
  on public.product_variants for select to authenticated
  using (public.is_store_member(store_id));

drop policy if exists product_variants_manager_insert on public.product_variants;
create policy product_variants_manager_insert
  on public.product_variants for insert to authenticated
  with check (public.is_store_manager_or_owner(store_id));

drop policy if exists product_variants_manager_update on public.product_variants;
create policy product_variants_manager_update
  on public.product_variants for update to authenticated
  using (public.is_store_manager_or_owner(store_id))
  with check (public.is_store_manager_or_owner(store_id));

grant select, insert, update on public.product_variants to authenticated;

comment on table public.product_variants is
  'Variant-level catalog and stock records (e.g. clothing size/color); existing product-level records remain unchanged.';

commit;
