-- Phase 17: make employee pay-term creation safe to retry after a lost response.
begin;

alter table public.employee_pay_terms
  add column if not exists idempotency_key text;

create unique index if not exists employee_pay_terms_store_idempotency_key_idx
  on public.employee_pay_terms(store_id, idempotency_key)
  where idempotency_key is not null;

revoke all on function public.employee_cloud_set_pay_term(uuid,uuid,text,bigint,text,integer,date)
  from public, anon, authenticated;
drop function if exists public.employee_cloud_set_pay_term(uuid,uuid,text,bigint,text,integer,date);

create function public.employee_cloud_set_pay_term(
  p_store_id uuid,
  p_employee_id uuid,
  p_frequency text,
  p_amount_yer bigint,
  p_work_unit text,
  p_standard_units integer,
  p_effective_from date,
  p_idempotency_key text
) returns uuid
language plpgsql
security definer
set search_path=pg_catalog,public
as $$
declare
  v_id uuid;
  v_existing public.employee_pay_terms%rowtype;
begin
  if auth.uid() is null or not public.employee_cloud_role_ok(p_store_id) then
    raise exception 'employee_permission_denied' using errcode='42501';
  end if;

  if p_amount_yer is null or p_amount_yer<=0
     or p_standard_units is null or p_standard_units<=0
     or p_frequency is null or p_frequency not in ('daily','weekly','monthly')
     or p_work_unit is null or p_work_unit not in ('day','shift','hour')
     or (p_frequency='daily' and p_standard_units<>1)
     or p_effective_from is null
     or length(trim(coalesce(p_idempotency_key,''))) not between 8 and 160 then
    raise exception 'employee_pay_term_invalid';
  end if;

  -- Serialize identical client intents before checking or creating their result.
  perform pg_advisory_xact_lock(hashtext(p_store_id::text), hashtext(trim(p_idempotency_key)));

  select * into v_existing
  from public.employee_pay_terms
  where store_id=p_store_id and idempotency_key=trim(p_idempotency_key);

  if found then
    if v_existing.employee_id is distinct from p_employee_id
       or v_existing.frequency is distinct from p_frequency
       or v_existing.amount_yer is distinct from p_amount_yer
       or v_existing.work_unit is distinct from p_work_unit
       or v_existing.standard_units_per_period is distinct from p_standard_units
       or v_existing.effective_from is distinct from p_effective_from then
      raise exception 'idempotency_payload_mismatch';
    end if;
    return v_existing.id;
  end if;

  perform 1 from public.employees
  where store_id=p_store_id and id=p_employee_id and status='active'
  for update;
  if not found then raise exception 'employee_not_found_or_inactive'; end if;

  if exists(
    select 1 from public.employee_pay_terms
    where store_id=p_store_id and employee_id=p_employee_id
      and effective_to is not null
      and effective_from<=p_effective_from and effective_to>=p_effective_from
  ) then
    raise exception 'employee_pay_term_overlap';
  end if;

  if exists(
    select 1 from public.employee_pay_terms
    where store_id=p_store_id and employee_id=p_employee_id
      and effective_to is null and effective_from>=p_effective_from
  ) then
    raise exception 'employee_pay_term_overlap';
  end if;

  update public.employee_pay_terms
  set effective_to=p_effective_from-1, updated_at=now()
  where store_id=p_store_id and employee_id=p_employee_id
    and effective_to is null and effective_from<p_effective_from;

  insert into public.employee_pay_terms(
    store_id,employee_id,frequency,amount_yer,work_unit,
    standard_units_per_period,effective_from,idempotency_key,created_by
  )
  values(
    p_store_id,p_employee_id,p_frequency,p_amount_yer,p_work_unit,
    p_standard_units,p_effective_from,trim(p_idempotency_key),auth.uid()
  )
  returning id into v_id;

  insert into public.audit_logs(store_id,actor_user_id,action,entity_type,entity_id,details)
  values(
    p_store_id,auth.uid(),'employee.pay_term.created','employeePayTerm',v_id,
    jsonb_build_object(
      'employee_id',p_employee_id,
      'frequency',p_frequency,
      'amount_yer',p_amount_yer,
      'idempotency_key',trim(p_idempotency_key)
    )
  );

  return v_id;
end;
$$;

revoke all on function public.employee_cloud_set_pay_term(uuid,uuid,text,bigint,text,integer,date,text)
  from public, anon, authenticated;
grant execute on function public.employee_cloud_set_pay_term(uuid,uuid,text,bigint,text,integer,date,text)
  to authenticated;

commit;
notify pgrst,'reload schema';
