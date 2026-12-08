CREATE OR REPLACE FUNCTION public.cancel_sale_once(p_store_id uuid, p_sale_id uuid, p_date_key date, p_reason text, p_idempotency_key text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_sale public.sales%rowtype;
  v_debt public.debts%rowtype;
  v_variant public.product_variants%rowtype;
  v_line record;
  v_cancel_id uuid;
  v_cash_balance bigint;
  v_hash text;
  v_old_hash text;
  v_old_status text;
  v_old_result uuid;
  v_now timestamptz := now();
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager') then
    raise exception 'sale_cancel_role_not_allowed';
  end if;
  if p_sale_id is null or p_date_key is null
     or length(trim(coalesce(p_reason,''))) < 3
     or length(p_reason) > 500
     or length(trim(coalesce(p_idempotency_key,''))) < 8
     or length(p_idempotency_key) > 160 then
    raise exception 'invalid_sale_cancel_details';
  end if;

  select * into v_sale from public.sales
  where id = p_sale_id and store_id = p_store_id for update;
  if not found or v_sale.status <> 'confirmed' then
    raise exception 'sale_not_found_or_already_cancelled';
  end if;

  if exists (
    select 1 from public.sale_returns
    where store_id = p_store_id and sale_id = p_sale_id
  ) then raise exception 'sale_has_returns_cannot_cancel'; end if;

  select * into v_debt from public.debts
  where store_id = p_store_id and party_type = 'customer'
    and reference_id = p_sale_id and customer_id = v_sale.customer_id
  for update;

  if v_debt.id is not null and exists (
    select 1 from public.payment_allocations pa
    where pa.store_id = p_store_id and pa.debt_id = v_debt.id
  ) then raise exception 'sale_debt_has_payments_cannot_cancel'; end if;

  if v_debt.id is not null and v_debt.remaining_amount <> v_debt.original_amount then
    raise exception 'sale_debt_changed_cannot_cancel';
  end if;

  v_hash := md5(jsonb_build_object(
    'operation','sale_cancel','store_id',p_store_id,
    'sale_id',p_sale_id,'date_key',p_date_key,'reason',p_reason
  )::text);

  insert into public.operation_requests(
    store_id,idempotency_key,operation_type,request_hash,status,created_by
  ) values (p_store_id,p_idempotency_key,'sale_cancel',v_hash,'processing',v_user_id)
  on conflict (store_id,idempotency_key) do nothing;

  select request_hash,status,result_id into v_old_hash,v_old_status,v_old_result
  from public.operation_requests
  where store_id=p_store_id and idempotency_key=p_idempotency_key for update;

  if v_old_hash <> v_hash then raise exception 'idempotency_key_reused_with_different_payload'; end if;
  if v_old_status='completed' then return v_old_result; end if;

  if v_sale.cash_paid > 0 then
    select balance into v_cash_balance from public.cash_accounts
    where store_id=p_store_id for update;
    if not found or v_cash_balance < v_sale.cash_paid then
      raise exception 'insufficient_cash_balance_for_sale_cancellation';
    end if;
  end if;

  for v_line in
    select sl.* from public.sale_lines sl
    where sl.store_id=p_store_id and sl.sale_id=p_sale_id
    order by sl.product_id
    for update
  loop
    if v_line.variant_id is not null then
      select * into v_variant from public.product_variants
      where id=v_line.variant_id and store_id=p_store_id
        and product_id=v_line.product_id for update;
      if not found then raise exception 'sale_cancel_variant_not_found'; end if;
      update public.product_variants
      set quantity=quantity+v_line.quantity,
          stock_value=stock_value+v_line.cost,
          unit_cost=case when quantity+v_line.quantity > 0
            then floor((stock_value+v_line.cost)::numeric/(quantity+v_line.quantity))::bigint
            else unit_cost end,
          updated_at=v_now
      where id=v_variant.id and store_id=p_store_id;
    end if;
    update public.products
    set quantity=quantity+v_line.quantity,
        stock_value=stock_value+v_line.cost,
        updated_at=v_now
    where id=v_line.product_id and store_id=p_store_id;

    insert into public.stock_movements(
      store_id,product_id,variant_id,date_key,movement_type,quantity_change,cost_impact,
      reference_id,note,idempotency_key,created_by
    ) values (
      p_store_id,v_line.product_id,v_line.variant_id,p_date_key,'sale_cancel',
      v_line.quantity,v_line.cost,p_sale_id,'إلغاء فاتورة بيع',
      p_idempotency_key||':'||v_line.id::text,v_user_id
    );
  end loop;

  if v_debt.id is not null then
    update public.debts set remaining_amount=0,settled=true,updated_at=v_now
    where id=v_debt.id and store_id=p_store_id;
    update public.customers set balance=balance-v_debt.remaining_amount,updated_at=v_now
    where id=v_sale.customer_id and store_id=p_store_id;
  end if;

  if v_sale.cash_paid > 0 then
    update public.cash_accounts set balance=balance-v_sale.cash_paid,updated_at=v_now
    where store_id=p_store_id;
    insert into public.cash_movements(
      store_id,date_key,movement_type,amount,direction,reference_id,
      description,idempotency_key,created_by
    ) values (
      p_store_id,p_date_key,'sale_cancel',v_sale.cash_paid,'out',p_sale_id,
      'رد مبلغ فاتورة ملغاة',p_idempotency_key,v_user_id
    );
  end if;

  update public.sales set status='cancelled',updated_at=v_now
  where id=p_sale_id and store_id=p_store_id;

  v_cancel_id:=p_sale_id;
  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,reason,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'sale.cancelled','sale',p_sale_id,p_reason,
    jsonb_build_object('cash_refunded',v_sale.cash_paid,
      'credit_reversed',coalesce(v_debt.remaining_amount,0)),p_idempotency_key
  );

  update public.operation_requests set result_id=v_cancel_id,status='completed',completed_at=v_now
  where store_id=p_store_id and idempotency_key=p_idempotency_key;
  return v_cancel_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.cancel_purchase_once(p_store_id uuid, p_purchase_id uuid, p_date_key date, p_reason text, p_idempotency_key text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_purchase public.purchases%rowtype;
  v_debt public.debts%rowtype;
  v_variant public.product_variants%rowtype;
  v_line record;
  v_cancel_id uuid;
  v_hash text;
  v_old_hash text;
  v_old_status text;
  v_old_result uuid;
  v_now timestamptz := now();
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager') then
    raise exception 'purchase_cancel_role_not_allowed';
  end if;
  if p_purchase_id is null or p_date_key is null
     or length(trim(coalesce(p_reason,''))) < 3
     or length(p_reason) > 500
     or length(trim(coalesce(p_idempotency_key,''))) < 8
     or length(p_idempotency_key) > 160 then
    raise exception 'invalid_purchase_cancel_details';
  end if;

  select * into v_purchase from public.purchases
  where id=p_purchase_id and store_id=p_store_id for update;
  if not found or v_purchase.status <> 'confirmed' then
    raise exception 'purchase_not_found_or_already_cancelled';
  end if;

  if exists (select 1 from public.purchase_returns
    where store_id=p_store_id and purchase_id=p_purchase_id) then
    raise exception 'purchase_has_returns_cannot_cancel';
  end if;

  select * into v_debt from public.debts
  where store_id=p_store_id and party_type='supplier'
    and reference_id=p_purchase_id and supplier_id=v_purchase.supplier_id
  for update;

  if v_debt.id is not null and exists (
    select 1 from public.payment_allocations pa
    where pa.store_id=p_store_id and pa.debt_id=v_debt.id
  ) then raise exception 'purchase_debt_has_payments_cannot_cancel'; end if;

  if v_debt.id is not null and v_debt.remaining_amount <> v_debt.original_amount then
    raise exception 'purchase_debt_changed_cannot_cancel';
  end if;

  v_hash := md5(jsonb_build_object(
    'operation','purchase_cancel','store_id',p_store_id,
    'purchase_id',p_purchase_id,'date_key',p_date_key,'reason',p_reason
  )::text);

  insert into public.operation_requests(
    store_id,idempotency_key,operation_type,request_hash,status,created_by
  ) values (p_store_id,p_idempotency_key,'purchase_cancel',v_hash,'processing',v_user_id)
  on conflict (store_id,idempotency_key) do nothing;

  select request_hash,status,result_id into v_old_hash,v_old_status,v_old_result
  from public.operation_requests
  where store_id=p_store_id and idempotency_key=p_idempotency_key for update;

  if v_old_hash <> v_hash then raise exception 'idempotency_key_reused_with_different_payload'; end if;
  if v_old_status='completed' then return v_old_result; end if;

  -- Reversing a purchase at its original cost is safe only when none of its
  -- products had any later stock movement; otherwise weighted stock cost changed.
  perform p.id
  from public.products p
  join public.purchase_lines pl
    on pl.store_id=p.store_id and pl.product_id=p.id
  where pl.store_id=p_store_id and pl.purchase_id=p_purchase_id
  order by p.id
  for update of p;

  if exists (
    select 1
    from public.purchase_lines pl
    join public.stock_movements sm
      on sm.store_id=pl.store_id and sm.product_id=pl.product_id
    where pl.store_id=p_store_id and pl.purchase_id=p_purchase_id
      and sm.created_at > v_purchase.created_at
  ) then raise exception 'purchase_products_have_later_stock_movements_cannot_cancel'; end if;

  for v_line in
    select pl.* from public.purchase_lines pl
    where pl.store_id=p_store_id and pl.purchase_id=p_purchase_id
    order by pl.product_id
    for update
  loop
    if v_line.variant_id is not null then
      select * into v_variant from public.product_variants
      where id=v_line.variant_id and store_id=p_store_id
        and product_id=v_line.product_id for update;
      if not found or v_variant.quantity < v_line.quantity
         or v_variant.stock_value < v_line.line_total then
        raise exception 'purchase_variant_stock_cannot_be_reversed';
      end if;
      update public.product_variants
      set quantity=quantity-v_line.quantity,
          stock_value=stock_value-v_line.line_total,
          unit_cost=case when quantity-v_line.quantity > 0
            then floor((stock_value-v_line.line_total)::numeric/(quantity-v_line.quantity))::bigint
            else unit_cost end,
          updated_at=v_now
      where id=v_variant.id and store_id=p_store_id;
    else
      if not exists (
        select 1 from public.products p
        where p.id=v_line.product_id and p.store_id=p_store_id
          and p.quantity >= v_line.quantity
          and p.stock_value >= v_line.line_total
      ) then raise exception 'purchase_stock_cannot_be_reversed'; end if;
    end if;

    update public.products
    set quantity=quantity-v_line.quantity,
        stock_value=stock_value-v_line.line_total,
        updated_at=v_now
    where id=v_line.product_id and store_id=p_store_id;

    insert into public.stock_movements(
      store_id,product_id,variant_id,date_key,movement_type,quantity_change,cost_impact,
      reference_id,note,idempotency_key,created_by
    ) values (
      p_store_id,v_line.product_id,v_line.variant_id,p_date_key,'purchase_cancel',
      -v_line.quantity,-v_line.line_total,p_purchase_id,'إلغاء فاتورة مشتريات',
      p_idempotency_key||':'||v_line.id::text,v_user_id
    );
  end loop;

  if v_debt.id is not null then
    update public.debts set remaining_amount=0,settled=true,updated_at=v_now
    where id=v_debt.id and store_id=p_store_id;
    update public.suppliers set balance=balance-v_debt.remaining_amount,updated_at=v_now
    where id=v_purchase.supplier_id and store_id=p_store_id;
  end if;

  if v_purchase.cash_paid > 0 then
    insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
    values (p_store_id,v_purchase.cash_paid,0,p_date_key)
    on conflict (store_id) do update
      set balance=public.cash_accounts.balance+excluded.balance,updated_at=v_now;

    insert into public.cash_movements(
      store_id,date_key,movement_type,amount,direction,reference_id,
      description,idempotency_key,created_by
    ) values (
      p_store_id,p_date_key,'purchase_cancel',v_purchase.cash_paid,'in',p_purchase_id,
      'استرداد مبلغ فاتورة مشتريات ملغاة',p_idempotency_key,v_user_id
    );
  end if;

  update public.purchases set status='cancelled',updated_at=v_now
  where id=p_purchase_id and store_id=p_store_id;

  v_cancel_id:=p_purchase_id;
  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,reason,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'purchase.cancelled','purchase',p_purchase_id,p_reason,
    jsonb_build_object('cash_refunded',v_purchase.cash_paid,
      'credit_reversed',coalesce(v_debt.remaining_amount,0)),p_idempotency_key
  );

  update public.operation_requests set result_id=v_cancel_id,status='completed',completed_at=v_now
  where store_id=p_store_id and idempotency_key=p_idempotency_key;
  return v_cancel_id;
end;
$function$
;
