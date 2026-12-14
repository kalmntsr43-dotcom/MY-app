-- PHARM06: preserve verified lot provenance and route credit refunds to the
-- existing atomic credit-return RPC. No historical data rewrite.
begin;
do $migration$
declare v_def text; v_old text; v_new text;
begin
  v_def:=pg_get_functiondef('private.pharmacy_commit(uuid,uuid,jsonb)'::regprocedure);
  v_old:=$old$      if action='sale' then
        if price<>prod.retail_price$old$;
  v_new:=$new$      if action='sale' then
        if scanned_serial is not null and serial_lot is null then
          raise exception 'pharmacy_scan_mismatch';
        end if;
        if price<>prod.retail_price$new$;
  if strpos(v_def,v_old)=0 then raise exception 'pharm06_serial_baseline_mismatch'; end if;
  v_def:=replace(v_def,v_old,v_new);
  v_old:=$old$      doc:=public.post_sale_return(s,(select sale_id from public.sale_lines where id=line and store_id=s),today,payment,
        jsonb_build_array(jsonb_build_object('sale_line_id',line,'quantity',qty)),key,note);$old$;
  v_new:=$new$      if payment='credit' then
        doc:=public.post_sale_credit_return(s,(select sale_id from public.sale_lines where id=line and store_id=s),today,payment,
          jsonb_build_array(jsonb_build_object('sale_line_id',line,'quantity',qty)),key,note);
      elsif payment='cash' then
        doc:=public.post_sale_return(s,(select sale_id from public.sale_lines where id=line and store_id=s),today,payment,
          jsonb_build_array(jsonb_build_object('sale_line_id',line,'quantity',qty)),key,note);
      else
        raise exception 'invalid_sale_return_details';
      end if;$new$;
  if strpos(v_def,v_old)=0 then raise exception 'pharm06_credit_return_baseline_mismatch'; end if;
  execute replace(v_def,v_old,v_new);
end;
$migration$;
commit;
notify pgrst,'reload schema';
