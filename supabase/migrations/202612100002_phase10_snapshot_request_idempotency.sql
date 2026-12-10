-- Phase 10: durable snapshot request identity independent of expiring payload rows.
-- Forward-only: historical snapshot migrations are intentionally untouched.
begin;

-- CREATE SCHEMA intentionally fails if private already exists; review its owner/ACLs separately.

create schema phase10_private authorization postgres;
revoke all on schema phase10_private from public, anon, authenticated;

create table if not exists phase10_private.store_snapshot_requests (
  store_id uuid not null references public.stores(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  request_key text not null check (length(trim(request_key)) between 8 and 160),
  snapshot_id uuid,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  status text not null check (status in ('active','finished')),
  primary key (store_id,user_id,request_key)
);

alter table phase10_private.store_snapshot_requests enable row level security;
alter table phase10_private.store_snapshot_requests force row level security;
revoke all on phase10_private.store_snapshot_requests from public, anon, authenticated;

-- Preserve all request identities still represented by snapshot rows.
insert into phase10_private.store_snapshot_requests(
  store_id,user_id,request_key,snapshot_id,created_at,expires_at,status
)
select store_id,user_id,request_key,id,created_at,expires_at,'active'
from public.store_sync_snapshots
on conflict (store_id,user_id,request_key) do nothing;

create or replace function public.begin_store_snapshot(
  p_store_id uuid,
  p_request_key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $snapshot$
declare
  v_user_id uuid := auth.uid();
  v_snapshot_id uuid;
  v_total_rows bigint;
  v_created_at timestamptz;
  v_expires_at timestamptz;
  v_base_revision bigint;
  v_request_expires_at timestamptz;
  v_request_status text;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then
    raise exception 'store_access_denied' using errcode = '42501';
  end if;
  if p_request_key is null or length(trim(p_request_key)) < 8
     or length(p_request_key) > 160 then
    raise exception 'invalid_snapshot_request_key' using errcode = '22023';
  end if;

  -- Serialize the complete request identity. Hash collisions only over-serialize;
  -- the durable unique key remains the authority.
  perform pg_advisory_xact_lock(hashtextextended(
    p_store_id::text || ':' || v_user_id::text || ':' || p_request_key, 0
  ));

  select snapshot_id, expires_at, status
    into v_snapshot_id, v_request_expires_at, v_request_status
  from phase10_private.store_snapshot_requests
  where store_id=p_store_id and user_id=v_user_id and request_key=p_request_key
  for update;

  if found then
    if v_request_status <> 'active' then
      raise exception 'snapshot_request_finished' using errcode = 'P0002';
    end if;
    if v_request_expires_at <= now() then
      raise exception 'snapshot_request_expired' using errcode = 'P0002';
    end if;
    select id,total_rows,created_at,expires_at,base_revision
      into v_snapshot_id,v_total_rows,v_created_at,v_expires_at,v_base_revision
    from public.store_sync_snapshots
    where id=v_snapshot_id and store_id=p_store_id and user_id=v_user_id
      and expires_at > now()
    for update;
    if not found then
      raise exception 'snapshot_request_expired' using errcode = 'P0002';
    end if;
    return jsonb_build_object(
      'snapshot_id',v_snapshot_id,
      'store_id',p_store_id,
      'total_rows',v_total_rows,
      'base_revision',v_base_revision,
      'created_at',v_created_at,
      'expires_at',v_expires_at
    );
  end if;

  v_created_at := now();
  v_request_expires_at := v_created_at + interval '24 hours';
  insert into phase10_private.store_snapshot_requests(
    store_id,user_id,request_key,created_at,expires_at,status
  ) values (
    p_store_id,v_user_id,p_request_key,v_created_at,v_request_expires_at,'active'
  );

  -- Expired snapshot payloads may be purged, but their request tombstones remain.
  delete from public.store_sync_snapshots where expires_at <= now();

  insert into public.store_sync_snapshots(
    store_id,user_id,request_key,created_at,expires_at
  ) values (
    p_store_id,v_user_id,p_request_key,v_created_at,v_request_expires_at
  ) returning id into v_snapshot_id;

  insert into public.store_sync_state(store_id,revision)
  values (p_store_id,0)
  on conflict (store_id) do nothing;

  select revision into v_base_revision
  from public.store_sync_state
  where store_id=p_store_id
  for update;

  insert into public.store_sync_snapshot_rows(
    snapshot_id,ordinal,entity_type,entity_id,row_data
  )
  select
    v_snapshot_id,
    row_number() over(order by source.entity_type,source.entity_id),
    source.entity_type,
    source.entity_id,
    source.row_data
  from (
    select 'store'::text as entity_type, s.id as entity_id,
      to_jsonb(s) || jsonb_build_object('role',public.current_store_role(s.id)) as row_data
    from public.stores s where s.id=p_store_id
    union all select 'product',t.id,to_jsonb(t) from public.products t where t.store_id=p_store_id
    union all select 'customer',t.id,to_jsonb(t) from public.customers t where t.store_id=p_store_id
    union all select 'supplier',t.id,to_jsonb(t) from public.suppliers t where t.store_id=p_store_id
    union all select 'cashAccount',t.id,to_jsonb(t) from public.cash_accounts t where t.store_id=p_store_id
    union all select 'cashMovement',t.id,to_jsonb(t) from public.cash_movements t where t.store_id=p_store_id
    union all select 'expense',t.id,to_jsonb(t) from public.expenses t where t.store_id=p_store_id
    union all select 'sale',t.id,to_jsonb(t) from public.sales t where t.store_id=p_store_id
    union all select 'saleLine',t.id,to_jsonb(t) from public.sale_lines t where t.store_id=p_store_id
    union all select 'purchase',t.id,to_jsonb(t) from public.purchases t where t.store_id=p_store_id
    union all select 'purchaseLine',t.id,to_jsonb(t) from public.purchase_lines t where t.store_id=p_store_id
    union all select 'debt',t.id,to_jsonb(t) from public.debts t where t.store_id=p_store_id
    union all select 'payment',t.id,to_jsonb(t) from public.payments t where t.store_id=p_store_id
    union all select 'paymentAllocation',t.id,to_jsonb(t) from public.payment_allocations t where t.store_id=p_store_id
    union all select 'stockMovement',t.id,to_jsonb(t) from public.stock_movements t where t.store_id=p_store_id
    union all select 'stockCount',t.id,to_jsonb(t) from public.stock_counts t where t.store_id=p_store_id
    union all select 'damage',t.id,to_jsonb(t) from public.damages t where t.store_id=p_store_id
    union all select 'saleReturn',t.id,to_jsonb(t) from public.sale_returns t where t.store_id=p_store_id
    union all select 'saleReturnLine',t.id,to_jsonb(t) from public.sale_return_lines t where t.store_id=p_store_id
    union all select 'purchaseReturn',t.id,to_jsonb(t) from public.purchase_returns t where t.store_id=p_store_id
    union all select 'purchaseReturnLine',t.id,to_jsonb(t) from public.purchase_return_lines t where t.store_id=p_store_id
    union all select 'dayClose',t.id,to_jsonb(t) from public.day_closes t where t.store_id=p_store_id
    union all select 'suspendedCart',t.id,to_jsonb(t) from public.suspended_carts t where t.store_id=p_store_id
    union all select 'syncEntityMapping',t.id,to_jsonb(t) from public.sync_entity_mappings t where t.store_id=p_store_id
  ) source;

  get diagnostics v_total_rows = row_count;
  if v_total_rows > 100000 then
    raise exception 'snapshot_row_limit_exceeded' using errcode = '54000';
  end if;

  update public.store_sync_snapshots
  set total_rows=v_total_rows,base_revision=v_base_revision
  where id=v_snapshot_id
  returning total_rows,created_at,expires_at
    into v_total_rows,v_created_at,v_expires_at;

  update phase10_private.store_snapshot_requests
  set snapshot_id=v_snapshot_id
  where store_id=p_store_id and user_id=v_user_id and request_key=p_request_key;

  return jsonb_build_object(
    'snapshot_id',v_snapshot_id,
    'store_id',p_store_id,
    'total_rows',v_total_rows,
    'base_revision',v_base_revision,
    'created_at',v_created_at,
    'expires_at',v_expires_at
  );
end;
$snapshot$;

create or replace function public.finish_store_snapshot(p_snapshot_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_store_id uuid;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  select store_id into v_store_id
  from public.store_sync_snapshots
  where id=p_snapshot_id and user_id=v_user_id;
  if not found then
    return false;
  end if;
  if not public.is_store_member(v_store_id) then
    raise exception 'store_access_denied' using errcode = '42501';
  end if;

  update phase10_private.store_snapshot_requests
  set status='finished'
  where snapshot_id=p_snapshot_id and user_id=v_user_id;

  delete from public.store_sync_snapshots
  where id=p_snapshot_id and user_id=v_user_id;
  return true;
end;
$$;

alter function public.begin_store_snapshot(uuid,text) owner to postgres;
alter function public.finish_store_snapshot(uuid) owner to postgres;
revoke all on function public.begin_store_snapshot(uuid,text) from public,anon;
revoke all on function public.finish_store_snapshot(uuid) from public,anon;
grant execute on function public.begin_store_snapshot(uuid,text) to authenticated;
grant execute on function public.finish_store_snapshot(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
