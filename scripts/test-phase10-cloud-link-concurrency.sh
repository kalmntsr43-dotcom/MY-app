#!/usr/bin/env bash
set -euo pipefail

DB_URL="${SUPABASE_DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
USER_ID="00000000-0000-4000-8000-000000000229"
STORE_ID="10000000-0000-4000-8000-000000000229"
IDEMPOTENCY_KEY="20000000-0000-4000-8000-000000000229"

psql -X "$DB_URL" -v ON_ERROR_STOP=1 -q <<SQL
DELETE FROM private.store_link_requests
WHERE user_id = '$USER_ID' OR store_id = '$STORE_ID';
DELETE FROM public.stores WHERE id = '$STORE_ID';
DELETE FROM auth.users WHERE id = '$USER_ID';
INSERT INTO auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) VALUES (
  '$USER_ID','authenticated','authenticated',
  'phase10-concurrent-link@example.test','',now(),
  '{}'::jsonb,'{}'::jsonb,now(),now()
);
SQL

cleanup() {
  psql -X "$DB_URL" -v ON_ERROR_STOP=1 -q <<SQL
DELETE FROM private.store_link_requests
WHERE user_id = '$USER_ID' OR store_id = '$STORE_ID';
DELETE FROM public.stores WHERE id = '$STORE_ID';
DELETE FROM auth.users WHERE id = '$USER_ID';
SQL
}
trap cleanup EXIT

run_link() {
  psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
    BEGIN;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '$USER_ID';
    SELECT pg_sleep(0.35);
    SELECT public.link_pending_store_for_current_user(
      '$STORE_ID'::uuid,
      '$IDEMPOTENCY_KEY'::uuid,
      'اختبار الربط المتزامن',
      'mixed',
      true,
      1
    );
    COMMIT;
  " | sed '/^[[:space:]]*$/d' | tail -n 1
}

out_a="$(mktemp)"
out_b="$(mktemp)"
trap 'rm -f "$out_a" "$out_b"; cleanup' EXIT

run_link >"$out_a" &
pid_a=$!
run_link >"$out_b" &
pid_b=$!
wait "$pid_a"
wait "$pid_b"

result_a="$(cat "$out_a")"
result_b="$(cat "$out_b")"
outcome_a="$(printf '%s' "$result_a" | jq -r '.request_outcome')"
outcome_b="$(printf '%s' "$result_b" | jq -r '.request_outcome')"

if [[ ! ( "$outcome_a" == "created" && "$outcome_b" == "replayed" ) &&
      ! ( "$outcome_a" == "replayed" && "$outcome_b" == "created" ) ]]; then
  echo "Expected exactly one created and one replayed result; got: $outcome_a / $outcome_b"
  echo "$result_a"
  echo "$result_b"
  exit 1
fi

counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT
    (SELECT count(*) FROM public.stores WHERE id='$STORE_ID') || ':' ||
    (SELECT count(*) FROM public.store_memberships
      WHERE store_id='$STORE_ID' AND user_id='$USER_ID'
        AND role='owner' AND status='active') || ':' ||
    (SELECT count(*) FROM private.store_link_requests
      WHERE user_id='$USER_ID' AND idempotency_key='$IDEMPOTENCY_KEY');
")"

if [[ "$counts" != "1:1:1" ]]; then
  echo "Expected one store, one active owner membership, and one request; got: $counts"
  exit 1
fi

echo "PASS: concurrent same-key requests returned one created + one replayed; persisted counts=$counts"
