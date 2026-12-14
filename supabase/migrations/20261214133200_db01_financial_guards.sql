-- DB01-001/002/003/004/005/008: protect closed ledger prefix and restaurant settlement.
-- Candidate only: apply via isolated CI, never replay historical migrations on production.
begin;
alter table public.sales add column restaurant_cancelled_date_key date;
alter table public.sales add constraint restaurant_cancellation_date_check check (restaurant_cancelled_date_key is null or (source_type='restaurant' and status='cancelled' and restaurant_cancelled_date_key>=date_key));
-- Recover dates from immutable refund records, never from sales.updated_at.
update public.sales s set restaurant_cancelled_date_key=(r.created_at at time zone 'Asia/Aden')::date
from public.restaurant_order_refunds r where r.store_id=s.store_id and r.sale_id=s.id
and s.source_type='restaurant' and s.status='cancelled' and (r.created_at at time zone 'Asia/Aden')::date>=s.date_key;
-- The existing capture trigger on debts precedes this guard alphabetically and
-- serializes against day_closes; failed inserts roll back party balance, mappings, receipts.
create trigger zz_stage3_closed_inventory_day after insert on public.debts
for each row execute function public.stage3_guard_closed_inventory_day();

do $migration$
declare v_def text:=pg_get_functiondef('public.apply_opening_debt_sync_event(uuid,text,text,uuid,jsonb)'::regprocedure); v_old text; v_new text;
begin
  v_old:=$old$if v_debt_id is null or v_amount is null or v_amount <= 0$old$;
  v_new:=$new$if v_debt_id is null or v_date_key is null or v_amount is null or v_amount <= 0 or v_amount > 9007199254740991$new$;
  if strpos(v_def,v_old)=0 then raise exception 'db01_baseline_mismatch: %',left(v_old,100); end if;
  v_def:=replace(v_def,v_old,v_new);
  v_old:=$old$  select * into v_party_mapping
  from public.sync_entity_mappings$old$;
  v_new:=$new$  if exists(select 1 from public.day_closes where store_id=p_store_id and date_key>=v_date_key) then raise exception 'inventory_day_closed'; end if;

  select * into v_party_mapping
  from public.sync_entity_mappings$new$;
  if strpos(v_def,v_old)=0 then raise exception 'db01_baseline_mismatch: %',left(v_old,100); end if;
  v_def:=replace(v_def,v_old,v_new);
  v_old:=$old$set balance = balance + v_amount, updated_at = now()
    where store_id = p_store_id and id = p_party_local_id$old$;
  v_new:=$new$set balance = balance + v_amount, updated_at = now()
    where store_id = p_store_id and id = p_party_local_id
      and balance between 0 and 9007199254740991 and balance::numeric+v_amount<=9007199254740991$new$;
  if strpos(v_def,v_old)=0 then raise exception 'db01_baseline_mismatch: %',left(v_old,100); end if;
  v_def:=replace(v_def,v_old,v_new);
  v_old:=$old$if not found then raise exception 'opening_debt_party_not_found'; end if;$old$;
  v_new:=$new$if not found then raise exception 'opening_debt_party_missing_or_unsafe_balance'; end if;$new$;
  if strpos(v_def,v_old)=0 then raise exception 'db01_baseline_mismatch: %',left(v_old,100); end if;
  v_def:=replace(v_def,v_old,v_new);
  execute v_def;
end;
$migration$;

do $migration$
declare v_def text:=pg_get_functiondef('public.settle_restaurant_order(uuid,uuid,date,bigint,uuid)'::regprocedure); v_old text; v_new text;
begin
  v_old:=$old$  v_credit bigint;$old$;
  v_new:=$new$  v_credit bigint;
  v_customer public.customers%rowtype;$new$;
  if strpos(v_def,v_old)=0 then raise exception 'db01_baseline_mismatch: %',left(v_old,100); end if;
  v_def:=replace(v_def,v_old,v_new);
  v_old:=$old$  insert into public.sales($old$;
  v_new:=$new$  if v_credit>0 then
    select * into v_customer from public.customers where store_id=p_store_id and id=p_customer_id for update;
    if not found then raise exception 'customer_not_in_store'; end if;
    if v_customer.balance<0 or v_customer.balance::numeric+v_credit>9007199254740991 then raise exception 'invalid_customer_balance'; end if;
    if v_customer.credit_limit>0 and v_customer.balance::numeric+v_credit>v_customer.credit_limit then raise exception 'customer_credit_limit_exceeded'; end if;
  end if;

  insert into public.sales($new$;
  if strpos(v_def,v_old)=0 then raise exception 'db01_baseline_mismatch: %',left(v_old,100); end if;
  v_def:=replace(v_def,v_old,v_new);
  execute v_def;
end;
$migration$;

do $migration$
declare v_def text:=pg_get_functiondef('public.cancel_restaurant_order(uuid,uuid,text,text)'::regprocedure); v_old text; v_new text;
begin
  v_old:=$old$  v_refund_amount bigint := 0;$old$;
  v_new:=$new$  v_refund_amount bigint := 0;
  v_cancel_day date := (now() at time zone 'Asia/Aden')::date;$new$;
  if strpos(v_def,v_old)=0 then raise exception 'db01_baseline_mismatch: %',left(v_old,100); end if;
  v_def:=replace(v_def,v_old,v_new);
  v_old:=$old$    if v_sale.status <> 'confirmed' then raise exception 'restaurant_sale_not_refundable'; end if;$old$;
  v_new:=$new$    if v_sale.status <> 'confirmed' then raise exception 'restaurant_sale_not_refundable'; end if;
    if v_cancel_day<v_sale.date_key then raise exception 'restaurant_cancellation_before_sale'; end if;
    if exists(select 1 from public.day_closes where store_id=p_store_id and date_key>=v_cancel_day) then raise exception 'inventory_day_closed'; end if;$new$;
  if strpos(v_def,v_old)=0 then raise exception 'db01_baseline_mismatch: %',left(v_old,100); end if;
  v_def:=replace(v_def,v_old,v_new);
  v_old:=$old$      insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
      values(p_store_id,-v_refund_amount,0,(now() at time zone 'Asia/Aden')::date)
      on conflict (store_id) do update
        set balance=public.cash_accounts.balance-excluded.balance*-1,
            updated_at=now();$old$;
  v_new:=$new$      update public.cash_accounts set balance=balance-v_refund_amount,updated_at=now()
      where store_id=p_store_id and balance>=v_refund_amount and balance<=9007199254740991;
      if not found then raise exception 'insufficient_cash_balance_for_refund'; end if;$new$;
  if strpos(v_def,v_old)=0 then raise exception 'db01_baseline_mismatch: %',left(v_old,100); end if;
  v_def:=replace(v_def,v_old,v_new);
  v_old:=$old$    update public.sales set status='cancelled',updated_at=now()
    where store_id=p_store_id and id=v_sale.id;$old$;
  v_new:=$new$    update public.sales set status='cancelled',restaurant_cancelled_date_key=v_cancel_day,updated_at=now()
    where store_id=p_store_id and id=v_sale.id;
    -- The sale update's existing sync capture serializes against day close.
    -- Check again after obtaining that lock, including zero-cash refunds.
    if exists(select 1 from public.day_closes where store_id=p_store_id and date_key>=v_cancel_day) then raise exception 'inventory_day_closed'; end if;$new$;
  if strpos(v_def,v_old)=0 then raise exception 'db01_baseline_mismatch: %',left(v_old,100); end if;
  v_def:=replace(v_def,v_old,v_new);
  execute v_def;
end;
$migration$;

commit;
notify pgrst,'reload schema';
