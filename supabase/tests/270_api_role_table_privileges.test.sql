begin;

select plan(2);

select ok(
  not exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public'
      and c.relkind in ('r','p')
      and (
        has_table_privilege('anon',c.oid,'MAINTAIN')
        or has_table_privilege('anon',c.oid,'REFERENCES')
        or has_table_privilege('anon',c.oid,'TRIGGER')
        or has_table_privilege('anon',c.oid,'TRUNCATE')
      )
  ),
  'anon has no administrative table privileges in the exposed public schema'
);

select ok(
  not exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public'
      and c.relkind in ('r','p')
      and (
        has_table_privilege('authenticated',c.oid,'MAINTAIN')
        or has_table_privilege('authenticated',c.oid,'REFERENCES')
        or has_table_privilege('authenticated',c.oid,'TRIGGER')
        or has_table_privilege('authenticated',c.oid,'TRUNCATE')
      )
  ),
  'authenticated has no administrative table privileges in the exposed public schema'
);

select * from finish();
rollback;
