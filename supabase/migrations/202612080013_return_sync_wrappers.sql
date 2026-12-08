-- Phase 10.16: return sync wrappers preserve invoice and return identity.
-- Git-only migration. Test in isolated PostgreSQL before applying.
begin;

create or replace function public.apply_sale_return_sync_event(
  p_store_id uuid,
  p_local_return_id uuid,
  p_local_sale_id uuid,
  p_local_debt_id uuid,
  p_date_key date,
  p_refund_mode text,
  p_lines jsonb,
  p_event_key text,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_remote_sale_id uuid;
  v_remote_return_id uuid;
  v_remote_debt_id uuid;
  v_total_amount bigint;
  v_mapping public.sync_entity_mappings%rowtype;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if p_store_id is null or p_local_return_id is null or p_local_sale_id is null
     or p_event_key is null or length(trim(p_event_key)) < 8
     or length(p_event_key) > 160 then
    raise exception 'invalid_sale_return_sync_request';
  end if;
  if p_refund_mode is null or p_refund_mode not in ('cash','credit') then raise exception 'invalid_sale_return_mode'; end if;
  if (p_refund_mode='credit' and p_local_debt_id is null)
     or (p_refund_mode='cash' and p_local_debt_id is not null) then
    raise exception 'sale_return_debt_identity_mismatch';
  end if;

  select remote_entity_id into v_remote_sale_id
  from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='sale' and local_entity_id=p_local_sale_id;
  if not found then raise exception 'sale_not_synced_before_return'; end if;

  if p_refund_mode='credit' then
    select remote_entity_id into v_remote_debt_id
    from public.sync_entity_mappings
    where store_id=p_store_id and entity_type='debt' and local_entity_id=p_local_debt_id;
    if not found then raise exception 'sale_debt_not_synced_before_credit_return'; end if;
    if not exists (
      select 1 from public.debts
      where store_id=p_store_id and id=v_remote_debt_id
        and party_type='customer' and reference_id=v_remote_sale_id
    ) then raise exception 'sale_return_debt_does_not_match_sale'; end if;
    v_remote_return_id := public.post_sale_credit_return(
      p_store_id,v_remote_sale_id,p_date_key,'credit',p_lines,p_event_key,p_reason
    );
  else
    v_remote_return_id := public.post_sale_return(
      p_store_id,v_remote_sale_id,p_date_key,'cash',p_lines,p_event_key,p_reason
    );
  end if;

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'saleReturn',p_local_return_id,v_remote_return_id,p_event_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  select * into v_mapping
  from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='saleReturn'
    and local_entity_id=p_local_return_id
  for update;
  if not found or v_mapping.remote_entity_id <> v_remote_return_id then
    raise exception 'sale_return_identity_mapping_conflict';
  end if;

  select total_amount into v_total_amount
  from public.sale_returns
  where store_id=p_store_id and id=v_remote_return_id;
  if not found then raise exception 'sale_return_record_not_found_after_rpc'; end if;

  return jsonb_build_object(
    'ok',true,'entityType','saleReturn',
    'localId',p_local_return_id,'remoteId',v_remote_return_id,
    'refundMode',p_refund_mode,'totalAmount',v_total_amount
  );
end;
$$;

create or replace function public.apply_purchase_return_sync_event(
  p_store_id uuid,
  p_local_return_id uuid,
  p_local_purchase_id uuid,
  p_date_key date,
  p_settlement_mode text,
  p_lines jsonb,
  p_event_key text,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_remote_purchase_id uuid;
  v_remote_return_id uuid;
  v_total_amount bigint;
  v_mapping public.sync_entity_mappings%rowtype;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if p_store_id is null or p_local_return_id is null or p_local_purchase_id is null
     or p_event_key is null or length(trim(p_event_key)) < 8
     or length(p_event_key) > 160 then
    raise exception 'invalid_purchase_return_sync_request';
  end if;
  if p_settlement_mode is null or p_settlement_mode not in ('cash','mixed') then raise exception 'invalid_purchase_return_mode'; end if;

  select remote_entity_id into v_remote_purchase_id
  from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='purchase' and local_entity_id=p_local_purchase_id;
  if not found then raise exception 'purchase_not_synced_before_return'; end if;

  if exists (
    select 1 from public.debts
    where store_id=p_store_id and party_type='supplier'
      and reference_id=v_remote_purchase_id
  ) and p_settlement_mode <> 'mixed' then
    raise exception 'purchase_return_must_apply_supplier_debt_first';
  end if;
  if not exists (
    select 1 from public.debts
    where store_id=p_store_id and party_type='supplier'
      and reference_id=v_remote_purchase_id
  ) and p_settlement_mode <> 'cash' then
    raise exception 'purchase_return_has_no_supplier_debt';
  end if;

  v_remote_return_id := public.post_purchase_return(
    p_store_id,v_remote_purchase_id,p_date_key,p_settlement_mode,
    p_lines,p_event_key,p_reason
  );

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'purchaseReturn',p_local_return_id,v_remote_return_id,p_event_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  select * into v_mapping
  from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='purchaseReturn'
    and local_entity_id=p_local_return_id
  for update;
  if not found or v_mapping.remote_entity_id <> v_remote_return_id then
    raise exception 'purchase_return_identity_mapping_conflict';
  end if;

  select total_amount into v_total_amount
  from public.purchase_returns
  where store_id=p_store_id and id=v_remote_return_id;
  if not found then raise exception 'purchase_return_record_not_found_after_rpc'; end if;

  return jsonb_build_object(
    'ok',true,'entityType','purchaseReturn',
    'localId',p_local_return_id,'remoteId',v_remote_return_id,
    'settlementMode',p_settlement_mode,'totalAmount',v_total_amount
  );
end;
$$;

revoke all on function public.apply_sale_return_sync_event(uuid,uuid,uuid,uuid,date,text,jsonb,text,text) from public,anon;
grant execute on function public.apply_sale_return_sync_event(uuid,uuid,uuid,uuid,date,text,jsonb,text,text) to authenticated;
revoke all on function public.apply_purchase_return_sync_event(uuid,uuid,uuid,date,text,jsonb,text,text) from public,anon;
grant execute on function public.apply_purchase_return_sync_event(uuid,uuid,uuid,date,text,jsonb,text,text) to authenticated;

commit;
