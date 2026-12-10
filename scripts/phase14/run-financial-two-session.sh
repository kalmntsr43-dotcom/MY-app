#!/usr/bin/env bash
set -Eeuo pipefail

# Launch one of the authored financial A/B contracts through the local-only
# two-session runner. The SQL sessions themselves fail closed if the real
# test adapter is not installed in the disposable database.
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

exec bash scripts/phase14/run-two-session.sh "$a" "$b"
