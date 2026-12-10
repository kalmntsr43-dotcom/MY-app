begin;

create or replace function public.apply_day_close_sync_event(
  p_store_id uuid,
  p_local_day_close_id uuid,
  p_date_key date,
  p_expected_cash bigint,
  p_actual_cash bigint,
  p_difference bigint,
  p_note text,
  p_event_key text
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_existing public.day_closes%rowtype;
begin
  if auth.uid() is null or not public.is_store_member(p_store_id) then
    raise exception 'store_membership_required' using errcode = '42501';
  end if;
  if p_actual_cash < 0
     or p_difference <> p_actual_cash - p_expected_cash
     or p_event_key is null or length(trim(p_event_key)) = 0 then
    raise exception 'invalid_day_close_payload' using errcode = '22023';
  end if;

  insert into public.day_closes (
    id, store_id, date_key, expected_cash, actual_cash, difference,
    note, idempotency_key, closed_by
  ) values (
    p_local_day_close_id, p_store_id, p_date_key, p_expected_cash, p_actual_cash,
    p_difference, p_note, p_event_key, auth.uid()
  )
  on conflict do nothing;

  select * into v_existing
  from public.day_closes
  where store_id = p_store_id
    and (date_key = p_date_key or idempotency_key = p_event_key)
  limit 1;

  if not found then
    raise exception 'day_close_write_not_confirmed' using errcode = '40001';
  end if;

  if v_existing.id <> p_local_day_close_id
     or v_existing.date_key <> p_date_key
     or v_existing.expected_cash <> p_expected_cash
     or v_existing.actual_cash <> p_actual_cash
     or v_existing.difference <> p_difference
     or coalesce(v_existing.note, '') <> coalesce(p_note, '')
     or v_existing.idempotency_key <> p_event_key then
    raise exception 'day_close_conflict_existing_record' using errcode = '23505';
  end if;

  return jsonb_build_object(
    'ok', true,
    'entityType', 'dayClose',
    'remoteId', v_existing.id
  );
end;
$$;

grant insert on table public.day_closes to authenticated;
create policy day_closes_member_insert on public.day_closes
  for insert to authenticated
  with check (public.is_store_member(store_id));

revoke all on function public.apply_day_close_sync_event(uuid, uuid, date, bigint, bigint, bigint, text, text) from public, anon;
grant execute on function public.apply_day_close_sync_event(uuid, uuid, date, bigint, bigint, bigint, text, text) to authenticated;

commit;
