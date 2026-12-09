-- Read-only diagnostic report for SECURITY DEFINER functions in public.
-- Executed only by the isolated GitHub Actions Supabase database job.
with functions as (
  select
    p.oid,
    p.proname,
    pg_get_function_identity_arguments(p.oid) as identity_arguments,
    pg_get_userbyid(p.proowner) as owner_name,
    p.proconfig,
    has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute,
    has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute,
    coalesce(p.proacl, acldefault('f', p.proowner)) as effective_acl
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.prosecdef
),
grants as (
  select
    f.oid,
    a.grantee,
    coalesce(r.rolname, 'PUBLIC') as grantee_name,
    a.privilege_type,
    a.is_grantable
  from functions f
  cross join lateral aclexplode(f.effective_acl) a
  left join pg_roles r on r.oid = a.grantee
)
select
  f.proname as function_name,
  f.identity_arguments as signature_arguments,
  f.owner_name as function_owner,
  f.proconfig as function_settings,
  f.anon_can_execute,
  f.authenticated_can_execute,
  coalesce((
    select jsonb_agg(jsonb_build_object(
      'grantee', g.grantee_name,
      'privilege', g.privilege_type,
      'grantable', g.is_grantable
    ) order by g.grantee_name)
    from grants g
    where g.oid = f.oid and g.privilege_type = 'EXECUTE'
  ), '[]'::jsonb) as execute_acl_sources,
  coalesce((
    select jsonb_agg(g.grantee_name order by g.grantee_name)
    from grants g
    where g.oid = f.oid
      and g.privilege_type = 'EXECUTE'
      and (
        g.grantee = 0
        or g.grantee = (select oid from pg_roles where rolname = 'anon')
        or (
          g.grantee <> 0
          and pg_has_role('anon', g.grantee, 'USAGE')
        )
      )
  ), '[]'::jsonb) as anon_execute_grant_sources,
  coalesce((
    select jsonb_agg(g.grantee_name order by g.grantee_name)
    from grants g
    where g.oid = f.oid
      and g.privilege_type = 'EXECUTE'
      and (
        g.grantee = 0
        or g.grantee = (select oid from pg_roles where rolname = 'authenticated')
        or (
          g.grantee <> 0
          and pg_has_role('authenticated', g.grantee, 'USAGE')
        )
      )
  ), '[]'::jsonb) as authenticated_execute_grant_sources
from functions f
order by f.proname, f.identity_arguments;
