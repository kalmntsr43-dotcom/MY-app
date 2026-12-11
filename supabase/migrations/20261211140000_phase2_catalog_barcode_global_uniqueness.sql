-- Phase 2: enforce barcode uniqueness across products and product variants.
-- The same store-scoped advisory lock is used by catalog sync RPCs; triggers
-- protect every write path, including direct SQL and variant maintenance RPCs.

begin;

create or replace function public.guard_catalog_barcode_uniqueness()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_barcode text;
begin
  if new.store_id is null then
    raise exception 'catalog_barcode_store_required' using errcode = '23502';
  end if;

  -- Serialize all barcode writes for one store, including writes from different
  -- devices and different catalog tables.
  perform pg_advisory_xact_lock(hashtextextended(new.store_id::text, 0));

  if tg_table_name = 'products' then
    foreach v_barcode in array array[
      nullif(trim(new.barcode), ''),
      nullif(trim(new.unit_barcode), ''),
      nullif(trim(new.carton_barcode), '')
    ]
    loop
      if v_barcode is null then
        continue;
      end if;

      if exists (
        select 1
        from public.products p
        where p.store_id = new.store_id
          and p.id <> new.id
          and v_barcode = any(array[
            nullif(trim(p.barcode), ''),
            nullif(trim(p.unit_barcode), ''),
            nullif(trim(p.carton_barcode), '')
          ])
      ) then
        raise exception 'catalog_barcode_already_used_by_product'
          using errcode = '23505';
      end if;

      if exists (
        select 1
        from public.product_variants v
        where v.store_id = new.store_id
          and nullif(trim(v.barcode), '') = v_barcode
      ) then
        raise exception 'catalog_barcode_already_used_by_variant'
          using errcode = '23505';
      end if;
    end loop;
  elsif tg_table_name = 'product_variants' then
    v_barcode := nullif(trim(new.barcode), '');
    if v_barcode is null then
      return new;
    end if;

    if exists (
      select 1
      from public.products p
      where p.store_id = new.store_id
        and v_barcode = any(array[
          nullif(trim(p.barcode), ''),
          nullif(trim(p.unit_barcode), ''),
          nullif(trim(p.carton_barcode), '')
        ])
    ) then
      raise exception 'catalog_barcode_already_used_by_product'
        using errcode = '23505';
    end if;

    if exists (
      select 1
      from public.product_variants v
      where v.store_id = new.store_id
        and v.id <> new.id
        and nullif(trim(v.barcode), '') = v_barcode
    ) then
      raise exception 'catalog_barcode_already_used_by_variant'
        using errcode = '23505';
    end if;
  else
    raise exception 'catalog_barcode_guard_attached_to_unsupported_table';
  end if;

  return new;
end;
$function$;

revoke all on function public.guard_catalog_barcode_uniqueness() from public, anon, authenticated;

drop trigger if exists guard_product_catalog_barcode on public.products;
create trigger guard_product_catalog_barcode
before insert or update of barcode, unit_barcode, carton_barcode, store_id
on public.products
for each row execute function public.guard_catalog_barcode_uniqueness();

drop trigger if exists guard_product_variant_catalog_barcode on public.product_variants;
create trigger guard_product_variant_catalog_barcode
before insert or update of barcode, store_id
on public.product_variants
for each row execute function public.guard_catalog_barcode_uniqueness();

comment on function public.guard_catalog_barcode_uniqueness() is
  'Enforces store-scoped barcode uniqueness across products and product variants on every database write path.';

commit;
