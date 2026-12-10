#!/usr/bin/env bash
set -euo pipefail

DB_URL="${SUPABASE_DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
USER_ID="$(cat /proc/sys/kernel/random/uuid)"
STORE_ID="$(cat /proc/sys/kernel/random/uuid)"
PRODUCT_ID="$(cat /proc/sys/kernel/random/uuid)"
LINK_VARIANT_ID="$(cat /proc/sys/kernel/random/uuid)"
LINK_EVENT_KEY="$(cat /proc/sys/kernel/random/uuid)"
OUT_A="$(mktemp)"
OUT_B="$(mktemp)"
VARIANT_HOLD_OUT="$(mktemp)"
SNAPSHOT_HOLD_OUT="$(mktemp)"
SNAPSHOT_OUT="$(mktemp)"
trap 'rm -f "$OUT_A" "$OUT_B" "$VARIANT_HOLD_OUT" "$SNAPSHOT_HOLD_OUT" "$SNAPSHOT_OUT"' EXIT

psql -X "$DB_URL" -v ON_ERROR_STOP=1 -q <<SQL
INSERT INTO auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) VALUES (
  '$USER_ID','authenticated','authenticated',
  'phase14-variant-' || replace('$USER_ID','-','') || '@example.test','',now(),
  '{}'::jsonb,'{}'::jsonb,now(),now()
);
INSERT INTO public.stores(id,owner_user_id,name,activity)
VALUES ('$STORE_ID','$USER_ID','Phase 14 variant concurrency','mixed');
INSERT INTO public.products(id,store_id,name,unit,quantity,stock_value)
VALUES ('$PRODUCT_ID','$STORE_ID','Phase 14 variant parent','piece',0,0);
SQL

variant_sql() {
  local local_id="$1" event_key="$2" sku="$3" barcode="$4" retail="$5"
  cat <<SQL
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '$USER_ID';
SET LOCAL request.jwt.claim.role = 'authenticated';
SELECT public.apply_product_variant_sync_event(
  '$STORE_ID','$local_id','$PRODUCT_ID','$event_key',
  '$sku','$barcode','Size','Color','Model','{}'::jsonb,$retail,80,0
);
SQL
}

run_variant() {
  local sql
  sql="$(variant_sql "$1" "$2" "$3" "$4" "$5")
COMMIT;"
  psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "$sql" |
    grep -E '^\\{.*\\}
}

run_variant_hold() {
  local sql
  sql="$(variant_sql "$1" "$2" "$3" "$4" "$5")
SELECT 'VARIANT_LOCKED';
SELECT pg_sleep(0.8);
COMMIT;"
  stdbuf -oL psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "$sql" >"$6"
}

run_snapshot() {
  local request_key="$1"
  psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
    BEGIN;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '$USER_ID';
    SET LOCAL request.jwt.claim.role = 'authenticated';
    SELECT public.begin_store_snapshot('$STORE_ID','$request_key');
    COMMIT;
  " | sed '/^[[:space:]]*$/d' | head -n 1
}

run_snapshot_hold() {
  local request_key="$1" output="$2"
  stdbuf -oL psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
    BEGIN;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '$USER_ID';
    SET LOCAL request.jwt.claim.role = 'authenticated';
    SELECT public.begin_store_snapshot('$STORE_ID','$request_key');
    SELECT 'SNAPSHOT_LOCKED';
    SELECT pg_sleep(0.8);
    COMMIT;
  " >"$output"
}

wait_for_marker() {
  local file="$1" marker="$2"
  for _ in $(seq 1 100); do
    if grep -q "$marker" "$file"; then return 0; fi
    sleep 0.02
  done
  echo "Timed out waiting for transaction marker: $marker"
  cat "$file"
  return 1
}

# Two sessions submit the exact same local identity and event key.
run_variant_hold "$LINK_VARIANT_ID" "$LINK_EVENT_KEY" "SKU-LINK" "BAR-LINK" 100 "$OUT_A" &
pid_a=$!
wait_for_marker "$OUT_A" "VARIANT_LOCKED"
run_variant "$LINK_VARIANT_ID" "$LINK_EVENT_KEY" "SKU-LINK" "BAR-LINK" 100 >"$OUT_B"
wait "$pid_a"
remote_a="$(grep -E '^\\{.*\\})"
remote_b="$(jq -r '.remoteId' "$OUT_B")"
if [[ -z "$remote_a" || "$remote_a" == "null" || "$remote_a" != "$remote_b" ]]; then
  echo "Concurrent same-key variant retries did not return one stable remote ID"
  cat "$OUT_A" "$OUT_B"
  exit 1
fi

counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT
    (SELECT count(*) FROM public.product_variants WHERE id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_entity_mappings
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND local_entity_id='$LINK_VARIANT_ID' AND remote_entity_id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_event_receipts
      WHERE store_id='$STORE_ID' AND event_key='$LINK_EVENT_KEY'
        AND entity_type='productVariant') || ':' ||
    (SELECT count(*) FROM public.store_sync_change_log
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND entity_id='$remote_a' AND operation='upsert');
")"
if [[ "$counts" != "1:1:1:1" ]]; then
  echo "Expected one variant, mapping, receipt, and feed row; got $counts"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','$LINK_EVENT_KEY',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,999,80,0
  );
" >/dev/null 2>&1; then
  echo "Changed payload with the same event key was incorrectly accepted"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','different-event-key',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,100,80,0
  );
" >/dev/null 2>&1; then
  echo "A second event key claimed an already mapped local variant ID"
  exit 1
fi

# Variant transaction obtains the store revision lock first. Snapshot must wait
# and include the committed variant at or before its base revision.
VARIANT_FIRST_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_variant_hold "$VARIANT_FIRST_ID" "$VARIANT_FIRST_KEY" "SKU-VFIRST" "BAR-VFIRST" 120 "$VARIANT_HOLD_OUT" &
variant_pid=$!
wait_for_marker "$VARIANT_HOLD_OUT" "VARIANT_LOCKED"
snapshot_variant_first="$(run_snapshot "$(cat /proc/sys/kernel/random/uuid)")"
wait "$variant_pid"
remote_variant_first="$(grep -E '^\\{.*\\})"
snapshot_first_id="$(printf '%s' "$snapshot_variant_first" | jq -r '.snapshot_id')"
snapshot_first_base="$(printf '%s' "$snapshot_variant_first" | jq -r '.base_revision')"
variant_first_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first' ORDER BY revision DESC LIMIT 1;
")"
variant_first_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_first_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first';
")"
if [[ "$variant_first_rows" != "1" || "$snapshot_first_base" -lt "$variant_first_revision" ]]; then
  echo "Variant-first schedule was not fully represented in snapshot base revision"
  exit 1
fi

# Snapshot obtains the store revision lock first. Variant insert must wait until
# the snapshot commits, then appear strictly after its base revision in the feed.
SNAPSHOT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_snapshot_hold "$SNAPSHOT_FIRST_KEY" "$SNAPSHOT_HOLD_OUT" &
snapshot_pid=$!
wait_for_marker "$SNAPSHOT_HOLD_OUT" "SNAPSHOT_LOCKED"
VARIANT_AFTER_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_AFTER_KEY="$(cat /proc/sys/kernel/random/uuid)"
variant_after_result="$(run_variant "$VARIANT_AFTER_ID" "$VARIANT_AFTER_KEY" "SKU-AFTER" "BAR-AFTER" 130)"
wait "$snapshot_pid"
snapshot_after_result="$(grep -E '^\\{.*\\})"
remote_variant_after="$(printf '%s' "$variant_after_result" | jq -r '.remoteId')"
snapshot_after_id="$(printf '%s' "$snapshot_after_result" | jq -r '.snapshot_id')"
snapshot_after_base="$(printf '%s' "$snapshot_after_result" | jq -r '.base_revision')"
variant_after_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after' ORDER BY revision DESC LIMIT 1;
")"
snapshot_after_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_after_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after';
")"
if [[ "$snapshot_after_rows" != "0" || "$variant_after_revision" -le "$snapshot_after_base" ]]; then
  echo "Snapshot-first schedule did not leave the variant strictly after the snapshot base"
  exit 1
fi

echo "PASS: variant retries are exactly-once; changed payload/identity conflicts fail closed; both snapshot/variant lock orders preserve a complete revision boundary."
 | head -n 1
}

run_variant_hold() {
  local sql
  sql="$(variant_sql "$1" "$2" "$3" "$4" "$5")
SELECT 'VARIANT_LOCKED';
SELECT pg_sleep(0.8);
COMMIT;"
  stdbuf -oL psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "$sql" >"$6"
}

run_snapshot() {
  local request_key="$1"
  psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
    BEGIN;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '$USER_ID';
    SET LOCAL request.jwt.claim.role = 'authenticated';
    SELECT public.begin_store_snapshot('$STORE_ID','$request_key');
    COMMIT;
  " | sed '/^[[:space:]]*$/d' | head -n 1
}

run_snapshot_hold() {
  local request_key="$1" output="$2"
  stdbuf -oL psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
    BEGIN;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '$USER_ID';
    SET LOCAL request.jwt.claim.role = 'authenticated';
    SELECT public.begin_store_snapshot('$STORE_ID','$request_key');
    SELECT 'SNAPSHOT_LOCKED';
    SELECT pg_sleep(0.8);
    COMMIT;
  " >"$output"
}

wait_for_marker() {
  local file="$1" marker="$2"
  for _ in $(seq 1 100); do
    if grep -q "$marker" "$file"; then return 0; fi
    sleep 0.02
  done
  echo "Timed out waiting for transaction marker: $marker"
  cat "$file"
  return 1
}

# Two sessions submit the exact same local identity and event key.
run_variant_hold "$LINK_VARIANT_ID" "$LINK_EVENT_KEY" "SKU-LINK" "BAR-LINK" 100 "$OUT_A" &
pid_a=$!
wait_for_marker "$OUT_A" "VARIANT_LOCKED"
run_variant "$LINK_VARIANT_ID" "$LINK_EVENT_KEY" "SKU-LINK" "BAR-LINK" 100 >"$OUT_B"
wait "$pid_a"
remote_a="$(grep -v 'VARIANT_LOCKED' "$OUT_A" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
remote_b="$(jq -r '.remoteId' "$OUT_B")"
if [[ -z "$remote_a" || "$remote_a" == "null" || "$remote_a" != "$remote_b" ]]; then
  echo "Concurrent same-key variant retries did not return one stable remote ID"
  cat "$OUT_A" "$OUT_B"
  exit 1
fi

counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT
    (SELECT count(*) FROM public.product_variants WHERE id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_entity_mappings
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND local_entity_id='$LINK_VARIANT_ID' AND remote_entity_id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_event_receipts
      WHERE store_id='$STORE_ID' AND event_key='$LINK_EVENT_KEY'
        AND entity_type='productVariant') || ':' ||
    (SELECT count(*) FROM public.store_sync_change_log
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND entity_id='$remote_a' AND operation='upsert');
")"
if [[ "$counts" != "1:1:1:1" ]]; then
  echo "Expected one variant, mapping, receipt, and feed row; got $counts"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','$LINK_EVENT_KEY',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,999,80,0
  );
" >/dev/null 2>&1; then
  echo "Changed payload with the same event key was incorrectly accepted"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','different-event-key',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,100,80,0
  );
" >/dev/null 2>&1; then
  echo "A second event key claimed an already mapped local variant ID"
  exit 1
fi

# Variant transaction obtains the store revision lock first. Snapshot must wait
# and include the committed variant at or before its base revision.
VARIANT_FIRST_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_variant_hold "$VARIANT_FIRST_ID" "$VARIANT_FIRST_KEY" "SKU-VFIRST" "BAR-VFIRST" 120 "$VARIANT_HOLD_OUT" &
variant_pid=$!
wait_for_marker "$VARIANT_HOLD_OUT" "VARIANT_LOCKED"
snapshot_variant_first="$(run_snapshot "$(cat /proc/sys/kernel/random/uuid)")"
wait "$variant_pid"
remote_variant_first="$(grep -v 'VARIANT_LOCKED' "$VARIANT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
snapshot_first_id="$(printf '%s' "$snapshot_variant_first" | jq -r '.snapshot_id')"
snapshot_first_base="$(printf '%s' "$snapshot_variant_first" | jq -r '.base_revision')"
variant_first_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first' ORDER BY revision DESC LIMIT 1;
")"
variant_first_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_first_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first';
")"
if [[ "$variant_first_rows" != "1" || "$snapshot_first_base" -lt "$variant_first_revision" ]]; then
  echo "Variant-first schedule was not fully represented in snapshot base revision"
  exit 1
fi

# Snapshot obtains the store revision lock first. Variant insert must wait until
# the snapshot commits, then appear strictly after its base revision in the feed.
SNAPSHOT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_snapshot_hold "$SNAPSHOT_FIRST_KEY" "$SNAPSHOT_HOLD_OUT" &
snapshot_pid=$!
wait_for_marker "$SNAPSHOT_HOLD_OUT" "SNAPSHOT_LOCKED"
VARIANT_AFTER_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_AFTER_KEY="$(cat /proc/sys/kernel/random/uuid)"
variant_after_result="$(run_variant "$VARIANT_AFTER_ID" "$VARIANT_AFTER_KEY" "SKU-AFTER" "BAR-AFTER" 130)"
wait "$snapshot_pid"
snapshot_after_result="$(grep -v 'SNAPSHOT_LOCKED' "$SNAPSHOT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1)"
remote_variant_after="$(printf '%s' "$variant_after_result" | jq -r '.remoteId')"
snapshot_after_id="$(printf '%s' "$snapshot_after_result" | jq -r '.snapshot_id')"
snapshot_after_base="$(printf '%s' "$snapshot_after_result" | jq -r '.base_revision')"
variant_after_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after' ORDER BY revision DESC LIMIT 1;
")"
snapshot_after_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_after_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after';
")"
if [[ "$snapshot_after_rows" != "0" || "$variant_after_revision" -le "$snapshot_after_base" ]]; then
  echo "Snapshot-first schedule did not leave the variant strictly after the snapshot base"
  exit 1
fi

echo "PASS: variant retries are exactly-once; changed payload/identity conflicts fail closed; both snapshot/variant lock orders preserve a complete revision boundary."
 "$OUT_A" | head -n 1 | jq -r '.remoteId')"
remote_b="$(jq -r '.remoteId' "$OUT_B")"
if [[ -z "$remote_a" || "$remote_a" == "null" || "$remote_a" != "$remote_b" ]]; then
  echo "Concurrent same-key variant retries did not return one stable remote ID"
  cat "$OUT_A" "$OUT_B"
  exit 1
fi

counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT
    (SELECT count(*) FROM public.product_variants WHERE id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_entity_mappings
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND local_entity_id='$LINK_VARIANT_ID' AND remote_entity_id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_event_receipts
      WHERE store_id='$STORE_ID' AND event_key='$LINK_EVENT_KEY'
        AND entity_type='productVariant') || ':' ||
    (SELECT count(*) FROM public.store_sync_change_log
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND entity_id='$remote_a' AND operation='upsert');
")"
if [[ "$counts" != "1:1:1:1" ]]; then
  echo "Expected one variant, mapping, receipt, and feed row; got $counts"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','$LINK_EVENT_KEY',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,999,80,0
  );
" >/dev/null 2>&1; then
  echo "Changed payload with the same event key was incorrectly accepted"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','different-event-key',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,100,80,0
  );
" >/dev/null 2>&1; then
  echo "A second event key claimed an already mapped local variant ID"
  exit 1
fi

# Variant transaction obtains the store revision lock first. Snapshot must wait
# and include the committed variant at or before its base revision.
VARIANT_FIRST_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_variant_hold "$VARIANT_FIRST_ID" "$VARIANT_FIRST_KEY" "SKU-VFIRST" "BAR-VFIRST" 120 "$VARIANT_HOLD_OUT" &
variant_pid=$!
wait_for_marker "$VARIANT_HOLD_OUT" "VARIANT_LOCKED"
snapshot_variant_first="$(run_snapshot "$(cat /proc/sys/kernel/random/uuid)")"
wait "$variant_pid"
remote_variant_first="$(grep -v 'VARIANT_LOCKED' "$VARIANT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
snapshot_first_id="$(printf '%s' "$snapshot_variant_first" | jq -r '.snapshot_id')"
snapshot_first_base="$(printf '%s' "$snapshot_variant_first" | jq -r '.base_revision')"
variant_first_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first' ORDER BY revision DESC LIMIT 1;
")"
variant_first_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_first_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first';
")"
if [[ "$variant_first_rows" != "1" || "$snapshot_first_base" -lt "$variant_first_revision" ]]; then
  echo "Variant-first schedule was not fully represented in snapshot base revision"
  exit 1
fi

# Snapshot obtains the store revision lock first. Variant insert must wait until
# the snapshot commits, then appear strictly after its base revision in the feed.
SNAPSHOT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_snapshot_hold "$SNAPSHOT_FIRST_KEY" "$SNAPSHOT_HOLD_OUT" &
snapshot_pid=$!
wait_for_marker "$SNAPSHOT_HOLD_OUT" "SNAPSHOT_LOCKED"
VARIANT_AFTER_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_AFTER_KEY="$(cat /proc/sys/kernel/random/uuid)"
variant_after_result="$(run_variant "$VARIANT_AFTER_ID" "$VARIANT_AFTER_KEY" "SKU-AFTER" "BAR-AFTER" 130)"
wait "$snapshot_pid"
snapshot_after_result="$(grep -v 'SNAPSHOT_LOCKED' "$SNAPSHOT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1)"
remote_variant_after="$(printf '%s' "$variant_after_result" | jq -r '.remoteId')"
snapshot_after_id="$(printf '%s' "$snapshot_after_result" | jq -r '.snapshot_id')"
snapshot_after_base="$(printf '%s' "$snapshot_after_result" | jq -r '.base_revision')"
variant_after_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after' ORDER BY revision DESC LIMIT 1;
")"
snapshot_after_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_after_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after';
")"
if [[ "$snapshot_after_rows" != "0" || "$variant_after_revision" -le "$snapshot_after_base" ]]; then
  echo "Snapshot-first schedule did not leave the variant strictly after the snapshot base"
  exit 1
fi

echo "PASS: variant retries are exactly-once; changed payload/identity conflicts fail closed; both snapshot/variant lock orders preserve a complete revision boundary."
 | head -n 1
}

run_variant_hold() {
  local sql
  sql="$(variant_sql "$1" "$2" "$3" "$4" "$5")
SELECT 'VARIANT_LOCKED';
SELECT pg_sleep(0.8);
COMMIT;"
  stdbuf -oL psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "$sql" >"$6"
}

run_snapshot() {
  local request_key="$1"
  psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
    BEGIN;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '$USER_ID';
    SET LOCAL request.jwt.claim.role = 'authenticated';
    SELECT public.begin_store_snapshot('$STORE_ID','$request_key');
    COMMIT;
  " | sed '/^[[:space:]]*$/d' | head -n 1
}

run_snapshot_hold() {
  local request_key="$1" output="$2"
  stdbuf -oL psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
    BEGIN;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '$USER_ID';
    SET LOCAL request.jwt.claim.role = 'authenticated';
    SELECT public.begin_store_snapshot('$STORE_ID','$request_key');
    SELECT 'SNAPSHOT_LOCKED';
    SELECT pg_sleep(0.8);
    COMMIT;
  " >"$output"
}

wait_for_marker() {
  local file="$1" marker="$2"
  for _ in $(seq 1 100); do
    if grep -q "$marker" "$file"; then return 0; fi
    sleep 0.02
  done
  echo "Timed out waiting for transaction marker: $marker"
  cat "$file"
  return 1
}

# Two sessions submit the exact same local identity and event key.
run_variant_hold "$LINK_VARIANT_ID" "$LINK_EVENT_KEY" "SKU-LINK" "BAR-LINK" 100 "$OUT_A" &
pid_a=$!
wait_for_marker "$OUT_A" "VARIANT_LOCKED"
run_variant "$LINK_VARIANT_ID" "$LINK_EVENT_KEY" "SKU-LINK" "BAR-LINK" 100 >"$OUT_B"
wait "$pid_a"
remote_a="$(grep -v 'VARIANT_LOCKED' "$OUT_A" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
remote_b="$(jq -r '.remoteId' "$OUT_B")"
if [[ -z "$remote_a" || "$remote_a" == "null" || "$remote_a" != "$remote_b" ]]; then
  echo "Concurrent same-key variant retries did not return one stable remote ID"
  cat "$OUT_A" "$OUT_B"
  exit 1
fi

counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT
    (SELECT count(*) FROM public.product_variants WHERE id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_entity_mappings
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND local_entity_id='$LINK_VARIANT_ID' AND remote_entity_id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_event_receipts
      WHERE store_id='$STORE_ID' AND event_key='$LINK_EVENT_KEY'
        AND entity_type='productVariant') || ':' ||
    (SELECT count(*) FROM public.store_sync_change_log
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND entity_id='$remote_a' AND operation='upsert');
")"
if [[ "$counts" != "1:1:1:1" ]]; then
  echo "Expected one variant, mapping, receipt, and feed row; got $counts"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','$LINK_EVENT_KEY',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,999,80,0
  );
" >/dev/null 2>&1; then
  echo "Changed payload with the same event key was incorrectly accepted"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','different-event-key',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,100,80,0
  );
" >/dev/null 2>&1; then
  echo "A second event key claimed an already mapped local variant ID"
  exit 1
fi

# Variant transaction obtains the store revision lock first. Snapshot must wait
# and include the committed variant at or before its base revision.
VARIANT_FIRST_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_variant_hold "$VARIANT_FIRST_ID" "$VARIANT_FIRST_KEY" "SKU-VFIRST" "BAR-VFIRST" 120 "$VARIANT_HOLD_OUT" &
variant_pid=$!
wait_for_marker "$VARIANT_HOLD_OUT" "VARIANT_LOCKED"
snapshot_variant_first="$(run_snapshot "$(cat /proc/sys/kernel/random/uuid)")"
wait "$variant_pid"
remote_variant_first="$(grep -v 'VARIANT_LOCKED' "$VARIANT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
snapshot_first_id="$(printf '%s' "$snapshot_variant_first" | jq -r '.snapshot_id')"
snapshot_first_base="$(printf '%s' "$snapshot_variant_first" | jq -r '.base_revision')"
variant_first_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first' ORDER BY revision DESC LIMIT 1;
")"
variant_first_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_first_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first';
")"
if [[ "$variant_first_rows" != "1" || "$snapshot_first_base" -lt "$variant_first_revision" ]]; then
  echo "Variant-first schedule was not fully represented in snapshot base revision"
  exit 1
fi

# Snapshot obtains the store revision lock first. Variant insert must wait until
# the snapshot commits, then appear strictly after its base revision in the feed.
SNAPSHOT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_snapshot_hold "$SNAPSHOT_FIRST_KEY" "$SNAPSHOT_HOLD_OUT" &
snapshot_pid=$!
wait_for_marker "$SNAPSHOT_HOLD_OUT" "SNAPSHOT_LOCKED"
VARIANT_AFTER_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_AFTER_KEY="$(cat /proc/sys/kernel/random/uuid)"
variant_after_result="$(run_variant "$VARIANT_AFTER_ID" "$VARIANT_AFTER_KEY" "SKU-AFTER" "BAR-AFTER" 130)"
wait "$snapshot_pid"
snapshot_after_result="$(grep -v 'SNAPSHOT_LOCKED' "$SNAPSHOT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1)"
remote_variant_after="$(printf '%s' "$variant_after_result" | jq -r '.remoteId')"
snapshot_after_id="$(printf '%s' "$snapshot_after_result" | jq -r '.snapshot_id')"
snapshot_after_base="$(printf '%s' "$snapshot_after_result" | jq -r '.base_revision')"
variant_after_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after' ORDER BY revision DESC LIMIT 1;
")"
snapshot_after_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_after_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after';
")"
if [[ "$snapshot_after_rows" != "0" || "$variant_after_revision" -le "$snapshot_after_base" ]]; then
  echo "Snapshot-first schedule did not leave the variant strictly after the snapshot base"
  exit 1
fi

echo "PASS: variant retries are exactly-once; changed payload/identity conflicts fail closed; both snapshot/variant lock orders preserve a complete revision boundary."
 "$VARIANT_HOLD_OUT" | head -n 1 | jq -r '.remoteId')"
snapshot_first_id="$(printf '%s' "$snapshot_variant_first" | jq -r '.snapshot_id')"
snapshot_first_base="$(printf '%s' "$snapshot_variant_first" | jq -r '.base_revision')"
variant_first_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first' ORDER BY revision DESC LIMIT 1;
")"
variant_first_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_first_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first';
")"
if [[ "$variant_first_rows" != "1" || "$snapshot_first_base" -lt "$variant_first_revision" ]]; then
  echo "Variant-first schedule was not fully represented in snapshot base revision"
  exit 1
fi

# Snapshot obtains the store revision lock first. Variant insert must wait until
# the snapshot commits, then appear strictly after its base revision in the feed.
SNAPSHOT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_snapshot_hold "$SNAPSHOT_FIRST_KEY" "$SNAPSHOT_HOLD_OUT" &
snapshot_pid=$!
wait_for_marker "$SNAPSHOT_HOLD_OUT" "SNAPSHOT_LOCKED"
VARIANT_AFTER_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_AFTER_KEY="$(cat /proc/sys/kernel/random/uuid)"
variant_after_result="$(run_variant "$VARIANT_AFTER_ID" "$VARIANT_AFTER_KEY" "SKU-AFTER" "BAR-AFTER" 130)"
wait "$snapshot_pid"
snapshot_after_result="$(grep -v 'SNAPSHOT_LOCKED' "$SNAPSHOT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1)"
remote_variant_after="$(printf '%s' "$variant_after_result" | jq -r '.remoteId')"
snapshot_after_id="$(printf '%s' "$snapshot_after_result" | jq -r '.snapshot_id')"
snapshot_after_base="$(printf '%s' "$snapshot_after_result" | jq -r '.base_revision')"
variant_after_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after' ORDER BY revision DESC LIMIT 1;
")"
snapshot_after_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_after_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after';
")"
if [[ "$snapshot_after_rows" != "0" || "$variant_after_revision" -le "$snapshot_after_base" ]]; then
  echo "Snapshot-first schedule did not leave the variant strictly after the snapshot base"
  exit 1
fi

echo "PASS: variant retries are exactly-once; changed payload/identity conflicts fail closed; both snapshot/variant lock orders preserve a complete revision boundary."
 | head -n 1
}

run_variant_hold() {
  local sql
  sql="$(variant_sql "$1" "$2" "$3" "$4" "$5")
SELECT 'VARIANT_LOCKED';
SELECT pg_sleep(0.8);
COMMIT;"
  stdbuf -oL psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "$sql" >"$6"
}

run_snapshot() {
  local request_key="$1"
  psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
    BEGIN;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '$USER_ID';
    SET LOCAL request.jwt.claim.role = 'authenticated';
    SELECT public.begin_store_snapshot('$STORE_ID','$request_key');
    COMMIT;
  " | sed '/^[[:space:]]*$/d' | head -n 1
}

run_snapshot_hold() {
  local request_key="$1" output="$2"
  stdbuf -oL psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
    BEGIN;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '$USER_ID';
    SET LOCAL request.jwt.claim.role = 'authenticated';
    SELECT public.begin_store_snapshot('$STORE_ID','$request_key');
    SELECT 'SNAPSHOT_LOCKED';
    SELECT pg_sleep(0.8);
    COMMIT;
  " >"$output"
}

wait_for_marker() {
  local file="$1" marker="$2"
  for _ in $(seq 1 100); do
    if grep -q "$marker" "$file"; then return 0; fi
    sleep 0.02
  done
  echo "Timed out waiting for transaction marker: $marker"
  cat "$file"
  return 1
}

# Two sessions submit the exact same local identity and event key.
run_variant_hold "$LINK_VARIANT_ID" "$LINK_EVENT_KEY" "SKU-LINK" "BAR-LINK" 100 "$OUT_A" &
pid_a=$!
wait_for_marker "$OUT_A" "VARIANT_LOCKED"
run_variant "$LINK_VARIANT_ID" "$LINK_EVENT_KEY" "SKU-LINK" "BAR-LINK" 100 >"$OUT_B"
wait "$pid_a"
remote_a="$(grep -v 'VARIANT_LOCKED' "$OUT_A" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
remote_b="$(jq -r '.remoteId' "$OUT_B")"
if [[ -z "$remote_a" || "$remote_a" == "null" || "$remote_a" != "$remote_b" ]]; then
  echo "Concurrent same-key variant retries did not return one stable remote ID"
  cat "$OUT_A" "$OUT_B"
  exit 1
fi

counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT
    (SELECT count(*) FROM public.product_variants WHERE id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_entity_mappings
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND local_entity_id='$LINK_VARIANT_ID' AND remote_entity_id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_event_receipts
      WHERE store_id='$STORE_ID' AND event_key='$LINK_EVENT_KEY'
        AND entity_type='productVariant') || ':' ||
    (SELECT count(*) FROM public.store_sync_change_log
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND entity_id='$remote_a' AND operation='upsert');
")"
if [[ "$counts" != "1:1:1:1" ]]; then
  echo "Expected one variant, mapping, receipt, and feed row; got $counts"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','$LINK_EVENT_KEY',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,999,80,0
  );
" >/dev/null 2>&1; then
  echo "Changed payload with the same event key was incorrectly accepted"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','different-event-key',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,100,80,0
  );
" >/dev/null 2>&1; then
  echo "A second event key claimed an already mapped local variant ID"
  exit 1
fi

# Variant transaction obtains the store revision lock first. Snapshot must wait
# and include the committed variant at or before its base revision.
VARIANT_FIRST_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_variant_hold "$VARIANT_FIRST_ID" "$VARIANT_FIRST_KEY" "SKU-VFIRST" "BAR-VFIRST" 120 "$VARIANT_HOLD_OUT" &
variant_pid=$!
wait_for_marker "$VARIANT_HOLD_OUT" "VARIANT_LOCKED"
snapshot_variant_first="$(run_snapshot "$(cat /proc/sys/kernel/random/uuid)")"
wait "$variant_pid"
remote_variant_first="$(grep -v 'VARIANT_LOCKED' "$VARIANT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
snapshot_first_id="$(printf '%s' "$snapshot_variant_first" | jq -r '.snapshot_id')"
snapshot_first_base="$(printf '%s' "$snapshot_variant_first" | jq -r '.base_revision')"
variant_first_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first' ORDER BY revision DESC LIMIT 1;
")"
variant_first_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_first_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first';
")"
if [[ "$variant_first_rows" != "1" || "$snapshot_first_base" -lt "$variant_first_revision" ]]; then
  echo "Variant-first schedule was not fully represented in snapshot base revision"
  exit 1
fi

# Snapshot obtains the store revision lock first. Variant insert must wait until
# the snapshot commits, then appear strictly after its base revision in the feed.
SNAPSHOT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_snapshot_hold "$SNAPSHOT_FIRST_KEY" "$SNAPSHOT_HOLD_OUT" &
snapshot_pid=$!
wait_for_marker "$SNAPSHOT_HOLD_OUT" "SNAPSHOT_LOCKED"
VARIANT_AFTER_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_AFTER_KEY="$(cat /proc/sys/kernel/random/uuid)"
variant_after_result="$(run_variant "$VARIANT_AFTER_ID" "$VARIANT_AFTER_KEY" "SKU-AFTER" "BAR-AFTER" 130)"
wait "$snapshot_pid"
snapshot_after_result="$(grep -v 'SNAPSHOT_LOCKED' "$SNAPSHOT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1)"
remote_variant_after="$(printf '%s' "$variant_after_result" | jq -r '.remoteId')"
snapshot_after_id="$(printf '%s' "$snapshot_after_result" | jq -r '.snapshot_id')"
snapshot_after_base="$(printf '%s' "$snapshot_after_result" | jq -r '.base_revision')"
variant_after_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after' ORDER BY revision DESC LIMIT 1;
")"
snapshot_after_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_after_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after';
")"
if [[ "$snapshot_after_rows" != "0" || "$variant_after_revision" -le "$snapshot_after_base" ]]; then
  echo "Snapshot-first schedule did not leave the variant strictly after the snapshot base"
  exit 1
fi

echo "PASS: variant retries are exactly-once; changed payload/identity conflicts fail closed; both snapshot/variant lock orders preserve a complete revision boundary."
 "$OUT_A" | head -n 1 | jq -r '.remoteId')"
remote_b="$(jq -r '.remoteId' "$OUT_B")"
if [[ -z "$remote_a" || "$remote_a" == "null" || "$remote_a" != "$remote_b" ]]; then
  echo "Concurrent same-key variant retries did not return one stable remote ID"
  cat "$OUT_A" "$OUT_B"
  exit 1
fi

counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT
    (SELECT count(*) FROM public.product_variants WHERE id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_entity_mappings
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND local_entity_id='$LINK_VARIANT_ID' AND remote_entity_id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_event_receipts
      WHERE store_id='$STORE_ID' AND event_key='$LINK_EVENT_KEY'
        AND entity_type='productVariant') || ':' ||
    (SELECT count(*) FROM public.store_sync_change_log
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND entity_id='$remote_a' AND operation='upsert');
")"
if [[ "$counts" != "1:1:1:1" ]]; then
  echo "Expected one variant, mapping, receipt, and feed row; got $counts"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','$LINK_EVENT_KEY',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,999,80,0
  );
" >/dev/null 2>&1; then
  echo "Changed payload with the same event key was incorrectly accepted"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','different-event-key',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,100,80,0
  );
" >/dev/null 2>&1; then
  echo "A second event key claimed an already mapped local variant ID"
  exit 1
fi

# Variant transaction obtains the store revision lock first. Snapshot must wait
# and include the committed variant at or before its base revision.
VARIANT_FIRST_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_variant_hold "$VARIANT_FIRST_ID" "$VARIANT_FIRST_KEY" "SKU-VFIRST" "BAR-VFIRST" 120 "$VARIANT_HOLD_OUT" &
variant_pid=$!
wait_for_marker "$VARIANT_HOLD_OUT" "VARIANT_LOCKED"
snapshot_variant_first="$(run_snapshot "$(cat /proc/sys/kernel/random/uuid)")"
wait "$variant_pid"
remote_variant_first="$(grep -v 'VARIANT_LOCKED' "$VARIANT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
snapshot_first_id="$(printf '%s' "$snapshot_variant_first" | jq -r '.snapshot_id')"
snapshot_first_base="$(printf '%s' "$snapshot_variant_first" | jq -r '.base_revision')"
variant_first_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first' ORDER BY revision DESC LIMIT 1;
")"
variant_first_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_first_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first';
")"
if [[ "$variant_first_rows" != "1" || "$snapshot_first_base" -lt "$variant_first_revision" ]]; then
  echo "Variant-first schedule was not fully represented in snapshot base revision"
  exit 1
fi

# Snapshot obtains the store revision lock first. Variant insert must wait until
# the snapshot commits, then appear strictly after its base revision in the feed.
SNAPSHOT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_snapshot_hold "$SNAPSHOT_FIRST_KEY" "$SNAPSHOT_HOLD_OUT" &
snapshot_pid=$!
wait_for_marker "$SNAPSHOT_HOLD_OUT" "SNAPSHOT_LOCKED"
VARIANT_AFTER_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_AFTER_KEY="$(cat /proc/sys/kernel/random/uuid)"
variant_after_result="$(run_variant "$VARIANT_AFTER_ID" "$VARIANT_AFTER_KEY" "SKU-AFTER" "BAR-AFTER" 130)"
wait "$snapshot_pid"
snapshot_after_result="$(grep -v 'SNAPSHOT_LOCKED' "$SNAPSHOT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1)"
remote_variant_after="$(printf '%s' "$variant_after_result" | jq -r '.remoteId')"
snapshot_after_id="$(printf '%s' "$snapshot_after_result" | jq -r '.snapshot_id')"
snapshot_after_base="$(printf '%s' "$snapshot_after_result" | jq -r '.base_revision')"
variant_after_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after' ORDER BY revision DESC LIMIT 1;
")"
snapshot_after_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_after_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after';
")"
if [[ "$snapshot_after_rows" != "0" || "$variant_after_revision" -le "$snapshot_after_base" ]]; then
  echo "Snapshot-first schedule did not leave the variant strictly after the snapshot base"
  exit 1
fi

echo "PASS: variant retries are exactly-once; changed payload/identity conflicts fail closed; both snapshot/variant lock orders preserve a complete revision boundary."
 | head -n 1
}

run_variant_hold() {
  local sql
  sql="$(variant_sql "$1" "$2" "$3" "$4" "$5")
SELECT 'VARIANT_LOCKED';
SELECT pg_sleep(0.8);
COMMIT;"
  stdbuf -oL psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "$sql" >"$6"
}

run_snapshot() {
  local request_key="$1"
  psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
    BEGIN;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '$USER_ID';
    SET LOCAL request.jwt.claim.role = 'authenticated';
    SELECT public.begin_store_snapshot('$STORE_ID','$request_key');
    COMMIT;
  " | sed '/^[[:space:]]*$/d' | head -n 1
}

run_snapshot_hold() {
  local request_key="$1" output="$2"
  stdbuf -oL psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
    BEGIN;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '$USER_ID';
    SET LOCAL request.jwt.claim.role = 'authenticated';
    SELECT public.begin_store_snapshot('$STORE_ID','$request_key');
    SELECT 'SNAPSHOT_LOCKED';
    SELECT pg_sleep(0.8);
    COMMIT;
  " >"$output"
}

wait_for_marker() {
  local file="$1" marker="$2"
  for _ in $(seq 1 100); do
    if grep -q "$marker" "$file"; then return 0; fi
    sleep 0.02
  done
  echo "Timed out waiting for transaction marker: $marker"
  cat "$file"
  return 1
}

# Two sessions submit the exact same local identity and event key.
run_variant_hold "$LINK_VARIANT_ID" "$LINK_EVENT_KEY" "SKU-LINK" "BAR-LINK" 100 "$OUT_A" &
pid_a=$!
wait_for_marker "$OUT_A" "VARIANT_LOCKED"
run_variant "$LINK_VARIANT_ID" "$LINK_EVENT_KEY" "SKU-LINK" "BAR-LINK" 100 >"$OUT_B"
wait "$pid_a"
remote_a="$(grep -v 'VARIANT_LOCKED' "$OUT_A" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
remote_b="$(jq -r '.remoteId' "$OUT_B")"
if [[ -z "$remote_a" || "$remote_a" == "null" || "$remote_a" != "$remote_b" ]]; then
  echo "Concurrent same-key variant retries did not return one stable remote ID"
  cat "$OUT_A" "$OUT_B"
  exit 1
fi

counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT
    (SELECT count(*) FROM public.product_variants WHERE id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_entity_mappings
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND local_entity_id='$LINK_VARIANT_ID' AND remote_entity_id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_event_receipts
      WHERE store_id='$STORE_ID' AND event_key='$LINK_EVENT_KEY'
        AND entity_type='productVariant') || ':' ||
    (SELECT count(*) FROM public.store_sync_change_log
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND entity_id='$remote_a' AND operation='upsert');
")"
if [[ "$counts" != "1:1:1:1" ]]; then
  echo "Expected one variant, mapping, receipt, and feed row; got $counts"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','$LINK_EVENT_KEY',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,999,80,0
  );
" >/dev/null 2>&1; then
  echo "Changed payload with the same event key was incorrectly accepted"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','different-event-key',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,100,80,0
  );
" >/dev/null 2>&1; then
  echo "A second event key claimed an already mapped local variant ID"
  exit 1
fi

# Variant transaction obtains the store revision lock first. Snapshot must wait
# and include the committed variant at or before its base revision.
VARIANT_FIRST_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_variant_hold "$VARIANT_FIRST_ID" "$VARIANT_FIRST_KEY" "SKU-VFIRST" "BAR-VFIRST" 120 "$VARIANT_HOLD_OUT" &
variant_pid=$!
wait_for_marker "$VARIANT_HOLD_OUT" "VARIANT_LOCKED"
snapshot_variant_first="$(run_snapshot "$(cat /proc/sys/kernel/random/uuid)")"
wait "$variant_pid"
remote_variant_first="$(grep -v 'VARIANT_LOCKED' "$VARIANT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
snapshot_first_id="$(printf '%s' "$snapshot_variant_first" | jq -r '.snapshot_id')"
snapshot_first_base="$(printf '%s' "$snapshot_variant_first" | jq -r '.base_revision')"
variant_first_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first' ORDER BY revision DESC LIMIT 1;
")"
variant_first_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_first_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first';
")"
if [[ "$variant_first_rows" != "1" || "$snapshot_first_base" -lt "$variant_first_revision" ]]; then
  echo "Variant-first schedule was not fully represented in snapshot base revision"
  exit 1
fi

# Snapshot obtains the store revision lock first. Variant insert must wait until
# the snapshot commits, then appear strictly after its base revision in the feed.
SNAPSHOT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_snapshot_hold "$SNAPSHOT_FIRST_KEY" "$SNAPSHOT_HOLD_OUT" &
snapshot_pid=$!
wait_for_marker "$SNAPSHOT_HOLD_OUT" "SNAPSHOT_LOCKED"
VARIANT_AFTER_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_AFTER_KEY="$(cat /proc/sys/kernel/random/uuid)"
variant_after_result="$(run_variant "$VARIANT_AFTER_ID" "$VARIANT_AFTER_KEY" "SKU-AFTER" "BAR-AFTER" 130)"
wait "$snapshot_pid"
snapshot_after_result="$(grep -v 'SNAPSHOT_LOCKED' "$SNAPSHOT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1)"
remote_variant_after="$(printf '%s' "$variant_after_result" | jq -r '.remoteId')"
snapshot_after_id="$(printf '%s' "$snapshot_after_result" | jq -r '.snapshot_id')"
snapshot_after_base="$(printf '%s' "$snapshot_after_result" | jq -r '.base_revision')"
variant_after_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after' ORDER BY revision DESC LIMIT 1;
")"
snapshot_after_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_after_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after';
")"
if [[ "$snapshot_after_rows" != "0" || "$variant_after_revision" -le "$snapshot_after_base" ]]; then
  echo "Snapshot-first schedule did not leave the variant strictly after the snapshot base"
  exit 1
fi

echo "PASS: variant retries are exactly-once; changed payload/identity conflicts fail closed; both snapshot/variant lock orders preserve a complete revision boundary."
 "$SNAPSHOT_HOLD_OUT" | head -n 1)"
remote_variant_after="$(printf '%s' "$variant_after_result" | jq -r '.remoteId')"
snapshot_after_id="$(printf '%s' "$snapshot_after_result" | jq -r '.snapshot_id')"
snapshot_after_base="$(printf '%s' "$snapshot_after_result" | jq -r '.base_revision')"
variant_after_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after' ORDER BY revision DESC LIMIT 1;
")"
snapshot_after_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_after_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after';
")"
if [[ "$snapshot_after_rows" != "0" || "$variant_after_revision" -le "$snapshot_after_base" ]]; then
  echo "Snapshot-first schedule did not leave the variant strictly after the snapshot base"
  exit 1
fi

echo "PASS: variant retries are exactly-once; changed payload/identity conflicts fail closed; both snapshot/variant lock orders preserve a complete revision boundary."
 | head -n 1
}

run_variant_hold() {
  local sql
  sql="$(variant_sql "$1" "$2" "$3" "$4" "$5")
SELECT 'VARIANT_LOCKED';
SELECT pg_sleep(0.8);
COMMIT;"
  stdbuf -oL psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "$sql" >"$6"
}

run_snapshot() {
  local request_key="$1"
  psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
    BEGIN;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '$USER_ID';
    SET LOCAL request.jwt.claim.role = 'authenticated';
    SELECT public.begin_store_snapshot('$STORE_ID','$request_key');
    COMMIT;
  " | sed '/^[[:space:]]*$/d' | head -n 1
}

run_snapshot_hold() {
  local request_key="$1" output="$2"
  stdbuf -oL psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
    BEGIN;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '$USER_ID';
    SET LOCAL request.jwt.claim.role = 'authenticated';
    SELECT public.begin_store_snapshot('$STORE_ID','$request_key');
    SELECT 'SNAPSHOT_LOCKED';
    SELECT pg_sleep(0.8);
    COMMIT;
  " >"$output"
}

wait_for_marker() {
  local file="$1" marker="$2"
  for _ in $(seq 1 100); do
    if grep -q "$marker" "$file"; then return 0; fi
    sleep 0.02
  done
  echo "Timed out waiting for transaction marker: $marker"
  cat "$file"
  return 1
}

# Two sessions submit the exact same local identity and event key.
run_variant_hold "$LINK_VARIANT_ID" "$LINK_EVENT_KEY" "SKU-LINK" "BAR-LINK" 100 "$OUT_A" &
pid_a=$!
wait_for_marker "$OUT_A" "VARIANT_LOCKED"
run_variant "$LINK_VARIANT_ID" "$LINK_EVENT_KEY" "SKU-LINK" "BAR-LINK" 100 >"$OUT_B"
wait "$pid_a"
remote_a="$(grep -v 'VARIANT_LOCKED' "$OUT_A" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
remote_b="$(jq -r '.remoteId' "$OUT_B")"
if [[ -z "$remote_a" || "$remote_a" == "null" || "$remote_a" != "$remote_b" ]]; then
  echo "Concurrent same-key variant retries did not return one stable remote ID"
  cat "$OUT_A" "$OUT_B"
  exit 1
fi

counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT
    (SELECT count(*) FROM public.product_variants WHERE id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_entity_mappings
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND local_entity_id='$LINK_VARIANT_ID' AND remote_entity_id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_event_receipts
      WHERE store_id='$STORE_ID' AND event_key='$LINK_EVENT_KEY'
        AND entity_type='productVariant') || ':' ||
    (SELECT count(*) FROM public.store_sync_change_log
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND entity_id='$remote_a' AND operation='upsert');
")"
if [[ "$counts" != "1:1:1:1" ]]; then
  echo "Expected one variant, mapping, receipt, and feed row; got $counts"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','$LINK_EVENT_KEY',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,999,80,0
  );
" >/dev/null 2>&1; then
  echo "Changed payload with the same event key was incorrectly accepted"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','different-event-key',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,100,80,0
  );
" >/dev/null 2>&1; then
  echo "A second event key claimed an already mapped local variant ID"
  exit 1
fi

# Variant transaction obtains the store revision lock first. Snapshot must wait
# and include the committed variant at or before its base revision.
VARIANT_FIRST_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_variant_hold "$VARIANT_FIRST_ID" "$VARIANT_FIRST_KEY" "SKU-VFIRST" "BAR-VFIRST" 120 "$VARIANT_HOLD_OUT" &
variant_pid=$!
wait_for_marker "$VARIANT_HOLD_OUT" "VARIANT_LOCKED"
snapshot_variant_first="$(run_snapshot "$(cat /proc/sys/kernel/random/uuid)")"
wait "$variant_pid"
remote_variant_first="$(grep -v 'VARIANT_LOCKED' "$VARIANT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
snapshot_first_id="$(printf '%s' "$snapshot_variant_first" | jq -r '.snapshot_id')"
snapshot_first_base="$(printf '%s' "$snapshot_variant_first" | jq -r '.base_revision')"
variant_first_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first' ORDER BY revision DESC LIMIT 1;
")"
variant_first_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_first_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first';
")"
if [[ "$variant_first_rows" != "1" || "$snapshot_first_base" -lt "$variant_first_revision" ]]; then
  echo "Variant-first schedule was not fully represented in snapshot base revision"
  exit 1
fi

# Snapshot obtains the store revision lock first. Variant insert must wait until
# the snapshot commits, then appear strictly after its base revision in the feed.
SNAPSHOT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_snapshot_hold "$SNAPSHOT_FIRST_KEY" "$SNAPSHOT_HOLD_OUT" &
snapshot_pid=$!
wait_for_marker "$SNAPSHOT_HOLD_OUT" "SNAPSHOT_LOCKED"
VARIANT_AFTER_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_AFTER_KEY="$(cat /proc/sys/kernel/random/uuid)"
variant_after_result="$(run_variant "$VARIANT_AFTER_ID" "$VARIANT_AFTER_KEY" "SKU-AFTER" "BAR-AFTER" 130)"
wait "$snapshot_pid"
snapshot_after_result="$(grep -v 'SNAPSHOT_LOCKED' "$SNAPSHOT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1)"
remote_variant_after="$(printf '%s' "$variant_after_result" | jq -r '.remoteId')"
snapshot_after_id="$(printf '%s' "$snapshot_after_result" | jq -r '.snapshot_id')"
snapshot_after_base="$(printf '%s' "$snapshot_after_result" | jq -r '.base_revision')"
variant_after_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after' ORDER BY revision DESC LIMIT 1;
")"
snapshot_after_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_after_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after';
")"
if [[ "$snapshot_after_rows" != "0" || "$variant_after_revision" -le "$snapshot_after_base" ]]; then
  echo "Snapshot-first schedule did not leave the variant strictly after the snapshot base"
  exit 1
fi

echo "PASS: variant retries are exactly-once; changed payload/identity conflicts fail closed; both snapshot/variant lock orders preserve a complete revision boundary."
 "$OUT_A" | head -n 1 | jq -r '.remoteId')"
remote_b="$(jq -r '.remoteId' "$OUT_B")"
if [[ -z "$remote_a" || "$remote_a" == "null" || "$remote_a" != "$remote_b" ]]; then
  echo "Concurrent same-key variant retries did not return one stable remote ID"
  cat "$OUT_A" "$OUT_B"
  exit 1
fi

counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT
    (SELECT count(*) FROM public.product_variants WHERE id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_entity_mappings
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND local_entity_id='$LINK_VARIANT_ID' AND remote_entity_id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_event_receipts
      WHERE store_id='$STORE_ID' AND event_key='$LINK_EVENT_KEY'
        AND entity_type='productVariant') || ':' ||
    (SELECT count(*) FROM public.store_sync_change_log
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND entity_id='$remote_a' AND operation='upsert');
")"
if [[ "$counts" != "1:1:1:1" ]]; then
  echo "Expected one variant, mapping, receipt, and feed row; got $counts"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','$LINK_EVENT_KEY',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,999,80,0
  );
" >/dev/null 2>&1; then
  echo "Changed payload with the same event key was incorrectly accepted"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','different-event-key',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,100,80,0
  );
" >/dev/null 2>&1; then
  echo "A second event key claimed an already mapped local variant ID"
  exit 1
fi

# Variant transaction obtains the store revision lock first. Snapshot must wait
# and include the committed variant at or before its base revision.
VARIANT_FIRST_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_variant_hold "$VARIANT_FIRST_ID" "$VARIANT_FIRST_KEY" "SKU-VFIRST" "BAR-VFIRST" 120 "$VARIANT_HOLD_OUT" &
variant_pid=$!
wait_for_marker "$VARIANT_HOLD_OUT" "VARIANT_LOCKED"
snapshot_variant_first="$(run_snapshot "$(cat /proc/sys/kernel/random/uuid)")"
wait "$variant_pid"
remote_variant_first="$(grep -v 'VARIANT_LOCKED' "$VARIANT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
snapshot_first_id="$(printf '%s' "$snapshot_variant_first" | jq -r '.snapshot_id')"
snapshot_first_base="$(printf '%s' "$snapshot_variant_first" | jq -r '.base_revision')"
variant_first_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first' ORDER BY revision DESC LIMIT 1;
")"
variant_first_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_first_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first';
")"
if [[ "$variant_first_rows" != "1" || "$snapshot_first_base" -lt "$variant_first_revision" ]]; then
  echo "Variant-first schedule was not fully represented in snapshot base revision"
  exit 1
fi

# Snapshot obtains the store revision lock first. Variant insert must wait until
# the snapshot commits, then appear strictly after its base revision in the feed.
SNAPSHOT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_snapshot_hold "$SNAPSHOT_FIRST_KEY" "$SNAPSHOT_HOLD_OUT" &
snapshot_pid=$!
wait_for_marker "$SNAPSHOT_HOLD_OUT" "SNAPSHOT_LOCKED"
VARIANT_AFTER_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_AFTER_KEY="$(cat /proc/sys/kernel/random/uuid)"
variant_after_result="$(run_variant "$VARIANT_AFTER_ID" "$VARIANT_AFTER_KEY" "SKU-AFTER" "BAR-AFTER" 130)"
wait "$snapshot_pid"
snapshot_after_result="$(grep -v 'SNAPSHOT_LOCKED' "$SNAPSHOT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1)"
remote_variant_after="$(printf '%s' "$variant_after_result" | jq -r '.remoteId')"
snapshot_after_id="$(printf '%s' "$snapshot_after_result" | jq -r '.snapshot_id')"
snapshot_after_base="$(printf '%s' "$snapshot_after_result" | jq -r '.base_revision')"
variant_after_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after' ORDER BY revision DESC LIMIT 1;
")"
snapshot_after_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_after_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after';
")"
if [[ "$snapshot_after_rows" != "0" || "$variant_after_revision" -le "$snapshot_after_base" ]]; then
  echo "Snapshot-first schedule did not leave the variant strictly after the snapshot base"
  exit 1
fi

echo "PASS: variant retries are exactly-once; changed payload/identity conflicts fail closed; both snapshot/variant lock orders preserve a complete revision boundary."
 | head -n 1
}

run_variant_hold() {
  local sql
  sql="$(variant_sql "$1" "$2" "$3" "$4" "$5")
SELECT 'VARIANT_LOCKED';
SELECT pg_sleep(0.8);
COMMIT;"
  stdbuf -oL psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "$sql" >"$6"
}

run_snapshot() {
  local request_key="$1"
  psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
    BEGIN;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '$USER_ID';
    SET LOCAL request.jwt.claim.role = 'authenticated';
    SELECT public.begin_store_snapshot('$STORE_ID','$request_key');
    COMMIT;
  " | sed '/^[[:space:]]*$/d' | head -n 1
}

run_snapshot_hold() {
  local request_key="$1" output="$2"
  stdbuf -oL psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
    BEGIN;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '$USER_ID';
    SET LOCAL request.jwt.claim.role = 'authenticated';
    SELECT public.begin_store_snapshot('$STORE_ID','$request_key');
    SELECT 'SNAPSHOT_LOCKED';
    SELECT pg_sleep(0.8);
    COMMIT;
  " >"$output"
}

wait_for_marker() {
  local file="$1" marker="$2"
  for _ in $(seq 1 100); do
    if grep -q "$marker" "$file"; then return 0; fi
    sleep 0.02
  done
  echo "Timed out waiting for transaction marker: $marker"
  cat "$file"
  return 1
}

# Two sessions submit the exact same local identity and event key.
run_variant_hold "$LINK_VARIANT_ID" "$LINK_EVENT_KEY" "SKU-LINK" "BAR-LINK" 100 "$OUT_A" &
pid_a=$!
wait_for_marker "$OUT_A" "VARIANT_LOCKED"
run_variant "$LINK_VARIANT_ID" "$LINK_EVENT_KEY" "SKU-LINK" "BAR-LINK" 100 >"$OUT_B"
wait "$pid_a"
remote_a="$(grep -v 'VARIANT_LOCKED' "$OUT_A" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
remote_b="$(jq -r '.remoteId' "$OUT_B")"
if [[ -z "$remote_a" || "$remote_a" == "null" || "$remote_a" != "$remote_b" ]]; then
  echo "Concurrent same-key variant retries did not return one stable remote ID"
  cat "$OUT_A" "$OUT_B"
  exit 1
fi

counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT
    (SELECT count(*) FROM public.product_variants WHERE id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_entity_mappings
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND local_entity_id='$LINK_VARIANT_ID' AND remote_entity_id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_event_receipts
      WHERE store_id='$STORE_ID' AND event_key='$LINK_EVENT_KEY'
        AND entity_type='productVariant') || ':' ||
    (SELECT count(*) FROM public.store_sync_change_log
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND entity_id='$remote_a' AND operation='upsert');
")"
if [[ "$counts" != "1:1:1:1" ]]; then
  echo "Expected one variant, mapping, receipt, and feed row; got $counts"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','$LINK_EVENT_KEY',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,999,80,0
  );
" >/dev/null 2>&1; then
  echo "Changed payload with the same event key was incorrectly accepted"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','different-event-key',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,100,80,0
  );
" >/dev/null 2>&1; then
  echo "A second event key claimed an already mapped local variant ID"
  exit 1
fi

# Variant transaction obtains the store revision lock first. Snapshot must wait
# and include the committed variant at or before its base revision.
VARIANT_FIRST_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_variant_hold "$VARIANT_FIRST_ID" "$VARIANT_FIRST_KEY" "SKU-VFIRST" "BAR-VFIRST" 120 "$VARIANT_HOLD_OUT" &
variant_pid=$!
wait_for_marker "$VARIANT_HOLD_OUT" "VARIANT_LOCKED"
snapshot_variant_first="$(run_snapshot "$(cat /proc/sys/kernel/random/uuid)")"
wait "$variant_pid"
remote_variant_first="$(grep -v 'VARIANT_LOCKED' "$VARIANT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
snapshot_first_id="$(printf '%s' "$snapshot_variant_first" | jq -r '.snapshot_id')"
snapshot_first_base="$(printf '%s' "$snapshot_variant_first" | jq -r '.base_revision')"
variant_first_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first' ORDER BY revision DESC LIMIT 1;
")"
variant_first_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_first_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first';
")"
if [[ "$variant_first_rows" != "1" || "$snapshot_first_base" -lt "$variant_first_revision" ]]; then
  echo "Variant-first schedule was not fully represented in snapshot base revision"
  exit 1
fi

# Snapshot obtains the store revision lock first. Variant insert must wait until
# the snapshot commits, then appear strictly after its base revision in the feed.
SNAPSHOT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_snapshot_hold "$SNAPSHOT_FIRST_KEY" "$SNAPSHOT_HOLD_OUT" &
snapshot_pid=$!
wait_for_marker "$SNAPSHOT_HOLD_OUT" "SNAPSHOT_LOCKED"
VARIANT_AFTER_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_AFTER_KEY="$(cat /proc/sys/kernel/random/uuid)"
variant_after_result="$(run_variant "$VARIANT_AFTER_ID" "$VARIANT_AFTER_KEY" "SKU-AFTER" "BAR-AFTER" 130)"
wait "$snapshot_pid"
snapshot_after_result="$(grep -v 'SNAPSHOT_LOCKED' "$SNAPSHOT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1)"
remote_variant_after="$(printf '%s' "$variant_after_result" | jq -r '.remoteId')"
snapshot_after_id="$(printf '%s' "$snapshot_after_result" | jq -r '.snapshot_id')"
snapshot_after_base="$(printf '%s' "$snapshot_after_result" | jq -r '.base_revision')"
variant_after_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after' ORDER BY revision DESC LIMIT 1;
")"
snapshot_after_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_after_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after';
")"
if [[ "$snapshot_after_rows" != "0" || "$variant_after_revision" -le "$snapshot_after_base" ]]; then
  echo "Snapshot-first schedule did not leave the variant strictly after the snapshot base"
  exit 1
fi

echo "PASS: variant retries are exactly-once; changed payload/identity conflicts fail closed; both snapshot/variant lock orders preserve a complete revision boundary."
 "$VARIANT_HOLD_OUT" | head -n 1 | jq -r '.remoteId')"
snapshot_first_id="$(printf '%s' "$snapshot_variant_first" | jq -r '.snapshot_id')"
snapshot_first_base="$(printf '%s' "$snapshot_variant_first" | jq -r '.base_revision')"
variant_first_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first' ORDER BY revision DESC LIMIT 1;
")"
variant_first_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_first_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first';
")"
if [[ "$variant_first_rows" != "1" || "$snapshot_first_base" -lt "$variant_first_revision" ]]; then
  echo "Variant-first schedule was not fully represented in snapshot base revision"
  exit 1
fi

# Snapshot obtains the store revision lock first. Variant insert must wait until
# the snapshot commits, then appear strictly after its base revision in the feed.
SNAPSHOT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_snapshot_hold "$SNAPSHOT_FIRST_KEY" "$SNAPSHOT_HOLD_OUT" &
snapshot_pid=$!
wait_for_marker "$SNAPSHOT_HOLD_OUT" "SNAPSHOT_LOCKED"
VARIANT_AFTER_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_AFTER_KEY="$(cat /proc/sys/kernel/random/uuid)"
variant_after_result="$(run_variant "$VARIANT_AFTER_ID" "$VARIANT_AFTER_KEY" "SKU-AFTER" "BAR-AFTER" 130)"
wait "$snapshot_pid"
snapshot_after_result="$(grep -v 'SNAPSHOT_LOCKED' "$SNAPSHOT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1)"
remote_variant_after="$(printf '%s' "$variant_after_result" | jq -r '.remoteId')"
snapshot_after_id="$(printf '%s' "$snapshot_after_result" | jq -r '.snapshot_id')"
snapshot_after_base="$(printf '%s' "$snapshot_after_result" | jq -r '.base_revision')"
variant_after_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after' ORDER BY revision DESC LIMIT 1;
")"
snapshot_after_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_after_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after';
")"
if [[ "$snapshot_after_rows" != "0" || "$variant_after_revision" -le "$snapshot_after_base" ]]; then
  echo "Snapshot-first schedule did not leave the variant strictly after the snapshot base"
  exit 1
fi

echo "PASS: variant retries are exactly-once; changed payload/identity conflicts fail closed; both snapshot/variant lock orders preserve a complete revision boundary."
 | head -n 1
}

run_variant_hold() {
  local sql
  sql="$(variant_sql "$1" "$2" "$3" "$4" "$5")
SELECT 'VARIANT_LOCKED';
SELECT pg_sleep(0.8);
COMMIT;"
  stdbuf -oL psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "$sql" >"$6"
}

run_snapshot() {
  local request_key="$1"
  psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
    BEGIN;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '$USER_ID';
    SET LOCAL request.jwt.claim.role = 'authenticated';
    SELECT public.begin_store_snapshot('$STORE_ID','$request_key');
    COMMIT;
  " | sed '/^[[:space:]]*$/d' | head -n 1
}

run_snapshot_hold() {
  local request_key="$1" output="$2"
  stdbuf -oL psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
    BEGIN;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '$USER_ID';
    SET LOCAL request.jwt.claim.role = 'authenticated';
    SELECT public.begin_store_snapshot('$STORE_ID','$request_key');
    SELECT 'SNAPSHOT_LOCKED';
    SELECT pg_sleep(0.8);
    COMMIT;
  " >"$output"
}

wait_for_marker() {
  local file="$1" marker="$2"
  for _ in $(seq 1 100); do
    if grep -q "$marker" "$file"; then return 0; fi
    sleep 0.02
  done
  echo "Timed out waiting for transaction marker: $marker"
  cat "$file"
  return 1
}

# Two sessions submit the exact same local identity and event key.
run_variant_hold "$LINK_VARIANT_ID" "$LINK_EVENT_KEY" "SKU-LINK" "BAR-LINK" 100 "$OUT_A" &
pid_a=$!
wait_for_marker "$OUT_A" "VARIANT_LOCKED"
run_variant "$LINK_VARIANT_ID" "$LINK_EVENT_KEY" "SKU-LINK" "BAR-LINK" 100 >"$OUT_B"
wait "$pid_a"
remote_a="$(grep -v 'VARIANT_LOCKED' "$OUT_A" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
remote_b="$(jq -r '.remoteId' "$OUT_B")"
if [[ -z "$remote_a" || "$remote_a" == "null" || "$remote_a" != "$remote_b" ]]; then
  echo "Concurrent same-key variant retries did not return one stable remote ID"
  cat "$OUT_A" "$OUT_B"
  exit 1
fi

counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT
    (SELECT count(*) FROM public.product_variants WHERE id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_entity_mappings
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND local_entity_id='$LINK_VARIANT_ID' AND remote_entity_id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_event_receipts
      WHERE store_id='$STORE_ID' AND event_key='$LINK_EVENT_KEY'
        AND entity_type='productVariant') || ':' ||
    (SELECT count(*) FROM public.store_sync_change_log
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND entity_id='$remote_a' AND operation='upsert');
")"
if [[ "$counts" != "1:1:1:1" ]]; then
  echo "Expected one variant, mapping, receipt, and feed row; got $counts"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','$LINK_EVENT_KEY',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,999,80,0
  );
" >/dev/null 2>&1; then
  echo "Changed payload with the same event key was incorrectly accepted"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','different-event-key',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,100,80,0
  );
" >/dev/null 2>&1; then
  echo "A second event key claimed an already mapped local variant ID"
  exit 1
fi

# Variant transaction obtains the store revision lock first. Snapshot must wait
# and include the committed variant at or before its base revision.
VARIANT_FIRST_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_variant_hold "$VARIANT_FIRST_ID" "$VARIANT_FIRST_KEY" "SKU-VFIRST" "BAR-VFIRST" 120 "$VARIANT_HOLD_OUT" &
variant_pid=$!
wait_for_marker "$VARIANT_HOLD_OUT" "VARIANT_LOCKED"
snapshot_variant_first="$(run_snapshot "$(cat /proc/sys/kernel/random/uuid)")"
wait "$variant_pid"
remote_variant_first="$(grep -v 'VARIANT_LOCKED' "$VARIANT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
snapshot_first_id="$(printf '%s' "$snapshot_variant_first" | jq -r '.snapshot_id')"
snapshot_first_base="$(printf '%s' "$snapshot_variant_first" | jq -r '.base_revision')"
variant_first_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first' ORDER BY revision DESC LIMIT 1;
")"
variant_first_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_first_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first';
")"
if [[ "$variant_first_rows" != "1" || "$snapshot_first_base" -lt "$variant_first_revision" ]]; then
  echo "Variant-first schedule was not fully represented in snapshot base revision"
  exit 1
fi

# Snapshot obtains the store revision lock first. Variant insert must wait until
# the snapshot commits, then appear strictly after its base revision in the feed.
SNAPSHOT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_snapshot_hold "$SNAPSHOT_FIRST_KEY" "$SNAPSHOT_HOLD_OUT" &
snapshot_pid=$!
wait_for_marker "$SNAPSHOT_HOLD_OUT" "SNAPSHOT_LOCKED"
VARIANT_AFTER_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_AFTER_KEY="$(cat /proc/sys/kernel/random/uuid)"
variant_after_result="$(run_variant "$VARIANT_AFTER_ID" "$VARIANT_AFTER_KEY" "SKU-AFTER" "BAR-AFTER" 130)"
wait "$snapshot_pid"
snapshot_after_result="$(grep -v 'SNAPSHOT_LOCKED' "$SNAPSHOT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1)"
remote_variant_after="$(printf '%s' "$variant_after_result" | jq -r '.remoteId')"
snapshot_after_id="$(printf '%s' "$snapshot_after_result" | jq -r '.snapshot_id')"
snapshot_after_base="$(printf '%s' "$snapshot_after_result" | jq -r '.base_revision')"
variant_after_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after' ORDER BY revision DESC LIMIT 1;
")"
snapshot_after_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_after_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after';
")"
if [[ "$snapshot_after_rows" != "0" || "$variant_after_revision" -le "$snapshot_after_base" ]]; then
  echo "Snapshot-first schedule did not leave the variant strictly after the snapshot base"
  exit 1
fi

echo "PASS: variant retries are exactly-once; changed payload/identity conflicts fail closed; both snapshot/variant lock orders preserve a complete revision boundary."
 "$OUT_A" | head -n 1 | jq -r '.remoteId')"
remote_b="$(jq -r '.remoteId' "$OUT_B")"
if [[ -z "$remote_a" || "$remote_a" == "null" || "$remote_a" != "$remote_b" ]]; then
  echo "Concurrent same-key variant retries did not return one stable remote ID"
  cat "$OUT_A" "$OUT_B"
  exit 1
fi

counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT
    (SELECT count(*) FROM public.product_variants WHERE id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_entity_mappings
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND local_entity_id='$LINK_VARIANT_ID' AND remote_entity_id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_event_receipts
      WHERE store_id='$STORE_ID' AND event_key='$LINK_EVENT_KEY'
        AND entity_type='productVariant') || ':' ||
    (SELECT count(*) FROM public.store_sync_change_log
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND entity_id='$remote_a' AND operation='upsert');
")"
if [[ "$counts" != "1:1:1:1" ]]; then
  echo "Expected one variant, mapping, receipt, and feed row; got $counts"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','$LINK_EVENT_KEY',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,999,80,0
  );
" >/dev/null 2>&1; then
  echo "Changed payload with the same event key was incorrectly accepted"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','different-event-key',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,100,80,0
  );
" >/dev/null 2>&1; then
  echo "A second event key claimed an already mapped local variant ID"
  exit 1
fi

# Variant transaction obtains the store revision lock first. Snapshot must wait
# and include the committed variant at or before its base revision.
VARIANT_FIRST_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_variant_hold "$VARIANT_FIRST_ID" "$VARIANT_FIRST_KEY" "SKU-VFIRST" "BAR-VFIRST" 120 "$VARIANT_HOLD_OUT" &
variant_pid=$!
wait_for_marker "$VARIANT_HOLD_OUT" "VARIANT_LOCKED"
snapshot_variant_first="$(run_snapshot "$(cat /proc/sys/kernel/random/uuid)")"
wait "$variant_pid"
remote_variant_first="$(grep -v 'VARIANT_LOCKED' "$VARIANT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
snapshot_first_id="$(printf '%s' "$snapshot_variant_first" | jq -r '.snapshot_id')"
snapshot_first_base="$(printf '%s' "$snapshot_variant_first" | jq -r '.base_revision')"
variant_first_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first' ORDER BY revision DESC LIMIT 1;
")"
variant_first_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_first_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first';
")"
if [[ "$variant_first_rows" != "1" || "$snapshot_first_base" -lt "$variant_first_revision" ]]; then
  echo "Variant-first schedule was not fully represented in snapshot base revision"
  exit 1
fi

# Snapshot obtains the store revision lock first. Variant insert must wait until
# the snapshot commits, then appear strictly after its base revision in the feed.
SNAPSHOT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_snapshot_hold "$SNAPSHOT_FIRST_KEY" "$SNAPSHOT_HOLD_OUT" &
snapshot_pid=$!
wait_for_marker "$SNAPSHOT_HOLD_OUT" "SNAPSHOT_LOCKED"
VARIANT_AFTER_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_AFTER_KEY="$(cat /proc/sys/kernel/random/uuid)"
variant_after_result="$(run_variant "$VARIANT_AFTER_ID" "$VARIANT_AFTER_KEY" "SKU-AFTER" "BAR-AFTER" 130)"
wait "$snapshot_pid"
snapshot_after_result="$(grep -v 'SNAPSHOT_LOCKED' "$SNAPSHOT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1)"
remote_variant_after="$(printf '%s' "$variant_after_result" | jq -r '.remoteId')"
snapshot_after_id="$(printf '%s' "$snapshot_after_result" | jq -r '.snapshot_id')"
snapshot_after_base="$(printf '%s' "$snapshot_after_result" | jq -r '.base_revision')"
variant_after_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after' ORDER BY revision DESC LIMIT 1;
")"
snapshot_after_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_after_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after';
")"
if [[ "$snapshot_after_rows" != "0" || "$variant_after_revision" -le "$snapshot_after_base" ]]; then
  echo "Snapshot-first schedule did not leave the variant strictly after the snapshot base"
  exit 1
fi

echo "PASS: variant retries are exactly-once; changed payload/identity conflicts fail closed; both snapshot/variant lock orders preserve a complete revision boundary."
 | head -n 1
}

run_variant_hold() {
  local sql
  sql="$(variant_sql "$1" "$2" "$3" "$4" "$5")
SELECT 'VARIANT_LOCKED';
SELECT pg_sleep(0.8);
COMMIT;"
  stdbuf -oL psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "$sql" >"$6"
}

run_snapshot() {
  local request_key="$1"
  psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
    BEGIN;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '$USER_ID';
    SET LOCAL request.jwt.claim.role = 'authenticated';
    SELECT public.begin_store_snapshot('$STORE_ID','$request_key');
    COMMIT;
  " | sed '/^[[:space:]]*$/d' | head -n 1
}

run_snapshot_hold() {
  local request_key="$1" output="$2"
  stdbuf -oL psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
    BEGIN;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '$USER_ID';
    SET LOCAL request.jwt.claim.role = 'authenticated';
    SELECT public.begin_store_snapshot('$STORE_ID','$request_key');
    SELECT 'SNAPSHOT_LOCKED';
    SELECT pg_sleep(0.8);
    COMMIT;
  " >"$output"
}

wait_for_marker() {
  local file="$1" marker="$2"
  for _ in $(seq 1 100); do
    if grep -q "$marker" "$file"; then return 0; fi
    sleep 0.02
  done
  echo "Timed out waiting for transaction marker: $marker"
  cat "$file"
  return 1
}

# Two sessions submit the exact same local identity and event key.
run_variant_hold "$LINK_VARIANT_ID" "$LINK_EVENT_KEY" "SKU-LINK" "BAR-LINK" 100 "$OUT_A" &
pid_a=$!
wait_for_marker "$OUT_A" "VARIANT_LOCKED"
run_variant "$LINK_VARIANT_ID" "$LINK_EVENT_KEY" "SKU-LINK" "BAR-LINK" 100 >"$OUT_B"
wait "$pid_a"
remote_a="$(grep -v 'VARIANT_LOCKED' "$OUT_A" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
remote_b="$(jq -r '.remoteId' "$OUT_B")"
if [[ -z "$remote_a" || "$remote_a" == "null" || "$remote_a" != "$remote_b" ]]; then
  echo "Concurrent same-key variant retries did not return one stable remote ID"
  cat "$OUT_A" "$OUT_B"
  exit 1
fi

counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT
    (SELECT count(*) FROM public.product_variants WHERE id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_entity_mappings
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND local_entity_id='$LINK_VARIANT_ID' AND remote_entity_id='$remote_a') || ':' ||
    (SELECT count(*) FROM public.sync_event_receipts
      WHERE store_id='$STORE_ID' AND event_key='$LINK_EVENT_KEY'
        AND entity_type='productVariant') || ':' ||
    (SELECT count(*) FROM public.store_sync_change_log
      WHERE store_id='$STORE_ID' AND entity_type='productVariant'
        AND entity_id='$remote_a' AND operation='upsert');
")"
if [[ "$counts" != "1:1:1:1" ]]; then
  echo "Expected one variant, mapping, receipt, and feed row; got $counts"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','$LINK_EVENT_KEY',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,999,80,0
  );
" >/dev/null 2>&1; then
  echo "Changed payload with the same event key was incorrectly accepted"
  exit 1
fi

if psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SET ROLE authenticated;
  SET request.jwt.claim.sub = '$USER_ID';
  SELECT public.apply_product_variant_sync_event(
    '$STORE_ID','$LINK_VARIANT_ID','$PRODUCT_ID','different-event-key',
    'SKU-LINK','BAR-LINK','Size','Color','Model','{}'::jsonb,100,80,0
  );
" >/dev/null 2>&1; then
  echo "A second event key claimed an already mapped local variant ID"
  exit 1
fi

# Variant transaction obtains the store revision lock first. Snapshot must wait
# and include the committed variant at or before its base revision.
VARIANT_FIRST_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_variant_hold "$VARIANT_FIRST_ID" "$VARIANT_FIRST_KEY" "SKU-VFIRST" "BAR-VFIRST" 120 "$VARIANT_HOLD_OUT" &
variant_pid=$!
wait_for_marker "$VARIANT_HOLD_OUT" "VARIANT_LOCKED"
snapshot_variant_first="$(run_snapshot "$(cat /proc/sys/kernel/random/uuid)")"
wait "$variant_pid"
remote_variant_first="$(grep -v 'VARIANT_LOCKED' "$VARIANT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1 | jq -r '.remoteId')"
snapshot_first_id="$(printf '%s' "$snapshot_variant_first" | jq -r '.snapshot_id')"
snapshot_first_base="$(printf '%s' "$snapshot_variant_first" | jq -r '.base_revision')"
variant_first_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first' ORDER BY revision DESC LIMIT 1;
")"
variant_first_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_first_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_first';
")"
if [[ "$variant_first_rows" != "1" || "$snapshot_first_base" -lt "$variant_first_revision" ]]; then
  echo "Variant-first schedule was not fully represented in snapshot base revision"
  exit 1
fi

# Snapshot obtains the store revision lock first. Variant insert must wait until
# the snapshot commits, then appear strictly after its base revision in the feed.
SNAPSHOT_FIRST_KEY="$(cat /proc/sys/kernel/random/uuid)"
run_snapshot_hold "$SNAPSHOT_FIRST_KEY" "$SNAPSHOT_HOLD_OUT" &
snapshot_pid=$!
wait_for_marker "$SNAPSHOT_HOLD_OUT" "SNAPSHOT_LOCKED"
VARIANT_AFTER_ID="$(cat /proc/sys/kernel/random/uuid)"
VARIANT_AFTER_KEY="$(cat /proc/sys/kernel/random/uuid)"
variant_after_result="$(run_variant "$VARIANT_AFTER_ID" "$VARIANT_AFTER_KEY" "SKU-AFTER" "BAR-AFTER" 130)"
wait "$snapshot_pid"
snapshot_after_result="$(grep -v 'SNAPSHOT_LOCKED' "$SNAPSHOT_HOLD_OUT" | sed '/^[[:space:]]*$/d' | head -n 1)"
remote_variant_after="$(printf '%s' "$variant_after_result" | jq -r '.remoteId')"
snapshot_after_id="$(printf '%s' "$snapshot_after_result" | jq -r '.snapshot_id')"
snapshot_after_base="$(printf '%s' "$snapshot_after_result" | jq -r '.base_revision')"
variant_after_revision="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT revision FROM public.store_sync_change_log
  WHERE store_id='$STORE_ID' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after' ORDER BY revision DESC LIMIT 1;
")"
snapshot_after_rows="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  SELECT count(*) FROM public.store_sync_snapshot_rows
  WHERE snapshot_id='$snapshot_after_id' AND entity_type='productVariant'
    AND entity_id='$remote_variant_after';
")"
if [[ "$snapshot_after_rows" != "0" || "$variant_after_revision" -le "$snapshot_after_base" ]]; then
  echo "Snapshot-first schedule did not leave the variant strictly after the snapshot base"
  exit 1
fi

echo "PASS: variant retries are exactly-once; changed payload/identity conflicts fail closed; both snapshot/variant lock orders preserve a complete revision boundary."
