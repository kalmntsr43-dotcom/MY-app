begin;

do $migration$
begin
  if to_regclass('public.employee_ledger_entries') is not null then
    if exists (
      select 1 from pg_constraint
      where conrelid='public.employee_ledger_entries'::regclass
        and conname='employee_ledger_entries_store_id_reversal_of_id_fkey'
        and contype='f'
    ) and not exists (
      select 1 from pg_index i
      where i.indrelid='public.employee_ledger_entries'::regclass
        and i.indisvalid and i.indpred is null
        and i.indnkeyatts >= 2
        and (
          select array_agg(k.attnum::smallint order by k.ord)
          from unnest(i.indkey::smallint[]) with ordinality k(attnum,ord)
          where k.ord <= 2
        ) = array[
          (select attnum::smallint from pg_attribute
           where attrelid='public.employee_ledger_entries'::regclass and attname='store_id'),
          (select attnum::smallint from pg_attribute
           where attrelid='public.employee_ledger_entries'::regclass and attname='reversal_of_id')
        ]::smallint[]
    ) then
      create index employee_ledger_reversal_fk_idx
        on public.employee_ledger_entries(store_id,reversal_of_id);
    end if;
  end if;

  if to_regclass('public.employee_work_entries') is not null then
    if exists (
      select 1 from pg_constraint
      where conrelid='public.employee_work_entries'::regclass
        and conname='employee_work_entries_store_id_reversed_by_entry_id_fkey'
        and contype='f'
    ) and not exists (
      select 1 from pg_index i
      where i.indrelid='public.employee_work_entries'::regclass
        and i.indisvalid and i.indpred is null
        and i.indnkeyatts >= 2
        and (
          select array_agg(k.attnum::smallint order by k.ord)
          from unnest(i.indkey::smallint[]) with ordinality k(attnum,ord)
          where k.ord <= 2
        ) = array[
          (select attnum::smallint from pg_attribute
           where attrelid='public.employee_work_entries'::regclass and attname='store_id'),
          (select attnum::smallint from pg_attribute
           where attrelid='public.employee_work_entries'::regclass and attname='reversed_by_entry_id')
        ]::smallint[]
    ) then
      create index employee_work_reversed_by_fk_idx
        on public.employee_work_entries(store_id,reversed_by_entry_id);
    end if;
  end if;

  if to_regclass('public.purchase_return_lines') is not null then
    if exists (
      select 1 from pg_constraint
      where conrelid='public.purchase_return_lines'::regclass
        and conname='purchase_return_lines_store_id_product_id_fkey'
        and contype='f'
    ) and not exists (
      select 1 from pg_index i
      where i.indrelid='public.purchase_return_lines'::regclass
        and i.indisvalid and i.indpred is null
        and i.indnkeyatts >= 2
        and (
          select array_agg(k.attnum::smallint order by k.ord)
          from unnest(i.indkey::smallint[]) with ordinality k(attnum,ord)
          where k.ord <= 2
        ) = array[
          (select attnum::smallint from pg_attribute
           where attrelid='public.purchase_return_lines'::regclass and attname='store_id'),
          (select attnum::smallint from pg_attribute
           where attrelid='public.purchase_return_lines'::regclass and attname='product_id')
        ]::smallint[]
    ) then
      create index purchase_return_product_fk_idx
        on public.purchase_return_lines(store_id,product_id);
    end if;
  end if;
end;
$migration$;

commit;