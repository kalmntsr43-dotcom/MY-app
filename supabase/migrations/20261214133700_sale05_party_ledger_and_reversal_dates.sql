-- SALE05: reject unreconciled party ledgers and reversals before the invoice.
-- Forward-only guards. Preserve completed request receipts and all privileges.
begin;

create or replace function phase10_private.sale05_assert_party_ledger(
  p_store_id uuid,p_party_type text,p_party_id uuid
) returns void language plpgsql security invoker
set search_path=pg_catalog,public as $guard$
declare
  v_balance bigint;
  v_debt_total numeric;
  v_invalid boolean;
begin
  if p_party_id is null then return; end if;
  if p_party_type='customer' then
    select balance into v_balance from public.customers
      where store_id=p_store_id and id=p_party_id for update;
  elsif p_party_type='supplier' then
    select balance into v_balance from public.suppliers
      where store_id=p_store_id and id=p_party_id for update;
  else
    raise exception 'invalid_party_type';
  end if;
  select coalesce(sum(d.remaining_amount::numeric),0),
    coalesce(bool_or(d.original_amount<0 or d.original_amount>9007199254740991
      or d.remaining_amount<0 or d.remaining_amount>d.original_amount
      or d.settled is distinct from (d.remaining_amount=0)),false)
    into v_debt_total,v_invalid
  from public.debts d where d.store_id=p_store_id and d.party_type=p_party_type
    and ((p_party_type='customer' and d.customer_id=p_party_id)
      or (p_party_type='supplier' and d.supplier_id=p_party_id));
  if v_balance is null or v_balance<0 or v_balance>9007199254740991
      or v_invalid or v_debt_total<>v_balance then
    raise exception 'party_balance_does_not_match_debt_ledger';
  end if;
end;
$guard$;
revoke all on function phase10_private.sale05_assert_party_ledger(uuid,text,uuid)
from public,anon,authenticated;

do $migration$
declare
  v_definition text;
  v_anchor text;
  v_guard text;
  v_signature text;
  v_party text;
  v_invoice text;
begin
  -- Existing credit limit checks already hold the customer row lock.
  v_definition:=pg_get_functiondef('public.post_sale(uuid,date,bigint,bigint,bigint,bigint,bigint,text,jsonb,uuid)'::regprocedure);
  v_anchor:=$old$    if v_customer.credit_limit > 0 and v_customer.balance::numeric + p_credit_paid > v_customer.credit_limit then$old$;
  if strpos(v_definition,v_anchor)=0 then raise exception 'sale05_credit_baseline_mismatch'; end if;
  execute replace(v_definition,v_anchor,$new$    perform phase10_private.sale05_assert_party_ledger(p_store_id,'customer',p_customer_id);
$new$||v_anchor);

  -- The replay gate precedes all new checks, so historical completed requests
  -- remain retrievable even if their party now requires reconciliation.
  foreach v_signature in array array[
    'public.post_sale_return(uuid,uuid,date,text,jsonb,text,text)',
    'public.post_sale_credit_return(uuid,uuid,date,text,jsonb,text,text)',
    'public.post_purchase_return(uuid,uuid,date,text,jsonb,text,text)'
  ] loop
    v_definition:=pg_get_functiondef(v_signature::regprocedure);
    v_anchor:=$old$  if v_existing_status = 'completed' then
    return v_existing_result;
  end if;$old$;
    if strpos(v_definition,v_anchor)=0 then raise exception 'sale05_return_baseline_mismatch: %',v_signature; end if;
    if v_signature like '%purchase_return%' then
      v_party:='supplier'; v_invoice:='purchase';
    else
      v_party:='customer'; v_invoice:='sale';
    end if;
    -- Follow the existing payment lock order: affected debts, then party.
    v_guard:=format($guard$
  if p_date_key<v_%1$s.date_key then
    raise exception 'reversal_before_original_invoice';
  end if;
  if v_%1$s.%2$s_id is not null then
    perform d.id from public.debts d
      where d.store_id=p_store_id and d.party_type=%3$L
      and d.reference_id=p_%1$s_id and d.%2$s_id=v_%1$s.%2$s_id
      order by d.id for update;
    perform phase10_private.sale05_assert_party_ledger(p_store_id,%3$L,v_%1$s.%2$s_id);
  end if;
$guard$,v_invoice,v_party,v_party);
    execute replace(v_definition,v_anchor,v_anchor||v_guard);
  end loop;

  foreach v_signature in array array[
    'public.cancel_sale_once(uuid,uuid,date,text,text)',
    'public.cancel_purchase_once(uuid,uuid,date,text,text)'
  ] loop
    v_definition:=pg_get_functiondef(v_signature::regprocedure);
    v_anchor:=$old$  if v_old_status='completed' then return v_old_result; end if;$old$;
    if strpos(v_definition,v_anchor)=0 then raise exception 'sale05_cancel_baseline_mismatch: %',v_signature; end if;
    if v_signature like '%cancel_purchase%' then
      v_party:='supplier'; v_invoice:='purchase';
    else
      v_party:='customer'; v_invoice:='sale';
    end if;
    v_guard:=format($guard$
  if p_date_key<v_%1$s.date_key then
    raise exception 'reversal_before_original_invoice';
  end if;
  if v_%1$s.credit_paid>0 then
    perform phase10_private.sale05_assert_party_ledger(p_store_id,%3$L,v_%1$s.%2$s_id);
  end if;
$guard$,v_invoice,v_party,v_party);
    execute replace(v_definition,v_anchor,v_anchor||v_guard);
  end loop;
end;
$migration$;
commit;
notify pgrst,'reload schema';
