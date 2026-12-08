-- Phase 10.14: map local expense and cash-movement identities around the atomic expense RPC.
-- Git-only migration. Validate in isolated PostgreSQL before applying.
begin;

create or replace function public.apply_expense_sync_event(
  p_store_id uuid,
  p_local_expense_id uuid,
  p_local_cash_movement_id uuid,
  p_event_key text,
  p_date_key date,
  p_amount bigint,
  p_category text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_remote_expense_id uuid;
  v_remote_cash_movement_id uuid;
  v_mapping public.sync_entity_mappings%rowtype;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or p_local_expense_id is null
     or p_local_cash_movement_id is null
     or p_event_key is null or length(trim(p_event_key)) < 8
     or length(p_event_key) > 160 then
    raise exception 'invalid_expense_sync_wrapper_request';
  end if;

  v_remote_expense_id := public.post_expense(
    p_store_id,p_date_key,p_amount,p_category,p_event_key,p_note
  );

  select id into v_remote_cash_movement_id
  from public.cash_movements
  where store_id=p_store_id
    and movement_type='expense'
    and reference_id=v_remote_expense_id
    and idempotency_key=p_event_key
  for update;
  if not found then raise exception 'expense_cash_movement_not_found'; end if;

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'expense',p_local_expense_id,v_remote_expense_id,p_event_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  select * into v_mapping
  from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='expense'
    and local_entity_id=p_local_expense_id
  for update;
  if not found or v_mapping.remote_entity_id <> v_remote_expense_id then
    raise exception 'expense_identity_mapping_conflict';
  end if;

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'cashMovement',p_local_cash_movement_id,
    v_remote_cash_movement_id,p_event_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  select * into v_mapping
  from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='cashMovement'
    and local_entity_id=p_local_cash_movement_id
  for update;
  if not found or v_mapping.remote_entity_id <> v_remote_cash_movement_id then
    raise exception 'expense_cash_movement_mapping_conflict';
  end if;

  return jsonb_build_object(
    'ok',true,'entityType','expense',
    'localId',p_local_expense_id,'remoteId',v_remote_expense_id,
    'cashMovementRemoteId',v_remote_cash_movement_id
  );
end;
$$;

revoke all on function public.apply_expense_sync_event(uuid,uuid,uuid,text,date,bigint,text,text) from public,anon;
grant execute on function public.apply_expense_sync_event(uuid,uuid,uuid,text,date,bigint,text,text) to authenticated;

commit;
