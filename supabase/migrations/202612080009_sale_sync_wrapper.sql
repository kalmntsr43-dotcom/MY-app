-- Phase 10.13: sync wrapper for sales with client invoice-line identity.
-- Git-only migration. Test in isolated PostgreSQL before applying.

begin;

alter table public.sync_event_receipts
  drop constraint if exists sync_event_receipts_entity_type_check;
alter table public.sync_event_receipts
  add constraint sync_event_receipts_entity_type_check
  check (entity_type in ('product','customer','supplier','debt','cashAccount','sale'));

create or replace function public.sync_post_sale(
  p_store_id uuid,
  p_local_sale_id uuid,
  p_date_key date,
  p_subtotal bigint,
  p_discount bigint,
  p_total bigint,
  p_cash_paid bigint,
  p_credit_paid bigint,
  p_customer_id uuid,
  p_local_debt_id uuid,
  p_lines jsonb,
  p_event_key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_receipt public.sync_event_receipts%rowtype;
  v_remote_sale_id uuid;
  v_remote_debt_id uuid;
  v_line record;
  v_line_count integer := 0;
  v_result jsonb;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager','cashier') then
    raise exception 'sale_role_not_allowed';
  end if;
  if p_store_id is null or p_local_sale_id is null or p_date_key is null
     or p_event_key is null or length(trim(p_event_key)) < 8
     or length(p_event_key) > 160
     or p_cash_paid is null or p_credit_paid is null
     or p_cash_paid < 0 or p_credit_paid < 0 then
    raise exception 'invalid_sale_sync_request';
  end if;

  select * into v_receipt
  from public.sync_event_receipts
  where store_id = p_store_id and event_key = p_event_key;
  if found then
    if v_receipt.event_type <> 'sale.created'
       or v_receipt.entity_type <> 'sale'
       or v_receipt.local_entity_id <> p_local_sale_id then
      raise exception 'idempotency_key_reused_for_different_sale';
    end if;
    return v_receipt.result;
  end if;

  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'sale_sync_requires_lines';
  end if;
  select count(*) into v_line_count
  from jsonb_to_recordset(p_lines) as x(line_id uuid, product_id uuid);
  if v_line_count <> jsonb_array_length(p_lines)
     or exists (
       select 1 from jsonb_to_recordset(p_lines) as x(line_id uuid)
       group by x.line_id
       having x.line_id is null or count(*) > 1
     ) then
    raise exception 'invalid_sale_sync_line_ids';
  end if;

  if (p_credit_paid > 0 and p_local_debt_id is null)
     or (p_credit_paid = 0 and p_local_debt_id is not null) then
    raise exception 'sale_sync_debt_identity_mismatch';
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

  if not exists (
    select 1 from public.sync_entity_mappings
    where store_id = p_store_id and entity_type = 'sale'
      and local_entity_id = p_local_sale_id and remote_entity_id = v_remote_sale_id
  ) then raise exception 'sale_sync_mapping_conflict'; end if;

  for v_line in
    select x.line_id
    from jsonb_to_recordset(p_lines) as x(line_id uuid)
  loop
    if not exists (
      select 1 from public.sale_lines
      where store_id = p_store_id and sale_id = v_remote_sale_id and id = v_line.line_id
    ) then raise exception 'sale_line_not_created_by_sale_rpc'; end if;

    insert into public.sync_entity_mappings(
      store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
    ) values (
      p_store_id,'saleLine',v_line.line_id,v_line.line_id,p_event_key,v_user_id
    ) on conflict (store_id,entity_type,local_entity_id) do nothing;

    if not exists (
      select 1 from public.sync_entity_mappings
      where store_id = p_store_id and entity_type = 'saleLine'
        and local_entity_id = v_line.line_id and remote_entity_id = v_line.line_id
    ) then raise exception 'sale_line_sync_mapping_conflict'; end if;
  end loop;

  if p_credit_paid > 0 then
    select min(id) into v_remote_debt_id
    from public.debts
    where store_id = p_store_id
      and party_type = 'customer'
      and reference_id = v_remote_sale_id
      and customer_id = p_customer_id
    having count(*) = 1;

    if v_remote_debt_id is null then
      raise exception 'sale_sync_expected_one_customer_debt';
    end if;

    insert into public.sync_entity_mappings(
      store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
    ) values (
      p_store_id,'debt',p_local_debt_id,v_remote_debt_id,p_event_key,v_user_id
    ) on conflict (store_id,entity_type,local_entity_id) do nothing;

    if not exists (
      select 1 from public.sync_entity_mappings
      where store_id = p_store_id and entity_type = 'debt'
        and local_entity_id = p_local_debt_id and remote_entity_id = v_remote_debt_id
    ) then raise exception 'sale_debt_sync_mapping_conflict'; end if;
  end if;

  v_result := jsonb_build_object(
    'ok',true,'eventType','sale.created','entityType','sale',
    'localId',p_local_sale_id,'remoteId',v_remote_sale_id,
    'localDebtId',p_local_debt_id,'debtId',v_remote_debt_id,
    'lineIds',(select coalesce(jsonb_agg(x.line_id),'[]'::jsonb)
      from jsonb_to_recordset(p_lines) as x(line_id uuid))
  );

  insert into public.sync_event_receipts(
    store_id,event_key,event_type,entity_type,local_entity_id,
    remote_entity_id,result,created_by
  ) values (
    p_store_id,p_event_key,'sale.created','sale',
    p_local_sale_id,v_remote_sale_id,v_result,v_user_id
  );

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'sync.sale_applied','sale',v_remote_sale_id,
    jsonb_build_object(
      'local_sale_id',p_local_sale_id,'local_debt_id',p_local_debt_id,
      'remote_debt_id',v_remote_debt_id,'line_count',v_line_count,
      'event_key',p_event_key
    ),p_event_key
  );

  return v_result;
end;
$$;

revoke all on function public.sync_post_sale(
  uuid,uuid,date,bigint,bigint,bigint,bigint,bigint,uuid,uuid,jsonb,text
) from public, anon;
grant execute on function public.sync_post_sale(
  uuid,uuid,date,bigint,bigint,bigint,bigint,bigint,uuid,uuid,jsonb,text
) to authenticated;

commit;
