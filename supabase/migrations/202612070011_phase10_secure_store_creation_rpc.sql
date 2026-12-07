-- Phase 10: create a store through a narrowly scoped authenticated RPC.
-- The caller can create only a store owned by auth.uid(); RLS remains enabled.

begin;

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
  v_user_id uuid;
  v_store_id uuid;
begin
  v_user_id := auth.uid();

  if v_user_id is null then
    raise exception 'يجب تسجيل الدخول قبل إنشاء المحل.'
      using errcode = '42501';
  end if;

  if p_name is null or length(trim(p_name)) < 2 then
    raise exception 'اسم المحل يجب أن يتكون من حرفين على الأقل.'
      using errcode = '22023';
  end if;

  if p_activity is null or p_activity not in ('grocery','electronics','clothing','perfume','household','wholesale','mixed') then
    raise exception 'نوع النشاط غير صالح.'
      using errcode = '22023';
  end if;

  insert into public.stores (
    owner_user_id,
    name,
    activity,
    prevent_negative_stock,
    onboarding_completed,
    currency_code
  )
  values (
    v_user_id,
    trim(p_name),
    p_activity,
    coalesce(p_prevent_negative_stock, true),
    true,
    'YER'
  )
  returning id into v_store_id;

  return v_store_id;
end;
$$;

alter function public.create_store_for_current_user(text, text, boolean) owner to postgres;
revoke all on function public.create_store_for_current_user(text, text, boolean) from public, anon;
grant execute on function public.create_store_for_current_user(text, text, boolean) to authenticated;

commit;

-- Refresh PostgREST's function schema cache so the new RPC is immediately discoverable.
notify pgrst, 'reload schema';
