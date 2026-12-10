-- Remove administrative table privileges from public API roles.
-- Keep the app's existing row-level policies and ordinary DML grants unchanged.
begin;

do $$
declare
  item record;
begin
  for item in
    select n.nspname, c.relname
    from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public'
      and c.relkind in ('r','p')
  loop
    execute format(
      'revoke maintain, references, trigger, truncate on table %I.%I from anon, authenticated',
      item.nspname,item.relname
    );
  end loop;
end
$$;

-- Prevent the same excess privileges from being inherited by future tables
-- created by the postgres migration role.
alter default privileges for role postgres in schema public
  revoke maintain, references, trigger, truncate on tables from anon, authenticated;

commit;
