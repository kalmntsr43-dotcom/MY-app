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
      pg_catalog.jsonb_build_object('user_id',p_user_id,'role',p_role));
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
      pg_catalog.jsonb_build_object('user_id',v_invite.user_id,'role',v_invite.role));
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

commit;
