begin;

drop policy if exists account_access_read_own on public.account_access;
create policy account_access_read_own on public.account_access
for select to authenticated
using (user_id = (select auth.uid()));

drop policy if exists activation_redemptions_read_own on public.activation_code_redemptions;
create policy activation_redemptions_read_own on public.activation_code_redemptions
for select to authenticated
using (user_id = (select auth.uid()));

drop policy if exists profile_self_access on public.profiles;
create policy profile_self_access on public.profiles
for all to authenticated
using (id = (select auth.uid()))
with check (id = (select auth.uid()));

drop policy if exists memberships_owner_delete_others on public.store_memberships;
create policy memberships_owner_delete_others on public.store_memberships
for delete to authenticated
using (
  public.current_store_role(store_id) = 'owner'
  and user_id <> (select auth.uid())
  and role <> 'owner'
);

drop policy if exists memberships_owner_insert_others on public.store_memberships;
create policy memberships_owner_insert_others on public.store_memberships
for insert to authenticated
with check (
  public.current_store_role(store_id) = 'owner'
  and user_id <> (select auth.uid())
  and role in ('manager','cashier')
);

drop policy if exists memberships_owner_update_others on public.store_memberships;
create policy memberships_owner_update_others on public.store_memberships
for update to authenticated
using (
  public.current_store_role(store_id) = 'owner'
  and user_id <> (select auth.uid())
  and role <> 'owner'
)
with check (
  public.current_store_role(store_id) = 'owner'
  and user_id <> (select auth.uid())
  and role in ('manager','cashier')
);

drop policy if exists memberships_read_self_or_owner on public.store_memberships;
create policy memberships_read_self_or_owner on public.store_memberships
for select to authenticated
using (
  user_id = (select auth.uid())
  or public.current_store_role(store_id) = 'owner'
);

drop policy if exists stores_owner_insert on public.stores;
create policy stores_owner_insert on public.stores
for insert to authenticated
with check (
  owner_user_id = (select auth.uid())
  and public.is_current_user_account_allowed()
);

drop policy if exists stores_owner_update on public.stores;
create policy stores_owner_update on public.stores
for update to authenticated
using (
  owner_user_id = (select auth.uid())
  and public.is_current_user_account_allowed()
)
with check (
  owner_user_id = (select auth.uid())
  and public.is_current_user_account_allowed()
);

commit;
