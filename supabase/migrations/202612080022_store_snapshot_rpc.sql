-- Phase 10.31: immutable, paginated store snapshot for new-device restore.
-- Snapshot rows are materialized in one SQL statement so later writes cannot
-- change pages already created. This is the server half of Pull/Hydration.

begin;

create table if not exists public.store_sync_snapshots (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  request_key text not null check (length(trim(request_key)) between 8 and 160),
  total_rows bigint not null default 0 check (total_rows >= 0),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  unique (store_id, user_id, request_key)
);

create table if not exists public.store_sync_snapshot_rows (
  snapshot_id uuid not null references public.store_sync_snapshots(id) on delete cascade,
  ordinal bigint not null check (ordinal > 0),
  entity_type text not null,
  entity_id uuid not null,
  row_data jsonb not null,
  primary key (snapshot_id, ordinal),
  unique (snapshot_id, entity_type, entity_id)
);

create index if not exists store_sync_snapshots_expiry_idx
  on public.store_sync_snapshots(expires_at);
create index if not exists store_sync_snapshot_rows_entity_idx
  on public.store_sync_snapshot_rows(snapshot_id, entity_type, entity_id);

alter table public.store_sync_snapshots enable row level security;
alter table public.store_sync_snapshots force row level security;
alter table public.store_sync_snapshot_rows enable row level security;
alter table public.store_sync_snapshot_rows force row level security;

revoke all on public.store_sync_snapshots, public.store_sync_snapshot_rows
  from public, anon, authenticated;

create or replace function public.begin_store_snapshot(
  p_store_id uuid,
  p_request_key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_snapshot_id uuid;
  v_total_rows bigint;
  v_created_at timestamptz;
  v_expires_at timestamptz;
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

  delete from public.store_sync_snapshots where expires_at <= now();

  insert into public.store_sync_snapshots(store_id,user_id,request_key)
  values (p_store_id,v_user_id,p_request_key)
  on conflict (store_id,user_id,request_key) do nothing
  returning id into v_snapshot_id;

  if v_snapshot_id is null then
    select id,total_rows,created_at,expires_at
      into v_snapshot_id,v_total_rows,v_created_at,v_expires_at
    from public.store_sync_snapshots
    where store_id=p_store_id and user_id=v_user_id and request_key=p_request_key
      and expires_at > now()
    for update;
    if not found then
      raise exception 'snapshot_request_unavailable' using errcode = '40001';
    end if;
    return jsonb_build_object(
      'snapshot_id',v_snapshot_id,
      'store_id',p_store_id,
      'total_rows',v_total_rows,
      'created_at',v_created_at,
      'expires_at',v_expires_at
    );
  end if;

  -- One INSERT...SELECT freezes every selected table row under one statement snapshot.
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

    union all
    select 'product',t.id,to_jsonb(t) from public.products t where t.store_id=p_store_id
    union all
    select 'customer',t.id,to_jsonb(t) from public.customers t where t.store_id=p_store_id
    union all
    select 'supplier',t.id,to_jsonb(t) from public.suppliers t where t.store_id=p_store_id
    union all
    select 'cashAccount',t.id,to_jsonb(t) from public.cash_accounts t where t.store_id=p_store_id
    union all
    select 'cashMovement',t.id,to_jsonb(t) from public.cash_movements t where t.store_id=p_store_id
    union all
    select 'expense',t.id,to_jsonb(t) from public.expenses t where t.store_id=p_store_id
    union all
    select 'sale',t.id,to_jsonb(t) from public.sales t where t.store_id=p_store_id
    union all
    select 'saleLine',t.id,to_jsonb(t) from public.sale_lines t where t.store_id=p_store_id
    union all
    select 'purchase',t.id,to_jsonb(t) from public.purchases t where t.store_id=p_store_id
    union all
    select 'purchaseLine',t.id,to_jsonb(t) from public.purchase_lines t where t.store_id=p_store_id
    union all
    select 'debt',t.id,to_jsonb(t) from public.debts t where t.store_id=p_store_id
    union all
    select 'payment',t.id,to_jsonb(t) from public.payments t where t.store_id=p_store_id
    union all
    select 'paymentAllocation',t.id,to_jsonb(t) from public.payment_allocations t where t.store_id=p_store_id
    union all
    select 'stockMovement',t.id,to_jsonb(t) from public.stock_movements t where t.store_id=p_store_id
    union all
    select 'stockCount',t.id,to_jsonb(t) from public.stock_counts t where t.store_id=p_store_id
    union all
    select 'damage',t.id,to_jsonb(t) from public.damages t where t.store_id=p_store_id
    union all
    select 'saleReturn',t.id,to_jsonb(t) from public.sale_returns t where t.store_id=p_store_id
    union all
    select 'saleReturnLine',t.id,to_jsonb(t) from public.sale_return_lines t where t.store_id=p_store_id
    union all
    select 'purchaseReturn',t.id,to_jsonb(t) from public.purchase_returns t where t.store_id=p_store_id
    union all
    select 'purchaseReturnLine',t.id,to_jsonb(t) from public.purchase_return_lines t where t.store_id=p_store_id
    union all
    select 'dayClose',t.id,to_jsonb(t) from public.day_closes t where t.store_id=p_store_id
    union all
    select 'suspendedCart',t.id,to_jsonb(t) from public.suspended_carts t where t.store_id=p_store_id
    union all
    select 'syncEntityMapping',t.id,to_jsonb(t) from public.sync_entity_mappings t where t.store_id=p_store_id
  ) source;

  get diagnostics v_total_rows = row_count;
  if v_total_rows > 100000 then
    raise exception 'snapshot_row_limit_exceeded' using errcode = '54000';
  end if;

  update public.store_sync_snapshots
  set total_rows=v_total_rows
  where id=v_snapshot_id
  returning total_rows,created_at,expires_at
    into v_total_rows,v_created_at,v_expires_at;

  return jsonb_build_object(
    'snapshot_id',v_snapshot_id,
    'store_id',p_store_id,
    'total_rows',v_total_rows,
    'created_at',v_created_at,
    'expires_at',v_expires_at
  );
end;
$$;

create or replace function public.read_store_snapshot(
  p_snapshot_id uuid,
  p_after_ordinal bigint default 0,
  p_page_size integer default 100
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_session public.store_sync_snapshots%rowtype;
  v_rows jsonb;
  v_next_ordinal bigint;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  if p_snapshot_id is null or p_after_ordinal is null or p_after_ordinal < 0
     or p_page_size is null or p_page_size not between 1 and 500 then
    raise exception 'invalid_snapshot_page_request' using errcode = '22023';
  end if;

  select * into v_session
  from public.store_sync_snapshots
  where id=p_snapshot_id and user_id=v_user_id and expires_at > now();
  if not found then
    raise exception 'snapshot_not_found_or_expired' using errcode = 'P0002';
  end if;
  if not public.is_store_member(v_session.store_id) then
    raise exception 'store_access_denied' using errcode = '42501';
  end if;
  if p_after_ordinal > v_session.total_rows then
    raise exception 'snapshot_cursor_out_of_range' using errcode = '22023';
  end if;

  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'ordinal',page.ordinal,
        'entity_type',page.entity_type,
        'entity_id',page.entity_id,
        'row_data',page.row_data
      ) order by page.ordinal
    ),'[]'::jsonb),
    coalesce(max(page.ordinal),p_after_ordinal)
  into v_rows,v_next_ordinal
  from (
    select ordinal,entity_type,entity_id,row_data
    from public.store_sync_snapshot_rows
    where snapshot_id=p_snapshot_id and ordinal > p_after_ordinal
    order by ordinal
    limit p_page_size
  ) page;

  return jsonb_build_object(
    'snapshot_id',v_session.id,
    'store_id',v_session.store_id,
    'total_rows',v_session.total_rows,
    'rows',v_rows,
    'next_ordinal',v_next_ordinal,
    'done',(v_next_ordinal >= v_session.total_rows),
    'expires_at',v_session.expires_at
  );
end;
$$;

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
  delete from public.store_sync_snapshots where id=p_snapshot_id and user_id=v_user_id;
  return true;
end;
$$;

alter function public.begin_store_snapshot(uuid,text) owner to postgres;
alter function public.read_store_snapshot(uuid,bigint,integer) owner to postgres;
alter function public.finish_store_snapshot(uuid) owner to postgres;

revoke all on function public.begin_store_snapshot(uuid,text) from public,anon;
revoke all on function public.read_store_snapshot(uuid,bigint,integer) from public,anon;
revoke all on function public.finish_store_snapshot(uuid) from public,anon;
grant execute on function public.begin_store_snapshot(uuid,text) to authenticated;
grant execute on function public.read_store_snapshot(uuid,bigint,integer) to authenticated;
grant execute on function public.finish_store_snapshot(uuid) to authenticated;

commit;

notify pgrst, 'reload schema';
