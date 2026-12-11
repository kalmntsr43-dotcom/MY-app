-- A dated close certifies the ledger prefix through that date.
-- Keep existing serialization trigger order and completed RPC replay path.
create or replace function public.stage3_guard_closed_inventory_day()
returns trigger language plpgsql security invoker set search_path=pg_catalog,public as $guard$
begin
  if exists (select 1 from public.day_closes d where d.store_id=new.store_id and d.date_key>=new.date_key) then
    raise exception 'inventory_day_closed' using errcode='P0001';
  end if;
  return new;
end;
$guard$;
revoke all on function public.stage3_guard_closed_inventory_day() from public,anon,authenticated;
