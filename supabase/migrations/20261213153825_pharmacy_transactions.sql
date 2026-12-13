begin;
create or replace function private.pharmacy_commit(s uuid, request uuid, body jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  r text:=private.pharmacy_role(s);
  action text:=body->>'kind';
  key text:='pharmacy:'||request;
  prior private.pharmacy_operations;
  today date;
  doc uuid;
  line uuid;
  item jsonb;
  picked jsonb;
  picks jsonb;
  lines jsonb:='[]';
  trace jsonb:='[]';
  prod public.products;
  lot private.pharmacy_lots;
  original_sale private.pharmacy_events;
  new_lot uuid;
  needed bigint;
  take bigint;
  qty bigint;
  factor bigint;
  price bigint;
  total bigint:=0;
  cash bigint;
  label text;
  scanned_serial text;
  serial_lot uuid;
  note text:=nullif(btrim(body->>'note'),'');
  party uuid:=(body->>'party')::uuid;
  invoice text:=btrim(body->>'invoice');
  payment text:=body->>'payment';
  result jsonb;
  adjustment jsonb;
begin
  if request is null or action is null or (r='cashier' and action<>'sale')
     or octet_length(body::text)>262144 then raise exception 'invalid_pharmacy_operation'; end if;
  -- All devices serialize per store. Replays are resolved before checking the
  -- date or allocating stock, including after a lost response at midnight.
  perform pg_advisory_xact_lock(hashtextextended('pharmacy:'||s::text,0));
  select * into prior from private.pharmacy_operations where store_id=s and request_id=request;
  if found then
    if prior.actor<>auth.uid() or prior.payload<>body or prior.receipt is null then raise exception 'pharmacy_key_reused'; end if;
    return prior.receipt;
  end if;
  today:=(clock_timestamp() at time zone 'Asia/Aden')::date;
  if body->>'today' is distinct from today::text then raise exception 'pharmacy_refresh_required'; end if;
  if exists(select from public.day_closes where store_id=s and date_key>=today) then raise exception 'inventory_day_closed'; end if;
  insert into private.pharmacy_operations(store_id,request_id,actor,kind,payload) values(s,request,auth.uid(),action,body);
  if action in ('purchase','sale') then
    if jsonb_typeof(body->'lines') is distinct from 'array' or jsonb_array_length(body->'lines') not between 1 and 100
       or coalesce(payment,'') not in ('cash','credit') or (payment='credit' and party is null) then raise exception 'pharmacy_invoice_invalid'; end if;
    if action='purchase' and (party is null or coalesce(length(invoice),0) not between 1 and 100) then raise exception 'pharmacy_supplier_required'; end if;
    for item in select value from jsonb_array_elements(body->'lines') loop
      if coalesce(item->>'quantity','') !~ '^[1-9][0-9]*$' or coalesce(item->>'factor','') !~ '^[1-9][0-9]*$'
        or coalesce(item->>'price','') !~ '^[1-9][0-9]*$' then raise exception 'pharmacy_integer_required'; end if;
      select * into strict prod from public.products where store_id=s and id=(item->>'productId')::uuid and not archived for update;
      factor:=(item->>'factor')::bigint;
      qty:=(item->>'quantity')::bigint * factor;
      price:=(item->>'price')::bigint;
      line:=gen_random_uuid();
      label:=case when factor=1 then prod.attributes->>'base'
        when factor=(prod.attributes->>'factor')::bigint then prod.attributes->>'middle'
        when factor=prod.units_per_carton then prod.attributes->>'pack' end;
      if prod.attributes->>'pharmacy' is distinct from '1' or label is null or
        (factor<>prod.units_per_carton and prod.attributes->>'split' is distinct from 'نعم') then raise exception 'pharmacy_invalid_pack'; end if;
      total:=total+price*qty;
      if total>9007199254740991 then raise exception 'pharmacy_amount_overflow'; end if;
      -- Base units keep the existing piece/cost/return contract exact. Entered
      -- pack and label are kept with the immutable allocation.

      scanned_serial:=item#>>'{scan,serial}';
      serial_lot:=null;
      if item ? 'scan' and (prod.barcode is null or item#>>'{scan,barcode}' is distinct from prod.barcode
          or (scanned_serial is not null and (qty<>prod.units_per_carton or factor<>qty
              or length(btrim(scanned_serial)) not between 1 and 20))) then raise exception 'pharmacy_scan_mismatch'; end if;
      if scanned_serial is not null then
        select id into serial_lot from private.pharmacy_lots
          where store_id=s and product_id=prod.id and inbound_serial=scanned_serial;
        if (action='purchase' and serial_lot is not null) or exists(
          select from private.pharmacy_events where store_id=s and product_id=prod.id and serial=scanned_serial
        ) then raise exception 'pharmacy_serial_used'; end if;
      end if;
      if action='sale' then
        if price<>prod.retail_price then raise exception 'pharmacy_price_changed'; end if;
        if prod.category='دواء' and (prod.attributes->>'rule' is distinct from 'مسموح دون وصفة'
           or coalesce(btrim(prod.attributes->>'source'),'')='') then raise exception 'pharmacy_dispensing_blocked'; end if;
        needed:=qty;
        picks:='[]';
        for lot in select * from private.pharmacy_lots where store_id=s and product_id=prod.id and status='active'
            and expires>today and quantity>=factor
            order by expires, coalesce(inbound_serial=scanned_serial,false) desc, id for update loop
          take:=least(needed,(lot.quantity/factor)*factor);
          if (lot.inbound_serial is not null and lot.inbound_serial is distinct from scanned_serial)
            or (serial_lot is not null and serial_lot<>lot.id)
            or (item#>>'{scan,number}' is not null and item#>>'{scan,number}'<>lot.lot_number)
            or (item#>>'{scan,expires}' is not null and item#>>'{scan,expires}'<>lot.expires::text) then
            raise exception 'pharmacy_scan_mismatch';
          end if;
          update private.pharmacy_lots set quantity=quantity-take where id=lot.id;
          picks:=picks||jsonb_build_object('lot',lot.id,'quantity',take);
          -- One accounting line per lot keeps the existing return allocator exact.
          line:=gen_random_uuid();
          lines:=lines||jsonb_build_object('line_id',line,'product_id',prod.id,'quantity',take,'entered_quantity',take,
            'entered_unit','piece','unit_price',price,'line_total',take*price,'category_snapshot',prod.category,
            'lot_allocations',jsonb_build_array(jsonb_build_object('purchase_line_id',lot.purchase_line_id,
              'purchase_id',(select purchase_id from public.purchase_lines where id=lot.purchase_line_id and store_id=s),'quantity',take)));
          trace:=trace||jsonb_build_object('item',item-'picks','line',line,'picks',jsonb_build_array(picks->-1),'label',label,'quantity',take);
          needed:=needed-take;
          exit when needed=0;
        end loop;
        if needed<>0 or picks is distinct from item->'picks' then raise exception 'pharmacy_refresh_required'; end if;
      else
        if (item#>>'{scan,number}' is not null and item#>>'{scan,number}' is distinct from btrim(item->>'number'))
          or (item#>>'{scan,expires}' is not null and item#>>'{scan,expires}' is distinct from item->>'expires') then
          raise exception 'pharmacy_scan_mismatch';
        end if;
        if nullif(btrim(item->>'number'),'') is null or (item->>'expires')::date is null
          or (item->>'expires')::date<=today or nullif(item->>'made','')::date>today then raise exception 'pharmacy_invalid_lot'; end if;
        lines:=lines||jsonb_build_object('line_id',line,'product_id',prod.id,'quantity',qty,'entered_quantity',qty,
          'entered_unit','piece','unit_cost',price,'line_total',qty*price,'expiry_date',item->>'expires');
        trace:=trace||jsonb_build_object('item',item,'line',line,'label',label,'quantity',qty);
      end if;
    end loop;
    cash:=case when payment='cash' then total else 0 end;
    if action='sale' then
      doc:=public.post_sale(s,today,total,0,total,cash,total-cash,key,lines,party);
    else
      doc:=public.post_purchase(s,today,total,cash,total-cash,key,lines,party);
    end if;
    for item in select value from jsonb_array_elements(trace) loop
      line:=(item->>'line')::uuid;
      if action='purchase' then
        if exists(select from private.pharmacy_lots l where l.store_id=s and l.product_id=(item#>>'{item,productId}')::uuid
          and lower(l.lot_number)=lower(btrim(item#>>'{item,number}')) and
          (l.status='recalled' or l.expires<>(item#>>'{item,expires}')::date
           or (l.made is not null and l.made<>nullif(item#>>'{item,made}','')::date))) then
          raise exception 'pharmacy_lot_conflict';
        end if;
        insert into private.pharmacy_lots(store_id,product_id,lot_number,made,expires,quantity,status,purchase_line_id,invoice,location,inbound_serial)
        values(s,(item#>>'{item,productId}')::uuid,btrim(item#>>'{item,number}'),nullif(item#>>'{item,made}','')::date,
          (item#>>'{item,expires}')::date,(item->>'quantity')::bigint,'active',line,invoice,item#>>'{item,location}',item#>>'{item,scan,serial}') returning * into lot;
        insert into private.pharmacy_events(store_id,product_id,request_id,lot_id,delta,factor,unit_label)
          values(s,lot.product_id,request,lot.id,lot.quantity,(item#>>'{item,factor}')::bigint,item->>'label');
      else
        for picked in select value from jsonb_array_elements(item->'picks') loop
          insert into private.pharmacy_events(store_id,product_id,request_id,lot_id,delta,sale_line_id,serial,factor,unit_label)
          values(s,(item#>>'{item,productId}')::uuid,request,(picked->>'lot')::uuid,-(picked->>'quantity')::bigint,
            line,item#>>'{item,scan,serial}',(item#>>'{item,factor}')::bigint,item->>'label');
        end loop;
      end if;
    end loop;
  else
    if note is null or length(note)>300 then raise exception 'pharmacy_reason_required'; end if;
    select * into strict lot from private.pharmacy_lots where id=(body->>'lot')::uuid and store_id=s for update;
    select * into strict prod from public.products where store_id=s and id=lot.product_id for update;
    if body->>'expected' is distinct from lot.quantity::text or body->>'status' is distinct from lot.status then raise exception 'pharmacy_refresh_required'; end if;
    if coalesce(body->>'quantity','') !~ '^[0-9]+$' then raise exception 'pharmacy_integer_required'; end if;
    qty:=(body->>'quantity')::bigint;
    if action not in ('count','hold','recall') and qty=0 then raise exception 'pharmacy_integer_required'; end if;
    if action='return' then
      line:=(body->>'line')::uuid;
      select * into strict original_sale from private.pharmacy_events
        where store_id=s and sale_line_id=line and lot_id=lot.id and delta<0;
      if qty%original_sale.factor<>0 or qty+coalesce((select sum(e.delta) from private.pharmacy_events e
         join private.pharmacy_lots l on l.id=e.lot_id where l.original=lot.id and e.store_id=s and e.sale_line_id=line and e.delta>0),0)
         > -original_sale.delta then raise exception 'pharmacy_return_limit'; end if;
      doc:=public.post_sale_return(s,(select sale_id from public.sale_lines where id=line and store_id=s),today,payment,
        jsonb_build_array(jsonb_build_object('sale_line_id',line,'quantity',qty)),key,note);
    elsif action='supplierReturn' then
      if qty>lot.quantity or lot.original is not null then raise exception 'pharmacy_return_limit'; end if;
      doc:=public.post_purchase_return(s,(select purchase_id from public.purchase_lines where id=lot.purchase_line_id and store_id=s),
         today,payment,jsonb_build_array(jsonb_build_object('purchase_line_id',lot.purchase_line_id,'quantity',qty)),key,note);
      qty:=-qty;
    elsif action='damage' then
      if qty>lot.quantity then raise exception 'pharmacy_damage_limit'; end if;
      doc:=public.post_inventory_damage(s,prod.id,today,qty,key,note);
      qty:=-qty;
    elsif action='count' then
      qty:=qty-lot.quantity;
      if qty=0 then raise exception 'pharmacy_unchanged'; end if;
      doc:=public.post_stock_count(s,prod.id,today,prod.quantity::bigint+qty,key,note);
    else
      qty:=0;
      if lot.status='recalled' or (action='hold' and lot.status<>'active') then raise exception 'pharmacy_status_locked'; end if;
      if action='recall' then
        -- One physical batch can have multiple receipts at different costs.
        insert into private.pharmacy_events(store_id,product_id,request_id,lot_id,delta)
          select s,prod.id,request,l.id,0 from private.pharmacy_lots l
          where l.store_id=s and l.product_id=prod.id and lower(l.lot_number)=lower(lot.lot_number)
          and l.id<>lot.id and l.status in ('active','held');
        update private.pharmacy_lots set status='recalled' where store_id=s and product_id=prod.id
          and lower(lot_number)=lower(lot.lot_number) and status in ('active','held');
      else
        update private.pharmacy_lots set status='held' where id=lot.id;
      end if;
    end if;
    if action in ('damage','count') and qty<0 and lot.original is null then
      adjustment:=jsonb_build_array(jsonb_build_object('purchase_line_id',lot.purchase_line_id,
        'purchase_id',(select purchase_id from public.purchase_lines where id=lot.purchase_line_id and store_id=s),'quantity',-qty));
      perform public.assert_inventory_lot_allocations(s,prod.id,null,adjustment,-qty,null,null);
      if action='damage' then
        update public.damages set lot_allocations=adjustment where id=doc and store_id=s;
      else
        update public.stock_counts set lot_allocations=adjustment where id=doc and store_id=s;
      end if;
    end if;
    new_lot:=lot.id;
    if qty>0 then
      -- A returned or newly found item must never reopen a sellable lot.
      insert into private.pharmacy_lots(store_id,product_id,lot_number,made,expires,quantity,status,purchase_line_id,invoice,location,original)
        values(s,prod.id,lot.lot_number,lot.made,lot.expires,qty,'held',lot.purchase_line_id,lot.invoice,lot.location,coalesce(lot.original,lot.id))
        returning id into new_lot;
    elsif qty<0 then
      update private.pharmacy_lots set quantity=quantity+qty,
        status=case when action='damage' and quantity+qty=0 and status<>'recalled' then 'damaged' else status end where id=lot.id;
    end if;
    insert into private.pharmacy_events(store_id,product_id,request_id,lot_id,delta,sale_line_id)
      values(s,prod.id,request,new_lot,qty,line);
  end if;
  if today<>(clock_timestamp() at time zone 'Asia/Aden')::date then raise exception 'pharmacy_refresh_required'; end if;
  if exists(select 1 from public.products p where p.store_id=s and p.id in
    (select product_id from private.pharmacy_events where store_id=s and request_id=request)
    and (p.quantity<>(select sum(quantity) from private.pharmacy_lots where store_id=s and product_id=p.id)
      or p.quantity<>(select coalesce(sum(quantity_change),0) from public.stock_movements where store_id=s and product_id=p.id)
      or p.stock_value<>(select coalesce(sum(coalesce(carrying_value_impact,cost_impact)),0) from public.stock_movements where store_id=s and product_id=p.id))) then
    raise exception 'pharmacy_ledger_mismatch';
  end if;
  result:=jsonb_build_object('request',request,'document',doc,'kind',action,'total',total,'trace',trace);
  update private.pharmacy_operations set receipt=result where store_id=s and request_id=request;
  return result;
end $$;
create or replace function public.pharmacy_commit(p_store_id uuid,p_request uuid,p_body jsonb) returns jsonb
language sql security invoker set search_path=pg_catalog as $$select private.pharmacy_commit(p_store_id,p_request,p_body)$$;
revoke all on function private.pharmacy_commit(uuid,uuid,jsonb),public.pharmacy_commit(uuid,uuid,jsonb) from public,anon;
grant execute on function private.pharmacy_commit(uuid,uuid,jsonb),public.pharmacy_commit(uuid,uuid,jsonb) to authenticated;
commit;
notify pgrst, 'reload schema';
