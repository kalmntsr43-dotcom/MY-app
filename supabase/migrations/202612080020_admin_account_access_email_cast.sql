-- Fix the account admin listing return type for auth.users.email (varchar).
-- Append-only correction; safe to validate on a fresh isolated Supabase database.
begin;

create or replace function public.admin_list_account_access()
returns table (
  user_id uuid,
  email text,
  status text,
  trial_started_at timestamptz,
  trial_days integer,
  subscription_until timestamptz,
  remaining_days integer,
  access_mode text
)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_admin_id uuid := auth.uid();
begin
  if v_admin_id is null or not exists (
    select 1 from public.app_admins a where a.user_id = v_admin_id
  ) then
    raise exception 'هذه العملية متاحة لمسؤول النظام فقط.' using errcode = '42501';
  end if;

  return query
  select
    u.id,
    coalesce(u.email, '')::text,
    aa.status,
    aa.trial_started_at,
    aa.trial_days,
    aa.subscription_until,
    case
      when aa.subscription_until > now()
        then greatest(0, ceil(extract(epoch from (aa.subscription_until - now())) / 86400.0)::integer)
      else greatest(0, ceil(extract(epoch from ((aa.trial_started_at + make_interval(days => aa.trial_days)) - now())) / 86400.0)::integer)
    end,
    case
      when aa.status = 'blocked' then 'blocked'
      when aa.subscription_until > now() then 'subscription'
      when aa.trial_started_at + make_interval(days => aa.trial_days) > now() then 'trial'
      else 'expired'
    end
  from public.account_access aa
  join auth.users u on u.id = aa.user_id
  order by aa.created_at desc;
end;
$$;

alter function public.admin_list_account_access() owner to postgres;
revoke all on function public.admin_list_account_access() from public, anon;
grant execute on function public.admin_list_account_access() to authenticated;

commit;
