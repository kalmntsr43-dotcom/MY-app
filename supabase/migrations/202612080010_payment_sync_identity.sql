-- Phase 10.13: preserve payment allocation order and stable client identities during sync.
-- Git-only migration. Run against isolated PostgreSQL before applying to any project.
begin;

create or replace function public.post_payment(
  p_store_id uuid,
  p_date_key date,
  p_party_type text,
  p_party_id uuid,
  p_amount bigint,
  p_idempotency_key text,
  p_allocations jsonb,
  p_channel text default null,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_role text;
  v_payment_id uuid;
  v_request_hash text;
  v_existing_hash text;
  v_existing_status text;
  v_existing_result uuid;
  v_allocation record;
  v_allocation_count integer := 0;
  v_allocation_total bigint := 0;
  v_order integer := 0;
  v_debt public.debts%rowtype;
  v_now timestamptz := now();
begin
  if v_user_id is null then
    raise exception 'authentication_required';
  end if;

  if not public.is_store_member(p_store_id) then
    raise exception 'store_access_denied';
  end if;

  v_role := coalesce(public.current_store_role(p_store_id), '');
  if v_role not in ('owner','manager','cashier') then
    raise exception 'payment_role_not_allowed';
  end if;

  if p_party_type is null or p_party_type not in ('customer','supplier') then
    raise exception 'invalid_party_type';
  end if;

  if p_party_type = 'supplier' and v_role not in ('owner','manager') then
    raise exception 'supplier_payment_role_not_allowed';
  end if;

  if p_party_id is null or p_date_key is null
     or p_amount is null or p_amount <= 0 then
    raise exception 'invalid_payment_details';
  end if;

  if length(trim(coalesce(p_idempotency_key,''))) < 8
     or length(p_idempotency_key) > 160 then
    raise exception 'invalid_idempotency_key';
  end if;

  if coalesce(jsonb_typeof(p_allocations),'') <> 'array'
     or jsonb_array_length(p_allocations) = 0 then
    raise exception 'payment_requires_debt_allocations';
  end if;

  if p_party_type = 'customer' then
    if not exists (
      select 1 from public.customers c
      where c.id = p_party_id and c.store_id = p_store_id
    ) then
      raise exception 'customer_not_in_store';
    end if;
  else
    if not exists (
      select 1 from public.suppliers s
      where s.id = p_party_id and s.store_id = p_store_id
    ) then
      raise exception 'supplier_not_in_store';
    end if;
  end if;

  select count(*)::integer, coalesce(sum(x.amount),0)::bigint
    into v_allocation_count, v_allocation_total
  from jsonb_to_recordset(p_allocations) as x(
    allocation_id uuid, allocation_order integer, debt_id uuid, amount bigint
  )
  where x.allocation_id is not null
    and x.allocation_order > 0
    and x.debt_id is not null
    and x.amount > 0;

  if v_allocation_count <> jsonb_array_length(p_allocations)
     or v_allocation_total <> p_amount then
    raise exception 'payment_allocation_total_mismatch';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_allocations) as x(debt_id uuid)
    group by x.debt_id
    having count(*) > 1
  ) then
    raise exception 'duplicate_debt_allocation';
  end if;

  if exists (
    select 1 from jsonb_to_recordset(p_allocations) as x(allocation_id uuid)
    group by x.allocation_id
    having x.allocation_id is null or count(*) > 1
  ) then raise exception 'invalid_or_duplicate_payment_allocation_id'; end if;

  if exists (
    select 1 from jsonb_to_recordset(p_allocations) as x(allocation_order integer)
    group by x.allocation_order
    having x.allocation_order is null or x.allocation_order <= 0 or count(*) > 1
  ) then raise exception 'invalid_or_duplicate_payment_allocation_order'; end if;

  v_request_hash := md5(jsonb_build_object(
    'operation_type','payment',
    'store_id',p_store_id,
    'date_key',p_date_key,
    'party_type',p_party_type,
    'party_id',p_party_id,
    'amount',p_amount,
    'allocations',p_allocations,
    'channel',p_channel,
    'note',p_note
  )::text);

  insert into public.operation_requests(
    store_id,idempotency_key,operation_type,request_hash,status,created_by
  ) values (
    p_store_id,p_idempotency_key,'payment',v_request_hash,'processing',v_user_id
  ) on conflict (store_id,idempotency_key) do nothing;

  select request_hash,status,result_id
    into v_existing_hash,v_existing_status,v_existing_result
  from public.operation_requests
  where store_id = p_store_id and idempotency_key = p_idempotency_key
  for update;

  if v_existing_hash <> v_request_hash then
    raise exception 'idempotency_key_reused_with_different_payload';
  end if;

  if v_existing_status = 'completed' then
    return v_existing_result;
  end if;

  -- Lock every target debt in stable order before changing any balance.
  perform d.id
  from public.debts d
  join jsonb_to_recordset(p_allocations) as x(debt_id uuid)
    on x.debt_id = d.id
  where d.store_id = p_store_id
    and d.party_type = p_party_type
    and d.settled = false
    and (
      (p_party_type = 'customer' and d.customer_id = p_party_id)
      or
      (p_party_type = 'supplier' and d.supplier_id = p_party_id)
    )
  order by d.id
  for update of d;

  if (
    select count(*)
    from public.debts d
    join jsonb_to_recordset(p_allocations) as x(debt_id uuid)
      on x.debt_id = d.id
    where d.store_id = p_store_id
      and d.party_type = p_party_type
      and d.settled = false
      and (
        (p_party_type = 'customer' and d.customer_id = p_party_id)
        or
        (p_party_type = 'supplier' and d.supplier_id = p_party_id)
      )
  ) <> v_allocation_count then
    raise exception 'debt_not_open_or_not_owned_by_party';
  end if;

  for v_allocation in
    select x.debt_id,x.amount,x.allocation_id,x.allocation_order
    from jsonb_to_recordset(p_allocations) as x(
      allocation_id uuid, allocation_order integer, debt_id uuid, amount bigint
    )
    order by x.allocation_order
  loop
    select * into v_debt
    from public.debts
    where id = v_allocation.debt_id
      and store_id = p_store_id
    for update;

    if v_allocation.amount > v_debt.remaining_amount then
      raise exception 'payment_exceeds_debt_remaining';
    end if;
  end loop;

  insert into public.payments(
    store_id,date_key,party_type,customer_id,supplier_id,
    amount,channel,note,idempotency_key,created_by
  ) values (
    p_store_id,p_date_key,p_party_type,
    case when p_party_type = 'customer' then p_party_id else null end,
    case when p_party_type = 'supplier' then p_party_id else null end,
    p_amount,p_channel,p_note,p_idempotency_key,v_user_id
  ) returning id into v_payment_id;

  for v_allocation in
    select x.debt_id,x.amount,x.allocation_id,x.allocation_order
    from jsonb_to_recordset(p_allocations) as x(
      allocation_id uuid, allocation_order integer, debt_id uuid, amount bigint
    )
    order by x.allocation_order
  loop
    v_order := v_order + 1;

    update public.debts
    set remaining_amount = remaining_amount - v_allocation.amount,
        settled = (remaining_amount - v_allocation.amount = 0),
        updated_at = v_now
    where id = v_allocation.debt_id and store_id = p_store_id;

    insert into public.payment_allocations(
      id,store_id,payment_id,debt_id,allocation_order,amount
    ) values (
      v_allocation.allocation_id,p_store_id,v_payment_id,
      v_allocation.debt_id,v_allocation.allocation_order,v_allocation.amount
    );
  end loop;

  if p_party_type = 'customer' then
    update public.customers
    set balance = balance - p_amount, updated_at = v_now
    where id = p_party_id and store_id = p_store_id;
  else
    update public.suppliers
    set balance = balance - p_amount, updated_at = v_now
    where id = p_party_id and store_id = p_store_id;
  end if;

  insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
  values (
    p_store_id,
    case when p_party_type = 'customer' then p_amount else -p_amount end,
    0,p_date_key
  )
  on conflict (store_id) do update
    set balance = public.cash_accounts.balance + excluded.balance,
        updated_at = v_now;

  insert into public.cash_movements(
    store_id,date_key,movement_type,amount,direction,reference_id,
    description,idempotency_key,created_by
  ) values (
    p_store_id,p_date_key,
    case when p_party_type = 'customer' then 'customer_payment' else 'supplier_payment' end,
    p_amount,
    case when p_party_type = 'customer' then 'in' else 'out' end,
    v_payment_id,
    case when p_party_type = 'customer' then 'تحصيل من عميل' else 'سداد لمورد' end,
    p_idempotency_key,v_user_id
  );

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,
    case when p_party_type = 'customer' then 'customer.payment_received' else 'supplier.payment_made' end,
    'payment',v_payment_id,
    jsonb_build_object(
      'party_type',p_party_type,
      'party_id',p_party_id,
      'amount',p_amount,
      'allocation_count',v_allocation_count
    ),
    p_idempotency_key
  );

  update public.operation_requests
  set result_id = v_payment_id,status = 'completed',completed_at = v_now
  where store_id = p_store_id and idempotency_key = p_idempotency_key;

  return v_payment_id;
end;
$$;

revoke all on function public.post_payment(
  uuid,date,text,uuid,bigint,text,jsonb,text,text
) from public, anon;
grant execute on function public.post_payment(
  uuid,date,text,uuid,bigint,text,jsonb,text,text
) to authenticated;

create or replace function public.apply_payment_sync_event(
  p_store_id uuid,
  p_local_payment_id uuid,
  p_event_key text,
  p_date_key date,
  p_party_type text,
  p_party_id uuid,
  p_amount bigint,
  p_allocations jsonb,
  p_channel text default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_remote_payment_id uuid;
  v_allocation record;
  v_mapping public.sync_entity_mappings%rowtype;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or p_local_payment_id is null
     or p_event_key is null or length(trim(p_event_key)) < 8
     or length(p_event_key) > 160 then
    raise exception 'invalid_payment_sync_wrapper_request';
  end if;

  v_remote_payment_id := public.post_payment(
    p_store_id,p_date_key,p_party_type,p_party_id,p_amount,
    p_event_key,p_allocations,p_channel,p_note
  );

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'payment',p_local_payment_id,v_remote_payment_id,p_event_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  select * into v_mapping
  from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='payment'
    and local_entity_id=p_local_payment_id
  for update;
  if not found or v_mapping.remote_entity_id <> v_remote_payment_id then
    raise exception 'payment_identity_mapping_conflict';
  end if;

  for v_allocation in
    select x.allocation_id
    from jsonb_to_recordset(p_allocations) as x(allocation_id uuid)
  loop
    insert into public.sync_entity_mappings(
      store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
    ) values (
      p_store_id,'paymentAllocation',v_allocation.allocation_id,
      v_allocation.allocation_id,p_event_key,v_user_id
    ) on conflict (store_id,entity_type,local_entity_id) do nothing;

    select * into v_mapping
    from public.sync_entity_mappings
    where store_id=p_store_id and entity_type='paymentAllocation'
      and local_entity_id=v_allocation.allocation_id
    for update;
    if not found or v_mapping.remote_entity_id <> v_allocation.allocation_id then
      raise exception 'payment_allocation_identity_mapping_conflict';
    end if;
  end loop;

  return jsonb_build_object(
    'ok',true,'entityType','payment',
    'localId',p_local_payment_id,'remoteId',v_remote_payment_id,
    'allocationCount',jsonb_array_length(p_allocations)
  );
end;
$$;

revoke all on function public.apply_payment_sync_event(uuid,uuid,text,date,text,uuid,bigint,jsonb,text,text) from public,anon;
grant execute on function public.apply_payment_sync_event(uuid,uuid,text,date,text,uuid,bigint,jsonb,text,text) to authenticated;


commit;
