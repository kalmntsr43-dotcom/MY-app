-- Align clean and live privileges without broadening API access. Variant
-- mutations must use the existing authorized RPCs, not direct ledger writes.
revoke insert, update, delete on public.product_variants from public,anon,authenticated;
revoke select on public.product_variants from public,anon;
do $$
declare a record; k text;
begin
  for a in select attname from pg_attribute where attrelid='public.product_variants'::regclass and attnum>0 and not attisdropped loop
    execute format('revoke insert (%I), update (%I) on public.product_variants from public,anon,authenticated',a.attname,a.attname);
    execute format('revoke select (%I) on public.product_variants from public,anon',a.attname);
    foreach k in array array['INSERT','UPDATE'] loop
      if has_column_privilege('authenticated','public.product_variants',a.attname,k)
         or has_column_privilege('anon','public.product_variants',a.attname,k) then
        raise exception 'variant_direct_mutation_still_granted: % %',a.attname,k;
      end if;
    end loop;
  end loop;
  if has_table_privilege('authenticated','public.product_variants','DELETE') or has_table_privilege('anon','public.product_variants','SELECT') then
    raise exception 'variant_direct_privilege_still_granted';
  end if;
end $$;

-- Missing employee FK indexes are historical execution-order drift. Add
-- only missing indexes, with the same names/columns as the clean rebuild.
do $$
declare fk record; index_name text; column_list text;
begin
  for fk in
    select c.conname,c.conrelid,t.relname,c.conkey
    from pg_constraint c join pg_class t on t.oid=c.conrelid
    join pg_namespace n on n.oid=t.relnamespace
    where c.contype='f' and n.nspname='public'
      and t.relname in ('employees','employee_pay_terms','employee_work_entries','employee_ledger_entries')
  loop
    if not exists (
      select 1 from pg_index i where i.indrelid=fk.conrelid and i.indisvalid and i.indpred is null
      and i.indnkeyatts>=cardinality(fk.conkey)
      and (select array_agg(k.attnum::smallint order by k.ord) from unnest(i.indkey::smallint[]) with ordinality k(attnum,ord) where k.ord<=cardinality(fk.conkey))=fk.conkey
    ) then
      select string_agg(format('%I',a.attname),', ' order by u.ord) into column_list
      from unnest(fk.conkey) with ordinality u(attnum,ord)
      join pg_attribute a on a.attrelid=fk.conrelid and a.attnum=u.attnum;
      index_name:=case fk.conname
        when 'employee_ledger_entries_store_id_reversal_of_id_fkey' then 'employee_ledger_reversal_fk_idx'
        when 'employee_work_entries_store_id_reversed_by_entry_id_fkey' then 'employee_work_reversed_by_fk_idx'
        else left('fkidx_auto_'||fk.relname||'_'||fk.conname,63) end;
      execute format('create index if not exists %I on public.%I (%s)',index_name,fk.relname,column_list);
    end if;
  end loop;
end $$;
