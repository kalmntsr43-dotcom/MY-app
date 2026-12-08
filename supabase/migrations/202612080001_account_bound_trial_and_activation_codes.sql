-- Account-bound 30-day trial and subscription activation codes.
-- Git-only migration: review and apply manually to an isolated development database.
-- This migration does not modify the legacy app_access table or local shop data.

begin;

create table if not exists public.account_access (
  user_id uuid primary key references auth.users(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'blocked')),
  trial_started_at timestamptz not null default now(),
  trial_days integer not null default 30 check (trial_days between 0 and 365),
  subscription_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.app_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.activation_codes (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique,
  duration_days integer not null check (duration_days between 1 and 3650),
  max_redemptions integer not null default 1 check (max_redemptions between 1 and 1000),
  redeemed_count integer not null default 0 check (redeemed_count >= 0 and redeemed_count <= max_redemptions),
  expires_at timestamptz,
  is_active boolean not null default true,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.activation_code_redemptions (
  id uuid primary key default gen_random_uuid(),
  activation_code_id uuid not null references public.activation_codes(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete cascade,
  redeemed_at timestamptz not null default now(),
  unique (activation_code_id, user_id)
);

alter table public.account_access enable row level security;
alter table public.app_admins enable row level security;
alter table public.activation_codes enable row level security;
alter table public.activation_code_redemptions enable row level security;

drop policy if exists account_access_read_own on public.account_access;
create policy account_access_read_own on public.account_access
  for select to authenticated using (user_id = auth.uid());

drop policy if exists activation_redemptions_read_own on public.activation_code_redemptions;
create policy activation_redemptions_read_own on public.activation_code_redemptions
  for select to authenticated using (user_id = auth.uid());

revoke all on public.account_access, public.app_admins, public.activation_codes,
  public.activation_code_redemptions from anon, authenticated;
grant select on public.account_access, public.activation_code_redemptions to authenticated;

create or replace function public.initialize_account_trial()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
begin
  insert into public.account_access(user_id, status, trial_started_at, trial_days)
  values (new.id, 'active', coalesce(new.created_at, now()), 30)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

alter function public.initialize_account_trial() owner to postgres;
revoke all on function public.initialize_account_trial() from public, anon, authenticated;

drop trigger if exists on_auth_user_created_account_trial on auth.users;
create trigger on_auth_user_created_account_trial
after insert on auth.users
for each row execute function public.initialize_account_trial();

-- Existing accounts receive one 30-day launch trial from migration time.
insert into public.account_access(user_id, status, trial_started_at, trial_days)
select id, 'active', now(), 30
from auth.users
on conflict (user_id) do nothing;

create or replace function public.get_my_account_access()
returns table (
  status text,
  trial_started_at timestamptz,
  trial_days integer,
  subscription_until timestamptz,
  remaining_days integer,
  access_mode text,
  is_allowed boolean
)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'يجب تسجيل الدخول أولاً.' using errcode = '42501';
  end if;

  insert into public.account_access(user_id, status, trial_started_at, trial_days)
  values (v_user_id, 'active', now(), 30)
  on conflict (user_id) do nothing;

  return query
  select
    aa.status,
    aa.trial_started_at,
    aa.trial_days,
    aa.subscription_until,
    case
      when aa.subscription_until > now()
        then greatest(0, ceil(extract(epoch from (aa.subscription_until - now())) / 86400.0)::integer)
      else greatest(0, ceil(extract(epoch from ((aa.trial_started_at + make_interval(days => aa.trial_days)) - now())) / 86400.0)::integer)
    end as remaining_days,
    case
      when aa.status = 'blocked' then 'blocked'
      when aa.subscription_until > now() then 'subscription'
      when aa.trial_started_at + make_interval(days => aa.trial_days) > now() then 'trial'
      else 'expired'
    end as access_mode,
    (
      aa.status = 'active'
      and (
        aa.subscription_until > now()
        or aa.trial_started_at + make_interval(days => aa.trial_days) > now()
      )
    ) as is_allowed
  from public.account_access aa
  where aa.user_id = v_user_id;
end;
$$;

create or replace function public.create_activation_code(
  p_duration_days integer,
  p_max_redemptions integer default 1,
  p_expires_at timestamptz default null
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_user_id uuid := auth.uid();
  v_code text;
begin
  if v_user_id is null or not exists (select 1 from public.app_admins a where a.user_id = v_user_id) then
    raise exception 'هذه العملية متاحة لمسؤول النظام فقط.' using errcode = '42501';
  end if;
  if p_duration_days is null or p_duration_days not between 1 and 3650 then
    raise exception 'مدة التفعيل يجب أن تكون بين يوم واحد و3650 يوماً.' using errcode = '22023';
  end if;
  if p_max_redemptions is null or p_max_redemptions not between 1 and 1000 then
    raise exception 'عدد مرات الاستخدام غير صالح.' using errcode = '22023';
  end if;
  if p_expires_at is not null and p_expires_at <= now() then
    raise exception 'تاريخ انتهاء الكود يجب أن يكون في المستقبل.' using errcode = '22023';
  end if;

  v_code := upper(encode(gen_random_bytes(12), 'hex'));
  insert into public.activation_codes(code_hash, duration_days, max_redemptions, expires_at, created_by)
  values (crypt(v_code, gen_salt('bf')), p_duration_days, p_max_redemptions, p_expires_at, v_user_id);
  return v_code;
end;
$$;

create or replace function public.redeem_activation_code(p_code text)
returns timestamptz
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_user_id uuid := auth.uid();
  v_code_text text;
  v_code public.activation_codes%rowtype;
  v_subscription_until timestamptz;
begin
  if v_user_id is null then
    raise exception 'يجب تسجيل الدخول أولاً.' using errcode = '42501';
  end if;

  v_code_text := regexp_replace(upper(coalesce(trim(p_code), '')), '[^A-Z0-9]', '', 'g');
  if length(v_code_text) < 16 or length(v_code_text) > 64 then
    raise exception 'كود التفعيل غير صالح.' using errcode = '22023';
  end if;

  insert into public.account_access(user_id, status, trial_started_at, trial_days)
  values (v_user_id, 'active', now(), 30)
  on conflict (user_id) do nothing;

  if exists (select 1 from public.account_access aa where aa.user_id = v_user_id and aa.status = 'blocked') then
    raise exception 'الحساب موقوف. تواصل مع إدارة التطبيق.' using errcode = '42501';
  end if;

  select * into v_code
  from public.activation_codes ac
  where ac.code_hash = crypt(v_code_text, ac.code_hash)
    and ac.is_active = true
    and ac.redeemed_count < ac.max_redemptions
    and (ac.expires_at is null or ac.expires_at > now())
  for update;

  if not found then
    raise exception 'كود التفعيل غير صحيح أو منتهي أو استُنفدت مرات استخدامه.' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.activation_code_redemptions r
    where r.activation_code_id = v_code.id and r.user_id = v_user_id
  ) then
    raise exception 'سبق استخدام هذا الكود على هذا الحساب.' using errcode = '23505';
  end if;

  insert into public.activation_code_redemptions(activation_code_id, user_id)
  values (v_code.id, v_user_id);

  update public.activation_codes
  set redeemed_count = redeemed_count + 1
  where id = v_code.id;

  update public.account_access aa
  set subscription_until = greatest(
        now(),
        coalesce(aa.subscription_until, now()),
        aa.trial_started_at + make_interval(days => aa.trial_days)
      ) + make_interval(days => v_code.duration_days),
      updated_at = now()
  where aa.user_id = v_user_id
  returning aa.subscription_until into v_subscription_until;

  return v_subscription_until;
end;
$$;

create or replace function public.is_current_user_app_admin()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, extensions
as $$
  select exists (
    select 1 from public.app_admins a where a.user_id = auth.uid()
  );
$$;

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
  if v_admin_id is null or not exists (select 1 from public.app_admins a where a.user_id = v_admin_id) then
    raise exception 'هذه العملية متاحة لمسؤول النظام فقط.' using errcode = '42501';
  end if;

  return query
  select
    u.id,
    coalesce(u.email, ''),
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

create or replace function public.set_account_access_status(
  p_user_id uuid,
  p_status text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_admin_id uuid := auth.uid();
begin
  if v_admin_id is null or not exists (select 1 from public.app_admins a where a.user_id = v_admin_id) then
    raise exception 'هذه العملية متاحة لمسؤول النظام فقط.' using errcode = '42501';
  end if;
  if p_user_id = v_admin_id and p_status = 'blocked' then
    raise exception 'لا يمكن لمسؤول النظام إيقاف حسابه بنفسه.' using errcode = '42501';
  end if;
  if p_status not in ('active', 'blocked') then
    raise exception 'حالة الحساب غير صالحة.' using errcode = '22023';
  end if;
  update public.account_access
  set status = p_status, updated_at = now()
  where user_id = p_user_id;
  if not found then
    raise exception 'الحساب غير موجود.' using errcode = 'P0002';
  end if;
end;
$$;

alter function public.get_my_account_access() owner to postgres;
alter function public.is_current_user_app_admin() owner to postgres;
alter function public.admin_list_account_access() owner to postgres;
alter function public.create_activation_code(integer, integer, timestamptz) owner to postgres;
alter function public.redeem_activation_code(text) owner to postgres;
alter function public.set_account_access_status(uuid, text) owner to postgres;

revoke all on function public.get_my_account_access() from public, anon;
revoke all on function public.is_current_user_app_admin() from public, anon;
revoke all on function public.admin_list_account_access() from public, anon;
revoke all on function public.create_activation_code(integer, integer, timestamptz) from public, anon;
revoke all on function public.redeem_activation_code(text) from public, anon;
revoke all on function public.set_account_access_status(uuid, text) from public, anon;
grant execute on function public.get_my_account_access() to authenticated;
grant execute on function public.is_current_user_app_admin() to authenticated;
grant execute on function public.admin_list_account_access() to authenticated;
grant execute on function public.create_activation_code(integer, integer, timestamptz) to authenticated;
grant execute on function public.redeem_activation_code(text) to authenticated;
grant execute on function public.set_account_access_status(uuid, text) to authenticated;

commit;

notify pgrst, 'reload schema';
