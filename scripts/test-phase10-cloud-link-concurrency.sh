#!/usr/bin/env bash
set -euo pipefail

DB_URL="${SUPABASE_DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
USER_ID="$(cat /proc/sys/kernel/random/uuid)"
STORE_ID="$(cat /proc/sys/kernel/random/uuid)"
IDEMPOTENCY_KEY="$(cat /proc/sys/kernel/random/uuid)"

# This runs in a disposable local Supabase database. Keep the fixture rows
# until the local stack stops: deleting a store fires the change-feed trigger,
# which correctly rejects writes that would reference the deleted store ID.
psql -X "$DB_URL" -v ON_ERROR_STOP=1 -q <<SQL
INSERT INTO auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) VALUES (
  '$USER_ID','authenticated','authenticated',
  'phase10-concurrent-link-' || replace('$USER_ID','-','') || '@example.test','',now(),
  '{}'::jsonb,'{}'::jsonb,now(),now()
);
SQL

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
trap 'rm -f "$out_a" "$out_b"' EXIT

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
