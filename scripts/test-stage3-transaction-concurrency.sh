#!/usr/bin/env bash
set -euo pipefail

# Run exclusively in disposable local CI database, never the hosted project.
DB_URL="${SUPABASE_DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
# Fail closed before creating test identities or touching any business table.
# Accept only the disposable Supabase CLI endpoint, with no URI overrides.
case "$DB_URL" in
  postgresql://postgres:postgres@127.0.0.1:54322/postgres|postgresql://postgres:postgres@localhost:54322/postgres|postgresql://postgres:postgres@\[::1\]:54322/postgres) ;;
  *) echo 'FAIL: Stage 3 concurrency tests require the disposable local Supabase database.' >&2; exit 1 ;;
esac
# libpq environment host/service overrides must not redirect the local URL.
unset PGHOSTADDR PGSERVICE PGSERVICEFILE
uuid() { cat /proc/sys/kernel/random/uuid; }
USER_ID="$(uuid)"
SALE_FIRST="$(uuid)"
CLOSE_FIRST="$(uuid)"
PURCHASE_STORE="$(uuid)"
PRODUCT_A="$(uuid)"
PRODUCT_B="$(uuid)"
PRODUCT_C="$(uuid)"
PRODUCT_D="$(uuid)"
LINE_A="$(uuid)"
LINE_B="$(uuid)"
LINE_C="$(uuid)"
LINE_D="$(uuid)"
CLOSE_A="$(uuid)"
CLOSE_B="$(uuid)"
OUT="$(mktemp)"
ERR="$(mktemp)"
trap 'rm -f "$OUT" "$ERR"' EXIT

psql -X "$DB_URL" -v ON_ERROR_STOP=1 -q <<SQL
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('$USER_ID','authenticated','authenticated','stage3-race-'||replace('$USER_ID','-','')||'@example.test','',now(),'{}','{}',now(),now());
insert into public.stores(id,owner_user_id,name,activity)
values ('$SALE_FIRST','$USER_ID','Sale first','mixed'),('$CLOSE_FIRST','$USER_ID','Close first','mixed'),('$PURCHASE_STORE','$USER_ID','Cash purchase race','mixed');
insert into public.products(id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price)
values ('$PRODUCT_A','$SALE_FIRST','A','piece',2,200,100,100),
('$PRODUCT_B','$CLOSE_FIRST','B','piece',2,200,100,100),
('$PRODUCT_C','$PURCHASE_STORE','C','piece',0,0,0,100),
('$PRODUCT_D','$PURCHASE_STORE','D','piece',0,0,0,100);
SQL

auth_sql() {
  printf "BEGIN;\nSET LOCAL ROLE authenticated;\nSET LOCAL request.jwt.claim.sub = '%s';\nSET LOCAL request.jwt.claim.role = 'authenticated';\nSET LOCAL statement_timeout = '10s';\n" "$USER_ID"
}
run_sql() {
  { auth_sql; printf '%s\nCOMMIT;\n' "$1"; } | psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt
}
hold_sql() {
  { auth_sql; printf "%s\nSELECT 'STAGE3_LOCKED';\nSELECT pg_sleep(1);\nCOMMIT;\n" "$1"; } |
    stdbuf -oL psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt >"$OUT"
}
wait_marker() {
  for _ in $(seq 1 200); do
    if grep -q STAGE3_LOCKED "$OUT"; then return 0; fi
    sleep 0.02
  done
  cat "$OUT"
  echo "FAIL: stage 3 transaction marker missing"
  return 1
}
sale_sql() {
  printf "select public.post_sale('%s',date '2026-12-08',100,0,100,100,0,'%s',jsonb_build_array(jsonb_build_object('line_id','%s','product_id','%s','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_price',100,'line_total',100)),null);" "$1" "$4" "$3" "$2"
}
close_sql() {
  printf "select public.apply_day_close_sync_event('%s','%s',date '2026-12-08',%s,%s,0,null,'%s');" "$1" "$2" "$3" "$3" "$4"
}
purchase_sql() {
  printf "select public.post_purchase('%s',date '2026-12-08',80,80,0,'%s',jsonb_build_array(jsonb_build_object('line_id','%s','product_id','%s','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_cost',80,'line_total',80)),null);" "$1" "$4" "$3" "$2"
}

# Sale locks the store revision; the close must observe the committed sale.
hold_sql "$(sale_sql "$SALE_FIRST" "$PRODUCT_A" "$LINE_A" 'stage3-sale-first')" &
pid=$!
wait_marker
run_sql "$(close_sql "$SALE_FIRST" "$CLOSE_A" 100 'stage3-close-after-sale')" >/dev/null
wait "$pid"
# Close locks first; a concurrent new sale must roll back.
: >"$OUT"
hold_sql "$(close_sql "$CLOSE_FIRST" "$CLOSE_B" 0 'stage3-close-first')" &
pid=$!
wait_marker
if run_sql "$(sale_sql "$CLOSE_FIRST" "$PRODUCT_B" "$LINE_B" 'stage3-sale-after-close')" >"$ERR" 2>&1; then
  wait "$pid"
  echo "FAIL: new sale accepted after close"
  exit 1
fi
wait "$pid"
grep -q 'inventory_day_closed' "$ERR"

# Two independent invoices compete for the same 100 YER cash account.
run_sql "select public.open_cash_account('$PURCHASE_STORE',date '2026-12-08',100,'stage3-race-cash-opening');" >/dev/null
: >"$OUT"
hold_sql "$(purchase_sql "$PURCHASE_STORE" "$PRODUCT_C" "$LINE_C" 'stage3-race-purchase-first')" &
pid=$!
wait_marker
if run_sql "$(purchase_sql "$PURCHASE_STORE" "$PRODUCT_D" "$LINE_D" 'stage3-race-purchase-second')" >"$ERR" 2>&1; then
  wait "$pid"
  echo "FAIL: second purchase overdrew cash"
  exit 1
fi
wait "$pid"
grep -q 'insufficient_cash_balance_for_purchase' "$ERR"

counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
 select (select expected_cash from public.day_closes where store_id='$SALE_FIRST')||':'||
 (select count(*) from public.sales where store_id='$CLOSE_FIRST')||':'||
 (select quantity from public.products where id='$PRODUCT_B')||':'||
 (select balance from public.cash_accounts where store_id='$PURCHASE_STORE')||':'||
 (select count(*) from public.purchases where store_id='$PURCHASE_STORE')||':'||
 (select quantity from public.products where id='$PRODUCT_D')||':'||
 (select count(*) from public.operation_requests where store_id='$PURCHASE_STORE' and idempotency_key='stage3-race-purchase-second');
")"
if [[ "$counts" != "100:0:2:20:1:0:0" ]]; then
  echo "FAIL: close/cash race reconciliation: $counts"
  exit 1
fi
echo "PASS: sale-first and close-first schedules serialize; concurrent purchases cannot overdraw cash; rejected operations leave no invoice, stock or request effect."

# Two different suppliers compete for one cash balance. A failed payment must
# roll back the party, allocation, debt, cash movement and request atomically.
FIN_STORE="$(uuid)"
SUP_A="$(uuid)"
SUP_B="$(uuid)"
FIN_PRODUCT="$(uuid)"
FIN_LINE_A="$(uuid)"
FIN_LINE_B="$(uuid)"
ALLOC_A="$(uuid)"
ALLOC_B="$(uuid)"
psql -X "$DB_URL" -v ON_ERROR_STOP=1 -q <<SQL
insert into public.stores(id,owner_user_id,name,activity) values ('$FIN_STORE','$USER_ID','Stage 4 payment race','mixed');
insert into public.suppliers(id,store_id,name,balance) values ('$SUP_A','$FIN_STORE','A',0),('$SUP_B','$FIN_STORE','B',0);
insert into public.products(id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price) values ('$FIN_PRODUCT','$FIN_STORE','Stock','piece',0,0,80,100);
SQL
run_sql "select public.open_cash_account('$FIN_STORE',date '2026-12-08',100,'stage4-race-cash-opening');" >/dev/null
for pair in "$SUP_A:$FIN_LINE_A" "$SUP_B:$FIN_LINE_B"; do
  supplier="${pair%%:*}"
  line="${pair##*:}"
  run_sql "select public.post_purchase('$FIN_STORE',date '2026-12-08',80,0,80,'stage4-credit-$line',jsonb_build_array(jsonb_build_object('line_id','$line','product_id','$FIN_PRODUCT','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_cost',80,'line_total',80)),'$supplier');" >/dev/null
done
payment_sql() {
  printf "select public.post_payment('%s',date '2026-12-08','supplier','%s',80,'%s',jsonb_build_array(jsonb_build_object('allocation_id','%s','allocation_order',1,'debt_id',(select id from public.debts where store_id='%s' and supplier_id='%s'),'amount',80)),null,null);" "$FIN_STORE" "$1" "$3" "$2" "$FIN_STORE" "$1"
}
: >"$OUT"
hold_sql "$(payment_sql "$SUP_A" "$ALLOC_A" 'stage4-race-payment-first')" &
pid=$!
wait_marker
if run_sql "$(payment_sql "$SUP_B" "$ALLOC_B" 'stage4-race-payment-second')" >"$ERR" 2>&1; then
  wait "$pid"
  echo "FAIL: second supplier payment overdrew cash"
  exit 1
fi
wait "$pid"
grep -q 'payment_cash_balance_insufficient_or_unsafe' "$ERR"
counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
 select (select balance from public.cash_accounts where store_id='$FIN_STORE')||':'||
 (select count(*) from public.payments where store_id='$FIN_STORE')||':'||
 (select count(*) from public.payment_allocations where store_id='$FIN_STORE')||':'||
 (select balance from public.suppliers where id='$SUP_A')||':'||
 (select balance from public.suppliers where id='$SUP_B')||':'||
 (select remaining_amount from public.debts where store_id='$FIN_STORE' and supplier_id='$SUP_B')||':'||
 (select count(*) from public.cash_movements where store_id='$FIN_STORE' and movement_type='supplier_payment')||':'||
 (select count(*) from public.operation_requests where store_id='$FIN_STORE' and idempotency_key='stage4-race-payment-second');
")"
if [[ "$counts" != "20:1:1:0:80:80:1:0" ]]; then
  echo "FAIL: supplier cash race reconciliation: $counts"
  exit 1
fi
echo "PASS: Stage 4 concurrent supplier payments cannot overdraw cash; rejected payment leaves no party, debt, allocation, movement or request effect."


# DB01: an uncommitted close wins against a late opening debt, even though
# the debt RPC's precheck cannot see the closing transaction yet.
DEBT_STORE="$(uuid)"
DEBT_CUSTOMER="$(uuid)"
DEBT_ID="$(uuid)"
DEBT_CLOSE="$(uuid)"
psql -X "$DB_URL" -v ON_ERROR_STOP=1 -q <<SQL
insert into public.stores(id,owner_user_id,name,activity) values ('$DEBT_STORE','$USER_ID','DB01 debt close race','mixed');
insert into public.customers(id,store_id,name,balance) values ('$DEBT_CUSTOMER','$DEBT_STORE','Customer',0);
insert into public.sync_entity_mappings(store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by)
values('$DEBT_STORE','customer','$DEBT_CUSTOMER','$DEBT_CUSTOMER','db01-customer-map-$DEBT_CUSTOMER','$USER_ID');
SQL
: >"$OUT"
hold_sql "$(close_sql "$DEBT_STORE" "$DEBT_CLOSE" 0 'db01-debt-close-first')" &
pid=$!
wait_marker
debt_sql="select public.apply_opening_debt_sync_event('$DEBT_STORE','db01-late-debt-race','customer','$DEBT_CUSTOMER',jsonb_build_object('id','$DEBT_ID','storeId','$DEBT_STORE','partyType','customer','partyId','$DEBT_CUSTOMER','referenceId','$DEBT_STORE','originalAmount',70,'remainingAmount',70,'dateKey','2026-12-08','settled',false));"
if run_sql "$debt_sql" >"$ERR" 2>&1; then
  wait "$pid"
  echo 'FAIL: late debt won after day close' >&2
  exit 1
fi
wait "$pid"
grep -q 'inventory_day_closed' "$ERR"
counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "select (select balance from public.customers where id='$DEBT_CUSTOMER'),(select count(*) from public.debts where store_id='$DEBT_STORE'),(select count(*) from public.sync_entity_mappings where store_id='$DEBT_STORE' and entity_type='debt'),(select count(*) from public.sync_event_receipts where store_id='$DEBT_STORE' and event_key='db01-late-debt-race');")"
[[ "$counts" == '0|0|0|0' ]] || { echo "FAIL: late debt partial writes: $counts"; exit 1; }
echo 'PASS: DB01 concurrent close rejects late opening debt without balance, mapping or receipt changes.'


# DB01-006: different device event keys race to post the same supplier reference.
REF_STORE="$(uuid)"
REF_SUPPLIER="$(uuid)"
REF_PRODUCT="$(uuid)"
REF_PURCHASE_A="$(uuid)"
REF_PURCHASE_B="$(uuid)"
REF_DEBT_A="$(uuid)"
REF_DEBT_B="$(uuid)"
REF_LINE_A="$(uuid)"
REF_LINE_B="$(uuid)"
psql -X "$DB_URL" -v ON_ERROR_STOP=1 -q <<SQL
insert into public.stores(id,owner_user_id,name,activity) values ('$REF_STORE','$USER_ID','DB01 reference race','mixed');
insert into public.suppliers(id,store_id,name,balance) values ('$REF_SUPPLIER','$REF_STORE','Supplier',0);
insert into public.products(id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price) values ('$REF_PRODUCT','$REF_STORE','Item','piece',0,0,0,150);
SQL
reference_sql() {
  printf "select public.apply_purchase_reference_sync_event('%s','%s','%s',date '2026-12-08',100,0,100,'%s',jsonb_build_array(jsonb_build_object('line_id','%s','product_id','%s','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_cost',100,'line_total',100)),'%s','%s');" "$REF_STORE" "$1" "$2" "$4" "$3" "$REF_PRODUCT" "$REF_SUPPLIER" "$5"
}
: >"$OUT"
hold_sql "$(reference_sql "$REF_PURCHASE_A" "$REF_DEBT_A" "$REF_LINE_A" 'db01-ref-device-a' 'INV-٠٠١')" &
pid=$!
wait_marker
if run_sql "$(reference_sql "$REF_PURCHASE_B" "$REF_DEBT_B" "$REF_LINE_B" 'db01-ref-device-b' 'ＩＮＶ-001')" >"$ERR" 2>&1; then
  wait "$pid"
  echo 'FAIL: duplicate supplier invoice accepted by concurrent device' >&2
  exit 1
fi
wait "$pid"
grep -q 'supplier_invoice_reference_conflict' "$ERR"
reference_state_sql="select (select count(*) from public.purchases where store_id='$REF_STORE'),(select quantity from public.products where id='$REF_PRODUCT'),(select balance from public.suppliers where id='$REF_SUPPLIER'),(select count(*) from public.debts where store_id='$REF_STORE'),(select count(*) from public.sync_entity_mappings where store_id='$REF_STORE' and source_event_key='db01-ref-device-b');"
counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "$reference_state_sql")"
[[ "$counts" == '1|1|100|1|0' ]] || { echo "FAIL: duplicate supplier invoice partial writes: $counts"; exit 1; }
run_sql "$(reference_sql "$REF_PURCHASE_A" "$REF_DEBT_A" "$REF_LINE_A" 'db01-ref-device-a' 'inv-001')" >/dev/null
replayed_counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "$reference_state_sql")"
[[ "$replayed_counts" == "$counts" ]] || { echo "FAIL: supplier reference replay changed financial or stock state: $replayed_counts"; exit 1; }
echo 'PASS: DB01 independent device supplier-reference race rejected duplicate and legitimate replay preserved.'


# DB01 restaurant races: separate committed sessions, one shared balance.
REST_STORE="$(uuid)"
REST_CUSTOMER="$(uuid)"
REST_MENU="$(uuid)"
REST_PORTION="$(uuid)"
REST_CLOSE="$(uuid)"
psql -X "$DB_URL" -v ON_ERROR_STOP=1 -q <<SQL
insert into public.stores(id,owner_user_id,name,activity) values ('$REST_STORE','$USER_ID','DB01 restaurant races','restaurant');
insert into public.customers(id,store_id,name,balance,credit_limit) values ('$REST_CUSTOMER','$REST_STORE','Credit customer',0,12000);
SQL
rest_today="(now() at time zone 'Asia/Aden')::date"
run_sql "select public.save_restaurant_menu_item('$REST_STORE','$REST_MENU','Race meal','Meals',jsonb_build_array(jsonb_build_object('id','$REST_PORTION','label','Meal','priceYer',12000,'active',true,'sortOrder',0)),'[]'::jsonb,true);" >/dev/null
make_rest_order() {
  local order
  order="$(run_sql "select public.create_restaurant_order('$REST_STORE','$1',null,null,null,jsonb_build_array(jsonb_build_object('menuItemId','$REST_MENU','portionId','$REST_PORTION','quantity',1,'addons','[]'::jsonb)))->>'orderId';")"
  [[ "$order" =~ ^[a-f0-9-]{36}$ ]] || { echo "Invalid order identity" >&2; return 1; }
  run_sql "select public.set_restaurant_order_status('$REST_STORE','$order','preparing');select public.set_restaurant_order_status('$REST_STORE','$order','ready');select public.set_restaurant_order_status('$REST_STORE','$order','delivered');" >/dev/null
  printf '%s' "$order"
}
rest_credit_sql() {
  printf "select public.settle_restaurant_order('%s','%s',%s,0,'%s');" "$REST_STORE" "$1" "$rest_today" "$REST_CUSTOMER"
}
rest_cash_sql() {
  printf "select public.settle_restaurant_order('%s','%s',%s,12000,null);" "$REST_STORE" "$1" "$rest_today"
}
rest_refund_sql() {
  printf "select public.cancel_restaurant_order('%s','%s','DB01 refund race','%s');" "$REST_STORE" "$1" "$2"
}
REST_CREDIT_A="$(make_rest_order db01-rest-credit-a)"
REST_CREDIT_B="$(make_rest_order db01-rest-credit-b)"
: >"$OUT"
hold_sql "$(rest_credit_sql "$REST_CREDIT_A")" &
pid=$!
wait_marker
if run_sql "$(rest_credit_sql "$REST_CREDIT_B")" >"$ERR" 2>&1; then
  wait "$pid"
  echo 'FAIL: concurrent restaurant credit exceeded the limit' >&2
  exit 1
fi
wait "$pid"
grep -q 'customer_credit_limit_exceeded' "$ERR"
counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "select (select balance from public.customers where id='$REST_CUSTOMER'),(select count(*) from public.sales where store_id='$REST_STORE'),(select sum(remaining_amount) from public.debts where store_id='$REST_STORE');")"
[[ "$counts" == '12000|1|12000' ]] || { echo "FAIL: restaurant credit reconciliation: $counts"; exit 1; }
echo 'PASS: DB01 concurrent restaurant settlements respect the exact shared customer credit limit.'

REST_CASH_A="$(make_rest_order db01-rest-cash-a)"
REST_CASH_B="$(make_rest_order db01-rest-cash-b)"
run_sql "$(rest_cash_sql "$REST_CASH_A")" >/dev/null
run_sql "$(rest_cash_sql "$REST_CASH_B")" >/dev/null
run_sql "select public.post_cash_adjustment_with_policy('$REST_STORE',$rest_today,'out',12000,'DB01 test withdrawal','db01-rest-withdrawal',false);" >/dev/null
: >"$OUT"
hold_sql "$(rest_refund_sql "$REST_CASH_A" db01-rest-refund-a)" &
pid=$!
wait_marker
if run_sql "$(rest_refund_sql "$REST_CASH_B" db01-rest-refund-b)" >"$ERR" 2>&1; then
  wait "$pid"
  echo 'FAIL: concurrent restaurant refunds overdrew the cash account' >&2
  exit 1
fi
wait "$pid"
grep -q 'insufficient_cash_balance_for_refund' "$ERR"
counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "select (select balance from public.cash_accounts where store_id='$REST_STORE'),(select count(*) from public.restaurant_order_refunds where store_id='$REST_STORE'),(select status from public.sales where store_id='$REST_STORE' and restaurant_order_id='$REST_CASH_B'),(select count(*) from public.cash_movements where store_id='$REST_STORE' and movement_type='sale_return');")"
[[ "$counts" == '0|1|confirmed|1' ]] || { echo "FAIL: restaurant refund reconciliation: $counts"; exit 1; }
echo 'PASS: DB01 concurrent restaurant refunds cannot overdraw cash or partially cancel a rejected invoice.'

# Zero-cash cancellation races a day close. The closing transaction is held
# open to make the cancellation encounter the lock rather than just precheck.
: >"$OUT"
hold_sql "select public.apply_day_close_sync_event('$REST_STORE','$REST_CLOSE',$rest_today,0,0,0,null,'db01-rest-close-first');" &
pid=$!
wait_marker
if run_sql "$(rest_refund_sql "$REST_CREDIT_A" db01-rest-late-credit)" >"$ERR" 2>&1; then
  wait "$pid"
  echo 'FAIL: concurrent zero-cash cancellation changed a closed day' >&2
  exit 1
fi
wait "$pid"
grep -q 'inventory_day_closed' "$ERR"
restaurant_close_state_sql="select (select balance from public.customers where id='$REST_CUSTOMER'),(select sum(remaining_amount) from public.debts where store_id='$REST_STORE'),(select status from public.sales where store_id='$REST_STORE' and restaurant_order_id='$REST_CREDIT_A'),(select count(*) from public.restaurant_order_refunds where store_id='$REST_STORE');"
counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "$restaurant_close_state_sql")"
[[ "$counts" == '12000|12000|confirmed|1' ]] || { echo "FAIL: restaurant close reconciliation: $counts"; exit 1; }
# Verify the completed refund replay cannot mutate either the closed-day
# credit reconciliation or the cash account / refund movement count.
restaurant_refund_state_sql="select (select balance from public.cash_accounts where store_id='$REST_STORE'),(select count(*) from public.cash_movements where store_id='$REST_STORE' and movement_type='sale_return');"
refund_before="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "$restaurant_refund_state_sql")"
[[ "$refund_before" == '0|1' ]] || { echo "FAIL: unexpected refund state before replay: $refund_before"; exit 1; }
run_sql "$(rest_refund_sql "$REST_CASH_A" db01-rest-refund-a)" >/dev/null
replayed_counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "$restaurant_close_state_sql")"
refund_after="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "$restaurant_refund_state_sql")"
[[ "$replayed_counts" == "$counts" && "$refund_after" == "$refund_before" ]] || { echo "FAIL: refund replay changed closed-day state: $replayed_counts / $refund_after"; exit 1; }
echo 'PASS: DB01 concurrent day close rejects zero-cash cancellation and preserves completed refund replay.'

# FIN03: a non-cash payroll accrual must participate in the same store lock
# as a day close. Two actual database sessions verify both commit orders.
PAYROLL_CLOSE_FIRST="$(uuid)"
PAYROLL_POST_FIRST="$(uuid)"
psql -X "$DB_URL" -v ON_ERROR_STOP=1 -q <<SQL
insert into public.stores(id,owner_user_id,name,activity)
values ('$PAYROLL_CLOSE_FIRST','$USER_ID','FIN03 close first','mixed'),
       ('$PAYROLL_POST_FIRST','$USER_ID','FIN03 payroll first','mixed');
SQL
EMPLOYEE_CLOSE_FIRST="$(run_sql "select public.employee_cloud_create('$PAYROLL_CLOSE_FIRST','Employee A',null,null,null,null,'fin03-close-first-employee');")"
EMPLOYEE_POST_FIRST="$(run_sql "select public.employee_cloud_create('$PAYROLL_POST_FIRST','Employee B',null,null,null,null,'fin03-post-first-employee');")"
[[ "$EMPLOYEE_CLOSE_FIRST" =~ ^[a-f0-9-]{36}$ && "$EMPLOYEE_POST_FIRST" =~ ^[a-f0-9-]{36}$ ]] || { echo 'FAIL: FIN03 employee identity'; exit 1; }
payroll_bonus_sql() {
  printf "select public.employee_cloud_post_adjustment('%s','%s','bonus_accrual',100,date '2026-12-08','FIN03 bonus',null,'%s');" "$1" "$2" "$3"
}
: >"$OUT"
hold_sql "$(close_sql "$PAYROLL_CLOSE_FIRST" "$(uuid)" 0 'fin03-close-first')" &
pid=$!
wait_marker
if run_sql "$(payroll_bonus_sql "$PAYROLL_CLOSE_FIRST" "$EMPLOYEE_CLOSE_FIRST" 'fin03-late-bonus')" >"$ERR" 2>&1; then
  wait "$pid"
  echo 'FAIL: late payroll accrual changed a closed period' >&2
  exit 1
fi
wait "$pid"
grep -q 'employee_posting_day_closed' "$ERR"
counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "select (select count(*) from public.employee_ledger_entries where store_id='$PAYROLL_CLOSE_FIRST'),(select count(*) from public.audit_logs where store_id='$PAYROLL_CLOSE_FIRST' and action='employee.adjustment.bonus_accrual'),(select count(*) from public.cash_movements where store_id='$PAYROLL_CLOSE_FIRST'),(select count(*) from public.day_closes where store_id='$PAYROLL_CLOSE_FIRST');")"
[[ "$counts" == '0|0|0|1' ]] || { echo "FAIL: FIN03 late payroll partial writes: $counts"; exit 1; }
echo 'PASS: FIN03 close-first rejects non-cash payroll accrual without partial ledger, cash or audit writes.'

: >"$OUT"
hold_sql "$(payroll_bonus_sql "$PAYROLL_POST_FIRST" "$EMPLOYEE_POST_FIRST" 'fin03-bonus-first')" &
pid=$!
wait_marker
run_sql "$(close_sql "$PAYROLL_POST_FIRST" "$(uuid)" 0 'fin03-close-after-payroll')" >/dev/null
wait "$pid"
payroll_state_sql="select (select count(*) from public.employee_ledger_entries where store_id='$PAYROLL_POST_FIRST'),(select sum(payable_delta) from public.employee_ledger_entries where store_id='$PAYROLL_POST_FIRST'),(select count(*) from public.cash_movements where store_id='$PAYROLL_POST_FIRST'),(select count(*) from public.day_closes where store_id='$PAYROLL_POST_FIRST');"
counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "$payroll_state_sql")"
[[ "$counts" == '1|100|0|1' ]] || { echo "FAIL: FIN03 payroll-first reconciliation: $counts"; exit 1; }
run_sql "$(payroll_bonus_sql "$PAYROLL_POST_FIRST" "$EMPLOYEE_POST_FIRST" 'fin03-bonus-first')" >/dev/null
replayed_counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "$payroll_state_sql")"
[[ "$counts" == "$replayed_counts" ]] || { echo "FAIL: FIN03 payroll replay changed closed history: $replayed_counts"; exit 1; }
echo 'PASS: FIN03 payroll-first closes after committed accrual and permits exact replay only.'
