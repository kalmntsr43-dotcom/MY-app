-- Secure legacy tables that may exist on upgraded installations.
-- On fresh installations the legacy tables are absent; the migration must still succeed.
-- Preserve all auth users, stores, memberships, and existing business rows.

begin;

do $migration$
begin
  if to_regclass('public.app_access') is not null then
    execute 'drop policy if exists access_all on public.app_access';
    execute 'drop policy if exists allow_anon_insert_app_access on public.app_access';
    execute 'drop policy if exists allow_anon_select_app_access on public.app_access';
    execute 'drop policy if exists allow_anon_update_app_access on public.app_access';
    execute 'revoke all privileges on table public.app_access from public, anon, authenticated';
  end if;

  if to_regclass('public.movements') is not null then
    execute 'drop policy if exists movements_all on public.movements';
    execute 'revoke all privileges on table public.movements from public, anon, authenticated';
  end if;

  if to_regprocedure('public.add_store_owner_membership()') is not null then
    execute 'revoke execute on function public.add_store_owner_membership() from public, anon, authenticated';
  end if;

  if to_regprocedure('public.post_cash_adjustment_with_policy(uuid,date,text,bigint,text,text,boolean)') is not null then
    execute 'revoke execute on function public.post_cash_adjustment_with_policy(uuid,date,text,bigint,text,text,boolean) from public, anon';
    execute 'grant execute on function public.post_cash_adjustment_with_policy(uuid,date,text,bigint,text,text,boolean) to authenticated';
  end if;
end;
$migration$;

-- The existing accounts were confirmed by the owner as owner-controlled accounts.
-- New registrations are not automatically promoted by this migration.
insert into public.app_admins(user_id)
select id from auth.users
on conflict (user_id) do nothing;

commit;

notify pgrst, 'reload schema';
