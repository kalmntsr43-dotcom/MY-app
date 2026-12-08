-- Phase 10.17: resolve local invoice IDs before server-side cancellation.
-- Git-only migration. Validate in isolated PostgreSQL before applying.
begin;

create or replace function public.apply_sale_cancel_sync_event(
  p_store_id uuid,
  p_local_sale_id uuid,
  p_date_key date,
  p_reason text,
  p_event_key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_remote_sale_id uuid;
  v_result_id uuid;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if p_local_sale_id is null or p_date_key is null
     or length(trim(coalesce(p_reason,''))) < 3
     or length(p_reason) > 500
     or length(trim(coalesce(p_event_key,''))) < 8
     or length(p_event_key) > 160 then
    raise exception 'invalid_sale_cancel_sync_request';
  end if;

  select remote_entity_id into v_remote_sale_id
  from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='sale' and local_entity_id=p_local_sale_id;
  if not found then raise exception 'sale_not_synced_before_cancel'; end if;

  v_result_id := public.cancel_sale(
    p_store_id,v_remote_sale_id,p_date_key,p_reason,p_event_key
  );
  if v_result_id <> v_remote_sale_id then raise exception 'sale_cancel_result_mismatch'; end if;

  return jsonb_build_object(
    'ok',true,'entityType','sale',
    'localId',p_local_sale_id,'remoteId',v_remote_sale_id
  );
end;
$$;

create or replace function public.apply_purchase_cancel_sync_event(
  p_store_id uuid,
  p_local_purchase_id uuid,
  p_date_key date,
  p_reason text,
  p_event_key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_remote_purchase_id uuid;
  v_result_id uuid;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if p_local_purchase_id is null or p_date_key is null
     or length(trim(coalesce(p_reason,''))) < 3
     or length(p_reason) > 500
     or length(trim(coalesce(p_event_key,''))) < 8
     or length(p_event_key) > 160 then
    raise exception 'invalid_purchase_cancel_sync_request';
  end if;

  select remote_entity_id into v_remote_purchase_id
  from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='purchase' and local_entity_id=p_local_purchase_id;
  if not found then raise exception 'purchase_not_synced_before_cancel'; end if;

  v_result_id := public.cancel_purchase(
    p_store_id,v_remote_purchase_id,p_date_key,p_reason,p_event_key
  );
  if v_result_id <> v_remote_purchase_id then raise exception 'purchase_cancel_result_mismatch'; end if;

  return jsonb_build_object(
    'ok',true,'entityType','purchase',
    'localId',p_local_purchase_id,'remoteId',v_remote_purchase_id
  );
end;
$$;

revoke all on function public.apply_sale_cancel_sync_event(uuid,uuid,date,text,text) from public,anon;
grant execute on function public.apply_sale_cancel_sync_event(uuid,uuid,date,text,text) to authenticated;
revoke all on function public.apply_purchase_cancel_sync_event(uuid,uuid,date,text,text) from public,anon;
grant execute on function public.apply_purchase_cancel_sync_event(uuid,uuid,date,text,text) to authenticated;

commit;
