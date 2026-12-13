-- E18: preserve the original order/settlement functions and compare committed price snapshots atomically.
create or replace function public.create_restaurant_order_checked(
  p_store_id uuid,p_idempotency_key text,p_customer_label text,p_table_label text,p_note text,p_lines jsonb,p_expected_lines jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_result jsonb; v_actual jsonb; v_expected jsonb; v_conflict boolean;
begin
  if auth.uid() is null or not coalesce(public.is_store_member(p_store_id),false)
    or not coalesce(public.current_store_role(p_store_id) in ('owner','manager','cashier'),false)
    or not exists(select 1 from public.stores where id=p_store_id and activity='restaurant')
  then raise exception 'restaurant_access_denied'; end if;
  if p_expected_lines is null or jsonb_typeof(p_expected_lines) <> 'array' then raise exception 'restaurant_expected_prices_required'; end if;
  v_result := public.create_restaurant_order(p_store_id,p_idempotency_key,p_customer_label,p_table_label,p_note,p_lines);
  select coalesce(jsonb_agg(x order by x::text),'[]'::jsonb) into v_expected from jsonb_array_elements(p_expected_lines) x;
  select coalesce(jsonb_agg(x order by x::text),'[]'::jsonb) into v_actual from (
    select jsonb_build_object('menuItemId',l.menu_item_id,'portionId',l.portion_id,'quantity',l.quantity,'unitPriceYer',l.unit_price_yer,'addons',
      (select coalesce(jsonb_agg(jsonb_build_object('addonId',a.addon_id,'unitPriceYer',a.unit_price_yer) order by a.addon_id::text),'[]'::jsonb)
       from public.restaurant_order_line_addons a where a.store_id=p_store_id and a.order_line_id=l.id)) x
    from public.restaurant_order_lines l where l.store_id=p_store_id and l.order_id=(v_result->>'orderId')::uuid
  ) snapshots;
  v_conflict := v_actual is distinct from v_expected;
  if v_conflict and not coalesce((v_result->>'replayed')::boolean,false) then
    raise exception 'restaurant_order_price_conflict_uncommitted';
  end if;
  return v_result || jsonb_build_object('priceConflict',v_conflict);
end;
$$;
revoke all on function public.create_restaurant_order_checked(uuid,text,text,text,text,jsonb,jsonb) from public,anon;
grant execute on function public.create_restaurant_order_checked(uuid,text,text,text,text,jsonb,jsonb) to authenticated;
