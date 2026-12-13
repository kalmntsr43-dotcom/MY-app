-- PH03. The public inventory ledger remains the sole source of carrying value.
begin;
create table private.pharmacy_operations (
  store_id uuid not null references public.stores(id),
  request_id uuid not null,
  actor uuid not null,
  kind text not null check(kind in ('purchase','sale','return','supplierReturn','damage','count','hold','recall')),
  payload jsonb not null,
  transaction_id xid8 not null default pg_current_xact_id(),
  receipt jsonb,
  created_at timestamptz not null default now(),
  primary key(store_id,request_id)
);
create unique index pharmacy_invoice on private.pharmacy_operations
  (store_id, ((payload->>'party')::uuid), lower(btrim(payload->>'invoice'))) where kind='purchase';
create index pharmacy_in_flight on private.pharmacy_operations(store_id,transaction_id) where receipt is null;

create table private.pharmacy_lots (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  product_id uuid not null,
  lot_number text not null check(length(btrim(lot_number)) between 1 and 100),
  made date,
  expires date not null check(isfinite(expires) and (made is null or (isfinite(made) and made < expires))),
  quantity bigint not null check(quantity between 0 and 9007199254740991),
  status text not null check(status in ('active','held','recalled','damaged')),
  purchase_line_id uuid not null references public.purchase_lines(id),
  invoice text not null,
  location text,
  inbound_serial text check(length(inbound_serial) between 1 and 20),
  original uuid,
  unique(store_id,product_id,id),
  foreign key(store_id,product_id) references public.products(store_id,id),
  foreign key(store_id,product_id,original) references private.pharmacy_lots(store_id,product_id,id),
  check(original is null or status <> 'active')
);
create unique index pharmacy_serial_received on private.pharmacy_lots(store_id,product_id,inbound_serial)
  where inbound_serial is not null;
create index pharmacy_fefo on private.pharmacy_lots(store_id,product_id,expires,id) where status='active' and quantity>0;
create index pharmacy_batch on private.pharmacy_lots(store_id,product_id,lower(lot_number));
create unique index pharmacy_receiving on private.pharmacy_lots(purchase_line_id) where original is null;

create table private.pharmacy_events (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  product_id uuid not null,
  request_id uuid not null,
  lot_id uuid not null,
  delta bigint not null,
  sale_line_id uuid references public.sale_lines(id),
  serial text,
  factor bigint not null default 1 check(factor>0),
  unit_label text,
  created_at timestamptz not null default now(),
  foreign key(store_id,product_id,lot_id) references private.pharmacy_lots(store_id,product_id,id),
  foreign key(store_id,request_id) references private.pharmacy_operations(store_id,request_id)
);
create index pharmacy_history on private.pharmacy_events(store_id,product_id,lot_id);
create index pharmacy_request on private.pharmacy_events(store_id,request_id);
create index pharmacy_original_sale on private.pharmacy_events(store_id,sale_line_id,lot_id);
create unique index pharmacy_serial on private.pharmacy_events(store_id,product_id,serial) where serial is not null;
alter table private.pharmacy_operations enable row level security;
alter table private.pharmacy_lots enable row level security;
alter table private.pharmacy_events enable row level security;
revoke all on private.pharmacy_operations,private.pharmacy_lots,private.pharmacy_events from public,anon,authenticated;

-- The owner can edit ordinary store metadata via RLS. Switching activity in
-- place would detach live stock from its traceability controls.
create function private.pharmacy_store_guard() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $$
begin
  if tg_op='UPDATE' and old.activity is distinct from new.activity
     and 'pharmacy' in (old.activity,new.activity) then raise exception 'pharmacy_activity_locked'; end if;
  if new.activity='pharmacy' and new.prevent_negative_stock is not true then raise exception 'pharmacy_negative_stock_denied'; end if;
  return new;
end $$;
revoke all on function private.pharmacy_store_guard() from public,anon,authenticated;
create trigger pharmacy_activity before insert or update of activity,prevent_negative_stock on public.stores
  for each row execute function private.pharmacy_store_guard();

-- A transaction can enter an inventory path only while its own private receipt
-- is open. No client-supplied flag or session variable authorizes a movement.
create function private.pharmacy_guard() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare a jsonb; k numeric; n numeric;
begin
  if tg_op='UPDATE' and old.store_id<>new.store_id and exists(
    select from public.stores where id in (old.store_id,new.store_id) and activity='pharmacy'
  ) then raise exception 'pharmacy_store_locked'; end if;
  if not exists(select 1 from public.stores where id=new.store_id and activity='pharmacy') then return new; end if;
  if tg_table_name='products' then
    a:=new.attributes;
    k:=coalesce((a->>'factor')::numeric,1);
    n:=coalesce((a->>'count')::numeric,1);
    if exists(select from jsonb_each(a) x where jsonb_typeof(x.value)<>'string' or length(x.value#>>'{}')>160)
      or a->>'pharmacy' is distinct from '1' or new.unit<>'piece' or new.retail_price<=0
      or coalesce(new.category,'') not in ('دواء','مستلزمات طبية','عناية شخصية','تجميل','عام')
      or coalesce(a->>'split','') not in ('نعم','لا') or coalesce(btrim(a->>'base'),'')=''
      or (a->>'split'='نعم' and coalesce(btrim(a->>'source'),'')='')
      or (new.category='دواء' and (coalesce(a->>'rule','') not in ('غير متحقق','يتطلب وصفة','مسموح دون وصفة')
          or (a->>'rule'<>'غير متحقق' and coalesce(btrim(a->>'source'),'')='')))
      or (new.category<>'دواء' and a->>'rule' is distinct from 'منتج عام')
      or a->>'base' in (a->>'middle',a->>'pack') or a->>'middle'=a->>'pack'
      or (a ? 'factor')<>(a ? 'middle') or (a ? 'count')<>(a ? 'pack')
      or (a ? 'factor' and (coalesce(a->>'factor','') !~ '^[0-9]+$' or k<2 or coalesce(btrim(a->>'middle'),'')=''))
      or (a ? 'count' and (coalesce(a->>'count','') !~ '^[0-9]+$' or n<2 or coalesce(btrim(a->>'pack'),'')=''))
      or k*n<>new.units_per_carton or new.retail_price*k*n>9007199254740991 then
      raise exception 'invalid_pharmacy_definition';
    end if;
    if tg_op='INSERT' then
      if new.quantity<>0 or new.stock_value<>0 then raise exception 'pharmacy_receipt_required'; end if;
      return new;
    end if;
    if new.archived and new.quantity>0 then raise exception 'pharmacy_stock_in_use'; end if;
    if (old.category,old.name,old.attributes,old.units_per_carton,old.barcode)
       is distinct from (new.category,new.name,new.attributes,new.units_per_carton,new.barcode)
       and exists(select 1 from private.pharmacy_lots where store_id=new.store_id and product_id=new.id) then
      raise exception 'pharmacy_traced_identity_locked';
    end if;
    if new.quantity=old.quantity and new.stock_value=old.stock_value then return new; end if;
  end if;
  if not exists(select from private.pharmacy_operations where store_id=new.store_id
      and transaction_id=pg_current_xact_id() and receipt is null and actor=auth.uid()) then
    raise exception 'pharmacy_receipt_required';
  end if;
  return new;
end $$;
revoke all on function private.pharmacy_guard() from public,anon,authenticated;
create trigger pharmacy_product before insert or update on public.products for each row execute function private.pharmacy_guard();
create trigger pharmacy_movement before insert on public.stock_movements for each row execute function private.pharmacy_guard();
create trigger pharmacy_sale before insert on public.sales for each row execute function private.pharmacy_guard();
create trigger pharmacy_purchase before insert on public.purchases for each row execute function private.pharmacy_guard();
create trigger pharmacy_variant before insert on public.product_variants for each row execute function private.pharmacy_guard();
create unique index pharmacy_identity on public.products(store_id,lower(btrim(name)),lower(coalesce(attributes->>'strength','')),
  lower(coalesce(attributes->>'form','')),lower(coalesce(attributes->>'maker','')),lower(coalesce(attributes->>'base','')),
  lower(coalesce(attributes->>'middle','')),coalesce(attributes->>'factor',''),lower(coalesce(attributes->>'pack','')),coalesce(attributes->>'count',''))
  where attributes->>'pharmacy'='1';

create function private.pharmacy_role(s uuid) returns text language plpgsql stable security definer set search_path=pg_catalog as $$
declare r text:=public.current_store_role(s);
begin
  if auth.uid() is null or r is null or r not in ('owner','manager','cashier')
    or not exists(select from public.stores where id=s and activity='pharmacy') then
    raise exception 'pharmacy_access_denied' using errcode='42501';
  end if;
  return r;
end $$;
revoke all on function private.pharmacy_role(uuid) from public,anon,authenticated;

create function private.pharmacy_snapshot(s uuid) returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare manager boolean:=private.pharmacy_role(s)<>'cashier';
begin
 return jsonb_build_object('storeId',s,'today',(statement_timestamp() at time zone 'Asia/Aden')::date,
 'lots',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'productId',l.product_id,'number',l.lot_number,
    'made',l.made,'serial',l.inbound_serial,'expires',l.expires,'status',l.status,'quantity',l.quantity,'location',l.location,'original',l.original)
    || case when manager then jsonb_build_object('purchaseId',p.id,'purchaseLineId',pl.id,'supplierId',p.supplier_id,
    'invoice',l.invoice,'cost',pl.unit_cost) else '{}'::jsonb end order by l.expires,l.id)
    from private.pharmacy_lots l join public.purchase_lines pl on pl.id=l.purchase_line_id and pl.store_id=s
    join public.purchases p on p.id=pl.purchase_id and p.store_id=s
    where l.store_id=s and (manager or (l.status='active' and l.quantity>0))), '[]'::jsonb),
 'allocations',case when manager then coalesce((select jsonb_agg(jsonb_build_object('lot',e.lot_id,'line',e.sale_line_id,
    'sale',sl.sale_id,'quantity',-e.delta,'factor',e.factor,'label',e.unit_label,'serial',e.serial,
    'returned',coalesce((select sum(r.delta) from private.pharmacy_events r
      join private.pharmacy_lots q on q.id=r.lot_id and q.store_id=s
      where r.store_id=s and r.sale_line_id=e.sale_line_id and q.original=e.lot_id and r.delta>0),0)))
    from private.pharmacy_events e join public.sale_lines sl on sl.id=e.sale_line_id and sl.store_id=s
    where e.store_id=s and e.delta<0),'[]'::jsonb) else '[]'::jsonb end);
end $$;
create function public.pharmacy_snapshot(p_store_id uuid) returns jsonb language sql stable security invoker set search_path=pg_catalog
 as $$select private.pharmacy_snapshot(p_store_id)$$;
revoke all on function private.pharmacy_snapshot(uuid),public.pharmacy_snapshot(uuid) from public,anon;
grant execute on function private.pharmacy_snapshot(uuid),public.pharmacy_snapshot(uuid) to authenticated;
commit;
