-- The client computes a historical day close from the cash ledger, not the
-- current running balance. Enforce the same rule for new cloud closes.
-- AFTER INSERT runs after the existing store-sync serialization trigger;
-- an exact retry uses ON CONFLICT DO NOTHING and does not revalidate history.
create or replace function public.stage3_verify_day_close_cash()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_expected numeric;
  v_ledger numeric;
  v_balance bigint;
  v_has_account boolean;
  v_count bigint;
begin
  if new.actual_cash < 0 or new.actual_cash > 9007199254740991
     or abs(new.expected_cash::numeric) > 9007199254740991
     or abs(new.difference::numeric) > 9007199254740991
     or new.difference::numeric <> new.actual_cash::numeric - new.expected_cash::numeric then
    raise exception 'invalid_day_close_payload' using errcode = '22023';
  end if;
  if exists (select 1 from public.cash_movements m where m.store_id=new.store_id
    and (m.amount < 0 or m.amount > 9007199254740991 or m.direction not in ('in','out'))) then
    raise exception 'day_close_invalid_cash_movement';
  end if;
  select count(*),
    coalesce(sum(case when m.direction='in' then m.amount::numeric else -m.amount::numeric end),0),
    coalesce(sum(case when m.direction='in' then m.amount::numeric else -m.amount::numeric end)
      filter (where m.date_key <= new.date_key),0)
  into v_count,v_ledger,v_expected
  from public.cash_movements m where m.store_id=new.store_id;
  select c.balance into v_balance from public.cash_accounts c where c.store_id=new.store_id;
  v_has_account := found;
  if abs(v_ledger)>9007199254740991 or abs(v_expected)>9007199254740991
     or (v_has_account and v_balance::numeric<>v_ledger)
     or (not v_has_account and v_count>0) then
    raise exception 'day_close_cash_ledger_mismatch';
  end if;
  if v_expected <> new.expected_cash then
    raise exception 'day_close_expected_cash_mismatch';
  end if;
  return new;
end;
$$;
revoke all on function public.stage3_verify_day_close_cash() from public, anon, authenticated;
create trigger zz_stage3_verify_day_close_cash after insert on public.day_closes
for each row execute function public.stage3_verify_day_close_cash();

-- The cash movement is part of the same transaction as the account update.
-- Reuse the closed-day guard for cash-only operations as well.
-- Preserve the existing same-date rule; retroactive earlier-date policy is a
-- separate business rule and is not silently changed by this migration.
create trigger zz_stage3_closed_inventory_day after insert on public.cash_movements
for each row execute function public.stage3_guard_closed_inventory_day();
