#!/usr/bin/env bash
set -Eeuo pipefail

: "\${PHASE14_TEST_DATABASE_URL:?Set local disposable PHASE14_TEST_DATABASE_URL}"
: "\${PHASE15_STORE_ID:?Set PHASE15_STORE_ID}"
: "\${PHASE15_PRODUCT_ID:?Set PHASE15_PRODUCT_ID}"
: "\${PHASE15_OWNER_ID:?Set PHASE15_OWNER_ID}"
: "\${PHASE15_MANAGER_ID:?Set PHASE15_MANAGER_ID}"
: "\${PHASE15_CASHIER_ID:?Set PHASE15_CASHIER_ID}"
: "\${PHASE15_ADMIN_ID:?Set PHASE15_ADMIN_ID}"
: "\${PHASE15_SUSPENDED_ID:?Set PHASE15_SUSPENDED_ID}"
: "\${PHASE15_BLOCKED_ID:?Set PHASE15_BLOCKED_ID}"
: "\${PHASE15_OUTSIDER_ID:?Set PHASE15_OUTSIDER_ID}"

identity_script="scripts/phase15/assert-runtime-identity.sql"

run_identity() {
  local label="$1" actor="$2" role="$3" member="$4" manager="$5" admin="$6" allowed="$7"
  echo "PHASE15_BEGIN identity=$label"
  psql "$PHASE14_TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 \
    -v PHASE15_ACTOR_ID="$actor" \
    -v PHASE15_EXPECTED_ROLE="$role" \
    -v PHASE15_EXPECTED_MEMBER="$member" \
    -v PHASE15_EXPECTED_MANAGER="$manager" \
    -v PHASE15_EXPECTED_ADMIN="$admin" \
    -v PHASE15_EXPECTED_ALLOWED="$allowed" \
    -v PHASE15_STORE_ID="$PHASE15_STORE_ID" \
    -v PHASE15_PRODUCT_ID="$PHASE15_PRODUCT_ID" \
    -v PHASE15_OUTSIDER_ID="$PHASE15_OUTSIDER_ID" \
    -f "$identity_script"
  echo "PHASE15_RESULT identity=$label status=PASS"
}

run_identity owner "$PHASE15_OWNER_ID" owner true true false true
run_identity manager "$PHASE15_MANAGER_ID" manager true true false true
run_identity cashier "$PHASE15_CASHIER_ID" cashier true false false true
run_identity app_admin "$PHASE15_ADMIN_ID" "" false false true true
run_identity suspended_member "$PHASE15_SUSPENDED_ID" "" false false false true
run_identity blocked_member "$PHASE15_BLOCKED_ID" "" false false false false
run_identity non_member "$PHASE15_OUTSIDER_ID" "" false false false true

echo "PHASE15_ROLE_RLS_RPC_STORAGE_MATRIX=PASS"
