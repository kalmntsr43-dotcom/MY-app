-- Add supporting indexes for restaurant composite foreign keys.
begin;
create index if not exists restaurant_order_lines_menu_portion_fk_idx
  on public.restaurant_order_lines(store_id, menu_item_id, portion_id);
create index if not exists restaurant_order_line_addons_addon_fk_idx
  on public.restaurant_order_line_addons(store_id, menu_item_id, addon_id);
commit;