#!/usr/bin/env bash
set -euo pipefail
# Intentionally hardcoded disposable local database; no remote override.
DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
owner="$(cat /proc/sys/kernel/random/uuid)"
store="$(cat /proc/sys/kernel/random/uuid)"
key_a="$(cat /proc/sys/kernel/random/uuid)"
key_b="$(cat /proc/sys/kernel/random/uuid)"
psql -X "$DB_URL" -v ON_ERROR_STOP=1 -q <<SQL
INSERT INTO auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
VALUES ('$owner','authenticated','authenticated','$owner@example.test','',now(),'{}','{}',now(),now());
INSERT INTO public.stores(id,owner_user_id,name,activity) VALUES('$store','$owner','isolated legacy review race','mixed');
INSERT INTO public.store_sync_state(store_id,revision) VALUES('$store',7) ON CONFLICT(store_id) DO UPDATE SET revision=7;
SQL
run_review(){
 psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
 BEGIN;
 SET LOCAL ROLE authenticated;
 SET LOCAL request.jwt.claim.sub = '$owner';
 SET LOCAL request.jwt.claim.role = 'authenticated';
 SELECT pg_sleep(0.25);
 SELECT public.register_legacy_review_case('$store','$1',repeat('c',64),'2026-01-01',7);
 COMMIT;" | sed '/^[[:space:]]*$/d' | tail -n 1
}
a="$(mktemp)";b="$(mktemp)"
trap 'rm -f "$a" "$b"' EXIT
run_review "$key_a" >"$a" & pa=$!
run_review "$key_b" >"$b" & pb=$!
wait "$pa";wait "$pb"
id_a="$(jq -er 'select(.disposition=="hold" and .allowsImport==false and .stale==false)|.caseId' "$a")"
id_b="$(jq -er 'select(.disposition=="hold" and .allowsImport==false and .stale==false)|.caseId' "$b")"
test "$id_a" = "$id_b"
test -n "$id_a"
counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "SELECT
 (SELECT count(*) FROM stage5_private.legacy_review_cases WHERE store_id='$store') || ':' ||
 (SELECT count(*) FROM stage5_private.legacy_review_requests WHERE store_id='$store') || ':' ||
 (SELECT revision FROM public.store_sync_state WHERE store_id='$store')")"
test "$counts" = "1:2:7"
echo "PASS: concurrent legacy review aliases yield one HOLD case, two immutable keys, unchanged business revision"
