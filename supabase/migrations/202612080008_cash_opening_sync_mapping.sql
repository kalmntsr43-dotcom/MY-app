-- Phase 10.11: bridge local cash-account identity to the existing atomic opening RPC.
-- Git-only migration. Do not apply before isolated PostgreSQL integration tests.

begin;

alter table public.sync_event_receipts
  drop constraint if exists sync_event_receipts_entity_type_check;
alter table public.sync_event_receipts
  add constraint sync_event_receipts_entity_type_check
  check (entity_type in ('product','customer','supplier','debt','cashAccount'));

create or replace function public.apply_cash_opening_sync_event(
  p_store_id uuid,
  p_event_key text,
  p_local_cash_account_id uuid,
  p_opening_balance bigint,
  p_date_key date
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_receipt public.sync_event_receipts%rowtype;
  v_mapping public.sync_entity_mappings%rowtype;
  v_remote_cash_account_id uuid;
  v_result jsonb;
  v_request_hash text;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or p_local_cash_account_id is null
     or p_event_key is null or length(trim(p_event_key)) < 8
     or length(p_event_key) > 160
     or p_opening_balance is null or p_opening_balance < 0
     or p_date_key is null then
    raise exception 'invalid_cash_opening_sync_request';
  end if;
  if not public.is_store_manager_or_owner(p_store_id) then
    raise exception 'store_manager_required';
  end if;

  v_request_hash := md5(jsonb_build_object(
    'store_id',p_store_id,'local_cash_account_id',p_local_cash_account_id,
    'opening_balance',p_opening_balance,'date_key',p_date_key
  )::text);

  select * into v_receipt
  from public.sync_event_receipts
  where store_id = p_store_id and event_key = p_event_key;
  if found then
    if v_receipt.event_type <> 'cash.opening_created'
       or v_receipt.entity_type <> 'cashAccount'
       or v_receipt.local_entity_id <> p_local_cash_account_id
       or v_receipt.request_hash <> v_request_hash then
      raise exception 'idempotency_key_reused_for_different_cash_opening';
    end if;
    return v_receipt.result;
  end if;

  -- Reuse the already audited, idempotent cash-opening operation.
  v_remote_cash_account_id := public.open_cash_account(
    p_store_id,p_date_key,p_opening_balance,p_event_key
  );

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'cashAccount',p_local_cash_account_id,
    v_remote_cash_account_id,p_event_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  select * into v_mapping
  from public.sync_entity_mappings
  where store_id = p_store_id
    and entity_type = 'cashAccount'
    and local_entity_id = p_local_cash_account_id
  for update;

  if not found or v_mapping.remote_entity_id <> v_remote_cash_account_id then
    raise exception 'cash_account_mapping_conflict';
  end if;

  v_result := jsonb_build_object(
    'ok',true,'eventType','cash.opening_created',
    'entityType','cashAccount','localId',p_local_cash_account_id,
    'remoteId',v_remote_cash_account_id,'openingBalance',p_opening_balance,
    'dateKey',p_date_key
  );

  insert into public.sync_event_receipts(
    store_id,event_key,event_type,entity_type,local_entity_id,
    remote_entity_id,result,request_hash,created_by
  ) values (
    p_store_id,p_event_key,'cash.opening_created','cashAccount',
    p_local_cash_account_id,v_remote_cash_account_id,v_result,v_request_hash,v_user_id
  );

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'sync.cash_opening_mapped','cash_account',
    v_remote_cash_account_id,
    jsonb_build_object(
      'local_cash_account_id',p_local_cash_account_id,
      'opening_balance',p_opening_balance,'date_key',p_date_key,
      'event_key',p_event_key
    ),p_event_key
  );

  return v_result;
end;
$$;

revoke all on function public.apply_cash_opening_sync_event(uuid,text,uuid,bigint,date) from public, anon;
grant execute on function public.apply_cash_opening_sync_event(uuid,text,uuid,bigint,date) to authenticated;

commit;
