-- Stage 5: return exact existing stock and cash movement identities on invoice acknowledgement/replay.
begin;

create or replace function public.apply_sale_sync_event(
  p_store_id uuid,
  p_local_sale_id uuid,
  p_local_debt_id uuid,
  p_date_key date,
  p_subtotal bigint,
  p_discount bigint,
  p_total bigint,
  p_cash_paid bigint,
  p_credit_paid bigint,
  p_event_key text,
  p_lines jsonb,
  p_customer_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_remote_sale_id uuid;
  v_stock_receipts jsonb;
  v_cash_movement_id uuid;
  v_remote_debt_id uuid;
  v_debt_count integer := 0;
  v_line record;
  v_mapping public.sync_entity_mappings%rowtype;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or p_local_sale_id is null
     or p_event_key is null or length(trim(p_event_key)) < 8
     or length(p_event_key) > 160 then
    raise exception 'invalid_sale_sync_wrapper_request';
  end if;
  if (p_credit_paid > 0 and p_local_debt_id is null)
     or (p_credit_paid = 0 and p_local_debt_id is not null) then
    raise exception 'sale_debt_identity_mismatch';
  end if;

  v_remote_sale_id := public.post_sale(
    p_store_id,p_date_key,p_subtotal,p_discount,p_total,
    p_cash_paid,p_credit_paid,p_event_key,p_lines,p_customer_id
  );

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'sale',p_local_sale_id,v_remote_sale_id,p_event_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  select * into v_mapping
  from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='sale' and local_entity_id=p_local_sale_id
  for update;
  if not found or v_mapping.remote_entity_id <> v_remote_sale_id then
    raise exception 'sale_identity_mapping_conflict';
  end if;

  for v_line in
    select x.line_id from jsonb_to_recordset(p_lines) as x(line_id uuid)
  loop
    insert into public.sync_entity_mappings(
      store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
    ) values (
      p_store_id,'saleLine',v_line.line_id,v_line.line_id,p_event_key,v_user_id
    ) on conflict (store_id,entity_type,local_entity_id) do nothing;

    select * into v_mapping
    from public.sync_entity_mappings
    where store_id=p_store_id and entity_type='saleLine'
      and local_entity_id=v_line.line_id
    for update;
    if not found or v_mapping.remote_entity_id <> v_line.line_id then
      raise exception 'sale_line_identity_mapping_conflict';
    end if;
  end loop;

  if p_credit_paid > 0 then
    select count(*)::integer into v_debt_count
    from public.debts
    where store_id=p_store_id and party_type='customer'
      and reference_id=v_remote_sale_id;
    if v_debt_count <> 1 then raise exception 'sale_debt_record_not_unique'; end if;

    select id into v_remote_debt_id
    from public.debts
    where store_id=p_store_id and party_type='customer'
      and reference_id=v_remote_sale_id
    for update;

    insert into public.sync_entity_mappings(
      store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
    ) values (
      p_store_id,'debt',p_local_debt_id,v_remote_debt_id,p_event_key,v_user_id
    ) on conflict (store_id,entity_type,local_entity_id) do nothing;

    select * into v_mapping
    from public.sync_entity_mappings
    where store_id=p_store_id and entity_type='debt'
      and local_entity_id=p_local_debt_id
    for update;
    if not found or v_mapping.remote_entity_id <> v_remote_debt_id then
      raise exception 'sale_debt_identity_mapping_conflict';
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('lineId',x.line_id,'remoteId',m.id) order by x.line_id),'[]'::jsonb)
    into v_stock_receipts
    from jsonb_to_recordset(p_lines) as x(line_id uuid)
    join public.stock_movements m on m.store_id=p_store_id
      and m.reference_id=v_remote_sale_id and m.movement_type='sale'
      and m.idempotency_key=md5(p_event_key || ':' || x.line_id::text);
  if jsonb_array_length(v_stock_receipts) <> jsonb_array_length(p_lines) then
    raise exception 'sale_stock_movement_receipt_mismatch';
  end if;
  if p_cash_paid > 0 then
    select id into strict v_cash_movement_id from public.cash_movements
      where store_id=p_store_id and reference_id=v_remote_sale_id
        and movement_type='sale' and idempotency_key=p_event_key;
  end if;
  return jsonb_build_object(
    'stockMovementReceipts',v_stock_receipts,'cashMovementRemoteId',v_cash_movement_id,
    'ok',true,'entityType','sale',
    'localId',p_local_sale_id,'remoteId',v_remote_sale_id,
    'debtRemoteId',v_remote_debt_id,
    'lineCount',jsonb_array_length(p_lines)
  );
end;
$$;

create or replace function public.apply_purchase_sync_event(
  p_store_id uuid,
  p_local_purchase_id uuid,
  p_local_debt_id uuid,
  p_date_key date,
  p_total bigint,
  p_cash_paid bigint,
  p_credit_paid bigint,
  p_event_key text,
  p_lines jsonb,
  p_supplier_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_remote_purchase_id uuid;
  v_stock_receipts jsonb;
  v_cash_movement_id uuid;
  v_remote_debt_id uuid;
  v_debt_count integer := 0;
  v_line record;
  v_mapping public.sync_entity_mappings%rowtype;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or p_local_purchase_id is null
     or p_event_key is null or length(trim(p_event_key)) < 8
     or length(p_event_key) > 160 then
    raise exception 'invalid_purchase_sync_wrapper_request';
  end if;
  if (p_credit_paid > 0 and p_local_debt_id is null)
     or (p_credit_paid = 0 and p_local_debt_id is not null) then
    raise exception 'purchase_debt_identity_mismatch';
  end if;

  v_remote_purchase_id := public.post_purchase(
    p_store_id,p_date_key,p_total,p_cash_paid,p_credit_paid,
    p_event_key,p_lines,p_supplier_id
  );

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'purchase',p_local_purchase_id,v_remote_purchase_id,p_event_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  select * into v_mapping
  from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='purchase' and local_entity_id=p_local_purchase_id
  for update;
  if not found or v_mapping.remote_entity_id <> v_remote_purchase_id then
    raise exception 'purchase_identity_mapping_conflict';
  end if;

  for v_line in
    select x.line_id from jsonb_to_recordset(p_lines) as x(line_id uuid)
  loop
    insert into public.sync_entity_mappings(
      store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
    ) values (
      p_store_id,'purchaseLine',v_line.line_id,v_line.line_id,p_event_key,v_user_id
    ) on conflict (store_id,entity_type,local_entity_id) do nothing;

    select * into v_mapping
    from public.sync_entity_mappings
    where store_id=p_store_id and entity_type='purchaseLine'
      and local_entity_id=v_line.line_id
    for update;
    if not found or v_mapping.remote_entity_id <> v_line.line_id then
      raise exception 'purchase_line_identity_mapping_conflict';
    end if;
  end loop;

  if p_credit_paid > 0 then
    select count(*)::integer into v_debt_count
    from public.debts
    where store_id=p_store_id and party_type='supplier'
      and reference_id=v_remote_purchase_id;
    if v_debt_count <> 1 then raise exception 'purchase_debt_record_not_unique'; end if;

    select id into v_remote_debt_id
    from public.debts
    where store_id=p_store_id and party_type='supplier'
      and reference_id=v_remote_purchase_id
    for update;

    insert into public.sync_entity_mappings(
      store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
    ) values (
      p_store_id,'debt',p_local_debt_id,v_remote_debt_id,p_event_key,v_user_id
    ) on conflict (store_id,entity_type,local_entity_id) do nothing;

    select * into v_mapping
    from public.sync_entity_mappings
    where store_id=p_store_id and entity_type='debt'
      and local_entity_id=p_local_debt_id
    for update;
    if not found or v_mapping.remote_entity_id <> v_remote_debt_id then
      raise exception 'purchase_debt_identity_mapping_conflict';
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('lineId',x.line_id,'remoteId',m.id) order by x.line_id),'[]'::jsonb)
    into v_stock_receipts
    from jsonb_to_recordset(p_lines) as x(line_id uuid)
    join public.stock_movements m on m.store_id=p_store_id
      and m.reference_id=v_remote_purchase_id and m.movement_type='purchase'
      and m.idempotency_key=md5(p_event_key || ':' || x.line_id::text);
  if jsonb_array_length(v_stock_receipts) <> jsonb_array_length(p_lines) then
    raise exception 'purchase_stock_movement_receipt_mismatch';
  end if;
  if p_cash_paid > 0 then
    select id into strict v_cash_movement_id from public.cash_movements
      where store_id=p_store_id and reference_id=v_remote_purchase_id
        and movement_type='purchase' and idempotency_key=p_event_key;
  end if;
  return jsonb_build_object(
    'stockMovementReceipts',v_stock_receipts,'cashMovementRemoteId',v_cash_movement_id,
    'ok',true,'entityType','purchase',
    'localId',p_local_purchase_id,'remoteId',v_remote_purchase_id,
    'debtRemoteId',v_remote_debt_id,
    'lineCount',jsonb_array_length(p_lines)
  );
end;
$$;

revoke all on function public.apply_sale_sync_event(uuid,uuid,uuid,date,bigint,bigint,bigint,bigint,bigint,text,jsonb,uuid) from public,anon;
grant execute on function public.apply_sale_sync_event(uuid,uuid,uuid,date,bigint,bigint,bigint,bigint,bigint,text,jsonb,uuid) to authenticated;
revoke all on function public.apply_purchase_sync_event(uuid,uuid,uuid,date,bigint,bigint,bigint,text,jsonb,uuid) from public,anon;
grant execute on function public.apply_purchase_sync_event(uuid,uuid,uuid,date,bigint,bigint,bigint,text,jsonb,uuid) to authenticated;

commit;
