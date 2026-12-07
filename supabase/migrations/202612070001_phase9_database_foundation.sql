-- Phase 9.1: tenant-aware commercial database foundation.
-- Apply ONLY to an isolated development Supabase project after backup/review.
-- This migration deliberately preserves legacy public.app_access and public.movements.
-- It does not delete or rewrite any existing rows.

begin;

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  phone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.stores (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id),
  name text not null check (length(trim(name)) between 1 and 160),
  activity text not null default 'mixed'
    check (activity in ('grocery','electronics','clothing','perfume','household','wholesale','mixed')),
  currency_code text not null default 'YER' check (currency_code = 'YER'),
  prevent_negative_stock boolean not null default true,
  onboarding_completed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.store_memberships (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','manager','cashier')),
  status text not null default 'active' check (status in ('active','invited','suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, user_id)
);

create or replace function public.is_store_member(p_store_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.store_memberships sm
    where sm.store_id = p_store_id
      and sm.user_id = auth.uid()
      and sm.status = 'active'
  );
$$;

create or replace function public.current_store_role(p_store_id uuid)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select sm.role
  from public.store_memberships sm
  where sm.store_id = p_store_id
    and sm.user_id = auth.uid()
    and sm.status = 'active'
  limit 1;
$$;

create or replace function public.add_store_owner_membership()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  insert into public.store_memberships(store_id, user_id, role, status)
  values (new.id, new.owner_user_id, 'owner', 'active')
  on conflict (store_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists trg_add_store_owner_membership on public.stores;
create trigger trg_add_store_owner_membership
after insert on public.stores
for each row execute function public.add_store_owner_membership();

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  name text not null check (length(trim(name)) between 1 and 200),
  barcode text,
  unit_barcode text,
  carton_barcode text,
  category text,
  quantity numeric(20,0) not null default 0,
  unit text not null check (unit in ('piece','gram')),
  units_per_carton numeric(20,0) not null default 1 check (units_per_carton > 0),
  stock_value bigint not null default 0 check (stock_value >= 0),
  last_known_cost bigint not null default 0 check (last_known_cost >= 0),
  retail_price bigint not null default 0 check (retail_price >= 0),
  wholesale_price bigint not null default 0 check (wholesale_price >= 0),
  retail_price_half_kg bigint check (retail_price_half_kg is null or retail_price_half_kg >= 0),
  retail_price_quarter_kg bigint check (retail_price_quarter_kg is null or retail_price_quarter_kg >= 0),
  reorder_level numeric(20,0) not null default 0 check (reorder_level >= 0),
  archived boolean not null default false,
  size text,
  color text,
  serial_number text,
  warranty text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, id)
);

create unique index if not exists products_store_barcode_uq
  on public.products(store_id, barcode) where barcode is not null and barcode <> '';
create unique index if not exists products_store_unit_barcode_uq
  on public.products(store_id, unit_barcode) where unit_barcode is not null and unit_barcode <> '';
create unique index if not exists products_store_carton_barcode_uq
  on public.products(store_id, carton_barcode) where carton_barcode is not null and carton_barcode <> '';
create index if not exists products_store_name_idx on public.products(store_id, name);

create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  name text not null,
  phone text,
  credit_limit bigint not null default 0 check (credit_limit >= 0),
  balance bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, id)
);
create index if not exists customers_store_name_idx on public.customers(store_id, name);

create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  name text not null,
  phone text,
  balance bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, id)
);
create index if not exists suppliers_store_name_idx on public.suppliers(store_id, name);

create table if not exists public.sales (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  customer_id uuid,
  date_key date not null,
  subtotal bigint not null check (subtotal >= 0),
  discount bigint not null default 0 check (discount >= 0),
  total bigint not null check (total >= 0),
  cash_paid bigint not null default 0 check (cash_paid >= 0),
  credit_paid bigint not null default 0 check (credit_paid >= 0),
  status text not null default 'confirmed' check (status in ('confirmed','cancelled')),
  idempotency_key text not null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, id),
  unique (store_id, idempotency_key),
  foreign key (store_id, customer_id) references public.customers(store_id, id),
  check (cash_paid + credit_paid = total),
  check (discount <= subtotal)
);
create index if not exists sales_store_date_idx on public.sales(store_id, date_key desc);

create table if not exists public.sale_lines (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  sale_id uuid not null,
  product_id uuid not null,
  product_name_snapshot text not null,
  quantity numeric(20,0) not null check (quantity > 0),
  entered_quantity numeric(20,0) not null check (entered_quantity > 0),
  entered_unit text not null check (entered_unit in ('piece','carton','gram','kilogram','half_kilogram','quarter_kilogram')),
  conversion_factor_snapshot numeric(20,0),
  unit_price bigint not null check (unit_price >= 0),
  line_total bigint not null check (line_total >= 0),
  cost bigint not null default 0 check (cost >= 0),
  cost_known boolean not null default false,
  created_at timestamptz not null default now(),
  foreign key (store_id, sale_id) references public.sales(store_id, id) on delete restrict,
  foreign key (store_id, product_id) references public.products(store_id, id) on delete restrict
);
create index if not exists sale_lines_sale_idx on public.sale_lines(store_id, sale_id);

create table if not exists public.purchases (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  supplier_id uuid,
  date_key date not null,
  total bigint not null check (total >= 0),
  cash_paid bigint not null default 0 check (cash_paid >= 0),
  credit_paid bigint not null default 0 check (credit_paid >= 0),
  status text not null default 'confirmed' check (status in ('confirmed','cancelled')),
  idempotency_key text not null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, id),
  unique (store_id, idempotency_key),
  foreign key (store_id, supplier_id) references public.suppliers(store_id, id),
  check (cash_paid + credit_paid = total)
);
create index if not exists purchases_store_date_idx on public.purchases(store_id, date_key desc);

create table if not exists public.purchase_lines (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  purchase_id uuid not null,
  product_id uuid not null,
  product_name_snapshot text not null,
  quantity numeric(20,0) not null check (quantity > 0),
  entered_quantity numeric(20,0) not null check (entered_quantity > 0),
  entered_unit text not null check (entered_unit in ('piece','carton','gram','kilogram','half_kilogram','quarter_kilogram')),
  conversion_factor_snapshot numeric(20,0),
  unit_cost bigint not null check (unit_cost >= 0),
  line_total bigint not null check (line_total >= 0),
  created_at timestamptz not null default now(),
  foreign key (store_id, purchase_id) references public.purchases(store_id, id) on delete restrict,
  foreign key (store_id, product_id) references public.products(store_id, id) on delete restrict
);
create index if not exists purchase_lines_purchase_idx on public.purchase_lines(store_id, purchase_id);

create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  product_id uuid not null,
  date_key date not null,
  movement_type text not null check (movement_type in ('opening','purchase','sale','sale_return','purchase_return','damage','count','sale_cancel','purchase_cancel')),
  quantity_change numeric(20,0) not null,
  cost_impact bigint not null,
  reference_id uuid,
  note text,
  idempotency_key text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (store_id, product_id) references public.products(store_id, id) on delete restrict
);
create index if not exists stock_movements_store_product_date_idx on public.stock_movements(store_id, product_id, date_key desc);
create unique index if not exists stock_movements_store_idempotency_uq on public.stock_movements(store_id, idempotency_key) where idempotency_key is not null;

create table if not exists public.stock_counts (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  product_id uuid not null,
  date_key date not null,
  system_quantity numeric(20,0) not null,
  actual_quantity numeric(20,0) not null check (actual_quantity >= 0),
  difference numeric(20,0) not null,
  note text,
  idempotency_key text not null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (store_id, idempotency_key),
  foreign key (store_id, product_id) references public.products(store_id, id) on delete restrict
);

create table if not exists public.damages (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  product_id uuid not null,
  date_key date not null,
  quantity numeric(20,0) not null check (quantity > 0),
  cost bigint not null check (cost >= 0),
  note text,
  idempotency_key text not null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (store_id, idempotency_key),
  foreign key (store_id, product_id) references public.products(store_id, id) on delete restrict
);

create table if not exists public.debts (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  party_type text not null check (party_type in ('customer','supplier')),
  customer_id uuid,
  supplier_id uuid,
  reference_id uuid not null,
  original_amount bigint not null check (original_amount >= 0),
  remaining_amount bigint not null check (remaining_amount >= 0 and remaining_amount <= original_amount),
  date_key date not null,
  settled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, id),
  check (
    (party_type = 'customer' and customer_id is not null and supplier_id is null) or
    (party_type = 'supplier' and supplier_id is not null and customer_id is null)
  ),
  foreign key (store_id, customer_id) references public.customers(store_id, id),
  foreign key (store_id, supplier_id) references public.suppliers(store_id, id)
);
create index if not exists debts_store_party_idx on public.debts(store_id, party_type, date_key);
create index if not exists debts_store_open_idx on public.debts(store_id, settled) where settled = false;

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  date_key date not null,
  party_type text not null check (party_type in ('customer','supplier')),
  customer_id uuid,
  supplier_id uuid,
  amount bigint not null check (amount > 0),
  channel text,
  note text,
  idempotency_key text not null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (store_id, id),
  unique (store_id, idempotency_key),
  check (
    (party_type = 'customer' and customer_id is not null and supplier_id is null) or
    (party_type = 'supplier' and supplier_id is not null and customer_id is null)
  ),
  foreign key (store_id, customer_id) references public.customers(store_id, id),
  foreign key (store_id, supplier_id) references public.suppliers(store_id, id)
);
create index if not exists payments_store_date_idx on public.payments(store_id, date_key desc);

create table if not exists public.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  payment_id uuid not null,
  debt_id uuid not null references public.debts(id) on delete restrict,
  allocation_order integer not null check (allocation_order > 0),
  amount bigint not null check (amount > 0),
  created_at timestamptz not null default now(),
  unique (payment_id, allocation_order),
  foreign key (store_id, payment_id) references public.payments(store_id, id) on delete restrict
);
create index if not exists payment_allocations_debt_idx on public.payment_allocations(store_id, debt_id);

create table if not exists public.cash_accounts (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null unique references public.stores(id) on delete restrict,
  balance bigint not null default 0,
  opening_balance bigint not null default 0,
  opened_date_key date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.cash_movements (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  date_key date not null,
  movement_type text not null check (movement_type in ('sale','purchase','customer_payment','supplier_payment','expense','withdrawal','opening','sale_return','purchase_return','damage','stock_count','sale_cancel','purchase_cancel')),
  amount bigint not null check (amount >= 0),
  direction text not null check (direction in ('in','out')),
  reference_id uuid,
  description text not null,
  idempotency_key text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists cash_movements_store_date_idx on public.cash_movements(store_id, date_key desc);
create unique index if not exists cash_movements_store_idempotency_uq on public.cash_movements(store_id, idempotency_key) where idempotency_key is not null;

create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  date_key date not null,
  amount bigint not null check (amount > 0),
  category text not null,
  note text,
  idempotency_key text not null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (store_id, idempotency_key)
);
create index if not exists expenses_store_date_idx on public.expenses(store_id, date_key desc);

create table if not exists public.day_closes (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  date_key date not null,
  expected_cash bigint not null,
  actual_cash bigint not null,
  difference bigint not null,
  note text,
  idempotency_key text not null,
  closed_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (store_id, date_key),
  unique (store_id, idempotency_key)
);

create table if not exists public.sale_returns (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  sale_id uuid not null,
  date_key date not null,
  total_amount bigint not null check (total_amount >= 0),
  refund_mode text not null check (refund_mode in ('cash','credit')),
  idempotency_key text not null,
  reason text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (store_id, id),
  unique (store_id, idempotency_key),
  foreign key (store_id, sale_id) references public.sales(store_id, id) on delete restrict
);
create table if not exists public.sale_return_lines (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  sale_return_id uuid not null,
  sale_line_id uuid not null references public.sale_lines(id) on delete restrict,
  product_id uuid not null,
  quantity numeric(20,0) not null check (quantity > 0),
  amount bigint not null check (amount >= 0),
  cost bigint not null check (cost >= 0),
  created_at timestamptz not null default now(),
  foreign key (store_id, sale_return_id) references public.sale_returns(store_id, id) on delete restrict,
  foreign key (store_id, product_id) references public.products(store_id, id) on delete restrict
);

create table if not exists public.purchase_returns (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  purchase_id uuid not null,
  date_key date not null,
  total_amount bigint not null check (total_amount >= 0),
  idempotency_key text not null,
  reason text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (store_id, id),
  unique (store_id, idempotency_key),
  foreign key (store_id, purchase_id) references public.purchases(store_id, id) on delete restrict
);
create table if not exists public.purchase_return_lines (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  purchase_return_id uuid not null,
  purchase_line_id uuid not null references public.purchase_lines(id) on delete restrict,
  product_id uuid not null,
  quantity numeric(20,0) not null check (quantity > 0),
  amount bigint not null check (amount >= 0),
  created_at timestamptz not null default now(),
  foreign key (store_id, purchase_return_id) references public.purchase_returns(store_id, id) on delete restrict,
  foreign key (store_id, product_id) references public.products(store_id, id) on delete restrict
);

create table if not exists public.operation_requests (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  idempotency_key text not null,
  operation_type text not null,
  request_hash text not null,
  result_id uuid,
  status text not null default 'processing' check (status in ('processing','completed','failed')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (store_id, idempotency_key)
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  actor_user_id uuid references auth.users(id),
  action text not null,
  entity_type text not null,
  entity_id uuid,
  reason text,
  details jsonb not null default '{}'::jsonb,
  idempotency_key text,
  created_at timestamptz not null default now()
);
create index if not exists audit_logs_store_created_idx on public.audit_logs(store_id, created_at desc);

create table if not exists public.suspended_carts (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  name text not null,
  lines jsonb not null default '[]'::jsonb,
  discount bigint not null default 0 check (discount >= 0),
  customer_id uuid,
  suspended_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (store_id, customer_id) references public.customers(store_id, id)
);
create index if not exists suspended_carts_store_time_idx on public.suspended_carts(store_id, suspended_at desc);

-- Prevent cross-tenant references in allocation rows.
alter table public.payment_allocations
  add constraint payment_allocations_debt_same_store_fk
  foreign key (store_id, debt_id) references public.debts(store_id, id) on delete restrict;

-- Membership-based row security helper functions are not exposed to anonymous users.
revoke all on function public.is_store_member(uuid) from public, anon;
revoke all on function public.current_store_role(uuid) from public, anon;
grant execute on function public.is_store_member(uuid) to authenticated;
grant execute on function public.current_store_role(uuid) to authenticated;

alter table public.profiles enable row level security;
alter table public.profiles force row level security;
alter table public.stores enable row level security;
alter table public.stores force row level security;
alter table public.store_memberships enable row level security;
alter table public.store_memberships force row level security;

do $$
declare
  t text;
begin
  foreach t in array array[
    'products','customers','suppliers','sales','sale_lines','purchases','purchase_lines',
    'stock_movements','stock_counts','damages','debts','payments','payment_allocations',
    'cash_accounts','cash_movements','expenses','day_closes','sale_returns','sale_return_lines',
    'purchase_returns','purchase_return_lines','operation_requests','audit_logs','suspended_carts'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('drop policy if exists tenant_member_access on public.%I', t);
    execute format(
      'create policy tenant_member_access on public.%I for all to authenticated using (public.is_store_member(store_id)) with check (public.is_store_member(store_id))',
      t
    );
  end loop;
end $$;

drop policy if exists profile_self_access on public.profiles;
create policy profile_self_access on public.profiles
for all to authenticated
using (id = auth.uid())
with check (id = auth.uid());

drop policy if exists stores_member_read on public.stores;
create policy stores_member_read on public.stores
for select to authenticated
using (public.is_store_member(id));

drop policy if exists stores_owner_insert on public.stores;
create policy stores_owner_insert on public.stores
for insert to authenticated
with check (owner_user_id = auth.uid());

drop policy if exists stores_owner_update on public.stores;
create policy stores_owner_update on public.stores
for update to authenticated
using (owner_user_id = auth.uid())
with check (owner_user_id = auth.uid());

drop policy if exists memberships_read_self_or_owner on public.store_memberships;
create policy memberships_read_self_or_owner on public.store_memberships
for select to authenticated
using (user_id = auth.uid() or public.current_store_role(store_id) = 'owner');

drop policy if exists memberships_owner_manage on public.store_memberships;
create policy memberships_owner_manage on public.store_memberships
for all to authenticated
using (public.current_store_role(store_id) = 'owner')
with check (public.current_store_role(store_id) = 'owner');

-- No anonymous access to the new commercial schema.
revoke all on
  public.profiles, public.stores, public.store_memberships,
  public.products, public.customers, public.suppliers,
  public.sales, public.sale_lines, public.purchases, public.purchase_lines,
  public.stock_movements, public.stock_counts, public.damages,
  public.debts, public.payments, public.payment_allocations,
  public.cash_accounts, public.cash_movements, public.expenses, public.day_closes,
  public.sale_returns, public.sale_return_lines, public.purchase_returns,
  public.purchase_return_lines, public.operation_requests, public.audit_logs,
  public.suspended_carts
from anon;

grant select, insert, update, delete on
  public.profiles, public.stores, public.store_memberships,
  public.products, public.customers, public.suppliers,
  public.sales, public.sale_lines, public.purchases, public.purchase_lines,
  public.stock_movements, public.stock_counts, public.damages,
  public.debts, public.payments, public.payment_allocations,
  public.cash_accounts, public.cash_movements, public.expenses, public.day_closes,
  public.sale_returns, public.sale_return_lines, public.purchase_returns,
  public.purchase_return_lines, public.operation_requests, public.audit_logs,
  public.suspended_carts
to authenticated;

grant all on
  public.profiles, public.stores, public.store_memberships,
  public.products, public.customers, public.suppliers,
  public.sales, public.sale_lines, public.purchases, public.purchase_lines,
  public.stock_movements, public.stock_counts, public.damages,
  public.debts, public.payments, public.payment_allocations,
  public.cash_accounts, public.cash_movements, public.expenses, public.day_closes,
  public.sale_returns, public.sale_return_lines, public.purchase_returns,
  public.purchase_return_lines, public.operation_requests, public.audit_logs,
  public.suspended_carts
to service_role;

commit;
