-- Stage 4: preserve the legacy RPC and request hash for ordinary payments.
-- An explicit negative-cash supplier payment uses the same private core and a
-- distinct request hash, with the original manager/owner authorization intact.
do $migration$
declare v_def text; v_old text; v_new text;
begin
  v_def:=pg_get_functiondef('public.post_payment(uuid,date,text,uuid,bigint,text,jsonb,text,text)'::regprocedure);
  v_old:='public.post_payment(p_store_id uuid, p_date_key date, p_party_type text, p_party_id uuid, p_amount bigint, p_idempotency_key text, p_allocations jsonb, p_channel text DEFAULT NULL::text, p_note text DEFAULT NULL::text)';
  v_new:='phase10_private.stage4_post_payment(p_store_id uuid, p_date_key date, p_party_type text, p_party_id uuid, p_amount bigint, p_idempotency_key text, p_allocations jsonb, p_channel text, p_note text, p_allow_negative boolean)';
  if strpos(v_def,v_old)=0 then raise exception 'stage4_payment_signature_baseline_mismatch'; end if;
  v_def:=replace(v_def,v_old,v_new);
  v_old:='  v_debt public.debts%rowtype;';
  if strpos(v_def,v_old)=0 then raise exception 'stage4_payment_declaration_baseline_mismatch'; end if;
  v_def:=replace(v_def,v_old,v_old||E'\n  v_party_balance bigint;\n  v_open_debts numeric;');
  v_old:=$old$  if p_party_id is null or p_date_key is null$old$;
  if strpos(v_def,v_old)=0 then raise exception 'stage4_payment_validation_baseline_mismatch'; end if;
  v_def:=replace(v_def,v_old,$new$  if p_allow_negative is null or (p_allow_negative and p_party_type <> 'supplier') then
    raise exception 'invalid_payment_cash_policy';
  end if;
  if p_amount > 9007199254740991 then raise exception 'payment_amount_out_of_safe_range'; end if;
  if p_party_id is null or p_date_key is null$new$);
  v_old:=$old$  insert into public.operation_requests($old$;
  if strpos(v_def,v_old)=0 then raise exception 'stage4_payment_hash_baseline_mismatch'; end if;
  v_def:=replace(v_def,v_old,$new$  if p_allow_negative then
    v_request_hash := md5(v_request_hash || ':allow_negative_cash');
  end if;
  insert into public.operation_requests($new$);
  v_old:=$old$  insert into public.payments($old$;
  if strpos(v_def,v_old)=0 then raise exception 'stage4_payment_insert_baseline_mismatch'; end if;
  v_def:=replace(v_def,v_old,$new$  -- Target debt locks already held. Lock the party before reconciliation
  -- so two disjoint allocations cannot concurrently use stale party balances.
  if p_party_type='customer' then
    select balance into v_party_balance from public.customers where id=p_party_id and store_id=p_store_id for update;
  else
    select balance into v_party_balance from public.suppliers where id=p_party_id and store_id=p_store_id for update;
  end if;
  select coalesce(sum(remaining_amount::numeric),0) into v_open_debts
  from public.debts where store_id=p_store_id and party_type=p_party_type and not settled
    and ((p_party_type='customer' and customer_id=p_party_id) or (p_party_type='supplier' and supplier_id=p_party_id));
  if v_party_balance is null or v_party_balance::numeric <> v_open_debts
     or v_open_debts < p_amount or v_open_debts > 9007199254740991 then
    raise exception 'payment_party_balance_mismatch';
  end if;
  if exists(select 1 from public.debts where store_id=p_store_id and party_type=p_party_type
    and ((p_party_type='customer' and customer_id=p_party_id) or (p_party_type='supplier' and supplier_id=p_party_id))
    and ((not settled and remaining_amount<=0) or (settled and remaining_amount<>0))) then
    raise exception 'payment_debt_state_invalid';
  end if;

  insert into public.payments($new$);
  v_old:=$old$  insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
  values (
    p_store_id,
    case when p_party_type = 'customer' then p_amount else -p_amount end,
    0,p_date_key
  )
  on conflict (store_id) do update
    set balance = public.cash_accounts.balance + excluded.balance,
        updated_at = v_now;$old$;
  if strpos(v_def,v_old)=0 then raise exception 'stage4_payment_cash_baseline_mismatch'; end if;
  v_def:=replace(v_def,v_old,$new$  insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
  values (p_store_id,0,0,p_date_key) on conflict (store_id) do nothing;
  update public.cash_accounts
  set balance = (balance::numeric + case when p_party_type='customer' then p_amount else -p_amount end)::bigint,
      updated_at=v_now
  where store_id=p_store_id and balance between -9007199254740991 and 9007199254740991
    and (balance::numeric + case when p_party_type='customer' then p_amount else -p_amount end) between -9007199254740991 and 9007199254740991
    and (p_party_type='customer' or p_allow_negative or balance>=p_amount);
  if not found then raise exception 'payment_cash_balance_insufficient_or_unsafe'; end if;$new$);
  execute v_def;
end;
$migration$;

revoke all on function phase10_private.stage4_post_payment(uuid,date,text,uuid,bigint,text,jsonb,text,text,boolean) from public,anon,authenticated;

create or replace function public.post_payment(
  p_store_id uuid,p_date_key date,p_party_type text,p_party_id uuid,p_amount bigint,
  p_idempotency_key text,p_allocations jsonb,p_channel text default null,p_note text default null
) returns uuid language sql security definer set search_path=pg_catalog,public as $payment$
  select phase10_private.stage4_post_payment(p_store_id,p_date_key,p_party_type,p_party_id,p_amount,p_idempotency_key,p_allocations,p_channel,p_note,false);
$payment$;
revoke all on function public.post_payment(uuid,date,text,uuid,bigint,text,jsonb,text,text) from public,anon;
grant execute on function public.post_payment(uuid,date,text,uuid,bigint,text,jsonb,text,text) to authenticated;

-- Reuse the established sync mapping and receipt implementation.
do $wrapper$
declare v_def text;
begin
  v_def:=pg_get_functiondef('public.apply_payment_sync_event(uuid,uuid,text,date,text,uuid,bigint,jsonb,text,text)'::regprocedure);
  if strpos(v_def,'public.apply_payment_sync_event(')=0 or strpos(v_def,'public.post_payment(')=0 or strpos(v_def,'p_event_key,p_allocations,p_channel,p_note')=0 then
    raise exception 'stage4_payment_sync_baseline_mismatch';
  end if;
  execute replace(replace(replace(v_def,'public.apply_payment_sync_event(','public.apply_payment_sync_event_with_negative_cash('),'public.post_payment(','phase10_private.stage4_post_payment('),'p_event_key,p_allocations,p_channel,p_note','p_event_key,p_allocations,p_channel,p_note,true');
end;
$wrapper$;
revoke all on function public.apply_payment_sync_event_with_negative_cash(uuid,uuid,text,date,text,uuid,bigint,jsonb,text,text) from public,anon;
grant execute on function public.apply_payment_sync_event_with_negative_cash(uuid,uuid,text,date,text,uuid,bigint,jsonb,text,text) to authenticated;
