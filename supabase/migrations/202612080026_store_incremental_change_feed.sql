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
