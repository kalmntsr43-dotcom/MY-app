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

-- Writes remain intentionally unavailable until each event RPC can prove
-- the remote row was created by the matching idempotent operation request.

commit;
