begin;

select plan(3);

select ok(
  not exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef
      and has_function_privilege('anon', p.oid, 'execute')
  ),
  'no public SECURITY DEFINER function is executable by anon'
);

select ok(
  not exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef
      and (
        p.proconfig is null
        or not exists (
          select 1
          from unnest(p.proconfig) as setting
          where setting like 'search_path=%'
        )
      )
  ),
  'every public SECURITY DEFINER function has an explicit fixed search_path'
);

select ok(
  not exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r','p')
      and c.relname in (
        'activation_codes',
        'app_access',
        'app_admins',
        'movements',
        'store_sync_change_log',
        'store_sync_snapshot_rows',
        'store_sync_snapshots',
        'store_sync_state',
        'store_sync_transactions',
        'sync_event_receipts'
      )
      and (
        has_table_privilege('anon', c.oid, 'select')
        or has_table_privilege('anon', c.oid, 'insert')
        or has_table_privilege('anon', c.oid, 'update')
        or has_table_privilege('anon', c.oid, 'delete')
        or has_table_privilege('authenticated', c.oid, 'select')
        or has_table_privilege('authenticated', c.oid, 'insert')
        or has_table_privilege('authenticated', c.oid, 'update')
        or has_table_privilege('authenticated', c.oid, 'delete')
      )
  ),
  'internal access, activation, and sync tables are not directly accessible to anon or authenticated'
);

select * from finish();
rollback;
