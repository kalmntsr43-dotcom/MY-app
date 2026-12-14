begin;
alter table public.purchases add column supplier_invoice_reference text;
alter table public.purchases add column supplier_invoice_reference_normalized text generated always as
(lower(btrim(translate(normalize(supplier_invoice_reference,NFKC),'٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','01234567890123456789')))) stored;
alter table public.purchases add constraint db01_supplier_invoice_reference_valid check (
supplier_invoice_reference is null or (supplier_id is not null and length(btrim(supplier_invoice_reference)) between 1 and 100 and length(supplier_invoice_reference_normalized)>0));
create unique index db01_supplier_invoice_unique on public.purchases(store_id,supplier_id,supplier_invoice_reference_normalized)
where supplier_invoice_reference_normalized is not null;
-- Historical records without a recoverable original reference remain NULL; no invented references.
create function public.apply_purchase_reference_sync_event(
  p_store_id uuid,p_local_purchase_id uuid,p_local_debt_id uuid,p_date_key date,
  p_total bigint,p_cash_paid bigint,p_credit_paid bigint,p_event_key text,p_lines jsonb,
  p_supplier_id uuid,p_supplier_invoice_reference text
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $function$
declare v_result jsonb; v_id uuid; v_old text; v_normalized text;
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  if not public.is_store_manager_or_owner(p_store_id) then raise exception 'store_manager_required'; end if;
  if p_supplier_id is null or p_supplier_invoice_reference is null or length(btrim(p_supplier_invoice_reference)) not between 1 and 100 then raise exception 'invalid_supplier_invoice_reference'; end if;
  v_normalized:=lower(btrim(translate(normalize(p_supplier_invoice_reference,NFKC),'٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','01234567890123456789')));
  if v_normalized='' then raise exception 'invalid_supplier_invoice_reference'; end if;
  -- Base RPC retains original role, payload, replay, movement and mapping guards.
  -- Metadata and unique-index checks are in the same transaction as posting.
  v_result:=public.apply_purchase_sync_event(p_store_id,p_local_purchase_id,p_local_debt_id,p_date_key,p_total,p_cash_paid,p_credit_paid,p_event_key,p_lines,p_supplier_id);
  v_id:=(v_result->>'remoteId')::uuid;
  select supplier_invoice_reference_normalized into v_old from public.purchases where store_id=p_store_id and id=v_id and supplier_id=p_supplier_id for update;
  if not found then raise exception 'supplier_invoice_target_mismatch'; end if;
  if v_old is null then
    begin
      update public.purchases set supplier_invoice_reference=btrim(p_supplier_invoice_reference) where store_id=p_store_id and id=v_id;
    exception when unique_violation then
      raise exception 'supplier_invoice_reference_conflict';
    end;
  elsif v_old is distinct from v_normalized then raise exception 'supplier_invoice_reference_conflict';
  end if;
  return v_result;
end;
$function$;
revoke all on function public.apply_purchase_reference_sync_event(uuid,uuid,uuid,date,bigint,bigint,bigint,text,jsonb,uuid,text) from public,anon,authenticated;
grant execute on function public.apply_purchase_reference_sync_event(uuid,uuid,uuid,date,bigint,bigint,bigint,text,jsonb,uuid,text) to authenticated;

-- DB01-009: mark only debts whose authoritative opening event proves their source.
alter table public.debts add column is_opening_debt boolean not null default false;
update public.debts d set is_opening_debt=true
where exists(select 1 from public.audit_logs a where a.store_id=d.store_id and a.entity_id=d.id and a.entity_type='debt' and a.action='sync.opening_debt_applied');
do $migration$
declare v_def text:=pg_get_functiondef('public.apply_opening_debt_sync_event(uuid,text,text,uuid,jsonb)'::regprocedure);
begin
  if strpos(v_def,'original_amount,remaining_amount,date_key,settled,created_at,updated_at')=0 or strpos(v_def,'v_reference_id,v_amount,v_amount,v_date_key,false,')=0 then raise exception 'db01_opening_source_baseline_mismatch'; end if;
  execute replace(replace(v_def,'original_amount,remaining_amount,date_key,settled,created_at,updated_at','original_amount,remaining_amount,date_key,settled,is_opening_debt,created_at,updated_at'),'v_reference_id,v_amount,v_amount,v_date_key,false,','v_reference_id,v_amount,v_amount,v_date_key,false,true,');
end;
$migration$;
commit;
notify pgrst,'reload schema';
