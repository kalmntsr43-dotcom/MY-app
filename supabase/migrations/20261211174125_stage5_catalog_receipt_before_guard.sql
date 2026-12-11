-- Stage 5 candidate: return a committed catalog receipt before optimistic base comparison.
-- Isolated validation only until formally installed as a tested migration.
begin;

create or replace function public.apply_catalog_sync_event_with_conflict_guard(
  p_store_id uuid,
  p_event_type text,
  p_local_id uuid,
  p_event_key text,
  p_entity jsonb,
  p_opening_movement jsonb,
  p_base_entity jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_product public.products%rowtype;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  if p_store_id is null or not public.is_store_manager_or_owner(p_store_id) then
    raise exception 'store_manager_required' using errcode = '42501';
  end if;
  if p_event_type not in ('product.updated','product.archived')
     or p_local_id is null
     or p_event_key is null or length(trim(p_event_key)) < 8 or length(p_event_key) > 160
     or p_entity is null or jsonb_typeof(p_entity) <> 'object'
     or p_base_entity is null or jsonb_typeof(p_base_entity) <> 'object'
     or (p_entity->>'id')::uuid is distinct from p_local_id
     or (p_entity->>'storeId')::uuid is distinct from p_store_id
     or (p_base_entity->>'id')::uuid is distinct from p_local_id
     or (p_base_entity->>'storeId')::uuid is distinct from p_store_id then
    raise exception 'invalid_catalog_conflict_guard_request' using errcode = '22023';
  end if;

  -- Lock the current product through the comparison and delegated update so
  -- another device cannot change it between validation and write.
  select * into v_product
  from public.products
  where id = p_local_id and store_id = p_store_id
  for update;

  if not found then
    raise exception 'product_not_found_for_conflict_check' using errcode = 'P0002';
  end if;

  -- Same-product requests serialize on the product row above. An already
  -- committed request must reach the existing receipt/hash validator even
  -- when its own write (or a later device's write) changed the base fields.
  -- Do not bypass the delegate or return a receipt for a changed command.
  if exists (
    select 1 from public.sync_event_receipts r
    where r.store_id = p_store_id and r.event_key = p_event_key
  ) then
    return public.apply_catalog_sync_event(
      p_store_id,p_event_type,p_local_id,p_event_key,p_entity,p_opening_movement
    );
  end if;

  -- Compare only catalog fields editable in the product form. Quantity and
  -- stock value are intentionally excluded because sales/purchases update them.
  if v_product.name is distinct from p_base_entity->>'name'
     or v_product.barcode is distinct from nullif(p_base_entity->>'barcode','')
     or v_product.unit_barcode is distinct from nullif(p_base_entity->>'unitBarcode','')
     or v_product.carton_barcode is distinct from nullif(p_base_entity->>'cartonBarcode','')
     or v_product.category is distinct from nullif(p_base_entity->>'category','')
     or v_product.unit is distinct from p_base_entity->>'unit'
     or v_product.units_per_carton is distinct from nullif(p_base_entity->>'unitsPerCarton','')::numeric
     or v_product.last_known_cost is distinct from nullif(p_base_entity->>'lastKnownCost','')::bigint
     or v_product.retail_price is distinct from nullif(p_base_entity->>'retailPrice','')::bigint
     or v_product.wholesale_price is distinct from nullif(p_base_entity->>'wholesalePrice','')::bigint
     or v_product.retail_price_half_kg is distinct from nullif(p_base_entity->>'retailPriceHalfKg','')::bigint
     or v_product.retail_price_quarter_kg is distinct from nullif(p_base_entity->>'retailPriceQuarterKg','')::bigint
     or v_product.reorder_level is distinct from nullif(p_base_entity->>'reorderLevel','')::numeric
     or v_product.archived is distinct from nullif(p_base_entity->>'archived','')::boolean
     or v_product.size is distinct from nullif(p_base_entity->>'size','')
     or v_product.color is distinct from nullif(p_base_entity->>'color','')
     or v_product.serial_number is distinct from nullif(p_base_entity->>'serialNumber','')
     or v_product.warranty is distinct from nullif(p_base_entity->>'warranty','') then
    raise exception 'catalog_conflict_product_changed_on_another_device'
      using errcode = '40001';
  end if;

  return public.apply_catalog_sync_event(
    p_store_id,p_event_type,p_local_id,p_event_key,p_entity,p_opening_movement
  );
end;
$$;

alter function public.apply_catalog_sync_event_with_conflict_guard(
  uuid,text,uuid,text,jsonb,jsonb,jsonb
) owner to postgres;
revoke all on function public.apply_catalog_sync_event_with_conflict_guard(
  uuid,text,uuid,text,jsonb,jsonb,jsonb
) from public,anon;
grant execute on function public.apply_catalog_sync_event_with_conflict_guard(
  uuid,text,uuid,text,jsonb,jsonb,jsonb
) to authenticated;

commit;
