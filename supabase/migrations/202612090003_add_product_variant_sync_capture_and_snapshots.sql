CREATE OR REPLACE FUNCTION public.capture_store_sync_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_row jsonb;
  v_store_id uuid;
  v_entity_id uuid;
  v_entity_type text;
  v_operation text;
  v_transaction_id bigint := txid_current();
  v_revision bigint;
  v_sequence integer;
begin
  if tg_op = 'DELETE' then
    v_row := to_jsonb(old);
    v_operation := 'delete';
  else
    v_row := to_jsonb(new);
    v_operation := 'upsert';
  end if;

  if tg_table_name = 'stores' then
    v_store_id := (v_row->>'id')::uuid;
  else
    v_store_id := (v_row->>'store_id')::uuid;
  end if;
  v_entity_id := (v_row->>'id')::uuid;

  if v_store_id is null or v_entity_id is null then
    raise exception 'sync_change_missing_identity' using errcode = '23502';
  end if;

  if tg_table_name = 'stores' then v_entity_type := 'store';
  elsif tg_table_name = 'products' then v_entity_type := 'product';
  elsif tg_table_name = 'product_variants' then v_entity_type := 'productVariant';
  elsif tg_table_name = 'customers' then v_entity_type := 'customer';
  elsif tg_table_name = 'suppliers' then v_entity_type := 'supplier';
  elsif tg_table_name = 'cash_accounts' then v_entity_type := 'cashAccount';
  elsif tg_table_name = 'cash_movements' then v_entity_type := 'cashMovement';
  elsif tg_table_name = 'expenses' then v_entity_type := 'expense';
  elsif tg_table_name = 'sales' then v_entity_type := 'sale';
  elsif tg_table_name = 'sale_lines' then v_entity_type := 'saleLine';
  elsif tg_table_name = 'purchases' then v_entity_type := 'purchase';
  elsif tg_table_name = 'purchase_lines' then v_entity_type := 'purchaseLine';
  elsif tg_table_name = 'debts' then v_entity_type := 'debt';
  elsif tg_table_name = 'payments' then v_entity_type := 'payment';
  elsif tg_table_name = 'payment_allocations' then v_entity_type := 'paymentAllocation';
  elsif tg_table_name = 'stock_movements' then v_entity_type := 'stockMovement';
  elsif tg_table_name = 'stock_counts' then v_entity_type := 'stockCount';
  elsif tg_table_name = 'damages' then v_entity_type := 'damage';
  elsif tg_table_name = 'sale_returns' then v_entity_type := 'saleReturn';
  elsif tg_table_name = 'sale_return_lines' then v_entity_type := 'saleReturnLine';
  elsif tg_table_name = 'purchase_returns' then v_entity_type := 'purchaseReturn';
  elsif tg_table_name = 'purchase_return_lines' then v_entity_type := 'purchaseReturnLine';
  elsif tg_table_name = 'day_closes' then v_entity_type := 'dayClose';
  elsif tg_table_name = 'suspended_carts' then v_entity_type := 'suspendedCart';
  else
    raise exception 'sync_change_table_not_supported: %', tg_table_name
      using errcode = '0A000';
  end if;

  insert into public.store_sync_state(store_id, revision)
  values (v_store_id, 0)
  on conflict (store_id) do nothing;

  select revision into v_revision
  from public.store_sync_state
  where store_id = v_store_id
  for update;

  select revision into v_revision
  from public.store_sync_transactions
  where store_id = v_store_id and transaction_id = v_transaction_id;

  if not found then
    update public.store_sync_state
    set revision = revision + 1, updated_at = now()
    where store_id = v_store_id
    returning revision into v_revision;

    insert into public.store_sync_transactions(store_id, revision, transaction_id)
    values (v_store_id, v_revision, v_transaction_id);
  end if;

  select coalesce(max(sequence_no), 0) + 1 into v_sequence
  from public.store_sync_change_log
  where store_id = v_store_id and revision = v_revision;

  insert into public.store_sync_change_log(
    store_id, revision, sequence_no, entity_type, entity_id, operation, row_data
  ) values (
    v_store_id, v_revision, v_sequence, v_entity_type, v_entity_id, v_operation, v_row
  );

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$function$;

DROP TRIGGER IF EXISTS trg_capture_store_sync_change ON public.product_variants;
CREATE TRIGGER trg_capture_store_sync_change
AFTER INSERT OR UPDATE OR DELETE ON public.product_variants
FOR EACH ROW EXECUTE FUNCTION public.capture_store_sync_change();

CREATE OR REPLACE FUNCTION public.begin_store_snapshot(p_store_id uuid, p_request_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_snapshot_id uuid;
  v_total_rows bigint;
  v_created_at timestamptz;
  v_expires_at timestamptz;
  v_base_revision bigint;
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
      'snapshot_id',v_snapshot_id,'store_id',p_store_id,'total_rows',v_total_rows,
      'base_revision',v_base_revision,'created_at',v_created_at,'expires_at',v_expires_at
    );
  end if;

  insert into public.store_sync_state(store_id,revision)
  values (p_store_id,0)
  on conflict (store_id) do nothing;

  select revision into v_base_revision
  from public.store_sync_state
  where store_id=p_store_id
  for update;

  insert into public.store_sync_snapshot_rows(snapshot_id,ordinal,entity_type,entity_id,row_data)
  select v_snapshot_id,
    row_number() over(order by source.entity_type,source.entity_id),
    source.entity_type,source.entity_id,source.row_data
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
    union all select 'purchase',t.id,to_jsonb(t) from public.purchase_lines t where t.store_id=p_store_id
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
  returning total_rows,created_at,expires_at into v_total_rows,v_created_at,v_expires_at;

  return jsonb_build_object(
    'snapshot_id',v_snapshot_id,'store_id',p_store_id,'total_rows',v_total_rows,
    'base_revision',v_base_revision,'created_at',v_created_at,'expires_at',v_expires_at
  );
end;
$function$;