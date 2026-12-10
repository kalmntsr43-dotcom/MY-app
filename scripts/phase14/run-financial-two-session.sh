#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "$#" -ne 1 ]]; then
  echo "Usage: bash scripts/phase14/run-financial-two-session.sh <last_unit_sale|concurrent_debt_payments|sale_vs_purchase_settlement>" >&2
  exit 64
fi

case "$1" in
  last_unit_sale)
    a="scripts/phase14/schedules/last_unit_sale-session-a.sql"
    b="scripts/phase14/schedules/last_unit_sale-session-b.sql"
    ;;
  concurrent_debt_payments)
    a="scripts/phase14/schedules/concurrent_debt_payments-session-a.sql"
    b="scripts/phase14/schedules/concurrent_debt_payments-session-b.sql"
    ;;
  sale_vs_purchase_settlement)
    a="scripts/phase14/schedules/sale_vs_purchase_settlement-session-a.sql"
    b="scripts/phase14/schedules/sale_vs_purchase_settlement-session-b.sql"
    ;;
  *)
    echo "Unknown scenario: $1" >&2
    exit 64
    ;;
esac

# First validate the URL/database locality and run both independent sessions.
bash scripts/phase14/run-two-session.sh "$a" "$b"

# Only after both sessions have exited successfully, reconcile durable ledger rows.
: "${PHASE14_TEST_DATABASE_URL:?Set PHASE14_TEST_DATABASE_URL to the disposable local phase14_test_* database URL}"
psql "$PHASE14_TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -v scenario="$1" \
  -f scripts/phase14/assert-financial-scenario.sql
