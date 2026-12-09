-- Phase 1 security hardening: protect catalog costs, sanitize cashier snapshots,
-- and add indexes for every currently unindexed foreign key.
begin;

-- Cost and stock valuation are manager-only data. Keep the rest of the catalog
-- readable to active store members, while exposing the full row through a
-- narrowly scoped RPC for managers that need optimistic conflict resolution.
-- A column-level REVOKE is insufficient while a table-level SELECT grant
-- remains. Revoke table SELECT, then grant only the non-cost catalog columns.
revoke select on public.products, public.product_variants from authenticated;

grant select (
  id, store_id, name, barcode, unit_barcode, carton_barcode, category,
  quantity, unit, units_per_carton, retail_price, wholesale_price,
  retail_price_half_kg, retail_price_quarter_kg, reorder_level, archived,
  size, color, serial_number, warranty, created_at, updated_at, attributes
) on public.products to authenticated;

grant select (
  id, store_id, product_id, sku, barcode, size, color, model, attributes,
  quantity, retail_price, wholesale_price, reorder_level, archived,
  created_at, updated_at
) on public.product_variants to authenticated;

create or replace function public.read_product_sync_base(
  p_store_id uuid,
  p_product_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_product jsonb;
begin
  if auth.uid() is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  if p_store_id is null or p_product_id is null
     or not public.is_store_manager_or_owner(p_store_id) then
    raise exception 'store_manager_required' using errcode = '42501';
  end if;

  select to_jsonb(p) into v_product
  from public.products p
  where p.id = p_product_id and p.store_id = p_store_id;

  if v_product is null then
    raise exception 'product_not_found' using errcode = 'P0002';
  end if;
  return v_product;
end;
$$;

alter function public.read_product_sync_base(uuid,uuid) owner to postgres;
revoke all on function public.read_product_sync_base(uuid,uuid) from public, anon;
grant execute on function public.read_product_sync_base(uuid,uuid) to authenticated;

-- Snapshot rows are materialized internally with full fidelity. Sensitive
-- cost fields are redacted only when a cashier reads their own snapshot.
create or replace function public.read_store_snapshot(
  p_snapshot_id uuid,
  p_after_ordinal bigint default 0,
  p_page_size integer default 100
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_session public.store_sync_snapshots%rowtype;
  v_rows jsonb;
  v_next_ordinal bigint;
  v_manager_access boolean;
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

  v_manager_access := public.is_store_manager_or_owner(v_session.store_id);

  if p_after_ordinal > v_session.total_rows then
    raise exception 'snapshot_cursor_out_of_range' using errcode = '22023';
  end if;

  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'ordinal',page.ordinal,
        'entity_type',page.entity_type,
        'entity_id',page.entity_id,
        'row_data',
          case when v_manager_access then page.row_data
          else
            (page.row_data - array[
              'last_known_cost','stock_value','unit_cost','cost',
              'cost_known','cost_impact'
            ]) || jsonb_build_object(
              'last_known_cost',0,
              'stock_value',0,
              'unit_cost',0,
              'cost',0,
              'cost_known',false,
              'cost_impact',0
            )
          end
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
$$;

alter function public.read_store_snapshot(uuid,bigint,integer) owner to postgres;
revoke all on function public.read_store_snapshot(uuid,bigint,integer) from public, anon;
grant execute on function public.read_store_snapshot(uuid,bigint,integer) to authenticated;

-- Add an index for each FK whose referencing columns are not the leading
-- columns of an existing valid, non-partial index. This is additive/idempotent.
do $$
declare
  fk record;
  index_name text;
  column_list text;
begin
  for fk in
    select c.oid, c.conname, c.conrelid, n.nspname, t.relname, c.conkey
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where c.contype = 'f' and n.nspname = 'public'
  loop
    if not exists (
      select 1
      from pg_index i
      where i.indrelid = fk.conrelid
        and i.indisvalid
        and i.indpred is null
        and i.indnkeyatts >= cardinality(fk.conkey)
        and (
          select array_agg(k.attnum::smallint order by k.ord)
          from unnest(i.indkey::smallint[]) with ordinality k(attnum,ord)
          where k.ord <= cardinality(fk.conkey)
        ) = fk.conkey
    ) then
      select string_agg(format('%I', a.attname), ', ' order by u.ord)
      into column_list
      from unnest(fk.conkey) with ordinality u(attnum,ord)
      join pg_attribute a on a.attrelid = fk.conrelid and a.attnum = u.attnum;

      index_name := left('fkidx_auto_' || fk.relname || '_' || fk.conname, 63);
      execute format(
        'create index if not exists %I on %I.%I (%s)',
        index_name, fk.nspname, fk.relname, column_list
      );
    end if;
  end loop;
end;
$$;

commit;
notify pgrst, 'reload schema';
