#!/usr/bin/env bash
set -euo pipefail

# Run exclusively in disposable local CI database, never the hosted project.
DB_URL="${SUPABASE_DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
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
