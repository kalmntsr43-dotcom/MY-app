-- Match local purchase cash-underflow policy. Atomic guarded update locks the
-- existing cash row, rechecking its current balance under concurrent writes.
-- No account means zero available cash; a credit-only purchase needs no account.
-- Existing completed requests return before this block.
do $migration$
declare v_definition text;
begin
  v_definition := pg_get_functiondef('public.post_purchase(uuid,date,bigint,bigint,bigint,text,jsonb,uuid)'::regprocedure);
  if strpos(v_definition, $old$    insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
    values (p_store_id,-p_cash_paid,0,p_date_key)
    on conflict (store_id) do update
      set balance = public.cash_accounts.balance + excluded.balance,
          updated_at = v_now;$old$) = 0 then
    raise exception 'stage3_purchase_cash_baseline_mismatch';
  end if;
  v_definition := replace(v_definition, $old$    insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
    values (p_store_id,-p_cash_paid,0,p_date_key)
    on conflict (store_id) do update
      set balance = public.cash_accounts.balance + excluded.balance,
          updated_at = v_now;$old$, $new$    update public.cash_accounts
    set balance = balance - p_cash_paid, updated_at = v_now
    where store_id = p_store_id and balance >= p_cash_paid
      and balance <= 9007199254740991;
    if not found then
      raise exception 'insufficient_cash_balance_for_purchase';
    end if;$new$);
  execute v_definition;
end;
$migration$;
