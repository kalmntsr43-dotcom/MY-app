-- Phase 15 read-only authorization inventory.
-- Run only against a disposable/local database after the final migration set is installed.
-- This file performs catalog reads only. It does not impersonate users or mutate data.
\set ON_ERROR_STOP on

\echo '=== RLS-enabled application tables and policies ==='
select n.nspname as schema_name, c.relname as table_name,
       c.relrowsecurity as rls_enabled, c.relforcerowsecurity as force_rls,
       coalesce(jsonb_agg(jsonb_build_object(
         'policy', p.polname,
         'command', p.polcmd,
         'roles', p.polroles,
         'using', pg_get_expr(p.polqual, p.polrelid),
         'with_check', pg_get_expr(p.polwithcheck, p.polrelid)
       )) filter (where p.oid is not null), '[]'::jsonb) as policies
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
left join pg_policy p on p.polrelid = c.oid
where n.nspname in ('public','storage')
  and c.relkind in ('r','p')
group by n.nspname,c.relname,c.relrowsecurity,c.relforcerowsecurity
order by n.nspname,c.relname;

\echo '=== Public functions, security mode, search_path, and EXECUTE grants ==='
select n.nspname as schema_name, p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as identity_arguments,
       pg_get_userbyid(p.proowner) as owner,
       p.prosecdef as security_definer,
       p.proconfig as function_settings,
       has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
       has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
       pg_get_functiondef(p.oid) as definition
from pg_proc p
join pg_namespace n on n.oid=p.pronamespace
where n.nspname in ('public','storage')
order by n.nspname,p.proname,identity_arguments;

\echo '=== Storage bucket policies ==='
select polname, polcmd, polroles,
       pg_get_expr(polqual,polrelid) as using_expression,
       pg_get_expr(polwithcheck,polrelid) as check_expression
from pg_policy
where polrelid='storage.objects'::regclass
order by polname;

\echo '=== Membership and role constraints ==='
select conrelid::regclass as table_name, conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where connamespace='public'::regnamespace
  and conrelid::regclass::text in ('store_memberships','stores')
order by conrelid::regclass::text,conname;


\echo '=== Effective table privileges and RLS gaps ==='
select n.nspname as schema_name, c.relname as relation_name,
       c.relkind as relation_kind,
       c.relrowsecurity as rls_enabled, c.relforcerowsecurity as force_rls,
       has_table_privilege('anon', c.oid, 'SELECT') as anon_select,
       has_table_privilege('anon', c.oid, 'INSERT') as anon_insert,
       has_table_privilege('anon', c.oid, 'UPDATE') as anon_update,
       has_table_privilege('anon', c.oid, 'DELETE') as anon_delete,
       has_table_privilege('authenticated', c.oid, 'SELECT') as auth_select,
       has_table_privilege('authenticated', c.oid, 'INSERT') as auth_insert,
       has_table_privilege('authenticated', c.oid, 'UPDATE') as auth_update,
       has_table_privilege('authenticated', c.oid, 'DELETE') as auth_delete
from pg_class c
join pg_namespace n on n.oid=c.relnamespace
where n.nspname in ('public','storage')
  and c.relkind in ('r','p','v','m','f')
order by n.nspname,c.relname;

\echo '=== Sequence privileges ==='
select n.nspname as schema_name, c.relname as sequence_name,
       has_sequence_privilege('anon',c.oid,'USAGE') as anon_usage,
       has_sequence_privilege('anon',c.oid,'SELECT') as anon_select,
       has_sequence_privilege('authenticated',c.oid,'USAGE') as auth_usage,
       has_sequence_privilege('authenticated',c.oid,'SELECT') as auth_select,
       has_sequence_privilege('authenticated',c.oid,'UPDATE') as auth_update
from pg_class c
join pg_namespace n on n.oid=c.relnamespace
where c.relkind='S' and n.nspname in ('public','storage')
order by n.nspname,c.relname;

\echo '=== Storage buckets and visibility ==='
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
order by name;

\echo '=== View security options ==='
select n.nspname as schema_name, c.relname as view_name,
       c.relkind, c.reloptions,
       pg_get_viewdef(c.oid,true) as definition
from pg_class c
join pg_namespace n on n.oid=c.relnamespace
where n.nspname in ('public','storage') and c.relkind in ('v','m')
order by n.nspname,c.relname;

\echo '=== Default privileges affecting future objects ==='
select coalesce(n.nspname,'<all schemas>') as schema_name,
       pg_get_userbyid(d.defaclrole) as grantor,
       d.defaclobjtype,
       d.defaclacl
from pg_default_acl d
left join pg_namespace n on n.oid=d.defaclnamespace
where n.nspname in ('public','storage') or d.defaclnamespace=0
order by schema_name,grantor,d.defaclobjtype;
