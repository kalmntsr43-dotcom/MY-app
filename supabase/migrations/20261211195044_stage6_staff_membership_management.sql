-- Stage 6 candidate. Apply ONLY to isolated development database until accepted.
-- The CI job generates a migration with the pinned Supabase CLI.
begin;

create or replace function private.update_staff_membership_impl(
  p_store_id uuid, p_membership_id uuid, p_expected_updated_at timestamptz,
  p_role text, p_status text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_before public.store_memberships%rowtype;
  v_after public.store_memberships%rowtype;
begin
  if v_actor is null or public.current_store_role(p_store_id) is distinct from 'owner' then
    raise exception 'staff_owner_required' using errcode='42501';
  end if;
  if p_store_id is null or p_membership_id is null or p_expected_updated_at is null or
     p_role is null or p_role not in ('manager','cashier') or
     p_status is null or p_status not in ('active','suspended') then
    raise exception 'staff_membership_invalid_input' using errcode='22023';
  end if;
  -- Serialize the owner-scoped mutation and check real ownership, not merely role.
  perform 1 from public.stores s
    where s.id=p_store_id and s.owner_user_id=v_actor for update;
  if not found then raise exception 'staff_owner_required' using errcode='42501'; end if;
  perform 1 from public.store_memberships m
    where m.store_id=p_store_id and m.user_id=v_actor and m.role='owner' and m.status='active' for update;
  if not found or public.current_store_role(p_store_id) is distinct from 'owner' then
    raise exception 'staff_owner_required' using errcode='42501';
  end if;

  select * into v_before from public.store_memberships m
    where m.id=p_membership_id and m.store_id=p_store_id for update;
  if not found or v_before.role not in ('manager','cashier') or v_before.user_id=v_actor
    or v_before.status not in ('active','suspended') then
    raise exception 'staff_membership_not_manageable' using errcode='42501';
  end if;
  if v_before.updated_at is distinct from p_expected_updated_at then
    raise exception 'staff_membership_stale' using errcode='40001';
  end if;
  if v_before.role=p_role and v_before.status=p_status then
    v_after := v_before;
  else
    update public.store_memberships
      set role=p_role,status=p_status,
          updated_at=greatest(pg_catalog.clock_timestamp(),v_before.updated_at + interval '1 microsecond')
      where id=v_before.id returning * into v_after;
    insert into public.audit_logs(store_id,actor_user_id,action,entity_type,entity_id,details)
      values(p_store_id,v_actor,'staff_membership_updated','store_membership',v_before.id,
        pg_catalog.jsonb_build_object(
          'user_id',v_before.user_id,
          'session_id',auth.jwt()->>'session_id',
          'previous_role',v_before.role,'role',v_after.role,
          'previous_status',v_before.status,'status',v_after.status));
  end if;
  return pg_catalog.jsonb_build_object('id',v_after.id,'store_id',v_after.store_id,
    'user_id',v_after.user_id,'role',v_after.role,'status',v_after.status,'updated_at',v_after.updated_at);
end;
$$;

create or replace function public.update_staff_membership(
  p_store_id uuid, p_membership_id uuid, p_expected_updated_at timestamptz,
  p_role text, p_status text
) returns jsonb language sql security invoker set search_path = ''
as $$
  select private.update_staff_membership_impl(p_store_id,p_membership_id,p_expected_updated_at,p_role,p_status);
$$;

revoke all on function private.update_staff_membership_impl(uuid,uuid,timestamptz,text,text) from public,anon,authenticated;
revoke all on function public.update_staff_membership(uuid,uuid,timestamptz,text,text) from public,anon,authenticated;
grant usage on schema private to authenticated;
grant execute on function private.update_staff_membership_impl(uuid,uuid,timestamptz,text,text) to authenticated;
grant execute on function public.update_staff_membership(uuid,uuid,timestamptz,text,text) to authenticated;
create or replace function public.staff_membership_management_available(p_store_id uuid)
returns boolean language sql stable security invoker set search_path = ''
as $$
  select coalesce(public.current_store_role(p_store_id)='owner',false)
    and not pg_catalog.has_table_privilege('authenticated','public.store_memberships','UPDATE');
$$;
revoke all on function public.staff_membership_management_available(uuid) from public,anon,authenticated;
grant execute on function public.staff_membership_management_available(uuid) to authenticated;
-- The existing owner bootstrap trigger is privileged and unaffected. No client
-- can bypass the audited mutation, promote itself, or create unaccepted accounts.
revoke insert,update,delete on public.store_memberships from public,anon,authenticated;
-- Defense against any legacy column-specific grants.
revoke insert(id,store_id,user_id,role,status,created_at,updated_at),
       update(id,store_id,user_id,role,status,created_at,updated_at)
on public.store_memberships from public,anon,authenticated;

-- Invitations are addressed to a known existing Auth user UUID, not a public
-- email search. Account eligibility is deliberately unchanged. Invited members
-- receive no store access until they explicitly accept.
create or replace function private.create_staff_invitation_impl(
  p_store_id uuid,p_user_id uuid,p_role text
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  v_actor uuid:=auth.uid();
  v_invite public.store_memberships%rowtype;
begin
  if v_actor is null or public.current_store_role(p_store_id) is distinct from 'owner' then
    raise exception 'staff_owner_required' using errcode='42501';
  end if;
  if p_store_id is null or p_user_id is null or p_user_id=v_actor or
     p_role is null or p_role not in ('manager','cashier') then
    raise exception 'staff_invitation_invalid_input' using errcode='22023';
  end if;
  perform 1 from public.stores s where s.id=p_store_id and s.owner_user_id=v_actor for update;
  if not found then raise exception 'staff_owner_required' using errcode='42501'; end if;
  perform 1 from public.store_memberships m where m.store_id=p_store_id and m.user_id=v_actor
    and m.role='owner' and m.status='active' for update;
  if not found or public.current_store_role(p_store_id) is distinct from 'owner' then
    raise exception 'staff_owner_required' using errcode='42501';
  end if;
  -- Coordinate with the existing account bootstrap lock. Do not create a
  -- second Auth user, bypass trial rules, or expose account/email directories.
  perform 1 from auth.users u where u.id=p_user_id for update;
  if not found then raise exception 'staff_invitation_target_unavailable' using errcode='22023'; end if;
  select * into v_invite from public.store_memberships m where m.store_id=p_store_id and m.user_id=p_user_id for update;
  if found then
    if v_invite.status='invited' and v_invite.role=p_role and
      v_invite.updated_at+interval '7 days'>pg_catalog.clock_timestamp() then
      return pg_catalog.jsonb_build_object('id',v_invite.id,'store_id',v_invite.store_id,'user_id',v_invite.user_id,'role',v_invite.role,'status',v_invite.status,'updated_at',v_invite.updated_at);
    end if;
    raise exception 'staff_membership_already_exists' using errcode='23505';
  end if;
  insert into public.store_memberships(store_id,user_id,role,status)
    values(p_store_id,p_user_id,p_role,'invited') returning * into v_invite;
  insert into public.audit_logs(store_id,actor_user_id,action,entity_type,entity_id,details)
    values(p_store_id,v_actor,'staff_invitation_created','store_membership',v_invite.id,
      pg_catalog.jsonb_build_object('user_id',p_user_id,'role',p_role,'session_id',auth.jwt()->>'session_id'));
  return pg_catalog.jsonb_build_object('id',v_invite.id,'store_id',v_invite.store_id,'user_id',v_invite.user_id,'role',v_invite.role,'status',v_invite.status,'updated_at',v_invite.updated_at);
end;
$$;

create or replace function private.list_my_staff_invitations_impl()
returns jsonb language sql stable security definer set search_path=''
as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id',m.id,'store_id',m.store_id,'store_name',s.name,'role',m.role,
    'updated_at',m.updated_at,'expires_at',m.updated_at+interval '7 days')
    order by m.created_at,m.id),'[]'::jsonb)
  from public.store_memberships m join public.stores s on s.id=m.store_id
  where auth.uid() is not null and m.user_id=auth.uid() and m.status='invited'
    and m.role in ('manager','cashier');
$$;

create or replace function private.respond_staff_invitation_impl(
  p_store_id uuid,p_membership_id uuid,p_expected_updated_at timestamptz,p_action text
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  v_actor uuid:=auth.uid();
  v_invite public.store_memberships%rowtype;
  v_owner uuid;
begin
  if v_actor is null then raise exception 'staff_invitation_access_denied' using errcode='42501'; end if;
  if p_store_id is null or p_membership_id is null or p_expected_updated_at is null
    or p_action is null or p_action not in ('accept','decline','cancel') then
    raise exception 'staff_invitation_invalid_input' using errcode='22023';
  end if;
  -- All owner changes and target responses share the same store-row lock.
  select s.owner_user_id into v_owner from public.stores s where s.id=p_store_id for update;
  if not found then raise exception 'staff_invitation_access_denied' using errcode='42501'; end if;
  select * into v_invite from public.store_memberships m where m.store_id=p_store_id
    and m.id=p_membership_id and m.role in ('manager','cashier') for update;
  if not found then raise exception 'staff_invitation_access_denied' using errcode='42501'; end if;
  if p_action='cancel' then
    if v_actor is distinct from v_owner or public.current_store_role(p_store_id) is distinct from 'owner' then
      raise exception 'staff_invitation_access_denied' using errcode='42501';
    end if;
  elsif v_invite.user_id is distinct from v_actor then
    raise exception 'staff_invitation_access_denied' using errcode='42501';
  end if;
  if v_invite.status<>'invited' or v_invite.updated_at is distinct from p_expected_updated_at then
    raise exception 'staff_invitation_stale' using errcode='40001';
  end if;
  if p_action='accept' then
    if not coalesce(public.is_current_user_account_allowed(),false) then
      raise exception 'account_access_denied' using errcode='42501';
    end if;
    if v_invite.updated_at+interval '7 days'<=pg_catalog.clock_timestamp() then
      raise exception 'staff_invitation_expired' using errcode='22023';
    end if;
    if not exists (select 1 from public.store_memberships m where m.store_id=p_store_id
       and m.user_id=v_owner and m.role='owner' and m.status='active') then
      raise exception 'staff_invitation_access_denied' using errcode='42501';
    end if;
    update public.store_memberships set status='active',
      updated_at=greatest(pg_catalog.clock_timestamp(),v_invite.updated_at+interval '1 microsecond')
      where id=v_invite.id;
  else
    -- Removing an unaccepted invitation only; never delete active/suspended
    -- membership or any employee, payroll or financial record.
    delete from public.store_memberships where id=v_invite.id;
  end if;
  insert into public.audit_logs(store_id,actor_user_id,action,entity_type,entity_id,details)
    values(p_store_id,v_actor,'staff_invitation_'||p_action,'store_membership',v_invite.id,
      pg_catalog.jsonb_build_object('user_id',v_invite.user_id,'role',v_invite.role,'session_id',auth.jwt()->>'session_id'));
  return pg_catalog.jsonb_build_object('id',v_invite.id,'store_id',p_store_id,
    'user_id',v_invite.user_id,'outcome',p_action);
end;
$$;

create or replace function public.create_staff_invitation(p_store_id uuid,p_user_id uuid,p_role text)
returns jsonb language sql security invoker set search_path=''
as $$ select private.create_staff_invitation_impl(p_store_id,p_user_id,p_role); $$;
create or replace function public.list_my_staff_invitations()
returns jsonb language sql stable security invoker set search_path=''
as $$ select private.list_my_staff_invitations_impl(); $$;
create or replace function public.respond_staff_invitation(p_store_id uuid,p_membership_id uuid,p_expected_updated_at timestamptz,p_action text)
returns jsonb language sql security invoker set search_path=''
as $$ select private.respond_staff_invitation_impl(p_store_id,p_membership_id,p_expected_updated_at,p_action); $$;
revoke all on function private.create_staff_invitation_impl(uuid,uuid,text),private.list_my_staff_invitations_impl(),private.respond_staff_invitation_impl(uuid,uuid,timestamptz,text) from public,anon,authenticated;
revoke all on function public.create_staff_invitation(uuid,uuid,text),public.list_my_staff_invitations(),public.respond_staff_invitation(uuid,uuid,timestamptz,text) from public,anon,authenticated;
grant execute on function private.create_staff_invitation_impl(uuid,uuid,text),private.list_my_staff_invitations_impl(),private.respond_staff_invitation_impl(uuid,uuid,timestamptz,text) to authenticated;
grant execute on function public.create_staff_invitation(uuid,uuid,text),public.list_my_staff_invitations(),public.respond_staff_invitation(uuid,uuid,timestamptz,text) to authenticated;


-- Preserve owner/manager behavior. Cashiers receive only operational data
-- needed for sales and customer collection, not supplier/expense/payroll rows.
create or replace function private.cashier_sync_row_visible(p_store_id uuid,p_entity text,p_row jsonb)
returns boolean language sql stable security invoker set search_path=''
as $$
  select coalesce(case
    when p_entity in ('store','product','productVariant','customer','sale','saleLine','saleReturn','saleReturnLine','cashAccount','dayClose','stockMovement','suspendedCart') then true
    when p_entity in ('debt','payment') then p_row->>'party_type'='customer'
    when p_entity='cashMovement' then p_row->>'movement_type' in ('sale','customer_payment','sale_return','sale_cancel')
    when p_entity='paymentAllocation' then exists(
      select 1 from public.payments p join public.debts d on d.store_id=p.store_id
      where p.store_id=p_store_id and p.id::text=p_row->>'payment_id' and d.id::text=p_row->>'debt_id'
        and p.party_type='customer' and d.party_type='customer')
    else false end,false);
$$;
revoke all on function private.cashier_sync_row_visible(uuid,text,jsonb) from public,anon,authenticated;

create or replace function private.cashier_sync_row_data(p_entity text,p_row jsonb)
returns jsonb language sql stable security invoker set search_path=''
as $$
  select case
    when p_entity='dayClose' then (p_row - array['note','closed_by','expected_cash','actual_cash','difference'])||jsonb_build_object('expected_cash',0,'actual_cash',0,'difference',0)
    when p_entity='stockMovement' then public.redact_store_sync_row(p_entity,p_row - 'note',false)
    when p_entity in ('saleLine','saleReturnLine') then public.redact_store_sync_row(p_entity,p_row - 'lot_allocations',false)||jsonb_build_object('lot_allocations','[]'::jsonb)
    else public.redact_store_sync_row(p_entity,p_row,false)
  end;
$$;
revoke all on function private.cashier_sync_row_data(text,jsonb) from public,anon,authenticated;

-- Bind new immutable snapshots to the exact role at creation. Older owner and
-- manager requests can finish; legacy cashier snapshots must be recreated.
alter table public.store_sync_snapshots add column if not exists access_role text;

CREATE OR REPLACE FUNCTION public.begin_store_snapshot(p_store_id uuid, p_request_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_snapshot_id uuid;
  v_total_rows bigint;
  v_created_at timestamptz;
  v_expires_at timestamptz;
  v_base_revision bigint;
  v_request_expires_at timestamptz;
  v_request_status text;
  v_manager_access boolean;
  v_role text;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then
    raise exception 'store_access_denied' using errcode = '42501';
  end if;
  if p_request_key is null or length(trim(p_request_key)) < 8
     or length(p_request_key) > 160 then
    raise exception 'invalid_snapshot_request_key' using errcode = '22023';
  end if;

  v_role := public.current_store_role(p_store_id);
  if v_role is null then raise exception 'store_access_denied' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(
    p_store_id::text || ':' || v_user_id::text || ':' || p_request_key, 0
  ));

  select snapshot_id, expires_at, status
    into v_snapshot_id, v_request_expires_at, v_request_status
  from phase10_private.store_snapshot_requests
  where store_id=p_store_id and user_id=v_user_id and request_key=p_request_key
  for update;

  if found then
    if v_request_status <> 'active' then
      raise exception 'snapshot_request_finished' using errcode = 'P0002';
    end if;
    if v_request_expires_at <= now() then
      raise exception 'snapshot_request_expired' using errcode = 'P0002';
    end if;
    select id,total_rows,created_at,expires_at,base_revision
      into v_snapshot_id,v_total_rows,v_created_at,v_expires_at,v_base_revision
    from public.store_sync_snapshots
    where id=v_snapshot_id and store_id=p_store_id and user_id=v_user_id
      and expires_at > now()
      and (access_role=v_role or (access_role is null and v_role in ('owner','manager')))
    for update;
    if not found then
      raise exception 'snapshot_request_expired' using errcode = 'P0002';
    end if;
    return jsonb_build_object(
      'snapshot_id',v_snapshot_id,
      'store_id',p_store_id,
      'total_rows',v_total_rows,
      'base_revision',v_base_revision,
      'created_at',v_created_at,
      'expires_at',v_expires_at
    );
  end if;

  v_manager_access := coalesce(public.current_store_role(p_store_id) in ('owner','manager'),false);
  v_created_at := now();
  v_request_expires_at := v_created_at + interval '24 hours';
  insert into phase10_private.store_snapshot_requests(
    store_id,user_id,request_key,created_at,expires_at,status
  ) values (
    p_store_id,v_user_id,p_request_key,v_created_at,v_request_expires_at,'active'
  );

  delete from public.store_sync_snapshots where expires_at <= now();

  insert into public.store_sync_snapshots(
    store_id,user_id,request_key,created_at,expires_at,access_role
  ) values (
    p_store_id,v_user_id,p_request_key,v_created_at,v_request_expires_at,v_role
  ) returning id into v_snapshot_id;

  insert into public.store_sync_state(store_id,revision)
  values (p_store_id,0)
  on conflict (store_id) do nothing;

  select revision into v_base_revision
  from public.store_sync_state
  where store_id=p_store_id
  for update;

  insert into public.store_sync_snapshot_rows(
    snapshot_id,ordinal,entity_type,entity_id,row_data
  )
  select
    v_snapshot_id,
    row_number() over(order by source.entity_type,source.entity_id),
    source.entity_type,
    source.entity_id,
    case when v_manager_access then source.row_data else private.cashier_sync_row_data(source.entity_type,source.row_data) end
  from (
    select 'store'::text as entity_type, s.id as entity_id,
      to_jsonb(s) || jsonb_build_object('role',public.current_store_role(s.id)) as row_data
    from public.stores s where s.id=p_store_id
    union all select 'product',t.id,to_jsonb(t) from public.products t where t.store_id=p_store_id
    union all select 'productVariant',t.id,to_jsonb(t) from public.product_variants t where t.store_id=p_store_id
    union all select 'customer',t.id,to_jsonb(t) from public.customers t where t.store_id=p_store_id
    union all select 'supplier',t.id,to_jsonb(t) from public.suppliers t where t.store_id=p_store_id
    union all select 'cashAccount',t.id,to_jsonb(t) from public.cash_accounts t where t.store_id=p_store_id
    union all select 'cashMovement',t.id,to_jsonb(t) from public.cash_movements t where t.store_id=p_store_id
    union all select 'expense',t.id,to_jsonb(t) from public.expenses t where t.store_id=p_store_id
    union all select 'sale',t.id,to_jsonb(t) from public.sales t where t.store_id=p_store_id
    union all select 'saleLine',t.id,to_jsonb(t) from public.sale_lines t where t.store_id=p_store_id
    union all select 'purchase',t.id,to_jsonb(t) from public.purchases t where t.store_id=p_store_id
    union all select 'purchaseLine',t.id,to_jsonb(t) from public.purchase_lines t where t.store_id=p_store_id
    union all select 'debt',t.id,to_jsonb(t) from public.debts t where t.store_id=p_store_id
    union all select 'payment',t.id,to_jsonb(t) from public.payments t where t.store_id=p_store_id
    union all select 'paymentAllocation',t.id,to_jsonb(t) from public.payment_allocations t where t.store_id=p_store_id
    union all select 'stockMovement',t.id,to_jsonb(t) from public.stock_movements t where t.store_id=p_store_id
    union all select 'stockCount',t.id,to_jsonb(t) from public.stock_counts t where t.store_id=p_store_id
    union all select 'damage',t.id,to_jsonb(t) from public.damages t where t.store_id=p_store_id
    union all select 'saleReturn',t.id,to_jsonb(t) from public.sale_returns t where t.store_id=p_store_id
    union all select 'saleReturnLine',t.id,to_jsonb(t) from public.sale_return_lines t where t.store_id=p_store_id
    union all select 'purchaseReturn',t.id,to_jsonb(t) from public.purchase_returns t where t.store_id=p_store_id
    union all select 'purchaseReturnLine',t.id,to_jsonb(t) from public.purchase_return_lines t where t.store_id=p_store_id
    union all select 'dayClose',t.id,to_jsonb(t) from public.day_closes t where t.store_id=p_store_id
    union all select 'suspendedCart',t.id,to_jsonb(t) from public.suspended_carts t where t.store_id=p_store_id
    union all select 'syncEntityMapping',t.id,to_jsonb(t) from public.sync_entity_mappings t where t.store_id=p_store_id
  ) source
  where v_manager_access or private.cashier_sync_row_visible(p_store_id,source.entity_type,source.row_data);

  get diagnostics v_total_rows = row_count;
  if v_total_rows > 100000 then
    raise exception 'snapshot_row_limit_exceeded' using errcode = '54000';
  end if;

  update public.store_sync_snapshots
  set total_rows=v_total_rows,base_revision=v_base_revision
  where id=v_snapshot_id
  returning total_rows,created_at,expires_at
    into v_total_rows,v_created_at,v_expires_at;

  update phase10_private.store_snapshot_requests
  set snapshot_id=v_snapshot_id
  where store_id=p_store_id and user_id=v_user_id and request_key=p_request_key;

  return jsonb_build_object(
    'snapshot_id',v_snapshot_id,
    'store_id',p_store_id,
    'total_rows',v_total_rows,
    'base_revision',v_base_revision,
    'created_at',v_created_at,
    'expires_at',v_expires_at
  );
end;
$function$;

create or replace function public.read_store_snapshot(
  p_snapshot_id uuid,
  p_after_ordinal bigint default 0,
  p_page_size integer default 100
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_session public.store_sync_snapshots%rowtype;
  v_rows jsonb;
  v_next_ordinal bigint;
  v_manager_access boolean;
  v_role text;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  if p_snapshot_id is null or p_after_ordinal is null or p_after_ordinal < 0
     or p_page_size is null or p_page_size not between 1 and 500 then
    raise exception 'invalid_snapshot_page_request' using errcode = '22023';
  end if;

  select * into v_session
  from public.store_sync_snapshots
  where id=p_snapshot_id and user_id=v_user_id and expires_at > now();
  if not found then
    raise exception 'snapshot_not_found_or_expired' using errcode = 'P0002';
  end if;
  if not public.is_store_member(v_session.store_id) then
    raise exception 'store_access_denied' using errcode = '42501';
  end if;
  v_role:=public.current_store_role(v_session.store_id);
  if v_role is null or (v_session.access_role is null and v_role='cashier') or
     (v_session.access_role is not null and v_session.access_role<>v_role) then
    raise exception 'snapshot_role_changed_request_new' using errcode='42501';
  end if;
  if p_after_ordinal > v_session.total_rows then
    raise exception 'snapshot_cursor_out_of_range' using errcode = '22023';
  end if;

  v_manager_access := coalesce(public.current_store_role(v_session.store_id) in ('owner','manager'),false);

  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'ordinal',page.ordinal,
        'entity_type',page.entity_type,
        'entity_id',page.entity_id,
        'row_data',case when v_manager_access then page.row_data else private.cashier_sync_row_data(page.entity_type,page.row_data) end
      ) order by page.ordinal
    ),'[]'::jsonb),
    coalesce(max(page.ordinal),p_after_ordinal)
  into v_rows,v_next_ordinal
  from (
    select ordinal,entity_type,entity_id,row_data
    from public.store_sync_snapshot_rows
    where snapshot_id=p_snapshot_id and ordinal > p_after_ordinal
    order by ordinal
    limit p_page_size
  ) page;

  return jsonb_build_object(
    'snapshot_id',v_session.id,
    'store_id',v_session.store_id,
    'total_rows',v_session.total_rows,
    'base_revision',v_session.base_revision,
    'rows',v_rows,
    'next_ordinal',v_next_ordinal,
    'done',(v_next_ordinal >= v_session.total_rows),
    'expires_at',v_session.expires_at
  );
end;
$$;

create or replace function public.read_store_changes(
  p_store_id uuid,
  p_after_revision bigint default 0,
  p_transaction_limit integer default 50
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_current_revision bigint := 0;
  v_next_revision bigint;
  v_transactions jsonb;
  v_has_more boolean;
  v_manager_access boolean;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then
    raise exception 'store_access_denied' using errcode = '42501';
  end if;
  if p_after_revision is null or p_after_revision < 0
     or p_transaction_limit is null or p_transaction_limit not between 1 and 100 then
    raise exception 'invalid_store_changes_cursor' using errcode = '22023';
  end if;

  v_manager_access := public.is_store_manager_or_owner(p_store_id);

  select coalesce(s.revision, 0) into v_current_revision
  from (select 1) seed
  left join public.store_sync_state s on s.store_id = p_store_id;

  with page as (
    select t.store_id,t.revision,t.transaction_id,t.committed_at
    from public.store_sync_transactions t
    where t.store_id=p_store_id and t.revision>p_after_revision
    order by t.revision
    limit p_transaction_limit
  )
  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'revision',p.revision,
        'transaction_id',p.transaction_id,
        'committed_at',p.committed_at,
        'role_projected',not v_manager_access,
        'changes',(
          select coalesce(jsonb_agg(
            jsonb_build_object(
              'sequence_no',c.sequence_no,
              'entity_type',c.entity_type,
              'entity_id',c.entity_id,
              'operation',c.operation,
              'row_data',
                case when v_manager_access then c.row_data else private.cashier_sync_row_data(c.entity_type,c.row_data) end
            ) order by c.sequence_no
          ),'[]'::jsonb)
          from public.store_sync_change_log c
          where c.store_id=p.store_id and c.revision=p.revision
            and (v_manager_access or private.cashier_sync_row_visible(p_store_id,c.entity_type,c.row_data))
        )
      ) order by p.revision
    ),'[]'::jsonb),
    coalesce(max(p.revision),p_after_revision)
  into v_transactions,v_next_revision
  from page p;

  select exists (
    select 1 from public.store_sync_transactions t
    where t.store_id=p_store_id and t.revision>v_next_revision
  ) into v_has_more;

  return jsonb_build_object(
    'store_id',p_store_id,
    'scope_role',public.current_store_role(p_store_id),
    'after_revision',p_after_revision,
    'next_revision',v_next_revision,
    'current_revision',v_current_revision,
    'transactions',v_transactions,
    'has_more',v_has_more
  );
end;
$$;



-- Existing permissive tenant policies remain in place. Restrictive policies
-- narrow reads without opening any new access or changing existing write RPCs.
do $stage6$
declare v_table text;
begin
  foreach v_table in array array['suppliers','purchases','purchase_lines','purchase_returns','purchase_return_lines','expenses','damages','stock_counts','day_closes','sync_entity_mappings'] loop
    execute format('drop policy if exists stage6_sensitive_manager_read on public.%I',v_table);
    execute format('create policy stage6_sensitive_manager_read on public.%I as restrictive for select to authenticated using(public.is_store_manager_or_owner(store_id))',v_table);
  end loop;
end;
$stage6$;
drop policy if exists stage6_customer_only on public.debts;
create policy stage6_customer_only on public.debts as restrictive for select to authenticated
using(public.is_store_manager_or_owner(store_id) or party_type='customer');
drop policy if exists stage6_customer_only on public.payments;
create policy stage6_customer_only on public.payments as restrictive for select to authenticated
using(public.is_store_manager_or_owner(store_id) or party_type='customer');
drop policy if exists stage6_customer_only on public.payment_allocations;
create policy stage6_customer_only on public.payment_allocations as restrictive for select to authenticated
using(public.is_store_manager_or_owner(store_id) or exists(
  select 1 from public.payments p join public.debts d on d.store_id=p.store_id
  where p.store_id=payment_allocations.store_id and p.id=payment_allocations.payment_id
    and d.id=payment_allocations.debt_id and p.party_type='customer' and d.party_type='customer'));
drop policy if exists stage6_cashier_cash_movements on public.cash_movements;
create policy stage6_cashier_cash_movements on public.cash_movements as restrictive for select to authenticated
using(public.is_store_manager_or_owner(store_id) or movement_type in ('sale','customer_payment','sale_return','sale_cancel'));
-- Preserve actual cash-account balance for the sale/receipt engine. Drawer
-- reporting and unrelated movements are not exposed by the cashier workspace.


-- Match the existing UI role boundary: cashiers can sell and collect, not close the financial day.
create or replace function public.apply_day_close_sync_event(
  p_store_id uuid,
  p_local_day_close_id uuid,
  p_date_key date,
  p_expected_cash bigint,
  p_actual_cash bigint,
  p_difference bigint,
  p_note text,
  p_event_key text
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_existing public.day_closes%rowtype;
begin
  if auth.uid() is null or not public.is_store_manager_or_owner(p_store_id) then
    raise exception 'day_close_role_not_allowed' using errcode = '42501';
  end if;
  if p_actual_cash < 0
     or p_difference <> p_actual_cash - p_expected_cash
     or p_event_key is null or length(trim(p_event_key)) = 0 then
    raise exception 'invalid_day_close_payload' using errcode = '22023';
  end if;

  insert into public.day_closes (
    id, store_id, date_key, expected_cash, actual_cash, difference,
    note, idempotency_key, closed_by
  ) values (
    p_local_day_close_id, p_store_id, p_date_key, p_expected_cash, p_actual_cash,
    p_difference, p_note, p_event_key, auth.uid()
  )
  on conflict do nothing;

  select * into v_existing
  from public.day_closes
  where store_id = p_store_id
    and (date_key = p_date_key or idempotency_key = p_event_key)
  limit 1;

  if not found then
    raise exception 'day_close_write_not_confirmed' using errcode = '40001';
  end if;

  if v_existing.id <> p_local_day_close_id
     or v_existing.date_key <> p_date_key
     or v_existing.expected_cash <> p_expected_cash
     or v_existing.actual_cash <> p_actual_cash
     or v_existing.difference <> p_difference
     or coalesce(v_existing.note, '') <> coalesce(p_note, '')
     or v_existing.idempotency_key <> p_event_key then
    raise exception 'day_close_conflict_existing_record' using errcode = '23505';
  end if;

  return jsonb_build_object(
    'ok', true,
    'entityType', 'dayClose',
    'remoteId', v_existing.id
  );
end;
$$;


alter policy day_closes_member_insert on public.day_closes
with check (public.is_store_manager_or_owner(store_id) and closed_by=auth.uid());
commit;
