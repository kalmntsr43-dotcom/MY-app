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
as $
  select coalesce(public.current_store_role(p_store_id)='owner',false)
    and not pg_catalog.has_table_privilege('authenticated','public.store_memberships','UPDATE');
$;
revoke all on function public.staff_membership_management_available(uuid) from public,anon,authenticated;
grant execute on function public.staff_membership_management_available(uuid) to authenticated;
-- The existing owner bootstrap trigger is privileged and unaffected. No client
-- can bypass the audited mutation, promote itself, or create unaccepted accounts.
revoke insert,update,delete on public.store_memberships from public,anon,authenticated;
-- Defense against any legacy column-specific grants.
revoke insert(id,store_id,user_id,role,status,created_at,updated_at),
       update(id,store_id,user_id,role,status,created_at,updated_at)
on public.store_memberships from public,anon,authenticated;
commit;
