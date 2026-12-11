-- Stage 7 candidate: retain entitlement policy and existing signatures.
begin;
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

  -- Recover an absent row from the Auth creation date, not the current date.
  insert into public.account_access(user_id, status, trial_started_at, trial_days)
  select u.id, 'active', u.created_at, 30 from auth.users u
  where u.id=v_user_id and u.created_at is not null
  on conflict (user_id) do nothing;
  if not exists (select 1 from public.account_access aa where aa.user_id=v_user_id) then
    raise exception 'account_access_unavailable' using errcode='42501';
  end if;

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
    coalesce((
      aa.status = 'active'
      and (
        aa.subscription_until > now()
        or aa.trial_started_at + make_interval(days => aa.trial_days) > now()
      )
    ),false) as is_allowed
  from public.account_access aa
  where aa.user_id = v_user_id;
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
  v_account_status text;
begin
  if v_user_id is null then
    raise exception 'يجب تسجيل الدخول أولاً.' using errcode = '42501';
  end if;

  v_code_text := regexp_replace(upper(coalesce(trim(p_code), '')), '[^A-Z0-9]', '', 'g');
  if length(v_code_text) < 16 or length(v_code_text) > 64 then
    raise exception 'كود التفعيل غير صالح.' using errcode = '22023';
  end if;

  -- Recover an absent row from the Auth creation date, not the current date.
  insert into public.account_access(user_id, status, trial_started_at, trial_days)
  select u.id, 'active', u.created_at, 30 from auth.users u
  where u.id=v_user_id and u.created_at is not null
  on conflict (user_id) do nothing;

  -- Serialize account eligibility with admin block/unblock and concurrent renewals.
  select aa.status into v_account_status from public.account_access aa where aa.user_id=v_user_id for update;
  if not found then raise exception 'account_access_unavailable' using errcode='42501'; end if;
  if v_account_status = 'blocked' then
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

commit;
