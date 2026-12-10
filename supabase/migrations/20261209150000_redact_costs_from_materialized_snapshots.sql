-- Protect cost/valuation data in both newly materialized and legacy sync snapshots.
begin;

create or replace function public.redact_store_sync_row(
  p_entity_type text,
  p_row_data jsonb,
  p_manager_access boolean
)
returns jsonb
language sql
immutable
set search_path = pg_catalog, public
as $$
  select case
    when p_manager_access or p_row_data is null then p_row_data
    when p_entity_type = 'product' then
      (p_row_data - array['last_known_cost','stock_value'])
      || jsonb_build_object('last_known_cost',0,'stock_value',0)
    when p_entity_type = 'productVariant' then
      (p_row_data - array['unit_cost','stock_value'])
      || jsonb_build_object('unit_cost',0,'stock_value',0)
    when p_entity_type = 'purchaseLine' then
      (p_row_data - 'unit_cost') || jsonb_build_object('unit_cost',0)
    when p_entity_type = 'saleLine' then
      (p_row_data - array['cost','cost_known'])
      || jsonb_build_object('cost',0,'cost_known',false)
    when p_entity_type = 'saleReturnLine' then
      (p_row_data - 'cost') || jsonb_build_object('cost',0)
    when p_entity_type = 'damage' then
      (p_row_data - 'cost') || jsonb_build_object('cost',0)
    when p_entity_type = 'stockMovement' then
      (p_row_data - 'cost_impact') || jsonb_build_object('cost_impact',0)
    else p_row_data
  end;
$$;
revoke all on function public.redact_store_sync_row(text,jsonb,boolean) from public, anon, authenticated;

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
  v_base_revision bigint;
  v_manager_access boolean;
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

  v_manager_access := coalesce(public.current_store_role(p_store_id) in ('owner','manager'),false);

  delete from public.store_sync_snapshots where expires_at <= now();

  insert into public.store_sync_snapshots(store_id,user_id,request_key)
  values (p_store_id,v_user_id,p_request_key)
  on conflict (store_id,user_id,request_key) do nothing
  returning id into v_snapshot_id;

  if v_snapshot_id is null then
    select id,total_rows,created_at,expires_at,base_revision
      into v_snapshot_id,v_total_rows,v_created_at,v_expires_at,v_base_revision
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
      'base_revision',v_base_revision,
      'created_at',v_created_at,
      'expires_at',v_expires_at
    );
  end if;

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
    public.redact_store_sync_row(source.entity_type,source.row_data,v_manager_access)
  from (
    select 'store'::text as entity_type, s.id as entity_id,
      to_jsonb(s) || jsonb_build_object('role',public.current_store_role(s.id)) as row_data
    from public.stores s where s.id=p_store_id
    union all select 'product',t.id,to_jsonb(t) from public.products t where t.store_id=p_store_id
    union all select 'productVariant',t.id,to_jsonb(t) from public.product_variants t where t.store_id=p_store_id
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

  return jsonb_build_object(
    'snapshot_id',v_snapshot_id,
    'store_id',p_store_id,
    'total_rows',v_total_rows,
    'base_revision',v_base_revision,
    'created_at',v_created_at,
    'expires_at',v_expires_at
  );
end;
$$;
alter function public.begin_store_snapshot(uuid,text) owner to postgres;
revoke all on function public.begin_store_snapshot(uuid,text) from public, anon;
grant execute on function public.begin_store_snapshot(uuid,text) to authenticated;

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
  v_manager_access boolean;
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

  v_manager_access := coalesce(public.current_store_role(v_session.store_id) in ('owner','manager'),false);

  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'ordinal',page.ordinal,
        'entity_type',page.entity_type,
        'entity_id',page.entity_id,
        'row_data',public.redact_store_sync_row(page.entity_type,page.row_data,v_manager_access)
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
    'base_revision',v_session.base_revision,
    'rows',v_rows,
    'next_ordinal',v_next_ordinal,
    'done',(v_next_ordinal >= v_session.total_rows),
    'expires_at',v_session.expires_at
  );
end;
$$;
alter function public.read_store_snapshot(uuid,bigint,integer) owner to postgres;
revoke all on function public.read_store_snapshot(uuid,bigint,integer) from public, anon;
grant execute on function public.read_store_snapshot(uuid,bigint,integer) to authenticated;

commit;
notify pgrst, 'reload schema';
