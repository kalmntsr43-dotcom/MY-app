create or replace function public.post_inventory_damage_variant(
  p_store_id uuid,p_product_id uuid,p_variant_id uuid,p_date_key date,
  p_quantity bigint,p_idempotency_key text,p_note text default null
) returns uuid
language plpgsql security definer
set search_path to 'pg_catalog','public'
as $function$
declare
  v_user_id uuid := auth.uid();
  v_product public.products%rowtype;
  v_variant public.product_variants%rowtype;
  v_prevent_negative boolean;
  v_damage_id uuid;
  v_known_quantity numeric(20,0);
  v_excess_quantity numeric(20,0);
  v_known_cost numeric(30,0);
  v_excess_cost numeric(30,0);
  v_total_cost numeric(30,0);
  v_request_hash text;
  v_existing_hash text;
  v_existing_status text;
  v_existing_result uuid;
  v_now timestamptz := now();
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager') then raise exception 'damage_role_not_allowed'; end if;
  if p_product_id is null or p_variant_id is null or p_date_key is null or p_quantity is null or p_quantity <= 0
     or length(trim(coalesce(p_idempotency_key,''))) < 8 or length(p_idempotency_key) > 160
     or length(coalesce(p_note,'')) > 1000 then raise exception 'invalid_damage_details'; end if;

  v_request_hash := md5(jsonb_build_object('operation_type','inventory_damage_variant','store_id',p_store_id,
    'product_id',p_product_id,'variant_id',p_variant_id,'date_key',p_date_key,'quantity',p_quantity,'note',p_note)::text);
  insert into public.operation_requests(store_id,idempotency_key,operation_type,request_hash,status,created_by)
  values(p_store_id,p_idempotency_key,'inventory_damage_variant',v_request_hash,'processing',v_user_id)
  on conflict(store_id,idempotency_key) do nothing;
  select request_hash,status,result_id into v_existing_hash,v_existing_status,v_existing_result
  from public.operation_requests where store_id=p_store_id and idempotency_key=p_idempotency_key for update;
  if v_existing_hash <> v_request_hash then raise exception 'idempotency_key_reused_with_different_payload'; end if;
  if v_existing_status='completed' then return v_existing_result; end if;

  select prevent_negative_stock into v_prevent_negative from public.stores where id=p_store_id;
  if not found then raise exception 'store_not_found'; end if;
  select * into v_product from public.products where id=p_product_id and store_id=p_store_id for update;
  if not found then raise exception 'product_not_found_in_store'; end if;
  select * into v_variant from public.product_variants
  where id=p_variant_id and store_id=p_store_id and product_id=p_product_id for update;
  if not found or v_variant.archived then raise exception 'variant_not_found_or_archived'; end if;
  if v_prevent_negative and p_quantity > v_variant.quantity then raise exception 'damage_exceeds_available_variant_stock'; end if;

  v_known_quantity := case when v_variant.quantity > 0 then least(v_variant.quantity,p_quantity) else 0 end;
  v_excess_quantity := p_quantity-v_known_quantity;
  if v_known_quantity=0 then v_known_cost:=0;
  elsif v_variant.stock_value>0 then v_known_cost:=floor(v_variant.stock_value::numeric*v_known_quantity/v_variant.quantity);
  elsif v_product.unit='gram' then v_known_cost:=floor((v_known_quantity*v_variant.unit_cost+500)::numeric/1000);
  else v_known_cost:=v_known_quantity*v_variant.unit_cost; end if;
  if v_excess_quantity=0 then v_excess_cost:=0;
  elsif v_product.unit='gram' then v_excess_cost:=floor((v_excess_quantity*v_variant.unit_cost+500)::numeric/1000);
  else v_excess_cost:=v_excess_quantity*v_variant.unit_cost; end if;
  v_total_cost:=v_known_cost+v_excess_cost;
  if v_total_cost<0 or v_total_cost>9223372036854775807 then raise exception 'damage_cost_out_of_range'; end if;

  insert into public.damages(store_id,product_id,variant_id,date_key,quantity,cost,note,idempotency_key,created_by)
  values(p_store_id,p_product_id,p_variant_id,p_date_key,p_quantity,v_total_cost,nullif(trim(coalesce(p_note,'')),''),p_idempotency_key,v_user_id)
  returning id into v_damage_id;

  update public.product_variants set quantity=quantity-p_quantity,
    stock_value=case when quantity-p_quantity<=0 then 0 else greatest(0,stock_value-v_known_cost::bigint) end,
    updated_at=v_now where id=p_variant_id and store_id=p_store_id;
  update public.products set quantity=quantity-p_quantity,
    stock_value=case when quantity-p_quantity<=0 then 0 else greatest(0,stock_value-v_known_cost::bigint) end,
    updated_at=v_now where id=p_product_id and store_id=p_store_id;
  insert into public.stock_movements(store_id,product_id,variant_id,date_key,movement_type,quantity_change,cost_impact,reference_id,note,idempotency_key,created_by)
  values(p_store_id,p_product_id,p_variant_id,p_date_key,'damage',-p_quantity,-v_total_cost,v_damage_id,
    nullif(trim(coalesce(p_note,'')),''),p_idempotency_key,v_user_id);
  insert into public.audit_logs(store_id,actor_user_id,action,entity_type,entity_id,reason,details,idempotency_key)
  values(p_store_id,v_user_id,'damage','damage',v_damage_id,nullif(trim(coalesce(p_note,'')),''),
    jsonb_build_object('product_id',p_product_id,'variant_id',p_variant_id,'quantity',p_quantity,'cost',v_total_cost),p_idempotency_key);
  update public.operation_requests set result_id=v_damage_id,status='completed',completed_at=v_now
  where store_id=p_store_id and idempotency_key=p_idempotency_key;
  return v_damage_id;
end;
$function$;

create or replace function public.apply_inventory_damage_variant_sync_event(
  p_store_id uuid,p_local_damage_id uuid,p_local_stock_movement_id uuid,
  p_local_product_id uuid,p_local_variant_id uuid,p_date_key date,
  p_quantity bigint,p_expected_cost bigint,p_note text,p_event_key text
) returns jsonb
language plpgsql security definer
set search_path to 'pg_catalog','public'
as $function$
declare
  v_user_id uuid := auth.uid();
  v_product_mapping public.sync_entity_mappings%rowtype;
  v_variant_mapping public.sync_entity_mappings%rowtype;
  v_mapping public.sync_entity_mappings%rowtype;
  v_remote_damage_id uuid;
  v_remote_movement_id uuid;
  v_cost bigint;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if p_local_damage_id is null or p_local_stock_movement_id is null or p_local_product_id is null or p_local_variant_id is null
     or p_event_key is null or length(trim(p_event_key))<8 or length(p_event_key)>160 then
    raise exception 'invalid_variant_damage_sync_request';
  end if;
  select * into v_product_mapping from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='product' and local_entity_id=p_local_product_id for update;
  if not found then raise exception 'damage_product_not_synced'; end if;
  select * into v_variant_mapping from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='productVariant' and local_entity_id=p_local_variant_id for update;
  if not found then raise exception 'damage_variant_not_synced'; end if;
  if not exists(select 1 from public.product_variants where id=v_variant_mapping.remote_entity_id
    and store_id=p_store_id and product_id=v_product_mapping.remote_entity_id) then
    raise exception 'damage_variant_parent_mismatch';
  end if;
  v_remote_damage_id:=public.post_inventory_damage_variant(p_store_id,v_product_mapping.remote_entity_id,
    v_variant_mapping.remote_entity_id,p_date_key,p_quantity,p_event_key,p_note);
  select cost into v_cost from public.damages where store_id=p_store_id and id=v_remote_damage_id;
  if v_cost<>p_expected_cost then raise exception 'variant_damage_cost_differs_from_local_ledger'; end if;
  select id into v_remote_movement_id from public.stock_movements
  where store_id=p_store_id and reference_id=v_remote_damage_id and movement_type='damage' and idempotency_key=p_event_key;
  if not found then raise exception 'variant_damage_movement_not_found'; end if;
  insert into public.sync_entity_mappings(store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by)
  values(p_store_id,'damage',p_local_damage_id,v_remote_damage_id,p_event_key,v_user_id)
  on conflict(store_id,entity_type,local_entity_id) do nothing;
  select * into v_mapping from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='damage' and local_entity_id=p_local_damage_id for update;
  if not found or v_mapping.remote_entity_id<>v_remote_damage_id then raise exception 'variant_damage_mapping_conflict'; end if;
  insert into public.sync_entity_mappings(store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by)
  values(p_store_id,'stockMovement',p_local_stock_movement_id,v_remote_movement_id,p_event_key,v_user_id)
  on conflict(store_id,entity_type,local_entity_id) do nothing;
  select * into v_mapping from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='stockMovement' and local_entity_id=p_local_stock_movement_id for update;
  if not found or v_mapping.remote_entity_id<>v_remote_movement_id then raise exception 'variant_damage_movement_mapping_conflict'; end if;
  return jsonb_build_object('ok',true,'entityType','damage','localId',p_local_damage_id,
    'remoteId',v_remote_damage_id,'stockMovementRemoteId',v_remote_movement_id,'cost',v_cost);
end;
$function$;

create or replace function public.post_stock_count_variant(
  p_store_id uuid,p_product_id uuid,p_variant_id uuid,p_date_key date,
  p_actual_quantity bigint,p_idempotency_key text,p_note text default null
) returns uuid
language plpgsql security definer
set search_path to 'pg_catalog','public'
as $function$
declare
  v_user_id uuid:=auth.uid();
  v_product public.products%rowtype;
  v_variant public.product_variants%rowtype;
  v_count_id uuid;
  v_system_quantity numeric(20,0);
  v_difference numeric(20,0);
  v_units_to_value numeric(20,0);
  v_added_cost numeric(30,0);
  v_removed_cost numeric(30,0);
  v_cost_impact numeric(30,0):=0;
  v_new_stock_value numeric(30,0);
  v_hash text;
  v_old_hash text;
  v_old_status text;
  v_old_result uuid;
  v_now timestamptz:=now();
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager') then raise exception 'stock_count_role_not_allowed'; end if;
  if p_product_id is null or p_variant_id is null or p_date_key is null or p_actual_quantity is null or p_actual_quantity<0
     or length(trim(coalesce(p_idempotency_key,'')))<8 or length(p_idempotency_key)>160
     or length(coalesce(p_note,''))>1000 then raise exception 'invalid_stock_count_details'; end if;
  v_hash:=md5(jsonb_build_object('operation_type','stock_count_variant','store_id',p_store_id,
    'product_id',p_product_id,'variant_id',p_variant_id,'date_key',p_date_key,'actual_quantity',p_actual_quantity,'note',p_note)::text);
  insert into public.operation_requests(store_id,idempotency_key,operation_type,request_hash,status,created_by)
  values(p_store_id,p_idempotency_key,'stock_count_variant',v_hash,'processing',v_user_id)
  on conflict(store_id,idempotency_key) do nothing;
  select request_hash,status,result_id into v_old_hash,v_old_status,v_old_result from public.operation_requests
  where store_id=p_store_id and idempotency_key=p_idempotency_key for update;
  if v_old_hash<>v_hash then raise exception 'idempotency_key_reused_with_different_payload'; end if;
  if v_old_status='completed' then return v_old_result; end if;

  select * into v_product from public.products where id=p_product_id and store_id=p_store_id for update;
  if not found then raise exception 'product_not_found_in_store'; end if;
  select * into v_variant from public.product_variants where id=p_variant_id and store_id=p_store_id and product_id=p_product_id for update;
  if not found or v_variant.archived then raise exception 'variant_not_found_or_archived'; end if;
  v_system_quantity:=v_variant.quantity;
  if v_system_quantity<=0 and v_variant.stock_value<>0 then raise exception 'variant_stock_value_inconsistent'; end if;
  v_difference:=p_actual_quantity-v_system_quantity;
  if v_difference>0 then
    if v_system_quantity>0 and v_variant.stock_value>0 then
      v_added_cost:=floor((2*v_variant.stock_value::numeric*v_difference+v_system_quantity)/(2*v_system_quantity));
    else
      v_units_to_value:=case when v_system_quantity<0 then p_actual_quantity else v_difference end;
      if v_product.unit='gram' then v_added_cost:=floor((v_units_to_value*v_variant.unit_cost+500)::numeric/1000);
      else v_added_cost:=v_units_to_value*v_variant.unit_cost; end if;
    end if;
    v_cost_impact:=v_added_cost;
  elsif v_difference<0 then
    if v_system_quantity<=0 then raise exception 'cannot_remove_variant_stock_from_nonpositive_quantity'; end if;
    v_removed_cost:=floor(v_variant.stock_value::numeric*(-v_difference)/v_system_quantity);
    if v_removed_cost<0 or v_removed_cost>v_variant.stock_value then raise exception 'variant_stock_count_cost_out_of_range'; end if;
    v_cost_impact:=-v_removed_cost;
  end if;
  v_new_stock_value:=case when p_actual_quantity=0 then 0 else v_variant.stock_value+v_cost_impact end;
  if v_new_stock_value<0 or v_new_stock_value>9223372036854775807 or abs(v_cost_impact)>9223372036854775807 then
    raise exception 'variant_stock_count_cost_out_of_range';
  end if;

  insert into public.stock_counts(store_id,product_id,variant_id,date_key,system_quantity,actual_quantity,difference,note,idempotency_key,created_by)
  values(p_store_id,p_product_id,p_variant_id,p_date_key,v_system_quantity,p_actual_quantity,v_difference,
    nullif(trim(coalesce(p_note,'')),''),p_idempotency_key,v_user_id) returning id into v_count_id;
  update public.product_variants set quantity=p_actual_quantity,stock_value=v_new_stock_value,
    unit_cost=case when p_actual_quantity>0 and v_new_stock_value>0 then floor(v_new_stock_value/p_actual_quantity)::bigint else unit_cost end,
    updated_at=v_now where id=p_variant_id and store_id=p_store_id;
  update public.products set quantity=quantity+v_difference,
    stock_value=case when quantity+v_difference=0 then 0 else greatest(0,stock_value+v_cost_impact::bigint) end,
    updated_at=v_now where id=p_product_id and store_id=p_store_id;
  insert into public.stock_movements(store_id,product_id,variant_id,date_key,movement_type,quantity_change,cost_impact,reference_id,note,idempotency_key,created_by)
  values(p_store_id,p_product_id,p_variant_id,p_date_key,'count',v_difference,v_cost_impact,v_count_id,
    nullif(trim(coalesce(p_note,'')),''),p_idempotency_key,v_user_id);
  insert into public.audit_logs(store_id,actor_user_id,action,entity_type,entity_id,reason,details,idempotency_key)
  values(p_store_id,v_user_id,'stock_count','stock_count',v_count_id,nullif(trim(coalesce(p_note,'')),''),
    jsonb_build_object('product_id',p_product_id,'variant_id',p_variant_id,'system_quantity',v_system_quantity,
      'actual_quantity',p_actual_quantity,'difference',v_difference,'cost_impact',v_cost_impact),p_idempotency_key);
  update public.operation_requests set result_id=v_count_id,status='completed',completed_at=v_now
  where store_id=p_store_id and idempotency_key=p_idempotency_key;
  return v_count_id;
end;
$function$;

create or replace function public.apply_stock_count_variant_sync_event(
  p_store_id uuid,p_local_count_id uuid,p_local_stock_movement_id uuid,
  p_local_product_id uuid,p_local_variant_id uuid,p_date_key date,
  p_actual_quantity bigint,p_expected_system_quantity bigint,p_expected_difference bigint,
  p_expected_cost_impact bigint,p_event_key text,p_note text default null
) returns jsonb
language plpgsql security definer
set search_path to 'pg_catalog','public'
as $function$
declare
  v_user_id uuid:=auth.uid();
  v_product_mapping public.sync_entity_mappings%rowtype;
  v_variant_mapping public.sync_entity_mappings%rowtype;
  v_mapping public.sync_entity_mappings%rowtype;
  v_remote_count_id uuid;
  v_remote_movement_id uuid;
  v_system_quantity bigint;
  v_actual_quantity bigint;
  v_difference bigint;
  v_cost_impact bigint;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if p_local_count_id is null or p_local_stock_movement_id is null or p_local_product_id is null or p_local_variant_id is null
     or p_event_key is null or length(trim(p_event_key))<8 or length(p_event_key)>160 then
    raise exception 'invalid_variant_stock_count_sync_request';
  end if;
  select * into v_product_mapping from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='product' and local_entity_id=p_local_product_id for update;
  if not found then raise exception 'stock_count_product_not_synced'; end if;
  select * into v_variant_mapping from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='productVariant' and local_entity_id=p_local_variant_id for update;
  if not found then raise exception 'stock_count_variant_not_synced'; end if;
  if not exists(select 1 from public.product_variants where id=v_variant_mapping.remote_entity_id
    and store_id=p_store_id and product_id=v_product_mapping.remote_entity_id) then raise exception 'stock_count_variant_parent_mismatch'; end if;
  v_remote_count_id:=public.post_stock_count_variant(p_store_id,v_product_mapping.remote_entity_id,
    v_variant_mapping.remote_entity_id,p_date_key,p_actual_quantity,p_event_key,p_note);
  select system_quantity,actual_quantity,difference into v_system_quantity,v_actual_quantity,v_difference
  from public.stock_counts where store_id=p_store_id and id=v_remote_count_id;
  if not found then raise exception 'variant_stock_count_record_not_found'; end if;
  select cost_impact,id into v_cost_impact,v_remote_movement_id from public.stock_movements
  where store_id=p_store_id and reference_id=v_remote_count_id and movement_type='count' and idempotency_key=p_event_key;
  if not found then raise exception 'variant_stock_count_movement_not_found'; end if;
  if v_system_quantity<>p_expected_system_quantity or v_actual_quantity<>p_actual_quantity
     or v_difference<>p_expected_difference or v_cost_impact<>p_expected_cost_impact then
    raise exception 'variant_stock_count_result_differs_from_local_ledger';
  end if;
  insert into public.sync_entity_mappings(store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by)
  values(p_store_id,'stockCount',p_local_count_id,v_remote_count_id,p_event_key,v_user_id)
  on conflict(store_id,entity_type,local_entity_id) do nothing;
  select * into v_mapping from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='stockCount' and local_entity_id=p_local_count_id for update;
  if not found or v_mapping.remote_entity_id<>v_remote_count_id then raise exception 'variant_stock_count_mapping_conflict'; end if;
  insert into public.sync_entity_mappings(store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by)
  values(p_store_id,'stockMovement',p_local_stock_movement_id,v_remote_movement_id,p_event_key,v_user_id)
  on conflict(store_id,entity_type,local_entity_id) do nothing;
  select * into v_mapping from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='stockMovement' and local_entity_id=p_local_stock_movement_id for update;
  if not found or v_mapping.remote_entity_id<>v_remote_movement_id then raise exception 'variant_stock_count_movement_mapping_conflict'; end if;
  return jsonb_build_object('ok',true,'entityType','stockCount','localId',p_local_count_id,
    'remoteId',v_remote_count_id,'stockMovementRemoteId',v_remote_movement_id,
    'systemQuantity',v_system_quantity,'actualQuantity',v_actual_quantity,'difference',v_difference,'costImpact',v_cost_impact);
end;
$function$;

revoke all on function public.post_inventory_damage_variant(uuid,uuid,uuid,date,bigint,text,text) from public;
grant execute on function public.post_inventory_damage_variant(uuid,uuid,uuid,date,bigint,text,text) to authenticated;
revoke all on function public.apply_inventory_damage_variant_sync_event(uuid,uuid,uuid,uuid,uuid,date,bigint,bigint,text,text) from public;
grant execute on function public.apply_inventory_damage_variant_sync_event(uuid,uuid,uuid,uuid,uuid,date,bigint,bigint,text,text) to authenticated;
revoke all on function public.post_stock_count_variant(uuid,uuid,uuid,date,bigint,text,text) from public;
grant execute on function public.post_stock_count_variant(uuid,uuid,uuid,date,bigint,text,text) to authenticated;
revoke all on function public.apply_stock_count_variant_sync_event(uuid,uuid,uuid,uuid,uuid,date,bigint,bigint,bigint,bigint,text,text) from public;
grant execute on function public.apply_stock_count_variant_sync_event(uuid,uuid,uuid,uuid,uuid,date,bigint,bigint,bigint,bigint,text,text) to authenticated;
