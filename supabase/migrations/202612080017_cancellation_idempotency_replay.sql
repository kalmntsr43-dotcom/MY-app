-- Phase 10.23: make cancellation RPC retries idempotent after a committed cancellation.
-- The original implementation checked document status before checking the
-- operation request, so a retry after a lost response was rejected as already cancelled.
-- Preserve the existing transactional cancellation implementation behind a private
-- function and add a thin idempotency gate in front of it.

begin;

alter function public.cancel_sale(uuid,uuid,date,text,text)
  rename to cancel_sale_once;

alter function public.cancel_purchase(uuid,uuid,date,text,text)
  rename to cancel_purchase_once;

revoke all on function public.cancel_sale_once(uuid,uuid,date,text,text)
  from public, anon, authenticated;
revoke all on function public.cancel_purchase_once(uuid,uuid,date,text,text)
  from public, anon, authenticated;

create or replace function public.cancel_sale(
  p_store_id uuid,
  p_sale_id uuid,
  p_date_key date,
  p_reason text,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_role text;
  v_hash text;
  v_existing_hash text;
  v_existing_status text;
  v_existing_result uuid;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;

  v_role := coalesce(public.current_store_role(p_store_id),'');
  if v_role not in ('owner','manager') then
    raise exception 'sale_cancel_role_not_allowed';
  end if;

  if p_sale_id is null or p_date_key is null
     or length(trim(coalesce(p_reason,''))) < 3
     or length(p_reason) > 500
     or length(trim(coalesce(p_idempotency_key,''))) < 8
     or length(p_idempotency_key) > 160 then
    raise exception 'invalid_sale_cancel_details';
  end if;

  v_hash := md5(jsonb_build_object(
    'operation','sale_cancel','store_id',p_store_id,
    'sale_id',p_sale_id,'date_key',p_date_key,'reason',p_reason
  )::text);

  insert into public.operation_requests(
    store_id,idempotency_key,operation_type,request_hash,status,created_by
  ) values (
    p_store_id,p_idempotency_key,'sale_cancel',v_hash,'processing',v_user_id
  ) on conflict (store_id,idempotency_key) do nothing;

  select request_hash,status,result_id
    into v_existing_hash,v_existing_status,v_existing_result
  from public.operation_requests
  where store_id=p_store_id and idempotency_key=p_idempotency_key
  for update;

  if v_existing_hash <> v_hash then
    raise exception 'idempotency_key_reused_with_different_payload';
  end if;

  if v_existing_status='completed' then
    return v_existing_result;
  end if;

  return public.cancel_sale_once(
    p_store_id,p_sale_id,p_date_key,p_reason,p_idempotency_key
  );
end;
$$;

create or replace function public.cancel_purchase(
  p_store_id uuid,
  p_purchase_id uuid,
  p_date_key date,
  p_reason text,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_role text;
  v_hash text;
  v_existing_hash text;
  v_existing_status text;
  v_existing_result uuid;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;

  v_role := coalesce(public.current_store_role(p_store_id),'');
  if v_role not in ('owner','manager') then
    raise exception 'purchase_cancel_role_not_allowed';
  end if;

  if p_purchase_id is null or p_date_key is null
     or length(trim(coalesce(p_reason,''))) < 3
     or length(p_reason) > 500
     or length(trim(coalesce(p_idempotency_key,''))) < 8
     or length(p_idempotency_key) > 160 then
    raise exception 'invalid_purchase_cancel_details';
  end if;

  v_hash := md5(jsonb_build_object(
    'operation','purchase_cancel','store_id',p_store_id,
    'purchase_id',p_purchase_id,'date_key',p_date_key,'reason',p_reason
  )::text);

  insert into public.operation_requests(
    store_id,idempotency_key,operation_type,request_hash,status,created_by
  ) values (
    p_store_id,p_idempotency_key,'purchase_cancel',v_hash,'processing',v_user_id
  ) on conflict (store_id,idempotency_key) do nothing;

  select request_hash,status,result_id
    into v_existing_hash,v_existing_status,v_existing_result
  from public.operation_requests
  where store_id=p_store_id and idempotency_key=p_idempotency_key
  for update;

  if v_existing_hash <> v_hash then
    raise exception 'idempotency_key_reused_with_different_payload';
  end if;

  if v_existing_status='completed' then
    return v_existing_result;
  end if;

  return public.cancel_purchase_once(
    p_store_id,p_purchase_id,p_date_key,p_reason,p_idempotency_key
  );
end;
$$;

revoke all on function public.cancel_sale(uuid,uuid,date,text,text)
  from public,anon;
revoke all on function public.cancel_purchase(uuid,uuid,date,text,text)
  from public,anon;
grant execute on function public.cancel_sale(uuid,uuid,date,text,text)
  to authenticated;
grant execute on function public.cancel_purchase(uuid,uuid,date,text,text)
  to authenticated;

commit;
