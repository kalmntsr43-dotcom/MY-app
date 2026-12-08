-- Phase 10.26: make stock-count sync replay safe after the first count changed
-- the product quantity. The previous wrapper compared the current quantity to the
-- pre-count expected quantity before calling the idempotent base RPC, so a replay
-- of a committed count was rejected as stale.

begin;

create or replace function public.apply_stock_count_sync_event(
  p_store_id uuid,
  p_local_count_id uuid,
  p_local_stock_movement_id uuid,
  p_local_product_id uuid,
  p_date_key date,
  p_actual_quantity bigint,
  p_expected_system_quantity bigint,
  p_expected_difference bigint,
  p_expected_cost_impact bigint,
  p_event_key text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_product_mapping public.sync_entity_mappings%rowtype;
  v_mapping public.sync_entity_mappings%rowtype;
  v_remote_count_id uuid;
  v_remote_movement_id uuid;
  v_system_quantity bigint;
  v_actual_quantity bigint;
  v_difference bigint;
  v_cost_impact bigint;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then
    raise exception 'store_access_denied';
  end if;
  if p_local_count_id is null or p_local_stock_movement_id is null
     or p_local_product_id is null or p_date_key is null
     or p_actual_quantity is null or p_actual_quantity < 0
     or p_expected_system_quantity is null
     or p_expected_difference is null or p_expected_cost_impact is null
     or p_event_key is null or length(trim(p_event_key)) < 8
     or length(p_event_key) > 160 then
    raise exception 'invalid_stock_count_sync_request';
  end if;

  select * into v_product_mapping
  from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='product'
    and local_entity_id=p_local_product_id
  for update;
  if not found then raise exception 'stock_count_product_not_synced'; end if;

  -- Let the base RPC decide whether this is a new request or a replay.
  -- On a replay it returns the committed count without applying it again.
  -- On a new request, the following result checks still enforce the expected
  -- pre-count quantity, difference, and cost impact; any mismatch rolls back
  -- the base RPC and all writes in this wrapper transaction.
  v_remote_count_id := public.post_stock_count(
    p_store_id,v_product_mapping.remote_entity_id,p_date_key,
    p_actual_quantity,p_event_key,p_note
  );

  select system_quantity,actual_quantity,difference
    into v_system_quantity,v_actual_quantity,v_difference
  from public.stock_counts
  where store_id=p_store_id and id=v_remote_count_id;
  if not found then raise exception 'stock_count_record_not_found_after_rpc'; end if;

  select cost_impact,id
    into v_cost_impact,v_remote_movement_id
  from public.stock_movements
  where store_id=p_store_id and reference_id=v_remote_count_id
    and movement_type='count' and idempotency_key=p_event_key;
  if not found then raise exception 'stock_count_movement_not_found'; end if;

  if v_system_quantity <> p_expected_system_quantity
     or v_actual_quantity <> p_actual_quantity
     or v_difference <> p_expected_difference
     or v_cost_impact <> p_expected_cost_impact then
    raise exception 'stock_count_result_differs_from_local_ledger';
  end if;

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'stockCount',p_local_count_id,v_remote_count_id,p_event_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  select * into v_mapping
  from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='stockCount'
    and local_entity_id=p_local_count_id
  for update;
  if not found or v_mapping.remote_entity_id <> v_remote_count_id then
    raise exception 'stock_count_identity_mapping_conflict';
  end if;

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'stockMovement',p_local_stock_movement_id,
    v_remote_movement_id,p_event_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  select * into v_mapping
  from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='stockMovement'
    and local_entity_id=p_local_stock_movement_id
  for update;
  if not found or v_mapping.remote_entity_id <> v_remote_movement_id then
    raise exception 'stock_count_movement_mapping_conflict';
  end if;

  return jsonb_build_object(
    'ok',true,'entityType','stockCount',
    'localId',p_local_count_id,'remoteId',v_remote_count_id,
    'stockMovementRemoteId',v_remote_movement_id,
    'systemQuantity',v_system_quantity,'actualQuantity',v_actual_quantity,
    'difference',v_difference,'costImpact',v_cost_impact
  );
end;
$$;

revoke all on function public.apply_stock_count_sync_event(
  uuid,uuid,uuid,uuid,date,bigint,bigint,bigint,bigint,text,text
) from public,anon;
grant execute on function public.apply_stock_count_sync_event(
  uuid,uuid,uuid,uuid,date,bigint,bigint,bigint,bigint,text,text
) to authenticated;

commit;
