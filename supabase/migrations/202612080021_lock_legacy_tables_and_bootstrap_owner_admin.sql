-- Secure legacy tables that are no longer used by the current application.
-- Bootstrap the existing owner-controlled accounts as system administrators.
-- Does not delete accounts, stores, memberships, or legacy rows.

begin;

-- The current application uses the account-bound access model and normalized
-- store ledger tables; no current application code references these legacy tables.
drop policy if exists access_all on public.app_access;
drop policy if exists allow_anon_insert_app_access on public.app_access;
drop policy if exists allow_anon_select_app_access on public.app_access;
drop policy if exists allow_anon_update_app_access on public.app_access;
drop policy if exists movements_all on public.movements;

revoke all privileges on table public.app_access from public, anon, authenticated;
revoke all privileges on table public.movements from public, anon, authenticated;

-- These accounts were confirmed by the owner as their own existing accounts.
-- New registrations are NOT automatically promoted to system administrator.
insert into public.app_admins(user_id)
select id from auth.users
on conflict (user_id) do nothing;

-- A trigger function must not be callable through the public RPC endpoint.
revoke execute on function public.add_store_owner_membership() from public, anon, authenticated;

-- Cash adjustment remains an authenticated application operation, never anonymous.
revoke execute on function public.post_cash_adjustment_with_policy(uuid,date,text,bigint,text,text,boolean)
from public, anon;
grant execute on function public.post_cash_adjustment_with_policy(uuid,date,text,bigint,text,text,boolean)
to authenticated;

commit;

notify pgrst, 'reload schema';
