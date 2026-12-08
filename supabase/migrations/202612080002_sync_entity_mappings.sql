-- Phase 10.3: server-side mapping for client-generated local UUIDs.
-- This migration is committed to Git only; it is not applied to any Supabase project.

begin;

create table if not exists public.sync_entity_mappings (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  entity_type text not null check (entity_type in (
    'product','customer','supplier','sale','purchase','debt','payment',
    'paymentAllocation','cashAccount','cashMovement','expense',
    'saleReturn','purchaseReturn','saleLine','purchaseLine',
    'saleReturnLine','purchaseReturnLine','damage','stockCount','stockMovement'
  )),
  local_entity_id uuid not null,
  remote_entity_id uuid not null,
  source_event_key text not null check (length(trim(source_event_key)) between 8 and 160),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, entity_type, local_entity_id),
  unique (store_id, entity_type, remote_entity_id)
);

create index if not exists sync_entity_mappings_store_type_idx
  on public.sync_entity_mappings(store_id, entity_type);

alter table public.sync_entity_mappings enable row level security;
alter table public.sync_entity_mappings force row level security;

drop policy if exists sync_entity_mappings_manager_read on public.sync_entity_mappings;
create policy sync_entity_mappings_manager_read
  on public.sync_entity_mappings
  for select to authenticated
  using (public.is_store_manager_or_owner(store_id));

revoke all on public.sync_entity_mappings from anon, authenticated;
grant select on public.sync_entity_mappings to authenticated;

create or replace function public.register_sync_entity_mapping(
  p_store_id uuid,
  p_entity_type text,
  p_local_entity_id uuid,
  p_remote_entity_id uuid,
  p_source_event_key text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_mapping_id uuid;
  v_existing_remote uuid;
  v_existing_local uuid;
  v_remote_exists boolean := false;
  v_now timestamptz := now();
begin
  if v_user_id is null then
    raise exception 'authentication_required';
  end if;

  if not public.is_store_member(p_store_id) then
    raise exception 'store_access_denied';
  end if;

  if p_entity_type is null or p_entity_type not in (
    'product','customer','supplier','sale','purchase','debt','payment',
    'paymentAllocation','cashAccount','cashMovement','expense',
    'saleReturn','purchaseReturn','saleLine','purchaseLine',
    'saleReturnLine','purchaseReturnLine','damage','stockCount','stockMovement'
  ) or p_local_entity_id is null or p_remote_entity_id is null
     or length(trim(coalesce(p_source_event_key,''))) < 8
     or length(p_source_event_key) > 160 then
    raise exception 'invalid_sync_entity_mapping';
  end if;

  case p_entity_type
    when 'product' then select exists(select 1 from public.products where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    when 'customer' then select exists(select 1 from public.customers where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    when 'supplier' then select exists(select 1 from public.suppliers where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    when 'sale' then select exists(select 1 from public.sales where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    when 'purchase' then select exists(select 1 from public.purchases where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    when 'saleLine' then select exists(select 1 from public.sale_lines where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    when 'purchaseLine' then select exists(select 1 from public.purchase_lines where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    when 'saleReturn' then select exists(select 1 from public.sale_returns where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    when 'purchaseReturn' then select exists(select 1 from public.purchase_returns where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    when 'saleReturnLine' then select exists(select 1 from public.sale_return_lines where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    when 'purchaseReturnLine' then select exists(select 1 from public.purchase_return_lines where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    when 'debt' then select exists(select 1 from public.debts where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    when 'payment' then select exists(select 1 from public.payments where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    when 'paymentAllocation' then select exists(select 1 from public.payment_allocations where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    when 'cashAccount' then select exists(select 1 from public.cash_accounts where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    when 'cashMovement' then select exists(select 1 from public.cash_movements where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    when 'expense' then select exists(select 1 from public.expenses where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    when 'damage' then select exists(select 1 from public.damages where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    when 'stockCount' then select exists(select 1 from public.stock_counts where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    when 'stockMovement' then select exists(select 1 from public.stock_movements where id = p_remote_entity_id and store_id = p_store_id) into v_remote_exists;
    else v_remote_exists := false;
  end case;

  if not v_remote_exists then
    raise exception 'remote_sync_entity_not_found_in_store';
  end if;

  insert into public.sync_entity_mappings(
    store_id, entity_type, local_entity_id, remote_entity_id,
    source_event_key, created_by, created_at, updated_at
  ) values (
    p_store_id, p_entity_type, p_local_entity_id, p_remote_entity_id,
    p_source_event_key, v_user_id, v_now, v_now
  ) on conflict do nothing;

  select id, remote_entity_id
    into v_mapping_id, v_existing_remote
  from public.sync_entity_mappings
  where store_id = p_store_id
    and entity_type = p_entity_type
    and local_entity_id = p_local_entity_id
  for update;

  if v_mapping_id is not null then
    if v_existing_remote <> p_remote_entity_id then
      raise exception 'local_entity_already_mapped_to_different_remote_id';
    end if;
    return v_mapping_id;
  end if;

  select local_entity_id
    into v_existing_local
  from public.sync_entity_mappings
  where store_id = p_store_id
    and entity_type = p_entity_type
    and remote_entity_id = p_remote_entity_id;

  if v_existing_local is not null then
    raise exception 'remote_entity_already_mapped_to_different_local_id';
  end if;

  raise exception 'sync_entity_mapping_conflict';
end;
$$;

revoke all on function public.register_sync_entity_mapping(uuid,text,uuid,uuid,text) from public, anon;
grant execute on function public.register_sync_entity_mapping(uuid,text,uuid,uuid,text) to authenticated;

commit;
