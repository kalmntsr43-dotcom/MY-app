-- Phase 15: restaurant menu and order schema foundation.
-- This migration is additive only. Existing store, sales, cash and inventory rows are untouched.
-- Client write grants are intentionally withheld until the validated server RPC workflow is deployed.

begin;

create table public.restaurant_menu_items (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  name text not null check (length(btrim(name)) between 1 and 160),
  category_name text not null check (length(btrim(category_name)) between 1 and 100),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, id)
);

create table public.restaurant_portions (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  menu_item_id uuid not null,
  label text not null check (length(btrim(label)) between 1 and 80),
  price_yer bigint not null check (price_yer >= 0),
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, id),
  unique (store_id, menu_item_id, id),
  foreign key (store_id, menu_item_id)
    references public.restaurant_menu_items(store_id, id) on delete restrict
);

create table public.restaurant_addons (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  menu_item_id uuid not null,
  label text not null check (length(btrim(label)) between 1 and 100),
  price_yer bigint not null default 0 check (price_yer >= 0),
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, id),
  unique (store_id, menu_item_id, id),
  foreign key (store_id, menu_item_id)
    references public.restaurant_menu_items(store_id, id) on delete restrict
);

create table public.restaurant_orders (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  order_number bigint not null check (order_number > 0),
  customer_label text,
  table_label text,
  note text,
  status text not null default 'new'
    check (status in ('new', 'preparing', 'ready', 'delivered', 'cancelled')),
  total_yer bigint not null default 0 check (total_yer >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, id),
  unique (store_id, order_number),
  check (customer_label is null or length(customer_label) <= 160),
  check (table_label is null or length(table_label) <= 80),
  check (note is null or length(note) <= 2000)
);

create table public.restaurant_order_lines (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  order_id uuid not null,
  menu_item_id uuid,
  portion_id uuid,
  item_name_snapshot text not null check (length(btrim(item_name_snapshot)) between 1 and 160),
  portion_label_snapshot text not null check (length(btrim(portion_label_snapshot)) between 1 and 80),
  quantity integer not null default 1 check (quantity between 1 and 999),
  unit_price_yer bigint not null check (unit_price_yer >= 0),
  line_total_yer bigint not null check (line_total_yer >= 0),
  created_at timestamptz not null default now(),
  unique (store_id, id),
  foreign key (store_id, order_id)
    references public.restaurant_orders(store_id, id) on delete restrict,
  foreign key (store_id, menu_item_id)
    references public.restaurant_menu_items(store_id, id) on delete restrict,
  foreign key (store_id, menu_item_id, portion_id)
    references public.restaurant_portions(store_id, menu_item_id, id) on delete restrict,
  check ((menu_item_id is null) = (portion_id is null))
);

create table public.restaurant_order_line_addons (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  order_line_id uuid not null,
  menu_item_id uuid not null,
  addon_id uuid,
  addon_label_snapshot text not null check (length(btrim(addon_label_snapshot)) between 1 and 100),
  unit_price_yer bigint not null check (unit_price_yer >= 0),
  created_at timestamptz not null default now(),
  foreign key (store_id, order_line_id)
    references public.restaurant_order_lines(store_id, id) on delete restrict,
  foreign key (store_id, menu_item_id, addon_id)
    references public.restaurant_addons(store_id, menu_item_id, id) on delete restrict
);

create index restaurant_menu_items_store_active_idx
  on public.restaurant_menu_items(store_id, active, category_name);
create index restaurant_portions_item_active_idx
  on public.restaurant_portions(store_id, menu_item_id, active, sort_order);
create index restaurant_addons_item_active_idx
  on public.restaurant_addons(store_id, menu_item_id, active, sort_order);
create index restaurant_orders_store_status_created_idx
  on public.restaurant_orders(store_id, status, created_at desc);
create index restaurant_order_lines_order_idx
  on public.restaurant_order_lines(store_id, order_id);
create index restaurant_order_line_addons_line_idx
  on public.restaurant_order_line_addons(store_id, order_line_id);

alter table public.restaurant_menu_items enable row level security;
alter table public.restaurant_portions enable row level security;
alter table public.restaurant_addons enable row level security;
alter table public.restaurant_orders enable row level security;
alter table public.restaurant_order_lines enable row level security;
alter table public.restaurant_order_line_addons enable row level security;

create policy restaurant_menu_items_member_read
  on public.restaurant_menu_items for select to authenticated
  using (public.is_store_member(store_id));
create policy restaurant_portions_member_read
  on public.restaurant_portions for select to authenticated
  using (public.is_store_member(store_id));
create policy restaurant_addons_member_read
  on public.restaurant_addons for select to authenticated
  using (public.is_store_member(store_id));
create policy restaurant_orders_member_read
  on public.restaurant_orders for select to authenticated
  using (public.is_store_member(store_id));
create policy restaurant_order_lines_member_read
  on public.restaurant_order_lines for select to authenticated
  using (public.is_store_member(store_id));
create policy restaurant_order_line_addons_member_read
  on public.restaurant_order_line_addons for select to authenticated
  using (public.is_store_member(store_id));

-- No direct authenticated write grants yet. Writes will be enabled only with
-- server-side RPCs that validate menu ownership, snapshots, totals and status transitions.
revoke all on public.restaurant_menu_items from anon, authenticated;
revoke all on public.restaurant_portions from anon, authenticated;
revoke all on public.restaurant_addons from anon, authenticated;
revoke all on public.restaurant_orders from anon, authenticated;
revoke all on public.restaurant_order_lines from anon, authenticated;
revoke all on public.restaurant_order_line_addons from anon, authenticated;

grant select on public.restaurant_menu_items to authenticated;
grant select on public.restaurant_portions to authenticated;
grant select on public.restaurant_addons to authenticated;
grant select on public.restaurant_orders to authenticated;
grant select on public.restaurant_order_lines to authenticated;
grant select on public.restaurant_order_line_addons to authenticated;

comment on table public.restaurant_menu_items is 'Restaurant-only menu items; separate from inventory catalog.';
comment on table public.restaurant_portions is 'Named restaurant portions with independent whole-YER prices; not inventory variants.';
comment on table public.restaurant_addons is 'Optional add-ons scoped to a restaurant menu item.';
comment on table public.restaurant_orders is 'Restaurant order lifecycle; not a cash sale until explicitly converted by a future RPC.';
comment on table public.restaurant_order_lines is 'Order line snapshots preserve item, portion and price at order time.';
comment on table public.restaurant_order_line_addons is 'Add-on snapshots preserve labels and prices at order time.';

commit;

notify pgrst, 'reload schema';
