-- Phase 10.32: append-only, tenant-scoped transaction feed for incremental device pull.
-- Each committed database transaction gets one ordered revision per store.
begin;

create table if not exists public.store_sync_state (
  store_id uuid primary key references public.stores(id) on delete cascade,
  revision bigint not null default 0 check (revision >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.store_sync_transactions (
  store_id uuid not null references public.stores(id) on delete cascade,
  revision bigint not null check (revision > 0),
  transaction_id bigint not null,
  committed_at timestamptz not null default now(),
  primary key (store_id, revision),
  unique (store_id, transaction_id)
);

create table if not exists public.store_sync_change_log (
  store_id uuid not null references public.stores(id) on delete cascade,
  revision bigint not null,
  sequence_no integer not null check (sequence_no > 0),
  entity_type text not null,
  entity_id uuid not null,
  operation text not null check (operation in ('upsert','delete')),
  row_data jsonb not null,
  primary key (store_id, revision, sequence_no),
  foreign key (store_id, revision)
    references public.store_sync_transactions(store_id, revision) on delete cascade
);

create index if not exists store_sync_change_log_entity_idx
  on public.store_sync_change_log(store_id, entity_type, entity_id, revision desc);

alter table public.store_sync_state enable row level security;
alter table public.store_sync_state force row level security;
alter table public.store_sync_transactions enable row level security;
alter table public.store_sync_transactions force row level security;
alter table public.store_sync_change_log enable row level security;
alter table public.store_sync_change_log force row level security;

revoke all on public.store_sync_state, public.store_sync_transactions,
  public.store_sync_change_log from public, anon, authenticated;

create or replace function public.capture_store_sync_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_row jsonb;
  v_store_id uuid;
  v_entity_id uuid;
  v_entity_type text;
  v_operation text;
  v_transaction_id bigint := txid_current();
  v_revision bigint;
  v_sequence integer;
begin
  if tg_op = 'DELETE' then
    v_row := to_jsonb(old);
    v_operation := 'delete';
  else
    v_row := to_jsonb(new);
    v_operation := 'upsert';
  end if;

  if tg_table_name = 'stores' then
    v_store_id := (v_row->>'id')::uuid;
  else
    v_store_id := (v_row->>'store_id')::uuid;
  end if;
  v_entity_id := (v_row->>'id')::uuid;

  if v_store_id is null or v_entity_id is null then
    raise exception 'sync_change_missing_identity' using errcode = '23502';
  end if;

  if tg_table_name = 'stores' then v_entity_type := 'store';
  elsif tg_table_name = 'products' then v_entity_type := 'product';
  elsif tg_table_name = 'customers' then v_entity_type := 'customer';
  elsif tg_table_name = 'suppliers' then v_entity_type := 'supplier';
  elsif tg_table_name = 'cash_accounts' then v_entity_type := 'cashAccount';
  elsif tg_table_name = 'cash_movements' then v_entity_type := 'cashMovement';
  elsif tg_table_name = 'expenses' then v_entity_type := 'expense';
  elsif tg_table_name = 'sales' then v_entity_type := 'sale';
  elsif tg_table_name = 'sale_lines' then v_entity_type := 'saleLine';
  elsif tg_table_name = 'purchases' then v_entity_type := 'purchase';
  elsif tg_table_name = 'purchase_lines' then v_entity_type := 'purchaseLine';
  elsif tg_table_name = 'debts' then v_entity_type := 'debt';
  elsif tg_table_name = 'payments' then v_entity_type := 'payment';
  elsif tg_table_name = 'payment_allocations' then v_entity_type := 'paymentAllocation';
  elsif tg_table_name = 'stock_movements' then v_entity_type := 'stockMovement';
  elsif tg_table_name = 'stock_counts' then v_entity_type := 'stockCount';
  elsif tg_table_name = 'damages' then v_entity_type := 'damage';
  elsif tg_table_name = 'sale_returns' then v_entity_type := 'saleReturn';
  elsif tg_table_name = 'sale_return_lines' then v_entity_type := 'saleReturnLine';
  elsif tg_table_name = 'purchase_returns' then v_entity_type := 'purchaseReturn';
  elsif tg_table_name = 'purchase_return_lines' then v_entity_type := 'purchaseReturnLine';
  elsif tg_table_name = 'day_closes' then v_entity_type := 'dayClose';
  elsif tg_table_name = 'suspended_carts' then v_entity_type := 'suspendedCart';
  else
    raise exception 'sync_change_table_not_supported: %', tg_table_name
      using errcode = '0A000';
  end if;

  insert into public.store_sync_state(store_id, revision)
  values (v_store_id, 0)
  on conflict (store_id) do nothing;

  -- The row lock serializes revision allocation until this transaction commits.
  -- A single transaction touching many rows in one store reuses its revision.
  select revision into v_revision
  from public.store_sync_state
  where store_id = v_store_id
  for update;

  select revision into v_revision
  from public.store_sync_transactions
  where store_id = v_store_id and transaction_id = v_transaction_id;

  if not found then
    update public.store_sync_state
    set revision = revision + 1, updated_at = now()
    where store_id = v_store_id
    returning revision into v_revision;

    insert into public.store_sync_transactions(store_id, revision, transaction_id)
    values (v_store_id, v_revision, v_transaction_id);
  end if;

  select coalesce(max(sequence_no), 0) + 1 into v_sequence
  from public.store_sync_change_log
  where store_id = v_store_id and revision = v_revision;

  insert into public.store_sync_change_log(
    store_id, revision, sequence_no, entity_type, entity_id, operation, row_data
  ) values (
    v_store_id, v_revision, v_sequence, v_entity_type, v_entity_id, v_operation, v_row
  );

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

alter function public.capture_store_sync_change() owner to postgres;
revoke all on function public.capture_store_sync_change() from public, anon, authenticated;

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'stores','products','customers','suppliers','cash_accounts','cash_movements',
    'expenses','sales','sale_lines','purchases','purchase_lines','debts','payments',
    'payment_allocations','stock_movements','stock_counts','damages','sale_returns',
    'sale_return_lines','purchase_returns','purchase_return_lines','day_closes',
    'suspended_carts'
  ] loop
    execute format('drop trigger if exists trg_capture_store_sync_change on public.%I', v_table);
    execute format(
      'create trigger trg_capture_store_sync_change after insert or update or delete on public.%I for each row execute function public.capture_store_sync_change()',
      v_table
    );
  end loop;
end;
$$;


-- Bind the immutable restore snapshot to the exact change-feed revision it contains.
-- Holding the per-store state row lock across materialization prevents a write from
-- committing between the snapshot's MVCC view and its starting cursor.
alter table public.store_sync_snapshots
  add column if not exists base_revision bigint not null default 0
  check (base_revision >= 0);

create or replace function public.begin_store_snapshot(
  p_store_id uuid,
  p_request_key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $snapshot$
declare
  v_user_id uuid := auth.uid();
  v_snapshot_id uuid;
  v_total_rows bigint;
  v_created_at timestamptz;
  v_expires_at timestamptz;
  v_base_revision bigint;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then
    raise exception 'store_access_denied' using errcode = '42501';
  end if;
  if p_request_key is null or length(trim(p_request_key)) < 8
     or length(p_request_key) > 160 then
    raise exception 'invalid_snapshot_request_key' using errcode = '22023';
  end if;

  delete from public.store_sync_snapshots where expires_at <= now();

  insert into public.store_sync_snapshots(store_id,user_id,request_key)
  values (p_store_id,v_user_id,p_request_key)
  on conflict (store_id,user_id,request_key) do nothing
  returning id into v_snapshot_id;

  if v_snapshot_id is null then
    select id,total_rows,created_at,expires_at,base_revision
      into v_snapshot_id,v_total_rows,v_created_at,v_expires_at,v_base_revision
    from public.store_sync_snapshots
    where store_id=p_store_id and user_id=v_user_id and request_key=p_request_key
      and expires_at > now()
    for update;
    if not found then
      raise exception 'snapshot_request_unavailable' using errcode = '40001';
    end if;
    return jsonb_build_object(
      'snapshot_id',v_snapshot_id,
      'store_id',p_store_id,
      'total_rows',v_total_rows,
      'base_revision',v_base_revision,
      'created_at',v_created_at,
      'expires_at',v_expires_at
    );
  end if;

  insert into public.store_sync_state(store_id,revision)
  values (p_store_id,0)
  on conflict (store_id) do nothing;

  select revision into v_base_revision
  from public.store_sync_state
  where store_id=p_store_id
  for update;

  insert into public.store_sync_snapshot_rows(
    snapshot_id,ordinal,entity_type,entity_id,row_data
  )
  select
    v_snapshot_id,
    row_number() over(order by source.entity_type,source.entity_id),
    source.entity_type,
    source.entity_id,
    source.row_data
  from (
    select 'store'::text as entity_type, s.id as entity_id,
      to_jsonb(s) || jsonb_build_object('role',public.current_store_role(s.id)) as row_data
    from public.stores s where s.id=p_store_id
    union all select 'product',t.id,to_jsonb(t) from public.products t where t.store_id=p_store_id
    union all select 'customer',t.id,to_jsonb(t) from public.customers t where t.store_id=p_store_id
    union all select 'supplier',t.id,to_jsonb(t) from public.suppliers t where t.store_id=p_store_id
    union all select 'cashAccount',t.id,to_jsonb(t) from public.cash_accounts t where t.store_id=p_store_id
    union all select 'cashMovement',t.id,to_jsonb(t) from public.cash_movements t where t.store_id=p_store_id
    union all select 'expense',t.id,to_jsonb(t) from public.expenses t where t.store_id=p_store_id
    union all select 'sale',t.id,to_jsonb(t) from public.sales t where t.store_id=p_store_id
    union all select 'saleLine',t.id,to_jsonb(t) from public.sale_lines t where t.store_id=p_store_id
    union all select 'purchase',t.id,to_jsonb(t) from public.purchases t where t.store_id=p_store_id
    union all select 'purchaseLine',t.id,to_jsonb(t) from public.purchase_lines t where t.store_id=p_store_id
    union all select 'debt',t.id,to_jsonb(t) from public.debts t where t.store_id=p_store_id
    union all select 'payment',t.id,to_jsonb(t) from public.payments t where t.store_id=p_store_id
    union all select 'paymentAllocation',t.id,to_jsonb(t) from public.payment_allocations t where t.store_id=p_store_id
    union all select 'stockMovement',t.id,to_jsonb(t) from public.stock_movements t where t.store_id=p_store_id
    union all select 'stockCount',t.id,to_jsonb(t) from public.stock_counts t where t.store_id=p_store_id
    union all select 'damage',t.id,to_jsonb(t) from public.damages t where t.store_id=p_store_id
    union all select 'saleReturn',t.id,to_jsonb(t) from public.sale_returns t where t.store_id=p_store_id
    union all select 'saleReturnLine',t.id,to_jsonb(t) from public.sale_return_lines t where t.store_id=p_store_id
    union all select 'purchaseReturn',t.id,to_jsonb(t) from public.purchase_returns t where t.store_id=p_store_id
    union all select 'purchaseReturnLine',t.id,to_jsonb(t) from public.purchase_return_lines t where t.store_id=p_store_id
    union all select 'dayClose',t.id,to_jsonb(t) from public.day_closes t where t.store_id=p_store_id
    union all select 'suspendedCart',t.id,to_jsonb(t) from public.suspended_carts t where t.store_id=p_store_id
    union all select 'syncEntityMapping',t.id,to_jsonb(t) from public.sync_entity_mappings t where t.store_id=p_store_id
  ) source;

  get diagnostics v_total_rows = row_count;
  if v_total_rows > 100000 then
    raise exception 'snapshot_row_limit_exceeded' using errcode = '54000';
  end if;

  update public.store_sync_snapshots
  set total_rows=v_total_rows,base_revision=v_base_revision
  where id=v_snapshot_id
  returning total_rows,created_at,expires_at
    into v_total_rows,v_created_at,v_expires_at;

  return jsonb_build_object(
    'snapshot_id',v_snapshot_id,
    'store_id',p_store_id,
    'total_rows',v_total_rows,
    'base_revision',v_base_revision,
    'created_at',v_created_at,
    'expires_at',v_expires_at
  );
end;
$snapshot$;

alter function public.begin_store_snapshot(uuid,text) owner to postgres;
revoke all on function public.begin_store_snapshot(uuid,text) from public,anon;
grant execute on function public.begin_store_snapshot(uuid,text) to authenticated;

create or replace function public.read_store_snapshot(
  p_snapshot_id uuid,
  p_after_ordinal bigint default 0,
  p_page_size integer default 100
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $snapshot$
declare
  v_user_id uuid := auth.uid();
  v_session public.store_sync_snapshots%rowtype;
  v_rows jsonb;
  v_next_ordinal bigint;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  if p_snapshot_id is null or p_after_ordinal is null or p_after_ordinal < 0
     or p_page_size is null or p_page_size not between 1 and 500 then
    raise exception 'invalid_snapshot_page_request' using errcode = '22023';
  end if;

  select * into v_session
  from public.store_sync_snapshots
  where id=p_snapshot_id and user_id=v_user_id and expires_at > now();
  if not found then
    raise exception 'snapshot_not_found_or_expired' using errcode = 'P0002';
  end if;
  if not public.is_store_member(v_session.store_id) then
    raise exception 'store_access_denied' using errcode = '42501';
  end if;
  if p_after_ordinal > v_session.total_rows then
    raise exception 'snapshot_cursor_out_of_range' using errcode = '22023';
  end if;

  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'ordinal',page.ordinal,
        'entity_type',page.entity_type,
        'entity_id',page.entity_id,
        'row_data',page.row_data
      ) order by page.ordinal
    ),'[]'::jsonb),
    coalesce(max(page.ordinal),p_after_ordinal)
  into v_rows,v_next_ordinal
  from (
    select ordinal,entity_type,entity_id,row_data
    from public.store_sync_snapshot_rows
    where snapshot_id=p_snapshot_id and ordinal > p_after_ordinal
    order by ordinal
    limit p_page_size
  ) page;

  return jsonb_build_object(
    'snapshot_id',v_session.id,
    'store_id',v_session.store_id,
    'total_rows',v_session.total_rows,
    'base_revision',v_session.base_revision,
    'rows',v_rows,
    'next_ordinal',v_next_ordinal,
    'done',(v_next_ordinal >= v_session.total_rows),
    'expires_at',v_session.expires_at
  );
end;
$snapshot$;

alter function public.read_store_snapshot(uuid,bigint,integer) owner to postgres;
revoke all on function public.read_store_snapshot(uuid,bigint,integer) from public,anon;
grant execute on function public.read_store_snapshot(uuid,bigint,integer) to authenticated;

create or replace function public.read_store_changes(
  p_store_id uuid,
  p_after_revision bigint default 0,
  p_transaction_limit integer default 50
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_current_revision bigint := 0;
  v_next_revision bigint;
  v_transactions jsonb;
  v_has_more boolean;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then
    raise exception 'store_access_denied' using errcode = '42501';
  end if;
  if p_after_revision is null or p_after_revision < 0
     or p_transaction_limit is null or p_transaction_limit not between 1 and 100 then
    raise exception 'invalid_store_changes_cursor' using errcode = '22023';
  end if;

  select coalesce(s.revision, 0) into v_current_revision
  from (select 1) seed
  left join public.store_sync_state s on s.store_id = p_store_id;

  with page as (
    select t.store_id,t.revision,t.transaction_id,t.committed_at
    from public.store_sync_transactions t
    where t.store_id=p_store_id and t.revision>p_after_revision
    order by t.revision
    limit p_transaction_limit
  )
  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'revision',p.revision,
        'transaction_id',p.transaction_id,
        'committed_at',p.committed_at,
        'changes',(
          select coalesce(jsonb_agg(
            jsonb_build_object(
              'sequence_no',c.sequence_no,
              'entity_type',c.entity_type,
              'entity_id',c.entity_id,
              'operation',c.operation,
              'row_data',c.row_data
            ) order by c.sequence_no
          ),'[]'::jsonb)
          from public.store_sync_change_log c
          where c.store_id=p.store_id and c.revision=p.revision
        )
      ) order by p.revision
    ),'[]'::jsonb),
    coalesce(max(p.revision),p_after_revision)
  into v_transactions,v_next_revision
  from page p;

  select exists (
    select 1 from public.store_sync_transactions t
    where t.store_id=p_store_id and t.revision>v_next_revision
  ) into v_has_more;

  return jsonb_build_object(
    'store_id',p_store_id,
    'after_revision',p_after_revision,
    'next_revision',v_next_revision,
    'current_revision',v_current_revision,
    'transactions',v_transactions,
    'has_more',v_has_more
  );
end;
$$;

alter function public.read_store_changes(uuid,bigint,integer) owner to postgres;
revoke all on function public.read_store_changes(uuid,bigint,integer) from public, anon;
grant execute on function public.read_store_changes(uuid,bigint,integer) to authenticated;

commit;
notify pgrst, 'reload schema';
