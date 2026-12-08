-- Enforce account trial/subscription status at the database membership boundary.
-- A blocked or expired account must not bypass the UI and call store RPCs directly.

begin;

create or replace function public.is_current_user_account_allowed()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.account_access aa
    where aa.user_id = auth.uid()
      and aa.status = 'active'
      and (
        aa.subscription_until > now()
        or aa.trial_started_at + make_interval(days => aa.trial_days) > now()
      )
  );
$$;

create or replace function public.is_store_member(p_store_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select
    auth.uid() is not null
    and public.is_current_user_account_allowed()
    and exists (
      select 1
      from public.store_memberships sm
      where sm.store_id = p_store_id
        and sm.user_id = auth.uid()
        and sm.status = 'active'
    );
$$;

create or replace function public.current_store_role(p_store_id uuid)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select sm.role
  from public.store_memberships sm
  where sm.store_id = p_store_id
    and sm.user_id = auth.uid()
    and sm.status = 'active'
    and public.is_current_user_account_allowed()
  limit 1;
$$;

create or replace function public.create_store_for_current_user(
  p_name text,
  p_activity text,
  p_prevent_negative_stock boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_store_id uuid;
begin
  if v_user_id is null then
    raise exception 'يجب تسجيل الدخول أولاً' using errcode = '42501';
  end if;
  if not public.is_current_user_account_allowed() then
    raise exception 'account_access_denied' using errcode = '42501';
  end if;
  if p_name is null or length(trim(p_name)) < 2 then
    raise exception 'اسم المحل غير صالح' using errcode = '22023';
  end if;
  if p_activity is null or p_activity not in
    ('grocery','electronics','clothing','perfume','household','wholesale','mixed') then
    raise exception 'نوع النشاط غير صالح' using errcode = '22023';
  end if;

  insert into public.stores (
    owner_user_id,name,activity,prevent_negative_stock,
    onboarding_completed,currency_code
  ) values (
    v_user_id,trim(p_name),p_activity,
    coalesce(p_prevent_negative_stock,true),true,'YER'
  )
  returning id into v_store_id;

  return v_store_id;
end;
$$;

alter function public.is_current_user_account_allowed() owner to postgres;
alter function public.is_store_member(uuid) owner to postgres;
alter function public.current_store_role(uuid) owner to postgres;
alter function public.create_store_for_current_user(text,text,boolean) owner to postgres;

revoke all on function public.is_current_user_account_allowed() from public,anon;
revoke all on function public.is_store_member(uuid) from public,anon;
revoke all on function public.current_store_role(uuid) from public,anon;
revoke all on function public.create_store_for_current_user(text,text,boolean) from public,anon;

grant execute on function public.is_current_user_account_allowed() to authenticated;
grant execute on function public.is_store_member(uuid) to authenticated;
grant execute on function public.current_store_role(uuid) to authenticated;
grant execute on function public.create_store_for_current_user(text,text,boolean) to authenticated;


-- Direct table writes must honor the same gate as the store-creation RPC.
drop policy if exists stores_owner_insert on public.stores;
create policy stores_owner_insert on public.stores
  for insert to authenticated
  with check (
    owner_user_id = auth.uid()
    and public.is_current_user_account_allowed()
  );

drop policy if exists stores_owner_update on public.stores;
create policy stores_owner_update on public.stores
  for update to authenticated
  using (
    owner_user_id = auth.uid()
    and public.is_current_user_account_allowed()
  )
  with check (
    owner_user_id = auth.uid()
    and public.is_current_user_account_allowed()
  );

commit;

notify pgrst, 'reload schema';
