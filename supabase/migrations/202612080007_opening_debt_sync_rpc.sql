-- Phase 10.10: idempotent opening debt sync after the party record is mapped.
-- Git-only migration. Do not apply before isolated PostgreSQL integration tests.

begin;

alter table public.sync_event_receipts
  drop constraint if exists sync_event_receipts_entity_type_check;
alter table public.sync_event_receipts
  add constraint sync_event_receipts_entity_type_check
  check (entity_type in ('product','customer','supplier','debt'));

create or replace function public.apply_opening_debt_sync_event(
  p_store_id uuid,
  p_event_key text,
  p_party_type text,
  p_party_local_id uuid,
  p_debt jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_receipt public.sync_event_receipts%rowtype;
  v_party_mapping public.sync_entity_mappings%rowtype;
  v_debt_mapping public.sync_entity_mappings%rowtype;
  v_debt_id uuid;
  v_amount bigint;
  v_party_balance bigint;
  v_date_key date;
  v_reference_id uuid;
  v_result jsonb;
  v_request_hash text;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or p_party_local_id is null
     or p_event_key is null or length(trim(p_event_key)) < 8
     or length(p_event_key) > 160
     or p_party_type not in ('customer','supplier')
     or p_debt is null or jsonb_typeof(p_debt) <> 'object' then
    raise exception 'invalid_opening_debt_sync_request';
  end if;
  if not public.is_store_manager_or_owner(p_store_id) then
    raise exception 'store_manager_required';
  end if;

  v_debt_id := (p_debt->>'id')::uuid;
  v_amount := (p_debt->>'originalAmount')::bigint;
  v_date_key := (p_debt->>'dateKey')::date;
  v_reference_id := (p_debt->>'referenceId')::uuid;

  if v_debt_id is null or v_amount is null or v_amount <= 0
     or (p_debt->>'storeId')::uuid is distinct from p_store_id
     or (p_debt->>'partyId')::uuid is distinct from p_party_local_id
     or p_debt->>'partyType' is distinct from p_party_type
     or (p_debt->>'remainingAmount')::bigint is distinct from v_amount
     or coalesce((p_debt->>'settled')::boolean,false) then
    raise exception 'opening_debt_payload_mismatch';
  end if;

  v_request_hash := md5(jsonb_build_object(
    'store_id',p_store_id,'party_type',p_party_type,
    'party_local_id',p_party_local_id,'debt',p_debt
  )::text);

  select * into v_receipt
  from public.sync_event_receipts
  where store_id = p_store_id and event_key = p_event_key;
  if found then
    if v_receipt.event_type <> 'debt.opening_created'
       or v_receipt.entity_type <> 'debt'
       or v_receipt.local_entity_id <> v_debt_id
       or v_receipt.request_hash <> v_request_hash then
      raise exception 'idempotency_key_reused_for_different_opening_debt';
    end if;
    return v_receipt.result;
  end if;

  select * into v_party_mapping
  from public.sync_entity_mappings
  where store_id = p_store_id
    and entity_type = p_party_type
    and local_entity_id = p_party_local_id
  for update;
  if not found or v_party_mapping.remote_entity_id <> p_party_local_id then
    raise exception 'opening_debt_party_not_synced';
  end if;

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'debt',v_debt_id,v_debt_id,p_event_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  select * into v_debt_mapping
  from public.sync_entity_mappings
  where store_id = p_store_id
    and entity_type = 'debt'
    and local_entity_id = v_debt_id
  for update;
  if not found or v_debt_mapping.remote_entity_id <> v_debt_id then
    raise exception 'opening_debt_mapping_conflict';
  end if;

  if p_party_type = 'customer' then
    update public.customers
    set balance = balance + v_amount, updated_at = now()
    where store_id = p_store_id and id = p_party_local_id
    returning balance into v_party_balance;
  else
    update public.suppliers
    set balance = balance + v_amount, updated_at = now()
    where store_id = p_store_id and id = p_party_local_id
    returning balance into v_party_balance;
  end if;
  if not found then raise exception 'opening_debt_party_not_found'; end if;

  insert into public.debts(
    id,store_id,party_type,customer_id,supplier_id,reference_id,
    original_amount,remaining_amount,date_key,settled,created_at,updated_at
  ) values (
    v_debt_id,p_store_id,p_party_type,
    case when p_party_type = 'customer' then p_party_local_id else null end,
    case when p_party_type = 'supplier' then p_party_local_id else null end,
    v_reference_id,v_amount,v_amount,v_date_key,false,
    coalesce(nullif(p_debt->>'createdAt','')::timestamptz,now()),now()
  );

  v_result := jsonb_build_object(
    'ok',true,'eventType','debt.opening_created',
    'entityType','debt','localId',v_debt_id,'remoteId',v_debt_id,
    'partyType',p_party_type,'partyId',p_party_local_id,
    'openingAmount',v_amount,'partyBalance',v_party_balance
  );

  insert into public.sync_event_receipts(
    store_id,event_key,event_type,entity_type,local_entity_id,
    remote_entity_id,result,request_hash,created_by
  ) values (
    p_store_id,p_event_key,'debt.opening_created','debt',
    v_debt_id,v_debt_id,v_result,v_request_hash,v_user_id
  );

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'sync.opening_debt_applied','debt',v_debt_id,
    jsonb_build_object(
      'party_type',p_party_type,'party_id',p_party_local_id,
      'amount',v_amount,'event_key',p_event_key
    ),p_event_key
  );

  return v_result;
end;
$$;

revoke all on function public.apply_opening_debt_sync_event(uuid,text,text,uuid,jsonb) from public, anon;
grant execute on function public.apply_opening_debt_sync_event(uuid,text,text,uuid,jsonb) to authenticated;

commit;
