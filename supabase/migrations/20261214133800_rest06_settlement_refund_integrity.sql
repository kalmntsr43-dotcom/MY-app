-- REST06: preserve receipt-first replay and guard new restaurant financial postings.
begin;
do $migration$
declare v_def text; v_old text; v_new text;
begin
  v_def:=pg_get_functiondef('public.settle_restaurant_order(uuid,uuid,date,bigint,uuid)'::regprocedure);
  v_old:=$old$  if v_credit>0 then
    select * into v_customer from public.customers$old$;
  v_new:=$new$  if p_date_key < (v_order.created_at at time zone 'Asia/Aden')::date
      or p_date_key > (now() at time zone 'Asia/Aden')::date then
    raise exception 'restaurant_settlement_date_invalid';
  end if;
  if v_order.total_yer < 0 or v_order.total_yer > 9007199254740991 then
    raise exception 'restaurant_total_out_of_safe_range';
  end if;
  if v_credit>0 then
    select * into v_customer from public.customers$new$;
  if strpos(v_def,v_old)=0 then raise exception 'rest06_settlement_baseline_mismatch'; end if;
  v_def:=replace(v_def,v_old,v_new);
  v_old:=$old$    if v_customer.credit_limit>0 and v_customer.balance::numeric+v_credit>v_customer.credit_limit then$old$;
  v_new:=$new$    perform phase10_private.sale05_assert_party_ledger(p_store_id,'customer',p_customer_id);
    if v_customer.credit_limit>0 and v_customer.balance::numeric+v_credit>v_customer.credit_limit then$new$;
  if strpos(v_def,v_old)=0 then raise exception 'rest06_credit_baseline_mismatch'; end if;
  v_def:=replace(v_def,v_old,v_new);
  v_old:=$old$      set balance=public.cash_accounts.balance+excluded.balance,updated_at=now();$old$;
  v_new:=$new$      set balance=(public.cash_accounts.balance::numeric+excluded.balance)::bigint,updated_at=now()
      where public.cash_accounts.balance between -9007199254740991 and 9007199254740991
        and public.cash_accounts.balance::numeric+excluded.balance<=9007199254740991;
    if not found then raise exception 'restaurant_cash_balance_out_of_safe_range'; end if;$new$;
  if strpos(v_def,v_old)=0 then raise exception 'rest06_cash_baseline_mismatch'; end if;
  execute replace(v_def,v_old,v_new);

  v_def:=pg_get_functiondef('public.cancel_restaurant_order(uuid,uuid,text,text)'::regprocedure);
  v_old:=$old$    if found then
      select coalesce(sum(pa.amount),0)::bigint into v_paid_after_sale$old$;
  v_new:=$new$    if found then
      if v_sale.credit_paid<=0 or v_sale.customer_id is null
        or v_debt.customer_id is distinct from v_sale.customer_id
        or v_debt.original_amount<>v_sale.credit_paid then
        raise exception 'restaurant_invoice_debt_mismatch';
      end if;
      perform phase10_private.sale05_assert_party_ledger(p_store_id,'customer',v_sale.customer_id);
      select coalesce(sum(pa.amount),0)::bigint into v_paid_after_sale$new$;
  if strpos(v_def,v_old)=0 then raise exception 'rest06_refund_baseline_mismatch'; end if;
  v_def:=replace(v_def,v_old,v_new);
  v_old:=$old$      v_refund_amount := v_sale.cash_paid + v_paid_after_sale;$old$;
  v_new:=$new$      if v_paid_after_sale<0 or v_paid_after_sale::numeric+v_debt.remaining_amount<>v_debt.original_amount then
        raise exception 'restaurant_invoice_debt_mismatch';
      end if;
      v_refund_amount := v_sale.cash_paid + v_paid_after_sale;$new$;
  if strpos(v_def,v_old)=0 then raise exception 'rest06_allocation_baseline_mismatch'; end if;
  v_def:=replace(v_def,v_old,v_new);
  v_old:=$old$    else
      v_refund_amount := v_sale.cash_paid;
    end if;$old$;
  v_new:=$new$    else
      if v_sale.credit_paid<>0 then raise exception 'restaurant_invoice_debt_mismatch'; end if;
      v_refund_amount := v_sale.cash_paid;
    end if;
    if v_refund_amount<0 or v_refund_amount>v_sale.total or v_refund_amount>9007199254740991 then
      raise exception 'restaurant_refund_amount_invalid';
    end if;$new$;
  if strpos(v_def,v_old)=0 then raise exception 'rest06_missing_debt_baseline_mismatch'; end if;
  execute replace(v_def,v_old,v_new);
end;
$migration$;
commit;
notify pgrst,'reload schema';
