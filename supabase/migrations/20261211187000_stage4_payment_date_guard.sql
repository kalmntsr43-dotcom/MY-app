-- Preserve historical completed payment replays. Reject only new allocations
-- whose source debt was not yet created on the supplied accounting date.
do $migration$
declare v_def text; v_old text; v_new text;
begin
  v_def:=pg_get_functiondef('phase10_private.stage4_post_payment(uuid,date,text,uuid,bigint,text,jsonb,text,text,boolean)'::regprocedure);
  v_old:=$old$    if v_allocation.amount > v_debt.remaining_amount then$old$;
  v_new:=$new$    if v_debt.date_key > p_date_key then
      raise exception 'payment_precedes_debt_date';
    end if;
    if v_allocation.amount > v_debt.remaining_amount then$new$;
  if strpos(v_def,v_old)=0 then raise exception 'stage4_payment_date_baseline_mismatch'; end if;
  execute replace(v_def,v_old,v_new);
end;
$migration$;
