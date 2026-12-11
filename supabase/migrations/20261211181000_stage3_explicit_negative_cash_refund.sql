-- Explicit owner/manager-approved negative cash refunds use a distinct RPC.
-- Preserve existing normal-return hashes and semantics; a changed approval
-- under the same key is rejected by the shared operation-request table.
do $migration$
declare v_definition text; v_old text; v_new text;
begin
  v_definition := pg_get_functiondef('public.post_sale_return(uuid,uuid,date,text,jsonb,text,text)'::regprocedure);
  v_definition := replace(v_definition,'FUNCTION public.post_sale_return(','FUNCTION public.post_sale_return_with_negative_cash(');
  v_old := $old$'refund_mode',p_refund_mode,'lines',p_lines,'reason',p_reason$old$;
  v_new := $new$'refund_mode',p_refund_mode,'lines',p_lines,'reason',p_reason,'allow_negative_cash',true$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_refund_policy_baseline_mismatch: %',left(v_old,80); end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$    if not found or v_cash_balance < v_cash_refund then
      raise exception 'insufficient_cash_balance_for_refund';
    end if;$old$;
  v_new := $new$    if abs(coalesce(v_cash_balance,0)::numeric-v_cash_refund)>9007199254740991 then
      raise exception 'refund_cash_out_of_safe_range';
    end if;$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_refund_policy_baseline_mismatch: %',left(v_old,80); end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$    update public.cash_accounts
    set balance = balance - v_cash_refund, updated_at = v_now
    where store_id = p_store_id;$old$;
  v_new := $new$    insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
    values(p_store_id,-v_cash_refund,0,p_date_key)
    on conflict(store_id) do update
    set balance=public.cash_accounts.balance+excluded.balance,updated_at=v_now
    where abs(public.cash_accounts.balance::numeric+excluded.balance)<=9007199254740991;
    if not found then raise exception 'refund_cash_out_of_safe_range'; end if;$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_refund_policy_baseline_mismatch: %',left(v_old,80); end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$'debt_reduced',v_debt_applied,'cash_refunded',v_cash_refund$old$;
  v_new := $new$'debt_reduced',v_debt_applied,'cash_refunded',v_cash_refund,'allow_negative_cash',true$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_refund_policy_baseline_mismatch: %',left(v_old,80); end if;
  v_definition := replace(v_definition,v_old,v_new);
  execute v_definition;
  v_definition := pg_get_functiondef('public.apply_sale_return_sync_event(uuid,uuid,uuid,uuid,date,text,jsonb,text,text)'::regprocedure);
  v_definition := replace(v_definition,'FUNCTION public.apply_sale_return_sync_event(','FUNCTION public.apply_sale_return_sync_event_with_negative_cash(');
  v_old := $old$if p_refund_mode is null or p_refund_mode not in ('cash','credit') then$old$;
  v_new := $new$if p_refund_mode is distinct from 'cash' then$new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_refund_policy_baseline_mismatch: %',left(v_old,80); end if;
  v_definition := replace(v_definition,v_old,v_new);
  v_old := $old$v_remote_return_id := public.post_sale_return($old$;
  v_new := $new$v_remote_return_id := public.post_sale_return_with_negative_cash($new$;
  if strpos(v_definition,v_old)=0 then raise exception 'stage3_refund_policy_baseline_mismatch: %',left(v_old,80); end if;
  v_definition := replace(v_definition,v_old,v_new);
  execute v_definition;
end;
$migration$;
revoke all on function public.post_sale_return_with_negative_cash(uuid,uuid,date,text,jsonb,text,text) from public,anon,authenticated;
revoke all on function public.apply_sale_return_sync_event_with_negative_cash(uuid,uuid,uuid,uuid,date,text,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.apply_sale_return_sync_event_with_negative_cash(uuid,uuid,uuid,uuid,date,text,jsonb,text,text) to authenticated;
