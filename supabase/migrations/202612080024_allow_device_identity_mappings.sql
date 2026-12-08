-- Allow multiple devices to map different local UUIDs to the same remote row.
-- A restored device uses the remote UUID locally; existing devices retain their
-- own local UUID mapping. Snapshot creation seeds the identity mapping atomically.

begin;

alter table public.sync_entity_mappings
  drop constraint if exists sync_entity_mappings_store_id_entity_type_remote_entity_id_key;

create index if not exists sync_entity_mappings_remote_lookup_idx
  on public.sync_entity_mappings(store_id,entity_type,remote_entity_id);

create or replace function public.seed_snapshot_identity_mappings()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null or new.user_id <> v_user_id
     or not public.is_store_member(new.store_id) then
    raise exception 'store_access_denied' using errcode = '42501';
  end if;

  with entities(entity_type,entity_id) as (
    select 'product'::text,id from public.products where store_id=new.store_id
    union all select 'customer',id from public.customers where store_id=new.store_id
    union all select 'supplier',id from public.suppliers where store_id=new.store_id
    union all select 'sale',id from public.sales where store_id=new.store_id
    union all select 'purchase',id from public.purchases where store_id=new.store_id
    union all select 'debt',id from public.debts where store_id=new.store_id
    union all select 'payment',id from public.payments where store_id=new.store_id
    union all select 'paymentAllocation',id from public.payment_allocations where store_id=new.store_id
    union all select 'cashAccount',id from public.cash_accounts where store_id=new.store_id
    union all select 'cashMovement',id from public.cash_movements where store_id=new.store_id
    union all select 'expense',id from public.expenses where store_id=new.store_id
    union all select 'saleReturn',id from public.sale_returns where store_id=new.store_id
    union all select 'purchaseReturn',id from public.purchase_returns where store_id=new.store_id
    union all select 'saleLine',id from public.sale_lines where store_id=new.store_id
    union all select 'purchaseLine',id from public.purchase_lines where store_id=new.store_id
    union all select 'saleReturnLine',id from public.sale_return_lines where store_id=new.store_id
    union all select 'purchaseReturnLine',id from public.purchase_return_lines where store_id=new.store_id
    union all select 'damage',id from public.damages where store_id=new.store_id
    union all select 'stockCount',id from public.stock_counts where store_id=new.store_id
    union all select 'stockMovement',id from public.stock_movements where store_id=new.store_id
  )
  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  )
  select
    new.store_id,
    e.entity_type,
    e.entity_id,
    e.entity_id,
    'snapshot-identity-'||e.entity_type||'-'||e.entity_id::text,
    v_user_id
  from entities e
  on conflict (store_id,entity_type,local_entity_id) do nothing;

  if exists (
    with entities(entity_type,entity_id) as (
      select 'product'::text,id from public.products where store_id=new.store_id
      union all select 'customer',id from public.customers where store_id=new.store_id
      union all select 'supplier',id from public.suppliers where store_id=new.store_id
      union all select 'sale',id from public.sales where store_id=new.store_id
      union all select 'purchase',id from public.purchases where store_id=new.store_id
      union all select 'debt',id from public.debts where store_id=new.store_id
      union all select 'payment',id from public.payments where store_id=new.store_id
      union all select 'paymentAllocation',id from public.payment_allocations where store_id=new.store_id
      union all select 'cashAccount',id from public.cash_accounts where store_id=new.store_id
      union all select 'cashMovement',id from public.cash_movements where store_id=new.store_id
      union all select 'expense',id from public.expenses where store_id=new.store_id
      union all select 'saleReturn',id from public.sale_returns where store_id=new.store_id
      union all select 'purchaseReturn',id from public.purchase_returns where store_id=new.store_id
      union all select 'saleLine',id from public.sale_lines where store_id=new.store_id
      union all select 'purchaseLine',id from public.purchase_lines where store_id=new.store_id
      union all select 'saleReturnLine',id from public.sale_return_lines where store_id=new.store_id
      union all select 'purchaseReturnLine',id from public.purchase_return_lines where store_id=new.store_id
      union all select 'damage',id from public.damages where store_id=new.store_id
      union all select 'stockCount',id from public.stock_counts where store_id=new.store_id
      union all select 'stockMovement',id from public.stock_movements where store_id=new.store_id
    )
    select 1
    from entities e
    join public.sync_entity_mappings m
      on m.store_id=new.store_id
     and m.entity_type=e.entity_type
     and m.local_entity_id=e.entity_id
    where m.remote_entity_id <> e.entity_id
  ) then
    raise exception 'snapshot_identity_mapping_conflict' using errcode = '23505';
  end if;

  return new;
end;
$$;

alter function public.seed_snapshot_identity_mappings() owner to postgres;
revoke all on function public.seed_snapshot_identity_mappings() from public,anon,authenticated;

drop trigger if exists seed_snapshot_identity_mappings on public.store_sync_snapshots;
create trigger seed_snapshot_identity_mappings
after insert on public.store_sync_snapshots
for each row execute function public.seed_snapshot_identity_mappings();

commit;

notify pgrst, 'reload schema';
