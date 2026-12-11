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


-- Existing admin identity, not a store role; blocked admins cannot use RPCs.
create or replace function public.is_current_user_app_admin()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, extensions
as $$
  select exists (
    select 1 from public.app_admins a join public.account_access aa on aa.user_id=a.user_id where a.user_id = auth.uid() and aa.status='active'
  );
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
  if v_user_id is null or not public.is_current_user_app_admin() then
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
  if v_admin_id is null or not public.is_current_user_app_admin() then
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
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('stage7:admin_account_status',0));
  if v_admin_id is null or not public.is_current_user_app_admin() then
    raise exception 'هذه العملية متاحة لمسؤول النظام فقط.' using errcode = '42501';
  end if;
  if p_user_id = v_admin_id and p_status = 'blocked' then
    raise exception 'لا يمكن لمسؤول النظام إيقاف حسابه بنفسه.' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('active', 'blocked') then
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

-- System-level events are deliberately separate from store financial audit.
create table private.subscription_admin_events (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid,
  target_user_id uuid,
  activation_code_id uuid,
  action text not null check(action in ('code_created','code_disabled','code_redeemed','account_status_changed')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table private.subscription_admin_events enable row level security;
revoke all on private.subscription_admin_events from public,anon,authenticated;
create index subscription_admin_events_created_idx on private.subscription_admin_events(created_at desc,id);

create or replace function private.capture_subscription_admin_event()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  if tg_table_name='activation_codes' then
    if tg_op='INSERT' then
      insert into private.subscription_admin_events(actor_user_id,activation_code_id,action,details)
        values(auth.uid(),new.id,'code_created',pg_catalog.jsonb_build_object('duration_days',new.duration_days,'max_redemptions',new.max_redemptions,'expires_at',new.expires_at));
    elsif old.is_active and not new.is_active then
      insert into private.subscription_admin_events(actor_user_id,activation_code_id,action)
        values(auth.uid(),new.id,'code_disabled');
    end if;
  elsif tg_table_name='activation_code_redemptions' then
    insert into private.subscription_admin_events(actor_user_id,target_user_id,activation_code_id,action)
      values(auth.uid(),new.user_id,new.activation_code_id,'code_redeemed');
  elsif tg_table_name='account_access' and old.status is distinct from new.status then
    insert into private.subscription_admin_events(actor_user_id,target_user_id,action,details)
      values(auth.uid(),new.user_id,'account_status_changed',pg_catalog.jsonb_build_object('previous_status',old.status,'status',new.status));
  end if;
  return new;
end;
$$;
revoke all on function private.capture_subscription_admin_event() from public,anon,authenticated;
create trigger stage7_activation_code_audit after insert or update of is_active on public.activation_codes
for each row execute function private.capture_subscription_admin_event();
create trigger stage7_redemption_audit after insert on public.activation_code_redemptions
for each row execute function private.capture_subscription_admin_event();
create trigger stage7_account_status_audit after update of status on public.account_access
for each row execute function private.capture_subscription_admin_event();

create or replace function private.admin_list_activation_codes_impl(p_limit integer,p_offset integer)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
begin
  if not public.is_current_user_app_admin() then raise exception 'subscription_admin_required' using errcode='42501'; end if;
  if p_limit is null or p_limit not between 1 and 100 or p_offset is null or p_offset<0 then
    raise exception 'invalid_page' using errcode='22023';
  end if;
  return (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(q) order by q.created_at desc,q.id),'[]'::jsonb)
    from (select id,duration_days,max_redemptions,redeemed_count,expires_at,is_active,created_at,created_by
          from public.activation_codes order by created_at desc,id limit p_limit offset p_offset) q);
end;
$$;
create or replace function private.admin_disable_activation_code_impl(p_code_id uuid)
returns boolean language plpgsql security definer set search_path=''
as $$
declare v_active boolean;
begin
  if not public.is_current_user_app_admin() then raise exception 'subscription_admin_required' using errcode='42501'; end if;
  select is_active into v_active from public.activation_codes where id=p_code_id for update;
  if not found then raise exception 'activation_code_not_found' using errcode='P0002'; end if;
  if v_active then update public.activation_codes set is_active=false where id=p_code_id; end if;
  return true;
end;
$$;
create or replace function private.admin_list_subscription_events_impl(p_limit integer)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
begin
  if not public.is_current_user_app_admin() then raise exception 'subscription_admin_required' using errcode='42501'; end if;
  if p_limit is null or p_limit not between 1 and 100 then raise exception 'invalid_page' using errcode='22023'; end if;
  return (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(q) order by q.created_at desc,q.id),'[]'::jsonb)
          from (select id,actor_user_id,target_user_id,activation_code_id,action,details,created_at
                from private.subscription_admin_events order by created_at desc,id limit p_limit) q);
end;
$$;
create or replace function public.admin_list_activation_codes(p_limit integer default 50,p_offset integer default 0)
returns jsonb language sql stable security invoker set search_path=''
as $$ select private.admin_list_activation_codes_impl(p_limit,p_offset); $$;
create or replace function public.admin_disable_activation_code(p_code_id uuid)
returns boolean language sql security invoker set search_path=''
as $$ select private.admin_disable_activation_code_impl(p_code_id); $$;
create or replace function public.admin_list_subscription_events(p_limit integer default 50)
returns jsonb language sql stable security invoker set search_path=''
as $$ select private.admin_list_subscription_events_impl(p_limit); $$;
revoke all on function private.admin_list_activation_codes_impl(integer,integer),private.admin_disable_activation_code_impl(uuid),private.admin_list_subscription_events_impl(integer) from public,anon,authenticated;
revoke all on function public.admin_list_activation_codes(integer,integer),public.admin_disable_activation_code(uuid),public.admin_list_subscription_events(integer) from public,anon,authenticated;
grant execute on function private.admin_list_activation_codes_impl(integer,integer),private.admin_disable_activation_code_impl(uuid),private.admin_list_subscription_events_impl(integer) to authenticated;
grant execute on function public.admin_list_activation_codes(integer,integer),public.admin_disable_activation_code(uuid),public.admin_list_subscription_events(integer) to authenticated;

commit;
