-- Preserve compatibility with the currently deployed client while master rolls out.
begin;

create or replace function public.employee_cloud_set_pay_term(
  p_store_id uuid,
  p_employee_id uuid,
  p_frequency text,
  p_amount_yer bigint,
  p_work_unit text,
  p_standard_units integer,
  p_effective_from date
) returns uuid
language sql
security definer
set search_path=pg_catalog,public
as $$
  select public.employee_cloud_set_pay_term(
    p_store_id,
    p_employee_id,
    p_frequency,
    p_amount_yer,
    p_work_unit,
    p_standard_units,
    p_effective_from,
    'legacy-pay-term:' || md5(concat_ws(
      ':',
      p_store_id::text,
      p_employee_id::text,
      p_frequency,
      p_amount_yer::text,
      p_work_unit,
      p_standard_units::text,
      p_effective_from::text
    ))
  );
$$;

revoke all on function public.employee_cloud_set_pay_term(uuid,uuid,text,bigint,text,integer,date)
  from public, anon, authenticated;
grant execute on function public.employee_cloud_set_pay_term(uuid,uuid,text,bigint,text,integer,date)
  to authenticated;

commit;
notify pgrst,'reload schema';
