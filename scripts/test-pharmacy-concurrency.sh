#!/usr/bin/env bash
# Run only on a disposable local PostgreSQL database with the project migrations.
set -euo pipefail
case "${PGHOST-}" in
  /*|127.0.0.1) ;;
  *) echo "Specify a local PGHOST" >&2; exit 2 ;;
esac
[[ "${PGDATABASE-}" =~ ^pharmacy_test_[a-z0-9_]+$ ]] || exit 2
unset PGSERVICE PGHOSTADDR
sql(){ psql -XqAt -v ON_ERROR_STOP=1 "$@"; }
[[ "$(sql -c "select coalesce(inet_server_addr()::text,'local')")" =~ ^(local|127\.0\.0\.1)$ ]] || exit 2
uuid(){ cat /proc/sys/kernel/random/uuid; }
owner=$(uuid)
store=$(uuid)
supplier=$(uuid)
product=$(uuid)
day="(clock_timestamp() at time zone 'Asia/Aden')::date"
auth="set local role authenticated; set local request.jwt.claim.sub='$owner';"
lot=$(sql <<SQL
begin;
insert into auth.users(id,aud,role,email,created_at,updated_at) values('$owner','authenticated','authenticated','$owner@example.test',now(),now());
insert into public.stores(id,owner_user_id,name,activity) values('$store','$owner','Concurrent pharmacy','pharmacy');
insert into public.suppliers(id,store_id,name) values('$supplier','$store','Supply');
insert into public.products(id,store_id,name,category,unit,retail_price,attributes)
values('$product','$store','Test','عام','piece',100,'{"pharmacy":"1","base":"عبوة","split":"لا","rule":"منتج عام"}');
$auth
do \$\$
begin
 perform public.apply_cash_opening_sync_event('$store','pharmacy-cash-opening',gen_random_uuid(),500,$day);
 perform public.pharmacy_commit('$store',gen_random_uuid(),jsonb_build_object('today',$day,'kind','purchase','invoice','1','payment','cash',
  'party','$supplier','lines',jsonb_build_array(jsonb_build_object('productId','$product','factor',1,'quantity',1,'price',70,'number','T','expires',$day+30))));
end \$\$;
select public.pharmacy_snapshot('$store')#>>'{lots,0,id}';
commit;
SQL
)
[[ "$lot" =~ ^[a-f0-9-]{36}$ ]]
sale="select public.pharmacy_commit('$store',gen_random_uuid(),jsonb_build_object('today',$day,'kind','sale','payment','cash',
 'lines','[{\"productId\":\"$product\",\"factor\":1,\"quantity\":1,\"price\":100,\"picks\":[{\"lot\":\"$lot\",\"quantity\":1}]}]'::jsonb));"
# Hold the last pack in the first transaction until the second session is waiting.
sql -c "begin; $auth $sale select pg_sleep(2); commit;" >/dev/null &
first=$!
for _ in {1..50}; do
  lock=$(sql -c "select count(*) from pg_locks where locktype='advisory' and database=(select oid from pg_database where datname=current_database()) and granted")
  if [[ "$lock" -gt 0 ]]; then break; fi
  sleep 0.03
done
[[ "$lock" -gt 0 ]]
if error=$(sql -c "begin; $auth $sale commit;" 2>&1); then echo 'Second sale was accepted' >&2; exit 1; fi
wait "$first"
[[ "$error" == *pharmacy_refresh_required* ]] || { echo "$error" >&2; exit 1; }
[[ "$(sql -c "select (select count(*) from public.sales where store_id='$store'),(select balance from public.cash_accounts where store_id='$store'),(select quantity from public.products where id='$product'),(select quantity from private.pharmacy_lots where id='$lot')")" == '1|530|0|0' ]]
echo 'Concurrent pharmacy sale passed: one receipt, one cash movement, zero stock.'
