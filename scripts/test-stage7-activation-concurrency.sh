#!/usr/bin/env bash
set -Eeuo pipefail
# Isolated CLI database only. No external endpoint or production credentials.
DB=postgresql://postgres:postgres@127.0.0.1:54322/postgres
uuid(){ cat /proc/sys/kernel/random/uuid; }
admin="$(uuid)"; admin2="$(uuid)"; a="$(uuid)"; b="$(uuid)"; c="$(uuid)"; blocked="$(uuid)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
psql -X "$DB" -v ON_ERROR_STOP=1 -q <<SQL
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select id,'authenticated','authenticated',id::text||'@example.test','',now(),'{}','{}',now(),now()
from unnest(array['$admin','$admin2','$a','$b','$c','$blocked']::uuid[]) id;
insert into public.app_admins(user_id) values('$admin'),('$admin2');
SQL
rpc(){
  local actor="$1" query="$2"
  psql -X "$DB" -v ON_ERROR_STOP=1 -qAt -c "
  begin;
  set local role authenticated;
  set local request.jwt.claim.sub='$actor';
  set local request.jwt.claim.role='authenticated';
  $query
  commit;"
}
one="$(rpc "$admin" "select public.create_activation_code(30,1,null);" | tail -n1)"
multi="$(rpc "$admin" "select public.create_activation_code(365,2,null);" | tail -n1)"
denied="$(rpc "$admin" "select public.create_activation_code(30,1,null);" | tail -n1)"
# Codes are synthetic, kept out of logs; never print the raw values.
test "${#one}" -eq 24; test "${#multi}" -eq 24; test "${#denied}" -eq 24
race(){
  local left="$1" right="$2" code="$3"
  rpc "$left" "select pg_sleep(0.1);select public.redeem_activation_code('$code');" >"$tmp/a" 2>"$tmp/ea" & pa=$!
  rpc "$right" "select pg_sleep(0.1);select public.redeem_activation_code('$code');" >"$tmp/b" 2>"$tmp/eb" & pb=$!
  set +e; wait "$pa"; sa=$?; wait "$pb"; sb=$?; set -e
  if [ "$sa" -eq 0 ] && [ "$sb" -ne 0 ]; then loser="$tmp/eb"
  elif [ "$sb" -eq 0 ] && [ "$sa" -ne 0 ]; then loser="$tmp/ea"
  else echo 'expected one activation winner'; exit 1; fi
}
counts(){
  psql -X "$DB" -v ON_ERROR_STOP=1 -qAt -c "select redeemed_count||':'||(select count(*) from public.activation_code_redemptions r where r.activation_code_id=c.id) from public.activation_codes c where c.code_hash=extensions.crypt('$1',c.code_hash)"
}
race "$a" "$b" "$one"
grep -q 'استُنفدت' "$loser"
test "$(counts "$one")" = '1:1'
race "$c" "$c" "$multi"
grep -q 'سبق استخدام' "$loser"
test "$(counts "$multi")" = '1:1'
# Confirm block transaction owns the account lock before redemption begins.
psql -X "$DB" -v ON_ERROR_STOP=1 -qAt >"$tmp/block" 2>"$tmp/blockerr" <<SQL &
begin;
set local role authenticated;
set local request.jwt.claim.sub='$admin';
set local request.jwt.claim.role='authenticated';
select public.set_account_access_status('$blocked','blocked');
\! touch "$tmp/ready"
select pg_sleep(2);
commit;
SQL
blockpid=$!
for i in $(seq 1 100); do test -f "$tmp/ready" && break; sleep 0.05; done
test -f "$tmp/ready"
set +e
rpc "$blocked" "select public.redeem_activation_code('$denied');" >"$tmp/redeem" 2>"$tmp/denial"
rc=$?
wait "$blockpid"; bc=$?
set -e
test "$bc" -eq 0
test "$rc" -ne 0
grep -q 'الحساب موقوف' "$tmp/denial"
test "$(counts "$denied")" = '0:0'
test "$(psql -X "$DB" -v ON_ERROR_STOP=1 -qAt -c "select (subscription_until is null)::int from public.account_access where user_id='$blocked'")" = 1
echo 'PASS Stage 7: last-use race, same-account duplicate race, and blocked-account serialization preserve counters and subscription time'

# Current canonical migration 20261212091706 protects ALL platform admins.
# Both reciprocal block requests must be refused, not merely serialized.
rpc "$admin" "select pg_sleep(0.1);select public.set_account_access_status('$admin2','blocked');" >"$tmp/a" 2>"$tmp/ea" & pa=$!
rpc "$admin2" "select pg_sleep(0.1);select public.set_account_access_status('$admin','blocked');" >"$tmp/b" 2>"$tmp/eb" & pb=$!
set +e; wait "$pa"; sa=$?; wait "$pb"; sb=$?; set -e
if [ "$sa" -eq 0 ] || [ "$sb" -eq 0 ]; then
  echo 'Unexpected success: a platform administrator was not protected from suspension'; exit 1
fi
grep -q 'حساب مسؤول النظام محمي من الإيقاف' "$tmp/ea"
grep -q 'حساب مسؤول النظام محمي من الإيقاف' "$tmp/eb"
test "$(psql -X "$DB" -v ON_ERROR_STOP=1 -qAt -c "select count(*) from public.app_admins a join public.account_access aa on aa.user_id=a.user_id where a.user_id in ('$admin','$admin2') and aa.status='active'")" = 2
echo 'PASS Stage 7: both reciprocal administrator block requests refused; both administrators remain active'
