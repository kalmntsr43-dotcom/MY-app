CREATE OR REPLACE FUNCTION public.set_account_access_status(p_user_id uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
declare v_admin_id uuid := auth.uid();
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('stage7:admin_account_status',0));
  if v_admin_id is null or not public.is_current_user_app_admin() then
    raise exception 'هذه العملية متاحة لمسؤول النظام فقط.' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('active','blocked') then
    raise exception 'حالة الحساب غير صالحة.' using errcode = '22023';
  end if;
  if p_status = 'blocked' and (p_user_id = v_admin_id or exists(select 1 from public.app_admins a where a.user_id=p_user_id)) then
    raise exception 'حساب مسؤول النظام محمي من الإيقاف.' using errcode = '42501';
  end if;
  update public.account_access set status=p_status, updated_at=now() where user_id=p_user_id;
  if not found then raise exception 'الحساب غير موجود.' using errcode='P0002'; end if;
end;
$function$;
