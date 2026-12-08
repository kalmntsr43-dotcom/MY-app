-- Phase 10.14: map local payments and allocations through the atomic payment RPC.
-- Git-only migration. Run against isolated PostgreSQL before applying.

begin;

create or replace function public.apply_payment_sync_event(
  p_store_id uuid,
  p_local_payment_id uuid,
  p_date_key date,
  p_party_type text,
  p_party_local_id uuid,
  p_amount bigint,
  p_event_key text,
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
  v_party_mapping public.sync_entity_mappings%rowtype;
  v_debt_mapping public.sync_entity_mappings%rowtype;
  v_mapping public.sync_entity_mappings%rowtype;
  v_local_allocation record;
  v_remote_party_id uuid;
  v_remote_debt_id uuid;
  v_remote_payment_id uuid;
  v_remote_allocation_id uuid;
  v_remote_allocations jsonb := '[]'::jsonb;
  v_allocation_mappings jsonb := '[]'::jsonb;
  v_allocation_count integer := 0;
  v_allocation_total bigint := 0;
  v_result jsonb;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or p_local_payment_id is null
     or p_party_type not in ('customer','supplier')
     or p_party_local_id is null or p_date_key is null
     or p_amount is null or p_amount <= 0
     or p_event_key is null or length(trim(p_event_key)) < 8
     or length(p_event_key) > 160
     or coalesce(jsonb_typeof(p_allocations),'') <> 'array'
     or jsonb_array_length(p_allocations) = 0 then
    raise exception 'invalid_payment_sync_request';
  end if;

  select * into v_party_mapping
  from public.sync_entity_mappings
  where store_id = p_store_id
    and entity_type = p_party_type
    and local_entity_id = p_party_local_id
  for update;
  if not found then raise exception 'payment_party_not_synced'; end if;
  v_remote_party_id := v_party_mapping.remote_entity_id;

  select count(*)::integer, coalesce(sum(x.amount),0)::bigint
    into v_allocation_count, v_allocation_total
  from jsonb_to_recordset(p_allocations) as x(
    allocation_id uuid,debt_id uuid,allocation_order integer,amount bigint
  )
  where x.allocation_id is not null
    and x.debt_id is not null
    and x.allocation_order > 0
    and x.amount > 0;

  if v_allocation_count <> jsonb_array_length(p_allocations)
     or v_allocation_total <> p_amount then
    raise exception 'payment_sync_allocation_total_mismatch';
  end if;

  if exists (
    select 1 from jsonb_to_recordset(p_allocations) as x(allocation_id uuid)
    group by x.allocation_id having x.allocation_id is null or count(*) > 1
  ) or exists (
    select 1 from jsonb_to_recordset(p_allocations) as x(debt_id uuid)
    group by x.debt_id having x.debt_id is null or count(*) > 1
  ) or exists (
    select 1 from jsonb_to_recordset(p_allocations) as x(allocation_order integer)
    group by x.allocation_order having x.allocation_order is null or count(*) > 1
  ) then
    raise exception 'invalid_or_duplicate_payment_sync_allocation';
  end if;

  for v_local_allocation in
    select *
    from jsonb_to_recordset(p_allocations) as x(
      allocation_id uuid,debt_id uuid,allocation_order integer,amount bigint
    )
    order by x.allocation_order
  loop
    select * into v_debt_mapping
    from public.sync_entity_mappings
    where store_id = p_store_id
      and entity_type = 'debt'
      and local_entity_id = v_local_allocation.debt_id
    for update;
    if not found then raise exception 'payment_debt_not_synced'; end if;

    v_remote_debt_id := v_debt_mapping.remote_entity_id;
    v_remote_allocations := v_remote_allocations || jsonb_build_array(
      jsonb_build_object(
        'debt_id',v_remote_debt_id,
        'amount',v_local_allocation.amount
      )
    );
  end loop;

  v_remote_payment_id := public.post_payment(
    p_store_id,p_date_key,p_party_type,v_remote_party_id,p_amount,
    p_event_key,v_remote_allocations,p_channel,p_note
  );

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'payment',p_local_payment_id,v_remote_payment_id,p_event_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  select * into v_mapping
  from public.sync_entity_mappings
  where store_id = p_store_id and entity_type = 'payment'
    and local_entity_id = p_local_payment_id
  for update;
  if not found or v_mapping.remote_entity_id <> v_remote_payment_id then
    raise exception 'payment_identity_mapping_conflict';
  end if;

  for v_local_allocation in
    select *
    from jsonb_to_recordset(p_allocations) as x(
      allocation_id uuid,debt_id uuid,allocation_order integer,amount bigint
    )
    order by x.allocation_order
  loop
    select m.remote_entity_id into v_remote_debt_id
    from public.sync_entity_mappings m
    where m.store_id = p_store_id and m.entity_type = 'debt'
      and m.local_entity_id = v_local_allocation.debt_id;

    select pa.id into v_remote_allocation_id
    from public.payment_allocations pa
    where pa.store_id = p_store_id
      and pa.payment_id = v_remote_payment_id
      and pa.debt_id = v_remote_debt_id
      and pa.allocation_order = v_local_allocation.allocation_order
      and pa.amount = v_local_allocation.amount;

    if v_remote_allocation_id is null then
      raise exception 'payment_allocation_not_created_by_payment_rpc';
    end if;

    insert into public.sync_entity_mappings(
      store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
    ) values (
      p_store_id,'paymentAllocation',v_local_allocation.allocation_id,
      v_remote_allocation_id,p_event_key,v_user_id
    ) on conflict (store_id,entity_type,local_entity_id) do nothing;

    select * into v_mapping
    from public.sync_entity_mappings
    where store_id = p_store_id and entity_type = 'paymentAllocation'
      and local_entity_id = v_local_allocation.allocation_id
    for update;
    if not found or v_mapping.remote_entity_id <> v_remote_allocation_id then
      raise exception 'payment_allocation_identity_mapping_conflict';
    end if;

    v_allocation_mappings := v_allocation_mappings || jsonb_build_array(
      jsonb_build_object(
        'localId',v_local_allocation.allocation_id,
        'remoteId',v_remote_allocation_id
      )
    );
  end loop;

  v_result := jsonb_build_object(
    'ok',true,'entityType','payment',
    'localId',p_local_payment_id,'remoteId',v_remote_payment_id,
    'allocationMappings',v_allocation_mappings
  );

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'sync.payment_applied','payment',v_remote_payment_id,
    jsonb_build_object(
      'local_payment_id',p_local_payment_id,
      'party_type',p_party_type,
      'local_party_id',p_party_local_id,
      'remote_party_id',v_remote_party_id,
      'allocation_count',v_allocation_count,
      'event_key',p_event_key
    ),p_event_key
  );

  return v_result;
end;
$$;

revoke all on function public.apply_payment_sync_event(
  uuid,uuid,date,text,uuid,bigint,text,jsonb,text,text
) from public, anon;
grant execute on function public.apply_payment_sync_event(
  uuid,uuid,date,text,uuid,bigint,text,jsonb,text,text
) to authenticated;

commit;
